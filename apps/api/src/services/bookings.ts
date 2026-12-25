import {
  CANCEL_CLOSE_MINUTES_BEFORE_START,
  SALES_CLOSE_MINUTES_BEFORE_START,
  type BookingDto,
  type PaymentMethod,
  type SeatChange,
} from "@cineview/shared";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  bookingSeats,
  bookings,
  halls,
  movies,
  seats,
  showtimePrices,
  showtimeSeats,
  showtimes,
  theatres,
} from "../db/schema";
import { AppError } from "../lib/errors";
import { dbNow } from "./holds";
import type { PaymentProvider } from "./payments";

export interface BookingOutcome {
  booking: BookingDto;
  changes: SeatChange[];
  /** False when an idempotent retry returned an existing booking. */
  created: boolean;
}

export interface Page {
  limit: number;
  offset: number;
}

async function loadBookings(db: Db, where: ReturnType<typeof and>, now: Date, page?: Page): Promise<BookingDto[]> {
  const query = db
    .select({
      booking: bookings,
      showtime: showtimes,
      movie: movies,
      hallName: halls.name,
      theatre: theatres,
    })
    .from(bookings)
    .innerJoin(showtimes, eq(showtimes.id, bookings.showtimeId))
    .innerJoin(movies, eq(movies.id, showtimes.movieId))
    .innerJoin(halls, eq(halls.id, showtimes.hallId))
    .innerJoin(theatres, eq(theatres.id, halls.theatreId))
    .where(where)
    .orderBy(desc(bookings.createdAt), desc(bookings.id))
    .$dynamic();
  const rows = await (page ? query.limit(page.limit).offset(page.offset) : query);
  if (rows.length === 0) return [];

  const seatRows = await db
    .select({
      bookingId: bookingSeats.bookingId,
      seatKey: seats.seatKey,
      rowLabel: seats.rowLabel,
      number: seats.number,
      tierId: seats.tierId,
      priceCents: bookingSeats.priceCents,
    })
    .from(bookingSeats)
    .innerJoin(seats, eq(seats.id, bookingSeats.seatId))
    .where(
      inArray(
        bookingSeats.bookingId,
        rows.map((row) => row.booking.id),
      ),
    )
    .orderBy(asc(seats.rowLabel), asc(seats.number));

  return rows.map(({ booking, showtime, movie, hallName, theatre }) => ({
    id: booking.id,
    status: booking.status,
    totalCents: booking.totalCents,
    currency: showtime.currency,
    createdAt: booking.createdAt.toISOString(),
    cancelledAt: booking.cancelledAt?.toISOString() ?? null,
    canCancel:
      booking.status === "confirmed" &&
      showtime.startsAt.getTime() - now.getTime() >= CANCEL_CLOSE_MINUTES_BEFORE_START * 60_000,
    showtime: {
      id: showtime.id,
      startsAt: showtime.startsAt.toISOString(),
      endsAt: showtime.endsAt.toISOString(),
      hallName,
      theatreName: theatre.name,
      timezone: theatre.timezone,
    },
    movie: { slug: movie.slug, title: movie.title, posterGradient: movie.posterGradient, rating: movie.rating },
    seats: seatRows
      .filter((seat) => seat.bookingId === booking.id)
      .map(({ bookingId: _bookingId, ...seat }) => seat),
  }));
}

/** Newest first. Always paged: an account can hold any number of bookings. */
export async function listBookings(db: Db, userId: string, page: Page = { limit: 50, offset: 0 }): Promise<BookingDto[]> {
  return loadBookings(db, eq(bookings.userId, userId), await dbNow(db), page);
}

export async function getBooking(db: Db, userId: string, bookingId: string): Promise<BookingDto> {
  const [booking] = await loadBookings(db, and(eq(bookings.id, bookingId), eq(bookings.userId, userId)), await dbNow(db));
  if (!booking) throw new AppError(404, "not_found", "That booking does not exist.");
  return booking;
}

export interface ConfirmInput {
  userId: string;
  showtimeId: string;
  paymentMethod: PaymentMethod;
  idempotencyKey?: string;
}

/**
 * Turns the caller's live hold into a booking. Everything that must agree happens in one transaction:
 * the hold is locked, charged, converted, and any failure rolls back with the hold left intact.
 */
export async function confirmBooking(db: Db, payments: PaymentProvider, input: ConfirmInput): Promise<BookingOutcome> {
  const { userId, showtimeId, paymentMethod, idempotencyKey } = input;

  if (idempotencyKey) {
    const [existing] = await db
      .select({ id: bookings.id, showtimeId: bookings.showtimeId })
      .from(bookings)
      .where(and(eq(bookings.userId, userId), eq(bookings.idempotencyKey, idempotencyKey)))
      .limit(1);
    if (existing) {
      if (existing.showtimeId !== showtimeId) {
        throw new AppError(422, "idempotency_conflict", "That Idempotency-Key was already used for a different showtime.");
      }
      return { booking: await getBooking(db, userId, existing.id), changes: [], created: false };
    }
  }

  const outcome = await db.transaction(async (tx) => {
    if (idempotencyKey) {
      // The check above cannot see a request that is still in flight. Making same-key requests take turns, then
      // looking again, means a retry that overlaps its original is answered with the original booking.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`idem:${userId}:${idempotencyKey}`}))`);
      const [raced] = await tx
        .select({ id: bookings.id, showtimeId: bookings.showtimeId })
        .from(bookings)
        .where(and(eq(bookings.userId, userId), eq(bookings.idempotencyKey, idempotencyKey)))
        .limit(1);
      if (raced) {
        if (raced.showtimeId !== showtimeId) {
          throw new AppError(422, "idempotency_conflict", "That Idempotency-Key was already used for a different showtime.");
        }
        return { id: raced.id, keys: [] as string[], created: false };
      }
    }
    const now = await dbNow(tx);
    const [showtime] = await tx
      .select({ startsAt: showtimes.startsAt, status: showtimes.status, currency: showtimes.currency })
      .from(showtimes)
      .where(eq(showtimes.id, showtimeId))
      .limit(1);
    if (!showtime) throw new AppError(404, "not_found", "That showtime does not exist.");
    if (showtime.status !== "scheduled") throw new AppError(409, "showtime_cancelled", "This showtime was cancelled.");
    if (now.getTime() >= showtime.startsAt.getTime() - SALES_CLOSE_MINUTES_BEFORE_START * 60_000) {
      throw new AppError(409, "sales_closed", "Sales for this showtime have closed.");
    }

    const held = await tx
      .select({ seatId: showtimeSeats.seatId, tierId: seats.tierId, key: seats.seatKey })
      .from(showtimeSeats)
      .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
      .where(
        and(
          eq(showtimeSeats.showtimeId, showtimeId),
          eq(showtimeSeats.status, "held"),
          eq(showtimeSeats.holdUserId, userId),
          sql`${showtimeSeats.holdExpiresAt} > ${now.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(showtimeSeats.seatId)
      .for("update", { of: showtimeSeats });
    if (held.length === 0) {
      throw new AppError(409, "hold_expired", "Your hold expired before checkout finished. Please pick your seats again.");
    }

    const priceRows = await tx
      .select({ tierId: showtimePrices.tierId, priceCents: showtimePrices.priceCents })
      .from(showtimePrices)
      .where(eq(showtimePrices.showtimeId, showtimeId));
    const priceByTier = new Map(priceRows.map((row) => [row.tierId, row.priceCents]));
    const lines = held.map((row) => ({ ...row, priceCents: priceByTier.get(row.tierId) }));
    if (lines.some((line) => line.priceCents === undefined)) {
      throw new AppError(500, "price_missing", "A seat has no price configured for this showtime.");
    }
    const totalCents = lines.reduce((sum, line) => sum + (line.priceCents ?? 0), 0);

    const id = crypto.randomUUID();
    const charge = await payments.charge({ amountCents: totalCents, currency: showtime.currency, method: paymentMethod, reference: id });
    if (!charge.ok) throw new AppError(402, "payment_declined", charge.reason);

    await tx.insert(bookings).values({ id, userId, showtimeId, totalCents, idempotencyKey: idempotencyKey ?? null });
    await tx.insert(bookingSeats).values(
      lines.map((line) => ({ bookingId: id, showtimeId, seatId: line.seatId, priceCents: line.priceCents ?? 0 })),
    );
    await tx
      .update(showtimeSeats)
      .set({ status: "booked", bookingId: id, holdUserId: null, holdExpiresAt: null, updatedAt: now })
      .where(
        and(
          eq(showtimeSeats.showtimeId, showtimeId),
          inArray(
            showtimeSeats.seatId,
            lines.map((line) => line.seatId),
          ),
        ),
      );
    return { id, keys: held.map((row) => row.key), created: true };
  });

  return {
    booking: await getBooking(db, userId, outcome.id),
    changes: outcome.keys.map((key) => ({ key, status: "booked" as const })),
    created: outcome.created,
  };
}

export async function cancelBooking(db: Db, userId: string, bookingId: string): Promise<BookingOutcome> {
  const keys = await db.transaction(async (tx) => {
    const now = await dbNow(tx);
    const [row] = await tx
      .select({ booking: bookings, startsAt: showtimes.startsAt })
      .from(bookings)
      .innerJoin(showtimes, eq(showtimes.id, bookings.showtimeId))
      .where(and(eq(bookings.id, bookingId), eq(bookings.userId, userId)))
      .for("update", { of: bookings });
    if (!row) throw new AppError(404, "not_found", "That booking does not exist.");
    if (row.booking.status !== "confirmed") throw new AppError(409, "already_cancelled", "This booking is already cancelled.");
    if (row.startsAt.getTime() - now.getTime() < CANCEL_CLOSE_MINUTES_BEFORE_START * 60_000) {
      throw new AppError(409, "cancel_closed", "Bookings cannot be cancelled within an hour of the start time.");
    }

    const released = await tx
      .select({ seatId: bookingSeats.seatId, key: seats.seatKey })
      .from(bookingSeats)
      .innerJoin(seats, eq(seats.id, bookingSeats.seatId))
      .where(and(eq(bookingSeats.bookingId, bookingId), isNull(bookingSeats.releasedAt)));

    await tx.update(bookings).set({ status: "cancelled", cancelledAt: now }).where(eq(bookings.id, bookingId));
    await tx
      .update(bookingSeats)
      .set({ releasedAt: now })
      .where(and(eq(bookingSeats.bookingId, bookingId), isNull(bookingSeats.releasedAt)));
    await tx
      .update(showtimeSeats)
      .set({ status: "available", bookingId: null, holdUserId: null, holdExpiresAt: null, updatedAt: now })
      .where(and(eq(showtimeSeats.showtimeId, row.booking.showtimeId), eq(showtimeSeats.bookingId, bookingId)));
    return released.map((seat) => seat.key);
  });

  const booking = await getBooking(db, userId, bookingId);
  return {
    booking,
    changes: keys.map((key) => ({ key, status: "available" as const })),
    created: false,
  };
}
