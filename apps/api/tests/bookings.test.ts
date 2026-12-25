import type { BookingDto, MyHoldResponse, SeatStateResponse } from "@cineview/shared";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookingSeats, bookings, showtimePrices, showtimeSeats, showtimes } from "../src/db/schema";
import {
  createTestContext,
  expireHolds,
  freeSeatKeys,
  holdRequest,
  pickShowtime,
  registerUser,
  seatRow,
  type RecordingRealtime,
  type TestContext,
  type TestUser,
} from "./helpers";

let ctx: TestContext;
let rt: RecordingRealtime;

beforeAll(async () => {
  ctx = await createTestContext();
  rt = ctx.realtime as RecordingRealtime;
});

afterAll(async () => {
  await ctx.close();
});

function checkout(showtimeId: string, user: TestUser, paymentMethod = "demo", idempotencyKey?: string) {
  return ctx.app.inject({
    method: "POST",
    url: `/showtimes/${showtimeId}/bookings`,
    headers: { ...user.auth, ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
    payload: { paymentMethod },
  });
}

async function heldBy(user: TestUser, showtimeId: string, offset: number, count = 2) {
  const keys = await freeSeatKeys(ctx, showtimeId, count, offset);
  const response = await holdRequest(ctx, showtimeId, user, keys);
  expect(response.statusCode).toBe(200);
  return keys;
}

describe("checkout", () => {
  it("turns a hold into a confirmed booking priced from the showtime's tiers", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    const keys = await heldBy(user, showtimeId, 0, 3);
    rt.published.length = 0;

    const response = await checkout(showtimeId, user);
    expect(response.statusCode).toBe(201);
    const booking = response.json<BookingDto>();
    expect(booking.status).toBe("confirmed");
    expect(booking.seats.map((seat) => seat.seatKey).sort()).toEqual([...keys].sort());

    const prices = await ctx.handle.db
      .select({ tierId: showtimePrices.tierId, cents: showtimePrices.priceCents })
      .from(showtimePrices)
      .where(eq(showtimePrices.showtimeId, showtimeId));
    const byTier = new Map(prices.map((row) => [row.tierId, row.cents]));
    const expectedTotal = booking.seats.reduce((sum, seat) => sum + byTier.get(seat.tierId)!, 0);
    expect(booking.totalCents).toBe(expectedTotal);
    expect(booking.movie.title).toBeTruthy();
    expect(booking.canCancel).toBe(true);

    for (const key of keys) {
      const row = await seatRow(ctx, showtimeId, key);
      expect(row.status).toBe("booked");
      expect(row.bookingId).toBe(booking.id);
      expect(row.holdUserId).toBeNull();
      expect(row.holdExpiresAt).toBeNull();
    }
    expect(rt.published[0]!.changes).toEqual(expect.arrayContaining(keys.map((key) => ({ key, status: "booked" }))));
    const hold = (await ctx.app.inject({ method: "GET", url: `/showtimes/${showtimeId}/holds/mine`, headers: user.auth })).json<MyHoldResponse>();
    expect(hold.hold).toBeNull();
  });

  it("refuses without a live hold, including after the hold lapsed", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    const none = await checkout(showtimeId, user);
    expect(none.statusCode).toBe(409);
    expect(none.json()).toMatchObject({ error: "hold_expired" });

    await heldBy(user, showtimeId, 20, 1);
    await expireHolds(ctx, showtimeId, user.id);
    expect((await checkout(showtimeId, user)).json()).toMatchObject({ error: "hold_expired" });
  });

  it("cannot be used to book seats someone else is holding", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const owner = await registerUser(ctx.app);
    const thief = await registerUser(ctx.app);
    const [key] = await heldBy(owner, showtimeId, 30, 1);
    expect((await checkout(showtimeId, thief)).statusCode).toBe(409);
    expect((await seatRow(ctx, showtimeId, key!)).holdUserId).toBe(owner.id);
  });

  it("keeps the hold when payment is declined so the guest can retry", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    const [key] = await heldBy(user, showtimeId, 40, 1);
    const declined = await checkout(showtimeId, user, "demo-decline");
    expect(declined.statusCode).toBe(402);
    expect(declined.json()).toMatchObject({ error: "payment_declined" });
    expect((await seatRow(ctx, showtimeId, key!)).status).toBe("held");
    const [{ n }] = await ctx.handle.db.select({ n: count() }).from(bookings).where(eq(bookings.userId, user.id));
    expect(n).toBe(0);
    expect((await checkout(showtimeId, user)).statusCode).toBe(201);
  });

  it("is idempotent for a repeated Idempotency-Key and rejects reuse across showtimes", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    await heldBy(user, showtimeId, 50, 2);
    const first = await checkout(showtimeId, user, "demo", "retry-key-0001");
    const again = await checkout(showtimeId, user, "demo", "retry-key-0001");
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(again.json<BookingDto>().id).toBe(first.json<BookingDto>().id);
    const [{ n }] = await ctx.handle.db.select({ n: count() }).from(bookings).where(eq(bookings.userId, user.id));
    expect(n).toBe(1);

    const otherShowtime = await pickShowtime(ctx, 2);
    const conflict = await checkout(otherShowtime, user, "demo", "retry-key-0001");
    expect(conflict.statusCode).toBe(422);
  });

  it("books once when the same guest checks out twice at the same moment", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    await heldBy(user, showtimeId, 60, 2);
    const results = await Promise.all([checkout(showtimeId, user), checkout(showtimeId, user), checkout(showtimeId, user)]);
    expect(results.filter((response) => response.statusCode === 201)).toHaveLength(1);
    expect(results.filter((response) => response.statusCode === 409)).toHaveLength(2);
    const [{ n }] = await ctx.handle.db.select({ n: count() }).from(bookings).where(eq(bookings.userId, user.id));
    expect(n).toBe(1);
  });

  it("rejects an unknown payment method and a malformed idempotency key", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    expect((await checkout(showtimeId, user, "bitcoin")).statusCode).toBe(400);
    expect((await checkout(showtimeId, user, "demo", "short")).statusCode).toBe(400);
  });

  it("closes sales for held seats once the show is about to start", async () => {
    const showtimeId = await pickShowtime(ctx, 4);
    const user = await registerUser(ctx.app);
    await heldBy(user, showtimeId, 70, 1);
    await ctx.handle.db
      .update(showtimes)
      .set({ startsAt: sql`now() + interval '5 minutes'`, endsAt: sql`now() + interval '2 hours'` })
      .where(eq(showtimes.id, showtimeId));
    expect((await checkout(showtimeId, user)).json()).toMatchObject({ error: "sales_closed" });
  });
});

describe("my bookings", () => {
  it("lists only the caller's bookings and hides others' with a 404", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const alice = await registerUser(ctx.app);
    const bob = await registerUser(ctx.app);
    await heldBy(alice, showtimeId, 80, 1);
    const booking = (await checkout(showtimeId, alice)).json<BookingDto>();

    const aliceList = (await ctx.app.inject({ method: "GET", url: "/bookings", headers: alice.auth })).json<BookingDto[]>();
    const bobList = (await ctx.app.inject({ method: "GET", url: "/bookings", headers: bob.auth })).json<BookingDto[]>();
    expect(aliceList.map((entry) => entry.id)).toEqual([booking.id]);
    expect(bobList).toEqual([]);
    expect((await ctx.app.inject({ method: "GET", url: `/bookings/${booking.id}`, headers: alice.auth })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: `/bookings/${booking.id}`, headers: bob.auth })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: "/bookings" })).statusCode).toBe(401);
  });

  it("pages the list newest first and rejects out-of-range paging", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const carol = await registerUser(ctx.app);
    const made: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      await heldBy(carol, showtimeId, 100 + index * 4, 1);
      made.push((await checkout(showtimeId, carol)).json<BookingDto>().id);
    }
    const get = (query: string) => ctx.app.inject({ method: "GET", url: `/bookings${query}`, headers: carol.auth });

    const all = (await get("")).json<BookingDto[]>().map((entry) => entry.id);
    expect(all).toEqual([...made].reverse());
    expect((await get("?limit=2")).json<BookingDto[]>().map((entry) => entry.id)).toEqual(all.slice(0, 2));
    expect((await get("?limit=2&offset=2")).json<BookingDto[]>().map((entry) => entry.id)).toEqual(all.slice(2));
    expect((await get("?limit=0")).statusCode).toBe(400);
    expect((await get("?limit=101")).statusCode).toBe(400);
    expect((await get("?offset=-1")).statusCode).toBe(400);
  });
});

describe("cancellation", () => {
  it("frees the seats, broadcasts them, and cannot be repeated", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    const keys = await heldBy(user, showtimeId, 90, 2);
    const booking = (await checkout(showtimeId, user)).json<BookingDto>();
    rt.published.length = 0;

    const response = await ctx.app.inject({ method: "POST", url: `/bookings/${booking.id}/cancel`, headers: user.auth });
    expect(response.statusCode).toBe(200);
    expect(response.json<BookingDto>()).toMatchObject({ status: "cancelled", canCancel: false });
    for (const key of keys) expect((await seatRow(ctx, showtimeId, key)).status).toBe("available");
    expect(rt.published[0]!.changes).toEqual(expect.arrayContaining(keys.map((key) => ({ key, status: "available" }))));

    const [{ active }] = await ctx.handle.db
      .select({ active: count() })
      .from(bookingSeats)
      .where(and(eq(bookingSeats.bookingId, booking.id), isNull(bookingSeats.releasedAt)));
    expect(active).toBe(0);
    expect((await ctx.app.inject({ method: "POST", url: `/bookings/${booking.id}/cancel`, headers: user.auth })).statusCode).toBe(409);

    const another = await registerUser(ctx.app);
    expect((await holdRequest(ctx, showtimeId, another, keys)).statusCode).toBe(200);
  });

  it("cannot cancel someone else's booking or one starting within the hour", async () => {
    const showtimeId = await pickShowtime(ctx, 5);
    const owner = await registerUser(ctx.app);
    const stranger = await registerUser(ctx.app);
    await heldBy(owner, showtimeId, 100, 1);
    const booking = (await checkout(showtimeId, owner)).json<BookingDto>();
    expect((await ctx.app.inject({ method: "POST", url: `/bookings/${booking.id}/cancel`, headers: stranger.auth })).statusCode).toBe(404);

    await ctx.handle.db
      .update(showtimes)
      .set({ startsAt: sql`now() + interval '30 minutes'`, endsAt: sql`now() + interval '3 hours'` })
      .where(eq(showtimes.id, showtimeId));
    const late = await ctx.app.inject({ method: "POST", url: `/bookings/${booking.id}/cancel`, headers: owner.auth });
    expect(late.statusCode).toBe(409);
    expect(late.json()).toMatchObject({ error: "cancel_closed" });
  });
});

describe("overall consistency", () => {
  it("never leaves a showtime with booked seats that lack an active booking row", async () => {
    const result = await ctx.handle.db.execute(sql`
      SELECT ss.showtime_id, ss.seat_id FROM showtime_seats ss
      LEFT JOIN booking_seats bs ON bs.showtime_id = ss.showtime_id AND bs.seat_id = ss.seat_id AND bs.released_at IS NULL
      WHERE ss.status = 'booked' AND bs.id IS NULL
    `);
    expect(result.rows).toHaveLength(0);
    const orphans = await ctx.handle.db.execute(sql`
      SELECT bs.id FROM booking_seats bs
      LEFT JOIN showtime_seats ss ON ss.showtime_id = bs.showtime_id AND ss.seat_id = bs.seat_id AND ss.status = 'booked'
      WHERE bs.released_at IS NULL AND ss.seat_id IS NULL
    `);
    expect(orphans.rows).toHaveLength(0);
    const view = (await ctx.app.inject({ method: "GET", url: `/showtimes/${await pickShowtime(ctx, 1)}/seats` })).json<SeatStateResponse>();
    expect(view.counts.booked).toBeGreaterThan(0);
    void showtimeSeats;
  });
});
