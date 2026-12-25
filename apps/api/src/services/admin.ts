import type { AdminHallDto, AdminMovieBody, AdminShowtimeCreateBody, AdminShowtimeDto, MovieDto, SeatChange } from "@cineview/shared";
import { and, asc, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  bookingSeats,
  hallLayouts,
  halls,
  movies,
  seats,
  showtimePrices,
  showtimeSeats,
  showtimes,
  theatres,
  type Movie,
} from "../db/schema";
import { AppError } from "../lib/errors";
import { dbNow } from "./holds";

/** Time added after a film before the hall can host the next one. Matches the seeded schedule. */
export const CLEANING_BUFFER_MINUTES = 15;

const toMovieDto = (movie: Movie): MovieDto => ({
  id: movie.id,
  slug: movie.slug,
  title: movie.title,
  tagline: movie.tagline,
  synopsis: movie.synopsis,
  runtimeMinutes: movie.runtimeMinutes,
  rating: movie.rating,
  genres: movie.genres,
  posterGradient: movie.posterGradient,
  trailerUrl: movie.trailerUrl,
  releaseDate: movie.releaseDate,
});

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current === "object" && "code" in current && (current as { code?: unknown }).code === "23505") return true;
    current = typeof current === "object" ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

export async function listMovies(db: Db): Promise<MovieDto[]> {
  return (await db.select().from(movies).orderBy(asc(movies.title))).map(toMovieDto);
}

export async function createMovie(db: Db, body: AdminMovieBody): Promise<MovieDto> {
  try {
    const [created] = await db.insert(movies).values(body).returning();
    if (!created) throw new AppError(500, "internal", "Could not create the movie.");
    return toMovieDto(created);
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, "slug_taken", "A movie with that slug already exists.");
    throw error;
  }
}

export async function updateMovie(db: Db, id: string, patch: Partial<Omit<AdminMovieBody, "slug">>): Promise<MovieDto> {
  const [updated] = await db.update(movies).set(patch).where(eq(movies.id, id)).returning();
  if (!updated) throw new AppError(404, "not_found", "That movie does not exist.");
  return toMovieDto(updated);
}

export async function listHalls(db: Db): Promise<AdminHallDto[]> {
  const rows = await db
    .select({
      id: halls.id,
      name: halls.name,
      theatreName: theatres.name,
      timezone: theatres.timezone,
      layoutId: hallLayouts.id,
      seatCount: hallLayouts.seatCount,
    })
    .from(halls)
    .innerJoin(theatres, eq(theatres.id, halls.theatreId))
    .innerJoin(hallLayouts, and(eq(hallLayouts.hallId, halls.id), eq(hallLayouts.active, true)))
    .orderBy(asc(theatres.name), asc(halls.name));
  const tiers = await db
    .selectDistinct({ layoutId: seats.hallLayoutId, tierId: seats.tierId })
    .from(seats)
    .where(
      inArray(
        seats.hallLayoutId,
        rows.map((row) => row.layoutId),
      ),
    );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    theatreName: row.theatreName,
    timezone: row.timezone,
    seatCount: row.seatCount,
    tierIds: tiers
      .filter((tier) => tier.layoutId === row.layoutId)
      .map((tier) => tier.tierId)
      .sort(),
  }));
}

export async function listShowtimes(db: Db): Promise<AdminShowtimeDto[]> {
  const now = await dbNow(db);
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const count = (status: string) => sql<number>`count(*) filter (where ${showtimeSeats.status} = ${status})::int`;
  const rows = await db
    .select({
      showtime: showtimes,
      movieTitle: movies.title,
      hallName: halls.name,
      seatCount: sql<number>`count(${showtimeSeats.seatId})::int`,
      seatsBooked: count("booked"),
      seatsBlocked: count("blocked"),
      // A hold that ran out counts as free even before the sweeper tidies it.
      seatsHeld: sql<number>`count(*) filter (where ${showtimeSeats.status} = 'held' and ${showtimeSeats.holdExpiresAt} > ${now})::int`,
    })
    .from(showtimes)
    .innerJoin(movies, eq(movies.id, showtimes.movieId))
    .innerJoin(halls, eq(halls.id, showtimes.hallId))
    .leftJoin(showtimeSeats, eq(showtimeSeats.showtimeId, showtimes.id))
    .where(gt(showtimes.startsAt, since))
    .groupBy(showtimes.id, movies.title, halls.name)
    .orderBy(asc(showtimes.startsAt))
    .limit(300);
  return rows.map((row) => ({
    id: row.showtime.id,
    movieId: row.showtime.movieId,
    movieTitle: row.movieTitle,
    hallId: row.showtime.hallId,
    hallName: row.hallName,
    startsAt: row.showtime.startsAt.toISOString(),
    endsAt: row.showtime.endsAt.toISOString(),
    status: row.showtime.status,
    seatCount: row.seatCount,
    seatsBooked: row.seatsBooked,
    seatsBlocked: row.seatsBlocked,
    seatsHeld: row.seatsHeld,
  }));
}

export async function createShowtime(db: Db, body: AdminShowtimeCreateBody): Promise<AdminShowtimeDto> {
  const startsAt = new Date(body.startsAt);
  const id = await db.transaction(async (tx) => {
    const now = await dbNow(tx);
    if (startsAt.getTime() <= now.getTime()) throw new AppError(422, "in_the_past", "A showtime must start in the future.");

    const [movie] = await tx.select().from(movies).where(eq(movies.id, body.movieId)).limit(1);
    if (!movie) throw new AppError(404, "not_found", "That movie does not exist.");
    const [layout] = await tx
      .select()
      .from(hallLayouts)
      .where(and(eq(hallLayouts.hallId, body.hallId), eq(hallLayouts.active, true)))
      .orderBy(desc(hallLayouts.version))
      .limit(1);
    if (!layout) throw new AppError(404, "not_found", "That hall does not exist or has no layout.");

    const seatRows = await tx
      .select({ id: seats.id, tierId: seats.tierId, blocked: seats.blocked })
      .from(seats)
      .where(eq(seats.hallLayoutId, layout.id));
    const tierIds = [...new Set(seatRows.map((seat) => seat.tierId))].sort();
    const given = Object.keys(body.prices).sort();
    if (tierIds.length !== given.length || tierIds.some((tier, index) => tier !== given[index])) {
      throw new AppError(422, "bad_prices", `Prices are needed for exactly these tiers: ${tierIds.join(", ")}.`, { tierIds });
    }

    // Two admins scheduling the same hall at once must not both pass the overlap check.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hall:${body.hallId}`}))`);
    const endsAt = new Date(startsAt.getTime() + (movie.runtimeMinutes + CLEANING_BUFFER_MINUTES) * 60_000);
    const [clash] = await tx
      .select({ id: showtimes.id })
      .from(showtimes)
      .where(
        and(
          eq(showtimes.hallId, body.hallId),
          eq(showtimes.status, "scheduled"),
          lt(showtimes.startsAt, endsAt),
          gt(showtimes.endsAt, startsAt),
        ),
      )
      .limit(1);
    if (clash) throw new AppError(409, "hall_busy", "The hall is already booked for part of that time.");

    const [created] = await tx
      .insert(showtimes)
      .values({ movieId: movie.id, hallId: body.hallId, hallLayoutId: layout.id, startsAt, endsAt })
      .returning({ id: showtimes.id });
    if (!created) throw new AppError(500, "internal", "Could not create the showtime.");

    await tx.insert(showtimePrices).values(
      tierIds.map((tierId) => ({ showtimeId: created.id, tierId, priceCents: body.prices[tierId] as number })),
    );
    for (let offset = 0; offset < seatRows.length; offset += 2000) {
      await tx.insert(showtimeSeats).values(
        seatRows.slice(offset, offset + 2000).map((seat) => ({
          showtimeId: created.id,
          seatId: seat.id,
          status: seat.blocked ? ("blocked" as const) : ("available" as const),
        })),
      );
    }
    return created.id;
  });
  const created = (await listShowtimes(db)).find((showtime) => showtime.id === id);
  if (!created) throw new AppError(500, "internal", "Could not read back the showtime.");
  return created;
}

export interface SeatChangeOutcome {
  changes: SeatChange[];
}

/** Takes unsold seats out of sale (or puts them back). Seats someone holds or has booked are never touched. */
export async function setSeatsBlocked(db: Db, showtimeId: string, seatKeys: string[], blocked: boolean): Promise<SeatChangeOutcome> {
  const wanted = [...new Set(seatKeys)];
  return db.transaction(async (tx) => {
    const now = await dbNow(tx);
    const [showtime] = await tx.select({ status: showtimes.status }).from(showtimes).where(eq(showtimes.id, showtimeId)).limit(1);
    if (!showtime) throw new AppError(404, "not_found", "That showtime does not exist.");
    if (showtime.status !== "scheduled") throw new AppError(409, "showtime_cancelled", "This showtime was cancelled.");

    const rows = await tx
      .select({
        seatId: showtimeSeats.seatId,
        key: seats.seatKey,
        layoutBlocked: seats.blocked,
        status: showtimeSeats.status,
        holdExpiresAt: showtimeSeats.holdExpiresAt,
      })
      .from(showtimeSeats)
      .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
      .where(and(eq(showtimeSeats.showtimeId, showtimeId), inArray(seats.seatKey, wanted)))
      .orderBy(asc(showtimeSeats.seatId))
      .for("update", { of: showtimeSeats });

    const known = new Set(rows.map((row) => row.key));
    const unknown = wanted.filter((key) => !known.has(key));
    if (unknown.length > 0) throw new AppError(400, "unknown_seat", `Unknown seat: ${unknown.join(", ")}.`, { unknown });

    const conflicts: { key: string; status: string }[] = [];
    const targets: typeof rows = [];
    for (const row of rows) {
      const lapsed = row.status === "held" && row.holdExpiresAt !== null && row.holdExpiresAt.getTime() <= now.getTime();
      const effective = lapsed ? "available" : row.status;
      if (blocked) {
        if (effective === "blocked") continue;
        if (effective !== "available") conflicts.push({ key: row.key, status: effective });
        else targets.push(row);
      } else {
        if (effective === "available") continue;
        if (effective !== "blocked" || row.layoutBlocked) conflicts.push({ key: row.key, status: row.layoutBlocked ? "blocked-by-layout" : effective });
        else targets.push(row);
      }
    }
    if (conflicts.length > 0) {
      throw new AppError(409, "seats_unavailable", blocked ? "Some seats are held or sold and cannot be blocked." : "Some seats cannot be unblocked.", { conflicts });
    }
    if (targets.length > 0) {
      await tx
        .update(showtimeSeats)
        .set({ status: blocked ? "blocked" : "available", holdUserId: null, holdExpiresAt: null, bookingId: null, updatedAt: now })
        .where(
          and(
            eq(showtimeSeats.showtimeId, showtimeId),
            inArray(
              showtimeSeats.seatId,
              targets.map((row) => row.seatId),
            ),
          ),
        );
    }
    // Rows are locked in seat-id order to avoid deadlocks, but the report follows the order the admin asked in.
    const requested = new Map(wanted.map((key, index) => [key, index]));
    targets.sort((x, y) => (requested.get(x.key) ?? 0) - (requested.get(y.key) ?? 0));
    return { changes: targets.map((row) => ({ key: row.key, status: blocked ? ("blocked" as const) : ("available" as const) })) };
  });
}

/** Cancels a showtime that has no sold seats. Refunding sold seats is a payments matter this build does not have. */
export async function cancelShowtime(db: Db, showtimeId: string): Promise<SeatChangeOutcome> {
  return db.transaction(async (tx) => {
    const now = await dbNow(tx);
    const [showtime] = await tx.select().from(showtimes).where(eq(showtimes.id, showtimeId)).for("update").limit(1);
    if (!showtime) throw new AppError(404, "not_found", "That showtime does not exist.");
    if (showtime.status === "cancelled") throw new AppError(409, "already_cancelled", "This showtime is already cancelled.");

    const sold = await tx
      .select({ id: bookingSeats.id })
      .from(bookingSeats)
      .where(and(eq(bookingSeats.showtimeId, showtimeId), sql`${bookingSeats.releasedAt} IS NULL`))
      .limit(1);
    if (sold.length > 0) {
      throw new AppError(409, "has_bookings", "This showtime has confirmed bookings. Cancel or refund those first.");
    }

    await tx.update(showtimes).set({ status: "cancelled" }).where(eq(showtimes.id, showtimeId));
    const released = await tx
      .update(showtimeSeats)
      .set({ status: "available", holdUserId: null, holdExpiresAt: null, updatedAt: now })
      .where(and(eq(showtimeSeats.showtimeId, showtimeId), eq(showtimeSeats.status, "held")))
      .returning({ seatId: showtimeSeats.seatId });
    if (released.length === 0) return { changes: [] };
    const keys = await tx
      .select({ key: seats.seatKey })
      .from(seats)
      .where(
        inArray(
          seats.id,
          released.map((row) => row.seatId),
        ),
      );
    return { changes: keys.map((row) => ({ key: row.key, status: "available" as const })) };
  });
}
