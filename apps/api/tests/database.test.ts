import { and, count, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookingSeats, bookings, showtimeSeats, showtimes, users } from "../src/db/schema";
import { createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.close();
});

async function pgCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string }; code?: string }).cause ?? (error as { code?: string });
    return cause.code;
  }
  return undefined;
}

describe("seed data", () => {
  it("creates a catalogue with showtimes and per-showtime seat rows", async () => {
    const { db } = ctx.handle;
    expect(ctx.summary.movies).toBe(6);
    expect(ctx.summary.showtimes).toBeGreaterThan(20);
    expect(ctx.summary.seats).toBeGreaterThanOrEqual(240);

    const perShowtime = await db
      .select({ id: showtimeSeats.showtimeId, total: count() })
      .from(showtimeSeats)
      .groupBy(showtimeSeats.showtimeId);
    expect(perShowtime).toHaveLength(ctx.summary.showtimes);
    for (const row of perShowtime) expect(row.total).toBe(ctx.summary.seats);
  });

  it("keeps booked seats and active booking rows in agreement", async () => {
    const { db } = ctx.handle;
    const [booked] = await db.select({ n: count() }).from(showtimeSeats).where(eq(showtimeSeats.status, "booked"));
    const [active] = await db.select({ n: count() }).from(bookingSeats).where(isNull(bookingSeats.releasedAt));
    expect(booked?.n).toBe(ctx.summary.bookedSeats);
    expect(active?.n).toBe(ctx.summary.bookedSeats);
  });

  it("totals every booking from its seat prices", async () => {
    const { db } = ctx.handle;
    const mismatches = await db.execute(sql`
      SELECT b.id FROM bookings b
      JOIN (SELECT booking_id, SUM(price_cents) AS total FROM booking_seats GROUP BY booking_id) s ON s.booking_id = b.id
      WHERE b.total_cents <> s.total
    `);
    expect(mismatches.rows).toHaveLength(0);
  });

  it("only schedules showtimes in the future and never overlaps a hall", async () => {
    const { db } = ctx.handle;
    const past = await db.select({ n: count() }).from(showtimes).where(sql`${showtimes.startsAt} <= now()`);
    expect(past[0]?.n).toBe(0);
    const overlaps = await db.execute(sql`
      SELECT 1 FROM showtimes a JOIN showtimes b
        ON a.hall_id = b.hall_id AND a.id < b.id AND a.starts_at < b.ends_at AND b.starts_at < a.ends_at
    `);
    expect(overlaps.rows).toHaveLength(0);
  });
});

describe("integrity constraints", () => {
  it("refuses to book a seat twice for the same showtime", async () => {
    const { db } = ctx.handle;
    const [row] = await db
      .select()
      .from(bookingSeats)
      .where(isNull(bookingSeats.releasedAt))
      .limit(1);
    expect(row).toBeDefined();
    const code = await pgCode(
      db.insert(bookingSeats).values({
        bookingId: row!.bookingId,
        showtimeId: row!.showtimeId,
        seatId: row!.seatId,
        priceCents: row!.priceCents,
      }),
    );
    expect(code).toBe("23505");
  });

  it("lets a seat be booked again once the earlier booking released it", async () => {
    const { db } = ctx.handle;
    const [row] = await db.select().from(bookingSeats).where(isNull(bookingSeats.releasedAt)).limit(1);
    await db.update(bookingSeats).set({ releasedAt: new Date() }).where(eq(bookingSeats.id, row!.id));
    const inserted = await db
      .insert(bookingSeats)
      .values({ bookingId: row!.bookingId, showtimeId: row!.showtimeId, seatId: row!.seatId, priceCents: row!.priceCents })
      .returning({ id: bookingSeats.id });
    expect(inserted).toHaveLength(1);
  });

  it("requires an expiry on every hold", async () => {
    const { db } = ctx.handle;
    const [row] = await db.select().from(showtimeSeats).where(eq(showtimeSeats.status, "available")).limit(1);
    const code = await pgCode(
      db
        .update(showtimeSeats)
        .set({ status: "held" })
        .where(and(eq(showtimeSeats.showtimeId, row!.showtimeId), eq(showtimeSeats.seatId, row!.seatId))),
    );
    expect(code).toBe("23514");
  });

  it("requires a booking on every booked seat", async () => {
    const { db } = ctx.handle;
    const [row] = await db.select().from(showtimeSeats).where(eq(showtimeSeats.status, "available")).limit(1);
    const code = await pgCode(
      db
        .update(showtimeSeats)
        .set({ status: "booked" })
        .where(and(eq(showtimeSeats.showtimeId, row!.showtimeId), eq(showtimeSeats.seatId, row!.seatId))),
    );
    expect(code).toBe("23514");
  });

  it("rejects showtimes that end before they start", async () => {
    const { db } = ctx.handle;
    const [row] = await db.select().from(showtimes).limit(1);
    const { id: _id, ...copy } = row!;
    const code = await pgCode(
      db.insert(showtimes).values({ ...copy, startsAt: new Date("2030-01-01T12:00:00Z"), endsAt: new Date("2030-01-01T11:00:00Z") }),
    );
    expect(code).toBe("23514");
  });

  it("enforces unique emails", async () => {
    const { db } = ctx.handle;
    const code = await pgCode(db.insert(users).values({ email: "demo@cineview.test", name: "Dup", passwordHash: "x" }));
    expect(code).toBe("23505");
  });

  it("does not delete a booking's showtime out from under it", async () => {
    const { db } = ctx.handle;
    const [booking] = await db.select().from(bookings).limit(1);
    const code = await pgCode(db.delete(showtimes).where(eq(showtimes.id, booking!.showtimeId)));
    expect(code).toBe("23503");
  });
});
