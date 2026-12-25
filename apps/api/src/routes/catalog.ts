import type { FastifyInstance } from "fastify";
import { and, asc, count, eq, gt, inArray, min, or, sql } from "drizzle-orm";
import { z } from "zod";
import type {
  MovieDetail,
  MovieDto,
  MovieListItem,
  SeatStateResponse,
  ShowtimeDetail,
  ShowtimeListItem,
} from "@cineview/shared";
import type { Db } from "../db/client";
import {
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
import { parseOrReply, sendError } from "../lib/http";

const uuidParam = z.object({ id: z.uuid() });
const slugParam = z.object({ slug: z.string().min(1).max(100) });

function movieDto(movie: Movie): MovieDto {
  return {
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
  };
}

export function registerCatalogRoutes(app: FastifyInstance, db: Db): void {
  app.get("/movies", async () => {
    const now = new Date();
    const rows = await db
      .select({
        movie: movies,
        nextStartsAt: min(showtimes.startsAt),
        upcoming: count(showtimes.id),
      })
      .from(movies)
      .leftJoin(
        showtimes,
        and(eq(showtimes.movieId, movies.id), eq(showtimes.status, "scheduled"), gt(showtimes.startsAt, now)),
      )
      .groupBy(movies.id)
      .orderBy(asc(movies.title));
    const items: MovieListItem[] = rows.map((row) => ({
      ...movieDto(row.movie),
      nextStartsAt: row.nextStartsAt ? new Date(row.nextStartsAt).toISOString() : null,
      upcomingShowtimes: row.upcoming,
    }));
    return items;
  });

  app.get("/movies/:slug", async (request, reply) => {
    const params = parseOrReply(slugParam, request.params, reply);
    if (!params) return reply;
    const [movie] = await db.select().from(movies).where(eq(movies.slug, params.slug)).limit(1);
    if (!movie) return sendError(reply, 404, "not_found", "That movie does not exist.");

    const rows = await db
      .select({
        id: showtimes.id,
        startsAt: showtimes.startsAt,
        endsAt: showtimes.endsAt,
        currency: showtimes.currency,
        theatreName: theatres.name,
        timezone: theatres.timezone,
        hallName: halls.name,
        totalSeats: hallLayouts.seatCount,
      })
      .from(showtimes)
      .innerJoin(halls, eq(halls.id, showtimes.hallId))
      .innerJoin(theatres, eq(theatres.id, halls.theatreId))
      .innerJoin(hallLayouts, eq(hallLayouts.id, showtimes.hallLayoutId))
      .where(and(eq(showtimes.movieId, movie.id), eq(showtimes.status, "scheduled"), gt(showtimes.startsAt, new Date())))
      .orderBy(asc(showtimes.startsAt));

    const ids = rows.map((row) => row.id);
    const fromPrice = new Map<string, number>();
    const available = new Map<string, number>();
    if (ids.length > 0) {
      const priceRows = await db
        .select({ id: showtimePrices.showtimeId, cheapest: min(showtimePrices.priceCents) })
        .from(showtimePrices)
        .where(inArray(showtimePrices.showtimeId, ids))
        .groupBy(showtimePrices.showtimeId);
      for (const row of priceRows) fromPrice.set(row.id, row.cheapest ?? 0);

      const availabilityRows = await db
        .select({ id: showtimeSeats.showtimeId, free: count() })
        .from(showtimeSeats)
        .where(
          and(
            inArray(showtimeSeats.showtimeId, ids),
            or(
              eq(showtimeSeats.status, "available"),
              and(eq(showtimeSeats.status, "held"), sql`${showtimeSeats.holdExpiresAt} <= now()`),
            ),
          ),
        )
        .groupBy(showtimeSeats.showtimeId);
      for (const row of availabilityRows) available.set(row.id, row.free);
    }

    const showtimeItems: ShowtimeListItem[] = rows.map((row) => ({
      id: row.id,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      theatreName: row.theatreName,
      timezone: row.timezone,
      hallName: row.hallName,
      fromPriceCents: fromPrice.get(row.id) ?? 0,
      currency: row.currency,
      availableSeats: available.get(row.id) ?? 0,
      totalSeats: row.totalSeats,
    }));
    const body: MovieDetail = { movie: movieDto(movie), showtimes: showtimeItems };
    return body;
  });

  app.get("/showtimes/:id", async (request, reply) => {
    const params = parseOrReply(uuidParam, request.params, reply);
    if (!params) return reply;
    const [row] = await db
      .select({
        showtime: showtimes,
        movie: movies,
        theatre: theatres,
        hall: halls,
        layout: hallLayouts,
      })
      .from(showtimes)
      .innerJoin(movies, eq(movies.id, showtimes.movieId))
      .innerJoin(halls, eq(halls.id, showtimes.hallId))
      .innerJoin(theatres, eq(theatres.id, halls.theatreId))
      .innerJoin(hallLayouts, eq(hallLayouts.id, showtimes.hallLayoutId))
      .where(eq(showtimes.id, params.id))
      .limit(1);
    if (!row) return sendError(reply, 404, "not_found", "That showtime does not exist.");
    const prices = await db
      .select({ tierId: showtimePrices.tierId, priceCents: showtimePrices.priceCents })
      .from(showtimePrices)
      .where(eq(showtimePrices.showtimeId, row.showtime.id))
      .orderBy(asc(showtimePrices.priceCents));
    const body: ShowtimeDetail = {
      id: row.showtime.id,
      startsAt: row.showtime.startsAt.toISOString(),
      endsAt: row.showtime.endsAt.toISOString(),
      currency: row.showtime.currency,
      movie: movieDto(row.movie),
      theatre: {
        id: row.theatre.id,
        name: row.theatre.name,
        city: row.theatre.city,
        timezone: row.theatre.timezone,
      },
      hall: { id: row.hall.id, name: row.hall.name },
      layout: {
        id: row.layout.id,
        version: row.layout.version,
        fingerprint: row.layout.fingerprint,
        seatCount: row.layout.seatCount,
      },
      prices,
    };
    return body;
  });

  app.get("/showtimes/:id/seats", async (request, reply) => {
    const params = parseOrReply(uuidParam, request.params, reply);
    if (!params) return reply;
    const [showtime] = await db
      .select({ id: showtimes.id, fingerprint: hallLayouts.fingerprint })
      .from(showtimes)
      .innerJoin(hallLayouts, eq(hallLayouts.id, showtimes.hallLayoutId))
      .where(eq(showtimes.id, params.id))
      .limit(1);
    if (!showtime) return sendError(reply, 404, "not_found", "That showtime does not exist.");

    /** A hold whose deadline has passed counts as available even before a sweeper releases the row. */
    const effective = sql<string>`CASE WHEN ${showtimeSeats.status} = 'held' AND ${showtimeSeats.holdExpiresAt} <= now() THEN 'available' ELSE ${showtimeSeats.status}::text END`;
    const rows = await db
      .select({ key: seats.seatKey, status: effective })
      .from(showtimeSeats)
      .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
      .where(eq(showtimeSeats.showtimeId, showtime.id));

    const held: string[] = [];
    const booked: string[] = [];
    const blocked: string[] = [];
    let availableCount = 0;
    for (const row of rows) {
      if (row.status === "held") held.push(row.key);
      else if (row.status === "booked") booked.push(row.key);
      else if (row.status === "blocked") blocked.push(row.key);
      else availableCount += 1;
    }
    const mine: string[] = [];
    try {
      await request.jwtVerify();
      const userId = request.user.sub;
      const mineRows = await db
        .select({ key: seats.seatKey })
        .from(showtimeSeats)
        .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
        .where(
          and(
            eq(showtimeSeats.showtimeId, showtime.id),
            eq(showtimeSeats.status, "held"),
            eq(showtimeSeats.holdUserId, userId),
            sql`${showtimeSeats.holdExpiresAt} > now()`,
          ),
        );
      for (const row of mineRows) mine.push(row.key);
    } catch {
      /* Guests simply have no holds. */
    }
    const body: SeatStateResponse = {
      showtimeId: showtime.id,
      layoutFingerprint: showtime.fingerprint,
      held,
      booked,
      blocked,
      mine,
      counts: { available: availableCount, held: held.length, booked: booked.length, blocked: blocked.length },
      serverTime: new Date().toISOString(),
    };
    reply.header("cache-control", "no-store");
    return body;
  });

  app.get("/showtimes/:id/layout", async (request, reply) => {
    const params = parseOrReply(uuidParam, request.params, reply);
    if (!params) return reply;
    const [row] = await db
      .select({ spec: hallLayouts.spec, fingerprint: hallLayouts.fingerprint, version: hallLayouts.version })
      .from(showtimes)
      .innerJoin(hallLayouts, eq(hallLayouts.id, showtimes.hallLayoutId))
      .where(eq(showtimes.id, params.id))
      .limit(1);
    if (!row) return sendError(reply, 404, "not_found", "That showtime does not exist.");
    reply.header("cache-control", "public, max-age=3600");
    return row;
  });

  app.get("/theatres", async () => {
    const rows = await db.select().from(theatres).orderBy(asc(theatres.name));
    return rows;
  });
}
