import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/client";
import { parseOrReply, sendError } from "../lib/http";
import type { Realtime } from "../realtime";
import { LIMITS, limited } from "../security";
import { cancelBooking, confirmBooking, getBooking, listBookings } from "../services/bookings";
import type { PaymentProvider } from "../services/payments";

const idParam = z.object({ id: z.uuid() });
const checkoutBody = z.object({ paymentMethod: z.enum(["demo", "demo-decline"]) });
const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
const idempotencyHeader = z.string().min(8).max(100).optional();

export function registerBookingRoutes(app: FastifyInstance, db: Db, realtime: Realtime, payments: PaymentProvider): void {
  const auth = { onRequest: [app.authenticate] };

  app.post("/showtimes/:id/bookings", { ...auth, ...limited(LIMITS.checkout) }, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    const body = params ? parseOrReply(checkoutBody, request.body, reply) : null;
    if (!params || !body) return reply;
    const key = idempotencyHeader.safeParse(request.headers["idempotency-key"]);
    if (!key.success) return sendError(reply, 400, "invalid_request", "Idempotency-Key must be 8 to 100 characters.");
    const outcome = await confirmBooking(db, payments, {
      userId: request.user.sub,
      showtimeId: params.id,
      paymentMethod: body.paymentMethod,
      idempotencyKey: key.data,
    });
    realtime.publishChanges(params.id, outcome.changes);
    return reply.status(outcome.created ? 201 : 200).send(outcome.booking);
  });

  app.get("/bookings", auth, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const page = parseOrReply(pageQuery, request.query, reply);
    if (!page) return reply;
    return listBookings(db, request.user.sub, page);
  });

  app.get("/bookings/:id", auth, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    if (!params) return reply;
    reply.header("cache-control", "no-store");
    return getBooking(db, request.user.sub, params.id);
  });

  app.post("/bookings/:id/cancel", { ...auth, ...limited(LIMITS.mutate) }, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    if (!params) return reply;
    const outcome = await cancelBooking(db, request.user.sub, params.id);
    realtime.publishChanges(outcome.booking.showtime.id, outcome.changes);
    return outcome.booking;
  });
}
