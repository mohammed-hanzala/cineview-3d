import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MAX_SEATS_PER_BOOKING, type MyHoldResponse } from "@cineview/shared";
import type { Db } from "../db/client";
import { parseOrReply } from "../lib/http";
import type { Realtime } from "../realtime";
import { LIMITS, limited } from "../security";
import { extendForCheckout, getMyHold, releaseHold, setHold } from "../services/holds";

const idParam = z.object({ id: z.uuid() });
const holdBody = z.object({
  seatKeys: z.array(z.string().min(1).max(16)).max(MAX_SEATS_PER_BOOKING * 4),
});

export function registerHoldRoutes(app: FastifyInstance, db: Db, realtime: Realtime): void {
  const auth = { onRequest: [app.authenticate] };
  const mutating = { ...auth, ...limited(LIMITS.mutate) };

  app.get("/showtimes/:id/holds/mine", auth, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    if (!params) return reply;
    const body: MyHoldResponse = { hold: await getMyHold(db, request.user.sub, params.id) };
    reply.header("cache-control", "no-store");
    return body;
  });

  app.put("/showtimes/:id/holds", mutating, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    const body = params ? parseOrReply(holdBody, request.body, reply) : null;
    if (!params || !body) return reply;
    const outcome = await setHold(db, request.user.sub, params.id, body.seatKeys);
    realtime.publishChanges(params.id, outcome.changes);
    const response: MyHoldResponse = { hold: outcome.hold };
    return response;
  });

  app.delete("/showtimes/:id/holds", mutating, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    if (!params) return reply;
    const outcome = await releaseHold(db, request.user.sub, params.id);
    realtime.publishChanges(params.id, outcome.changes);
    const response: MyHoldResponse = { hold: null };
    return response;
  });

  app.post("/showtimes/:id/holds/checkout", mutating, async (request, reply) => {
    const params = parseOrReply(idParam, request.params, reply);
    if (!params) return reply;
    const response: MyHoldResponse = { hold: await extendForCheckout(db, request.user.sub, params.id) };
    return response;
  });
}
