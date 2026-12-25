import { generateLayout, grandHall1, layoutFingerprint } from "@cineview/layout-engine";
import type {
  AuthResponse,
  MovieDetail,
  MovieListItem,
  SeatStateResponse,
  ShowtimeDetail,
  UserDto,
} from "@cineview/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { showtimeSeats } from "../src/db/schema";
import { DEMO_EMAIL, DEMO_PASSWORD } from "../src/db/seed";
import { createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
const expectedFingerprint = layoutFingerprint(generateLayout(grandHall1));

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.close();
});

async function firstShowtimeId(): Promise<string> {
  const list = await ctx.app.inject({ method: "GET", url: "/movies" });
  const movies = list.json<MovieListItem[]>();
  const slug = movies.find((movie) => movie.upcomingShowtimes > 0)!.slug;
  const detail = (await ctx.app.inject({ method: "GET", url: `/movies/${slug}` })).json<MovieDetail>();
  return detail.showtimes[0]!.id;
}

describe("health and fallbacks", () => {
  it("reports health", async () => {
    const response = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok", service: "cineview-api" });
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const response = await ctx.app.inject({ method: "GET", url: "/nope" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: "not_found" });
  });
});

describe("catalogue", () => {
  it("lists every movie with its next showtime", async () => {
    const response = await ctx.app.inject({ method: "GET", url: "/movies" });
    expect(response.statusCode).toBe(200);
    const movies = response.json<MovieListItem[]>();
    expect(movies).toHaveLength(6);
    for (const movie of movies) {
      expect(movie.upcomingShowtimes).toBeGreaterThan(0);
      expect(new Date(movie.nextStartsAt!).getTime()).toBeGreaterThan(Date.now());
    }
  });

  it("shows a movie's showtimes in time order with availability and prices", async () => {
    const response = await ctx.app.inject({ method: "GET", url: "/movies/starlight-meridian" });
    expect(response.statusCode).toBe(200);
    const body = response.json<MovieDetail>();
    expect(body.movie.title).toBe("Starlight Meridian");
    expect(body.showtimes.length).toBeGreaterThan(3);
    const times = body.showtimes.map((showtime) => Date.parse(showtime.startsAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    for (const showtime of body.showtimes) {
      expect(showtime.availableSeats).toBeGreaterThan(0);
      expect(showtime.availableSeats).toBeLessThan(showtime.totalSeats);
      expect(showtime.fromPriceCents).toBeGreaterThanOrEqual(1200);
    }
  });

  it("404s an unknown movie", async () => {
    const response = await ctx.app.inject({ method: "GET", url: "/movies/does-not-exist" });
    expect(response.statusCode).toBe(404);
  });

  it("describes a showtime with tier prices and the pinned layout", async () => {
    const id = await firstShowtimeId();
    const response = await ctx.app.inject({ method: "GET", url: `/showtimes/${id}` });
    expect(response.statusCode).toBe(200);
    const body = response.json<ShowtimeDetail>();
    expect(body.prices.map((price) => price.tierId).sort()).toEqual(["gold", "recliner", "silver"]);
    expect(body.layout.fingerprint).toBe(expectedFingerprint);
    expect(body.layout.seatCount).toBe(generateLayout(grandHall1).seats.length);
    expect(body.hall.name).toMatch(/^Grand Hall/);
  });

  it("applies the prime-time surcharge only to evening showtimes", async () => {
    const detail = (await ctx.app.inject({ method: "GET", url: "/movies/neon-harbor" })).json<MovieDetail>();
    const day = detail.showtimes.find((showtime) => new Date(showtime.startsAt).getUTCHours() < 18)!;
    const evening = detail.showtimes.find((showtime) => new Date(showtime.startsAt).getUTCHours() >= 18)!;
    expect(day.fromPriceCents).toBe(1200);
    expect(evening.fromPriceCents).toBe(1400);
  });

  it("rejects a malformed showtime id and 404s a missing one", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/showtimes/abc" })).statusCode).toBe(400);
    expect(
      (await ctx.app.inject({ method: "GET", url: "/showtimes/00000000-0000-4000-8000-000000000000" })).statusCode,
    ).toBe(404);
  });

  it("serves the pinned layout spec", async () => {
    const id = await firstShowtimeId();
    const response = await ctx.app.inject({ method: "GET", url: `/showtimes/${id}/layout` });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ spec: { id: string }; fingerprint: string }>();
    expect(body.spec.id).toBe("grand-hall-1");
    expect(body.fingerprint).toBe(expectedFingerprint);
  });
});

describe("seat state", () => {
  it("partitions every seat of the hall exactly once", async () => {
    const id = await firstShowtimeId();
    const response = await ctx.app.inject({ method: "GET", url: `/showtimes/${id}/seats` });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.json<SeatStateResponse>();
    const total = body.counts.available + body.counts.held + body.counts.booked + body.counts.blocked;
    expect(total).toBe(generateLayout(grandHall1).seats.length);
    expect(body.booked.length).toBe(body.counts.booked);
    expect(body.layoutFingerprint).toBe(expectedFingerprint);
    const all = [...body.held, ...body.booked, ...body.blocked];
    expect(new Set(all).size).toBe(all.length);
    const known = new Set(generateLayout(grandHall1).seats.map((seat) => seat.id));
    for (const key of all) expect(known.has(key)).toBe(true);
  });

  it("treats a hold past its deadline as available", async () => {
    const id = await firstShowtimeId();
    const before = (await ctx.app.inject({ method: "GET", url: `/showtimes/${id}/seats` })).json<SeatStateResponse>();
    expect(before.counts.held).toBeGreaterThan(0);
    await ctx.handle.db
      .update(showtimeSeats)
      .set({ holdExpiresAt: sql`now() - interval '1 minute'` })
      .where(and(eq(showtimeSeats.showtimeId, id), eq(showtimeSeats.status, "held")));
    const after = (await ctx.app.inject({ method: "GET", url: `/showtimes/${id}/seats` })).json<SeatStateResponse>();
    expect(after.counts.held).toBe(0);
    expect(after.counts.available).toBe(before.counts.available + before.counts.held);
    expect(after.booked).toEqual(before.booked);
  });
});

describe("auth", () => {
  const credentials = { email: "Ada@Example.com", name: "Ada", password: "analytical-engine" };

  it("registers, normalises the email and returns a usable token", async () => {
    const response = await ctx.app.inject({ method: "POST", url: "/auth/register", payload: credentials });
    expect(response.statusCode).toBe(201);
    const body = response.json<AuthResponse>();
    expect(body.user.email).toBe("ada@example.com");
    expect(body.user).not.toHaveProperty("passwordHash");

    const me = await ctx.app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json<UserDto>().name).toBe("Ada");
  });

  it("refuses a duplicate email regardless of case", async () => {
    const response = await ctx.app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { ...credentials, email: "ADA@example.com" },
    });
    expect(response.statusCode).toBe(409);
  });

  it("validates the registration body", async () => {
    const response = await ctx.app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { email: "not-an-email", name: "", password: "short" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ details: unknown[] }>().details.length).toBeGreaterThanOrEqual(3);
  });

  it("logs the seeded demo user in and rejects bad passwords without revealing which part was wrong", async () => {
    const ok = await ctx.app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
    });
    expect(ok.statusCode).toBe(200);
    const wrongPassword = await ctx.app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: DEMO_EMAIL, password: "wrong-password" },
    });
    const unknownUser = await ctx.app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "nobody@example.com", password: "wrong-password" },
    });
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownUser.json());
  });

  it("protects /auth/me", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me" })).statusCode).toBe(401);
    expect(
      (await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { authorization: "Bearer garbage" } })).statusCode,
    ).toBe(401);
  });
});
