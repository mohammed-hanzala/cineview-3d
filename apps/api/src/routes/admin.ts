import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { MAX_SEATS_PER_BOOKING, type AdminBlockResponse } from "@cineview/shared";
import type { Db } from "../db/client";
import { users } from "../db/schema";
import { parseOrReply, sendError } from "../lib/http";
import type { Realtime } from "../realtime";
import { LIMITS, limited } from "../security";
import {
  cancelShowtime,
  createMovie,
  createShowtime,
  listHalls,
  listMovies,
  listShowtimes,
  setSeatsBlocked,
  updateMovie,
} from "../services/admin";

const idParam = z.object({ id: z.uuid() });

/** The poster is rendered as a CSS background, so only a plain gradient of hex colours is accepted. */
const GRADIENT = /^linear-gradient\(\d{1,3}deg(,#[0-9a-fA-F]{6} \d{1,3}%){2,4}\)$/;
const TRAILER = /^(\/trailers\/[A-Za-z0-9._-]{1,80}\.(mp4|webm)|https:\/\/[^\s"'<>]{1,480})$/;

const movieFields = {
  slug: z.string().min(1).max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "lowercase letters, digits and single hyphens"),
  title: z.string().trim().min(1).max(120),
  tagline: z.string().trim().max(160),
  synopsis: z.string().trim().min(1).max(2000),
  runtimeMinutes: z.number().int().min(1).max(600),
  rating: z.string().trim().min(1).max(8),
  genres: z.array(z.string().trim().min(1).max(30)).max(6),
  posterGradient: z.string().regex(GRADIENT, "a linear-gradient of 3 to 5 hex colour stops, e.g. linear-gradient(160deg,#111111 0%,#222222 50%,#333333 100%)"),
  trailerUrl: z.string().regex(TRAILER, "a /trailers/*.mp4 path or an https URL").nullable(),
  releaseDate: z.iso.date(),
};
// Defaults belong to creation only. A PATCH that inherited them would silently reset fields it never mentioned.
const movieCreate = z.object({ ...movieFields, tagline: movieFields.tagline.default(""), trailerUrl: movieFields.trailerUrl.default(null) });
const { slug: _slug, ...patchFields } = movieFields;
const moviePatch = z
  .object(Object.fromEntries(Object.entries(patchFields).map(([name, schema]) => [name, schema.optional()])) as { [K in keyof typeof patchFields]: z.ZodOptional<(typeof patchFields)[K]> })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Send at least one field to change.");

const showtimeCreate = z.object({
  movieId: z.uuid(),
  hallId: z.uuid(),
  startsAt: z.iso.datetime({ offset: true }),
  prices: z.record(z.string().min(1).max(32), z.number().int().min(0).max(100_000)),
});
const blockBody = z.object({
  seatKeys: z.array(z.string().min(1).max(16)).min(1).max(MAX_SEATS_PER_BOOKING * 16),
  blocked: z.boolean(),
});

export function registerAdminRoutes(app: FastifyInstance, db: Db, realtime: Realtime): void {
  /** The role is read from the database on every call, so demoting an admin takes effect at once, not when their token expires. */
  const requireAdmin = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const [user] = await db.select({ role: users.role }).from(users).where(eq(users.id, request.user.sub)).limit(1);
    if (user?.role !== "admin") await sendError(reply, 403, "forbidden", "This area is for administrators.");
  };
  const guard = { onRequest: [app.authenticate, requireAdmin], ...limited(LIMITS.admin) };
  const audit = (request: FastifyRequest, action: string, target: unknown): void => {
    request.log.info({ audit: true, admin: request.user.sub, action, target }, "admin action");
  };

  app.get("/admin/movies", guard, async () => listMovies(db));

  app.post("/admin/movies", guard, async (request, reply) => {
    const body = parseOrReply(movieCreate, request.body, reply);
    if (!body) return reply;
    const movie = await createMovie(db, body);
    audit(request, "movie.create", { id: movie.id, slug: movie.slug });
    return reply.status(201).send(movie);
  });

  app.patch("/admin/movies/:id", guard, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    const body = params ? parseOrReply(moviePatch, request.body, reply) : null;
    if (!params || !body) return reply;
    const movie = await updateMovie(db, params.id, body as Parameters<typeof updateMovie>[2]);
    audit(request, "movie.update", { id: movie.id, fields: Object.keys(body) });
    return movie;
  });

  app.get("/admin/halls", guard, async () => listHalls(db));
  app.get("/admin/showtimes", guard, async () => listShowtimes(db));

  app.post("/admin/showtimes", guard, async (request, reply) => {
    const body = parseOrReply(showtimeCreate, request.body, reply);
    if (!body) return reply;
    const showtime = await createShowtime(db, body);
    audit(request, "showtime.create", { id: showtime.id, hallId: showtime.hallId, startsAt: showtime.startsAt });
    return reply.status(201).send(showtime);
  });

  app.post("/admin/showtimes/:id/cancel", guard, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    if (!params) return reply;
    const outcome = await cancelShowtime(db, params.id);
    realtime.publishChanges(params.id, outcome.changes);
    audit(request, "showtime.cancel", { id: params.id });
    return { cancelled: true };
  });

  app.post("/admin/showtimes/:id/seats/block", guard, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    const body = params ? parseOrReply(blockBody, request.body, reply) : null;
    if (!params || !body) return reply;
    const outcome = await setSeatsBlocked(db, params.id, body.seatKeys, body.blocked);
    realtime.publishChanges(params.id, outcome.changes);
    audit(request, body.blocked ? "seats.block" : "seats.unblock", { showtimeId: params.id, seats: outcome.changes.map((change) => change.key) });
    const response: AdminBlockResponse = { changed: outcome.changes.map((change) => change.key) };
    return response;
  });
}
