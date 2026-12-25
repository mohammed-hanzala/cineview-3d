import { HOLD_TTL_SECONDS, type MyHoldResponse, type SeatStateResponse } from "@cineview/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seats, showtimeSeats, showtimes } from "../src/db/schema";
import { runSweep } from "../src/services/sweeper";
import {
  createTestContext,
  expireHolds,
  freeSeatKeys,
  holdRequest,
  pickShowtime,
  recordingRealtime,
  registerUser,
  seatRow,
  type RecordingRealtime,
  type TestContext,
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

describe("holding seats", () => {
  it("requires a signed-in user", async () => {
    const showtimeId = await pickShowtime(ctx);
    const response = await ctx.app.inject({ method: "PUT", url: `/showtimes/${showtimeId}/holds`, payload: { seatKeys: ["A1"] } });
    expect(response.statusCode).toBe(401);
  });

  it("holds seats for five minutes, announces them, and shows them as mine only to the holder", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [a, b] = await freeSeatKeys(ctx, showtimeId, 2, 10);
    const user = await registerUser(ctx.app);
    const other = await registerUser(ctx.app);
    rt.published.length = 0;

    const response = await holdRequest(ctx, showtimeId, user, [a!, b!]);
    expect(response.statusCode).toBe(200);
    const { hold } = response.json<MyHoldResponse>();
    expect(hold!.seatKeys).toEqual([a, b].sort());
    const ttl = (Date.parse(hold!.expiresAt) - Date.parse(hold!.serverTime)) / 1000;
    expect(ttl).toBeGreaterThan(HOLD_TTL_SECONDS - 2);
    expect(ttl).toBeLessThanOrEqual(HOLD_TTL_SECONDS);

    expect(rt.published).toHaveLength(1);
    expect(rt.published[0]!.changes).toEqual(expect.arrayContaining([{ key: a, status: "held" }, { key: b, status: "held" }]));

    const mineView = (await ctx.app.inject({ method: "GET", url: `/showtimes/${showtimeId}/seats`, headers: user.auth })).json<SeatStateResponse>();
    const otherView = (await ctx.app.inject({ method: "GET", url: `/showtimes/${showtimeId}/seats`, headers: other.auth })).json<SeatStateResponse>();
    const guestView = (await ctx.app.inject({ method: "GET", url: `/showtimes/${showtimeId}/seats` })).json<SeatStateResponse>();
    expect(mineView.mine.sort()).toEqual([a, b].sort());
    expect(otherView.mine).toEqual([]);
    expect(guestView.mine).toEqual([]);
    for (const view of [mineView, otherView, guestView]) expect(view.held).toEqual(expect.arrayContaining([a, b]));

    const mine = (await ctx.app.inject({ method: "GET", url: `/showtimes/${showtimeId}/holds/mine`, headers: user.auth })).json<MyHoldResponse>();
    expect(mine.hold!.seatKeys).toEqual([a, b].sort());
  });

  it("rejects the whole request when any seat is taken, holding nothing", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [taken, free] = await freeSeatKeys(ctx, showtimeId, 2, 20);
    const first = await registerUser(ctx.app);
    const second = await registerUser(ctx.app);
    expect((await holdRequest(ctx, showtimeId, first, [taken!])).statusCode).toBe(200);

    const response = await holdRequest(ctx, showtimeId, second, [free!, taken!]);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: "seats_unavailable", details: { conflicts: [taken] } });
    expect((await seatRow(ctx, showtimeId, free!)).status).toBe("available");
  });

  it("lets exactly one of many simultaneous requests win a seat", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [target] = await freeSeatKeys(ctx, showtimeId, 1, 30);
    const users = await Promise.all(Array.from({ length: 12 }, () => registerUser(ctx.app)));
    const responses = await Promise.all(users.map((user) => holdRequest(ctx, showtimeId, user, [target!])));
    const codes = responses.map((response) => response.statusCode);
    expect(codes.filter((code) => code === 200)).toHaveLength(1);
    expect(codes.filter((code) => code === 409)).toHaveLength(11);
    const winner = users[codes.indexOf(200)]!;
    const row = await seatRow(ctx, showtimeId, target!);
    expect(row.status).toBe("held");
    expect(row.holdUserId).toBe(winner.id);
  });

  it("resolves overlapping multi-seat requests without deadlock or partial holds", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [s1, s2, s3, s4] = await freeSeatKeys(ctx, showtimeId, 4, 40);
    const users = await Promise.all(Array.from({ length: 6 }, () => registerUser(ctx.app)));
    const sets = [[s1!, s2!], [s2!, s3!], [s3!, s4!], [s4!, s1!], [s2!, s1!], [s3!, s2!]];
    const responses = await Promise.all(users.map((user, index) => holdRequest(ctx, showtimeId, user, sets[index]!)));
    for (const response of responses) expect([200, 409]).toContain(response.statusCode);
    expect(responses.some((response) => response.statusCode === 200)).toBe(true);

    const owners = new Map<string, string | null>();
    for (const key of [s1!, s2!, s3!, s4!]) owners.set(key, (await seatRow(ctx, showtimeId, key)).holdUserId);
    responses.forEach((response, index) => {
      const user = users[index]!;
      const holds = sets[index]!.filter((key) => owners.get(key) === user.id);
      expect(holds).toHaveLength(response.statusCode === 200 ? 2 : 0);
    });
  });

  it("replaces the hold with a new set, releasing dropped seats and keeping the timer when nothing changes", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [a, b, c] = await freeSeatKeys(ctx, showtimeId, 3, 50);
    const user = await registerUser(ctx.app);
    const first = (await holdRequest(ctx, showtimeId, user, [a!, b!])).json<MyHoldResponse>().hold!;

    rt.published.length = 0;
    const same = (await holdRequest(ctx, showtimeId, user, [b!, a!])).json<MyHoldResponse>().hold!;
    expect(same.expiresAt).toBe(first.expiresAt);
    expect(rt.published).toHaveLength(0);

    const next = (await holdRequest(ctx, showtimeId, user, [b!, c!])).json<MyHoldResponse>().hold!;
    expect(next.seatKeys).toEqual([b, c].sort());
    expect((await seatRow(ctx, showtimeId, a!)).status).toBe("available");
    expect(rt.published[0]!.changes).toEqual(
      expect.arrayContaining([{ key: a, status: "available" }, { key: c, status: "held" }]),
    );
  });

  it("validates the request", async () => {
    const showtimeId = await pickShowtime(ctx);
    const user = await registerUser(ctx.app);
    const nine = await freeSeatKeys(ctx, showtimeId, 9, 60);
    expect((await holdRequest(ctx, showtimeId, user, nine)).json()).toMatchObject({ error: "too_many_seats" });
    expect((await holdRequest(ctx, showtimeId, user, ["ZZ99"])).json()).toMatchObject({ error: "unknown_seat" });
    const [blockedKey] = await freeSeatKeys(ctx, showtimeId, 1, 65);
    await ctx.handle.db
      .update(showtimeSeats)
      .set({ status: "blocked" })
      .where(
        and(
          eq(showtimeSeats.showtimeId, showtimeId),
          eq(showtimeSeats.seatId, sql`(SELECT s.id FROM seats s JOIN showtimes st ON st.hall_layout_id = s.hall_layout_id WHERE st.id = ${showtimeId} AND s.seat_key = ${blockedKey})`),
        ),
      );
    expect((await holdRequest(ctx, showtimeId, user, [blockedKey!])).statusCode).toBe(409);
    const missing = await holdRequest(ctx, "00000000-0000-4000-8000-000000000000", user, ["A1"]);
    expect(missing.statusCode).toBe(404);
  });

  it("closes sales shortly before the show starts", async () => {
    const showtimeId = await pickShowtime(ctx, 3);
    const [seat] = await freeSeatKeys(ctx, showtimeId, 1, 70);
    await ctx.handle.db
      .update(showtimes)
      .set({ startsAt: sql`now() + interval '10 minutes'`, endsAt: sql`now() + interval '3 hours'` })
      .where(eq(showtimes.id, showtimeId));
    const user = await registerUser(ctx.app);
    const response = await holdRequest(ctx, showtimeId, user, [seat!]);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: "sales_closed" });
  });

  it("releases a hold on request", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [a] = await freeSeatKeys(ctx, showtimeId, 1, 80);
    const user = await registerUser(ctx.app);
    await holdRequest(ctx, showtimeId, user, [a!]);
    rt.published.length = 0;
    const response = await ctx.app.inject({ method: "DELETE", url: `/showtimes/${showtimeId}/holds`, headers: user.auth });
    expect(response.json<MyHoldResponse>().hold).toBeNull();
    expect((await seatRow(ctx, showtimeId, a!)).status).toBe("available");
    expect(rt.published[0]!.changes).toEqual([{ key: a, status: "available" }]);
  });
});

describe("expiry", () => {
  it("lets another guest take a seat whose hold has lapsed, even before the sweeper runs", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [a] = await freeSeatKeys(ctx, showtimeId, 1, 90);
    const first = await registerUser(ctx.app);
    const second = await registerUser(ctx.app);
    await holdRequest(ctx, showtimeId, first, [a!]);
    await expireHolds(ctx, showtimeId, first.id);

    expect((await holdRequest(ctx, showtimeId, second, [a!])).statusCode).toBe(200);
    expect((await seatRow(ctx, showtimeId, a!)).holdUserId).toBe(second.id);
    const firstHold = (await ctx.app.inject({ method: "GET", url: `/showtimes/${showtimeId}/holds/mine`, headers: first.auth })).json<MyHoldResponse>();
    expect(firstHold.hold).toBeNull();
  });

  it("sweeps lapsed holds, broadcasts the release and tells the former holder", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [a, b] = await freeSeatKeys(ctx, showtimeId, 2, 100);
    const user = await registerUser(ctx.app);
    const bystander = await registerUser(ctx.app);
    const [c] = await freeSeatKeys(ctx, showtimeId, 1, 110);
    await holdRequest(ctx, showtimeId, user, [a!, b!]);
    await holdRequest(ctx, showtimeId, bystander, [c!]);
    await expireHolds(ctx, showtimeId, user.id);
    rt.published.length = 0;
    rt.expired.length = 0;

    const summary = await runSweep(ctx.handle.db, rt);
    expect(summary.released).toBeGreaterThanOrEqual(2);
    expect((await seatRow(ctx, showtimeId, a!)).status).toBe("available");
    expect((await seatRow(ctx, showtimeId, b!)).status).toBe("available");
    expect((await seatRow(ctx, showtimeId, c!)).status).toBe("held");

    const delta = rt.published.find((entry) => entry.showtimeId === showtimeId)!;
    expect(delta.changes).toEqual(expect.arrayContaining([{ key: a, status: "available" }, { key: b, status: "available" }]));
    expect(delta.changes.find((change) => change.key === c)).toBeUndefined();
    const notice = rt.expired.find((entry) => entry.userId === user.id)!;
    expect(notice.event.seatKeys.sort()).toEqual([a, b].sort());
    expect(rt.expired.find((entry) => entry.userId === bystander.id)).toBeUndefined();

    expect((await runSweep(ctx.handle.db, rt)).released).toBe(0);
  });
});

describe("checkout extension", () => {
  it("guarantees at least 90 seconds to pay and never shortens a longer hold", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [a] = await freeSeatKeys(ctx, showtimeId, 1, 120);
    const user = await registerUser(ctx.app);
    await holdRequest(ctx, showtimeId, user, [a!]);

    const long = await ctx.app.inject({ method: "POST", url: `/showtimes/${showtimeId}/holds/checkout`, headers: user.auth });
    const longHold = long.json<MyHoldResponse>().hold!;
    expect((Date.parse(longHold.expiresAt) - Date.parse(longHold.serverTime)) / 1000).toBeGreaterThan(HOLD_TTL_SECONDS - 3);

    await ctx.handle.db
      .update(showtimeSeats)
      .set({ holdExpiresAt: sql`now() + interval '10 seconds'` })
      .where(and(eq(showtimeSeats.showtimeId, showtimeId), eq(showtimeSeats.holdUserId, user.id)));
    const short = (await ctx.app.inject({ method: "POST", url: `/showtimes/${showtimeId}/holds/checkout`, headers: user.auth })).json<MyHoldResponse>().hold!;
    const remaining = (Date.parse(short.expiresAt) - Date.parse(short.serverTime)) / 1000;
    expect(remaining).toBeGreaterThan(85);
    expect(remaining).toBeLessThan(95);
  });

  it("refuses when the caller holds nothing", async () => {
    const showtimeId = await pickShowtime(ctx);
    const user = await registerUser(ctx.app);
    const response = await ctx.app.inject({ method: "POST", url: `/showtimes/${showtimeId}/holds/checkout`, headers: user.auth });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: "no_active_hold" });
  });
});
