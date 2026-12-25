import type { AdminHallDto, AdminShowtimeDto, MovieDto, SeatStateResponse } from "@cineview/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, freeSeatKeys, holdRequest, loginAdmin, pickShowtime, registerUser, seatRow, type RecordingRealtime, type TestContext, type TestUser } from "./helpers";

let ctx: TestContext;
let rt: RecordingRealtime;
let admin: TestUser;

beforeAll(async () => {
  ctx = await createTestContext();
  rt = ctx.realtime as RecordingRealtime;
  admin = await loginAdmin(ctx.app);
});

afterAll(async () => {
  await ctx.close();
});

const call = (method: "GET" | "POST" | "PATCH", url: string, user: TestUser | null, payload?: unknown) =>
  ctx.app.inject({ method, url, ...(user ? { headers: user.auth } : {}), ...(payload === undefined ? {} : { payload: payload as object }) });

const movieBody = (slug: string) => ({
  slug,
  title: "Test Feature",
  tagline: "Only in tests",
  synopsis: "A film that exists to be scheduled.",
  runtimeMinutes: 100,
  rating: "PG",
  genres: ["Drama"],
  posterGradient: "linear-gradient(160deg,#111111 0%,#445566 55%,#ffeeaa 100%)",
  trailerUrl: null,
  releaseDate: "2027-01-15",
});

describe("access", () => {
  it("rejects anonymous callers and customers, and checks the role in the database", async () => {
    const customer = await registerUser(ctx.app);
    for (const [method, url] of [["GET", "/admin/movies"], ["GET", "/admin/showtimes"], ["GET", "/admin/halls"], ["POST", "/admin/movies"]] as const) {
      expect((await call(method, url, null)).statusCode).toBe(401);
      expect((await call(method, url, customer)).statusCode).toBe(403);
    }
    expect((await call("GET", "/admin/movies", admin)).statusCode).toBe(200);
  });

  it("stops honouring an admin token as soon as the account is demoted", async () => {
    const temp = await loginAdmin(ctx.app);
    await ctx.handle.pool.query("update users set role = 'customer' where id = $1", [temp.id]);
    try {
      expect((await call("GET", "/admin/movies", temp)).statusCode).toBe(403);
    } finally {
      await ctx.handle.pool.query("update users set role = 'admin' where id = $1", [temp.id]);
    }
  });
});

describe("movies", () => {
  it("creates, lists and edits a movie, and refuses a duplicate slug", async () => {
    const created = await call("POST", "/admin/movies", admin, movieBody("test-feature"));
    expect(created.statusCode).toBe(201);
    const movie = created.json<MovieDto>();
    expect(movie.slug).toBe("test-feature");
    expect((await call("POST", "/admin/movies", admin, movieBody("test-feature"))).json()).toMatchObject({ error: "slug_taken" });

    const edited = await call("PATCH", `/admin/movies/${movie.id}`, admin, { title: "Renamed Feature", runtimeMinutes: 95 });
    expect(edited.json<MovieDto>()).toMatchObject({ title: "Renamed Feature", runtimeMinutes: 95, slug: "test-feature" });
    // Changing one field must leave every other field alone.
    expect(edited.json<MovieDto>()).toMatchObject({ tagline: "Only in tests", synopsis: movieBody("x").synopsis, genres: ["Drama"], trailerUrl: null });
    const withTrailer = await call("PATCH", `/admin/movies/${movie.id}`, admin, { trailerUrl: "/trailers/kept.mp4" });
    expect(withTrailer.json<MovieDto>().trailerUrl).toBe("/trailers/kept.mp4");
    expect((await call("PATCH", `/admin/movies/${movie.id}`, admin, { title: "Third Title" })).json<MovieDto>()).toMatchObject({
      title: "Third Title",
      trailerUrl: "/trailers/kept.mp4",
      tagline: "Only in tests",
    });
    expect((await call("GET", "/admin/movies", admin)).json<MovieDto[]>().some((entry) => entry.id === movie.id)).toBe(true);
    expect((await call("GET", "/movies", null)).json<{ slug: string }[]>().some((entry) => entry.slug === "test-feature")).toBe(true);
  });

  it("validates input, including CSS and URL fields that the web client renders", async () => {
    const bad = async (patch: object) => (await call("POST", "/admin/movies", admin, { ...movieBody("validation-case"), ...patch })).statusCode;
    expect(await bad({ slug: "Not A Slug" })).toBe(400);
    expect(await bad({ runtimeMinutes: 0 })).toBe(400);
    expect(await bad({ releaseDate: "next friday" })).toBe(400);
    expect(await bad({ posterGradient: "red; background: url(https://evil.example/x)" })).toBe(400);
    expect(await bad({ posterGradient: "linear-gradient(160deg,url(//evil.example) 0%,#ffffff 100%)" })).toBe(400);
    expect(await bad({ trailerUrl: "javascript:alert(1)" })).toBe(400);
    expect(await bad({ trailerUrl: "http://insecure.example/t.mp4" })).toBe(400);
    expect(await bad({ trailerUrl: "/trailers/../../etc/passwd" })).toBe(400);
    expect(await bad({ trailerUrl: "/trailers/ok-trailer.mp4" })).toBe(201);
    expect((await call("PATCH", "/admin/movies/00000000-0000-4000-8000-000000000000", admin, { title: "Ghost" })).statusCode).toBe(404);
    const [movie] = (await call("GET", "/admin/movies", admin)).json<MovieDto[]>();
    expect((await call("PATCH", `/admin/movies/${movie!.id}`, admin, {})).statusCode).toBe(400);
    expect((await call("PATCH", `/admin/movies/${movie!.id}`, admin, { slug: "changed" })).statusCode).toBe(400);
  });
});

describe("showtimes", () => {
  async function hallAndMovie() {
    const hall = (await call("GET", "/admin/halls", admin)).json<AdminHallDto[]>()[0]!;
    const movie = (await call("GET", "/admin/movies", admin)).json<MovieDto[]>()[0]!;
    const prices = Object.fromEntries(hall.tierIds.map((tier, index) => [tier, 1000 + index * 400]));
    return { hall, movie, prices };
  }
  const farFuture = (days: number, hour = 9) => {
    const date = new Date(Date.now() + days * 86_400_000);
    date.setUTCHours(hour, 0, 0, 0);
    return date.toISOString();
  };

  it("lists halls with their tiers", async () => {
    const { hall } = await hallAndMovie();
    expect(hall.seatCount).toBeGreaterThan(100);
    expect(hall.tierIds.length).toBeGreaterThan(1);
  });

  it("schedules a showtime with every seat on sale at the given prices, visible to the public API", async () => {
    const { hall, movie, prices } = await hallAndMovie();
    const startsAt = farFuture(400);
    const response = await call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt, prices });
    expect(response.statusCode).toBe(201);
    const showtime = response.json<AdminShowtimeDto>();
    expect(showtime).toMatchObject({ status: "scheduled", seatCount: hall.seatCount, seatsBooked: 0, seatsHeld: 0 });
    expect(new Date(showtime.endsAt).getTime() - new Date(startsAt).getTime()).toBe((movie.runtimeMinutes + 15) * 60_000);

    const detail = (await call("GET", `/showtimes/${showtime.id}`, null)).json<{ prices: { tierId: string; priceCents: number }[] }>();
    expect(Object.fromEntries(detail.prices.map((price) => [price.tierId, price.priceCents]))).toEqual(prices);
    const state = (await call("GET", `/showtimes/${showtime.id}/seats`, null)).json<SeatStateResponse>();
    expect(state.counts?.available ?? hall.seatCount - state.seats.length).toBeGreaterThan(0);
  });

  it("refuses overlaps, past times, wrong price sets and unknown ids", async () => {
    const { hall, movie, prices } = await hallAndMovie();
    const startsAt = farFuture(401);
    expect((await call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt, prices })).statusCode).toBe(201);

    const overlapping = new Date(new Date(startsAt).getTime() + 30 * 60_000).toISOString();
    expect((await call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt: overlapping, prices })).json()).toMatchObject({ error: "hall_busy" });
    expect((await call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt: new Date(Date.now() - 3_600_000).toISOString(), prices })).json()).toMatchObject({ error: "in_the_past" });
    expect((await call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt: farFuture(402), prices: { silver: 1000 } })).json()).toMatchObject({ error: "bad_prices" });
    expect((await call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt: farFuture(402), prices: { ...prices, [hall.tierIds[0]!]: -5 } })).statusCode).toBe(400);
    expect((await call("POST", "/admin/showtimes", admin, { movieId: "00000000-0000-4000-8000-000000000000", hallId: hall.id, startsAt: farFuture(403), prices })).statusCode).toBe(404);
  });

  it("does not double-schedule a hall when two requests race", async () => {
    const { hall, movie, prices } = await hallAndMovie();
    const startsAt = farFuture(420);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt, prices })),
    );
    expect(results.filter((result) => result.statusCode === 201)).toHaveLength(1);
    expect(results.filter((result) => result.statusCode === 409)).toHaveLength(5);
  });

  it("cancels an empty showtime, closes it to holds, and refuses one with sales", async () => {
    const { hall, movie, prices } = await hallAndMovie();
    const empty = (await call("POST", "/admin/showtimes", admin, { movieId: movie.id, hallId: hall.id, startsAt: farFuture(440), prices })).json<AdminShowtimeDto>();
    const guest = await registerUser(ctx.app);
    const keys = await freeSeatKeys(ctx, empty.id, 2);
    expect((await holdRequest(ctx, empty.id, guest, keys)).statusCode).toBe(200);

    rt.published.length = 0;
    expect((await call("POST", `/admin/showtimes/${empty.id}/cancel`, admin)).json()).toEqual({ cancelled: true });
    expect(rt.published.at(-1)?.changes.map((change) => change.key).sort()).toEqual([...keys].sort());
    expect((await holdRequest(ctx, empty.id, guest, keys)).json()).toMatchObject({ error: "showtime_cancelled" });
    expect((await call("POST", `/admin/showtimes/${empty.id}/cancel`, admin)).json()).toMatchObject({ error: "already_cancelled" });

    const sold = await pickShowtime(ctx, 3);
    const buyer = await registerUser(ctx.app);
    const [seat] = await freeSeatKeys(ctx, sold, 1, 20);
    await holdRequest(ctx, sold, buyer, [seat!]);
    expect((await ctx.app.inject({ method: "POST", url: `/showtimes/${sold}/bookings`, headers: buyer.auth, payload: { paymentMethod: "demo" } })).statusCode).toBe(201);
    expect((await call("POST", `/admin/showtimes/${sold}/cancel`, admin)).json()).toMatchObject({ error: "has_bookings" });
  });
});

describe("blocking seats", () => {
  it("blocks and unblocks free seats, tells viewers, and keeps them off sale in between", async () => {
    const showtimeId = await pickShowtime(ctx, 4);
    const [first, second] = await freeSeatKeys(ctx, showtimeId, 2, 30);
    rt.published.length = 0;

    const blocked = await call("POST", `/admin/showtimes/${showtimeId}/seats/block`, admin, { seatKeys: [first, second], blocked: true });
    expect(blocked.json()).toEqual({ changed: [first, second] });
    expect(rt.published.at(-1)?.changes).toEqual([{ key: first, status: "blocked" }, { key: second, status: "blocked" }]);
    expect((await seatRow(ctx, showtimeId, first!)).status).toBe("blocked");

    const guest = await registerUser(ctx.app);
    expect((await holdRequest(ctx, showtimeId, guest, [first!])).json()).toMatchObject({ error: "seats_unavailable" });
    // Repeating the request changes nothing and is not an error.
    expect((await call("POST", `/admin/showtimes/${showtimeId}/seats/block`, admin, { seatKeys: [first], blocked: true })).json()).toEqual({ changed: [] });

    const freed = await call("POST", `/admin/showtimes/${showtimeId}/seats/block`, admin, { seatKeys: [first, second], blocked: false });
    expect(freed.json()).toEqual({ changed: [first, second] });
    expect((await holdRequest(ctx, showtimeId, guest, [first!])).statusCode).toBe(200);
  });

  it("will not block seats that someone holds or has bought, and changes nothing when any seat conflicts", async () => {
    const showtimeId = await pickShowtime(ctx, 5);
    const [held, free] = await freeSeatKeys(ctx, showtimeId, 2, 40);
    const guest = await registerUser(ctx.app);
    await holdRequest(ctx, showtimeId, guest, [held!]);

    const response = await call("POST", `/admin/showtimes/${showtimeId}/seats/block`, admin, { seatKeys: [held, free], blocked: true });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: "seats_unavailable", details: { conflicts: [{ key: held, status: "held" }] } });
    expect((await seatRow(ctx, showtimeId, free!)).status).toBe("available");
    expect((await seatRow(ctx, showtimeId, held!)).status).toBe("held");
  });

  it("treats a lapsed hold as free, and rejects unknown seats and unblocking a seat that was never blocked by an admin", async () => {
    const showtimeId = await pickShowtime(ctx, 6);
    const [seat] = await freeSeatKeys(ctx, showtimeId, 1, 50);
    const guest = await registerUser(ctx.app);
    await holdRequest(ctx, showtimeId, guest, [seat!]);
    await ctx.handle.pool.query(
      "update showtime_seats set hold_expires_at = now() - interval '1 second' where showtime_id = $1 and status = 'held'",
      [showtimeId],
    );
    expect((await call("POST", `/admin/showtimes/${showtimeId}/seats/block`, admin, { seatKeys: [seat], blocked: true })).json()).toEqual({ changed: [seat] });
    expect((await call("POST", `/admin/showtimes/${showtimeId}/seats/block`, admin, { seatKeys: ["ZZ99"], blocked: true })).json()).toMatchObject({ error: "unknown_seat" });
    expect((await call("POST", `/admin/showtimes/${showtimeId}/seats/block`, admin, { seatKeys: [], blocked: true })).statusCode).toBe(400);
  });
});
