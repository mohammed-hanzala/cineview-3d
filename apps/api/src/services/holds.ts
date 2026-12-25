import {
  CHECKOUT_EXTENSION_SECONDS,
  HOLD_TTL_SECONDS,
  MAX_SEATS_PER_BOOKING,
  SALES_CLOSE_MINUTES_BEFORE_START,
  type HoldDto,
  type SeatChange,
} from "@cineview/shared";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { seats, showtimeSeats, showtimes } from "../db/schema";
import { AppError } from "../lib/errors";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface HoldOutcome {
  hold: HoldDto | null;
  changes: SeatChange[];
}

/** Database time is the single clock for every hold decision, so API-host clock skew cannot matter. */
export async function dbNow(executor: Db | Tx): Promise<Date> {
  const result = await executor.execute<{ now: Date }>(sql`SELECT clock_timestamp() AS now`);
  const value = result.rows[0]?.now;
  return value instanceof Date ? value : new Date(String(value));
}

export async function assertSalesOpen(executor: Db | Tx, showtimeId: string): Promise<void> {
  const [showtime] = await executor
    .select({ startsAt: showtimes.startsAt, status: showtimes.status })
    .from(showtimes)
    .where(eq(showtimes.id, showtimeId))
    .limit(1);
  if (!showtime) throw new AppError(404, "not_found", "That showtime does not exist.");
  if (showtime.status !== "scheduled") throw new AppError(409, "showtime_cancelled", "This showtime was cancelled.");
  const now = await dbNow(executor);
  const closesAt = showtime.startsAt.getTime() - SALES_CLOSE_MINUTES_BEFORE_START * 60_000;
  if (now.getTime() >= closesAt) {
    throw new AppError(409, "sales_closed", "Sales for this showtime have closed.");
  }
}

function toHoldDto(showtimeId: string, seatKeys: string[], expiresAt: Date, now: Date): HoldDto {
  return {
    showtimeId,
    seatKeys: [...seatKeys].sort(),
    expiresAt: expiresAt.toISOString(),
    serverTime: now.toISOString(),
  };
}

/** The caller's live (unexpired) holds for a showtime, locked for the rest of the transaction. */
async function lockMyHolds(tx: Tx, userId: string, showtimeId: string, now: Date) {
  return tx
    .select({
      seatId: showtimeSeats.seatId,
      key: seats.seatKey,
      expiresAt: showtimeSeats.holdExpiresAt,
    })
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
}

export async function getMyHold(db: Db, userId: string, showtimeId: string): Promise<HoldDto | null> {
  const now = await dbNow(db);
  const rows = await db
    .select({ key: seats.seatKey, expiresAt: showtimeSeats.holdExpiresAt })
    .from(showtimeSeats)
    .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
    .where(
      and(
        eq(showtimeSeats.showtimeId, showtimeId),
        eq(showtimeSeats.status, "held"),
        eq(showtimeSeats.holdUserId, userId),
        sql`${showtimeSeats.holdExpiresAt} > ${now.toISOString()}::timestamptz`,
      ),
    );
  if (rows.length === 0) return null;
  const expiresAt = new Date(Math.min(...rows.map((row) => row.expiresAt!.getTime())));
  return toHoldDto(showtimeId, rows.map((row) => row.key), expiresAt, now);
}

/**
 * Makes the caller's hold for a showtime exactly `seatKeys`, all-or-nothing.
 * Rows are locked in seat-id order, so two overlapping requests queue instead of deadlocking,
 * and the loser sees the winner's committed state.
 */
export async function setHold(db: Db, userId: string, showtimeId: string, seatKeys: string[]): Promise<HoldOutcome> {
  const wanted = [...new Set(seatKeys)];
  if (wanted.length === 0) return releaseHold(db, userId, showtimeId);
  if (wanted.length > MAX_SEATS_PER_BOOKING) {
    throw new AppError(400, "too_many_seats", `You can hold at most ${MAX_SEATS_PER_BOOKING} seats at a time.`);
  }
  await assertSalesOpen(db, showtimeId);

  return db.transaction(async (tx) => {
    const now = await dbNow(tx);
    const rows = await tx
      .select({
        seatId: showtimeSeats.seatId,
        key: seats.seatKey,
        status: showtimeSeats.status,
        holdUserId: showtimeSeats.holdUserId,
        holdExpiresAt: showtimeSeats.holdExpiresAt,
        expiresAt: showtimeSeats.holdExpiresAt,
      })
      .from(showtimeSeats)
      .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
      .where(
        and(
          eq(showtimeSeats.showtimeId, showtimeId),
          or(
            inArray(seats.seatKey, wanted),
            and(eq(showtimeSeats.status, "held"), eq(showtimeSeats.holdUserId, userId)),
          ),
        ),
      )
      .orderBy(showtimeSeats.seatId)
      .for("update", { of: showtimeSeats });

    const byKey = new Map(rows.map((row) => [row.key, row]));
    const unknown = wanted.filter((key) => !byKey.has(key));
    if (unknown.length > 0) throw new AppError(400, "unknown_seat", "Some seats do not exist in this hall.", { unknown });

    const conflicts: string[] = [];
    for (const key of wanted) {
      const row = byKey.get(key)!;
      const liveHold = row.status === "held" && row.holdExpiresAt !== null && row.holdExpiresAt > now;
      const mine = row.holdUserId === userId;
      if (row.status === "booked" || row.status === "blocked" || (liveHold && !mine)) conflicts.push(key);
    }
    if (conflicts.length > 0) {
      throw new AppError(409, "seats_unavailable", "Some of those seats were just taken.", { conflicts });
    }

    const currentlyMine = rows.filter(
      (row) => row.status === "held" && row.holdUserId === userId && row.holdExpiresAt !== null && row.holdExpiresAt > now,
    );
    const mineKeys = new Set(currentlyMine.map((row) => row.key));
    const unchanged = currentlyMine.length === wanted.length && wanted.every((key) => mineKeys.has(key));
    if (unchanged) {
      const expiresAt = new Date(Math.min(...currentlyMine.map((row) => row.holdExpiresAt!.getTime())));
      return { hold: toHoldDto(showtimeId, wanted, expiresAt, now), changes: [] };
    }

    const changes: SeatChange[] = [];
    const wantedSet = new Set(wanted);
    const releaseIds = rows
      .filter((row) => row.status === "held" && row.holdUserId === userId && !wantedSet.has(row.key))
      .map((row) => row.seatId);
    if (releaseIds.length > 0) {
      await tx
        .update(showtimeSeats)
        .set({ status: "available", holdUserId: null, holdExpiresAt: null, updatedAt: now })
        .where(and(eq(showtimeSeats.showtimeId, showtimeId), inArray(showtimeSeats.seatId, releaseIds)));
      for (const row of rows) {
        if (releaseIds.includes(row.seatId)) changes.push({ key: row.key, status: "available" });
      }
    }

    const expiresAt = new Date(now.getTime() + HOLD_TTL_SECONDS * 1000);
    const claimIds = wanted.map((key) => byKey.get(key)!.seatId);
    await tx
      .update(showtimeSeats)
      .set({ status: "held", holdUserId: userId, holdExpiresAt: expiresAt, bookingId: null, updatedAt: now })
      .where(and(eq(showtimeSeats.showtimeId, showtimeId), inArray(showtimeSeats.seatId, claimIds)));
    for (const key of wanted) changes.push({ key, status: "held" });

    return { hold: toHoldDto(showtimeId, wanted, expiresAt, now), changes };
  });
}

export async function releaseHold(db: Db, userId: string, showtimeId: string): Promise<HoldOutcome> {
  return db.transaction(async (tx) => {
    const now = await dbNow(tx);
    const rows = await tx
      .select({ seatId: showtimeSeats.seatId, key: seats.seatKey })
      .from(showtimeSeats)
      .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
      .where(
        and(
          eq(showtimeSeats.showtimeId, showtimeId),
          eq(showtimeSeats.status, "held"),
          eq(showtimeSeats.holdUserId, userId),
        ),
      )
      .orderBy(showtimeSeats.seatId)
      .for("update", { of: showtimeSeats });
    if (rows.length > 0) {
      await tx
        .update(showtimeSeats)
        .set({ status: "available", holdUserId: null, holdExpiresAt: null, updatedAt: now })
        .where(
          and(
            eq(showtimeSeats.showtimeId, showtimeId),
            inArray(
              showtimeSeats.seatId,
              rows.map((row) => row.seatId),
            ),
          ),
        );
    }
    return { hold: null, changes: rows.map((row) => ({ key: row.key, status: "available" as const })) };
  });
}

/** Entering checkout guarantees at least CHECKOUT_EXTENSION_SECONDS to pay, without ever shortening a hold. */
export async function extendForCheckout(db: Db, userId: string, showtimeId: string): Promise<HoldDto> {
  await assertSalesOpen(db, showtimeId);
  return db.transaction(async (tx) => {
    const now = await dbNow(tx);
    const rows = await lockMyHolds(tx, userId, showtimeId, now);
    if (rows.length === 0) throw new AppError(409, "no_active_hold", "You are not holding any seats for this showtime.");
    const floor = now.getTime() + CHECKOUT_EXTENSION_SECONDS * 1000;
    const current = Math.min(...rows.map((row) => row.expiresAt!.getTime()));
    const expiresAt = new Date(Math.max(current, floor));
    if (expiresAt.getTime() !== current) {
      await tx
        .update(showtimeSeats)
        .set({ holdExpiresAt: expiresAt, updatedAt: now })
        .where(
          and(
            eq(showtimeSeats.showtimeId, showtimeId),
            inArray(
              showtimeSeats.seatId,
              rows.map((row) => row.seatId),
            ),
          ),
        );
    }
    return toHoldDto(showtimeId, rows.map((row) => row.key), expiresAt, now);
  });
}

export interface ExpiredHold {
  showtimeId: string;
  userId: string | null;
  seatKey: string;
}

/** Frees every hold past its deadline. SKIP LOCKED leaves rows that a live request is working on. */
export async function sweepExpiredHolds(db: Db): Promise<ExpiredHold[]> {
  const result = await db.execute<{ showtime_id: string; hold_user_id: string | null; seat_key: string }>(sql`
    WITH expired AS (
      SELECT ss.showtime_id, ss.seat_id, ss.hold_user_id
      FROM showtime_seats ss
      WHERE ss.status = 'held' AND ss.hold_expires_at <= clock_timestamp()
      ORDER BY ss.seat_id
      FOR UPDATE SKIP LOCKED
    ), released AS (
      UPDATE showtime_seats ss
      SET status = 'available', hold_user_id = NULL, hold_expires_at = NULL, updated_at = clock_timestamp()
      FROM expired e
      WHERE ss.showtime_id = e.showtime_id AND ss.seat_id = e.seat_id
      RETURNING ss.showtime_id, ss.seat_id
    )
    SELECT e.showtime_id, e.hold_user_id, s.seat_key
    FROM expired e
    JOIN released r ON r.showtime_id = e.showtime_id AND r.seat_id = e.seat_id
    JOIN seats s ON s.id = e.seat_id
  `);
  return result.rows.map((row) => ({ showtimeId: row.showtime_id, userId: row.hold_user_id, seatKey: row.seat_key }));
}
