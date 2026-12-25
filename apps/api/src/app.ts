import { randomUUID } from "node:crypto";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import { sql } from "drizzle-orm";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { HealthResponse } from "@cineview/shared";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { AppError } from "./lib/errors";
import { sendError } from "./lib/http";
import { Metrics } from "./metrics";
import { NullRealtime, type Realtime } from "./realtime";
import { registerAdminRoutes } from "./routes/admin";
import { registerAuthRoutes } from "./routes/auth";
import { registerBookingRoutes } from "./routes/bookings";
import { registerCatalogRoutes } from "./routes/catalog";
import { registerHoldRoutes } from "./routes/holds";
import { registerSecurity } from "./security";
import { DemoPaymentProvider, type PaymentProvider } from "./services/payments";

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    metrics: Metrics;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string; role: "customer" | "admin" };
    user: { sub: string; role: "customer" | "admin" };
  }
}

export interface AppOptions {
  db: Db;
  config: Pick<Config, "jwtSecret" | "corsOrigins"> & Partial<Pick<Config, "rateLimit" | "trustProxy" | "metricsToken">>;
  /** `true` for default logging, or pino options. Authorization headers are always redacted. */
  logger?: boolean | { level?: string };
  /** Factory so the hub can attach to the app's HTTP server. Defaults to a no-op hub. */
  realtime?: (app: FastifyInstance) => Realtime;
  payments?: PaymentProvider;
}

export interface BuiltApp {
  app: FastifyInstance;
  realtime: Realtime;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  return (await buildAppWithRealtime(options)).app;
}

export async function buildAppWithRealtime(options: AppOptions): Promise<BuiltApp> {
  const loggerOptions = options.logger === undefined || options.logger === false ? false : options.logger === true ? {} : options.logger;
  const app = Fastify({
    logger: loggerOptions === false ? false : { ...loggerOptions, redact: ["req.headers.authorization", "req.headers.cookie"] },
    trustProxy: options.config.trustProxy ?? false,
    bodyLimit: 32 * 1024,
    // A caller-supplied request id is only honoured when it looks like an id, so it cannot smuggle odd characters into logs.
    genReqId: (request) => {
      const header = request.headers["x-request-id"];
      return typeof header === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(header) ? header : randomUUID();
    },
  });
  const metrics = new Metrics();
  app.decorate("metrics", metrics);

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });
  app.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions?.url ?? "unmatched";
    metrics.httpRequests.inc({ method: request.method, route, status: String(reply.statusCode) });
    metrics.httpDuration.observe(reply.elapsedTime / 1000, { method: request.method, route });
  });

  await app.register(cors, { origin: options.config.corsOrigins, methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] });
  // Tokens are pinned to HS256 so a token cannot pick a weaker algorithm for itself.
  await app.register(jwt, {
    secret: options.config.jwtSecret,
    sign: { algorithm: "HS256" },
    verify: { algorithms: ["HS256"] },
  });
  await registerSecurity(app, { rateLimit: options.config.rateLimit ?? false });

  app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch {
      await sendError(reply, 401, "unauthorized", "Sign in to continue.");
    }
  });

  app.setNotFoundHandler((_request, reply) => sendError(reply, 404, "not_found", "No such route."));
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) return sendError(reply, error.status, error.code, error.message, error.details);
    request.log.error(error);
    const status = typeof error === "object" && error && "statusCode" in error ? Number((error as { statusCode: number }).statusCode) : 500;
    if (status >= 400 && status < 500) return sendError(reply, status, "bad_request", "The request could not be processed.");
    return sendError(reply, 500, "internal", "Something went wrong on our side.");
  });

  app.get("/health", async () => {
    const body: HealthResponse = { status: "ok", service: "cineview-api", time: new Date().toISOString() };
    return body;
  });

  app.get("/ready", async (_request, reply) => {
    try {
      await options.db.execute(sql`select 1`);
      return { status: "ready" };
    } catch {
      return sendError(reply, 503, "not_ready", "The database is not reachable.");
    }
  });

  const metricsToken = options.config.metricsToken ?? null;
  if (metricsToken) {
    app.get("/metrics", async (request, reply) => {
      if (request.headers.authorization !== `Bearer ${metricsToken}`) return sendError(reply, 401, "unauthorized", "A metrics token is required.");
      return reply.header("content-type", "text/plain; version=0.0.4").send(metrics.render());
    });
  }

  const realtime = options.realtime ? options.realtime(app) : NullRealtime;
  app.addHook("onClose", async () => {
    await realtime.close();
  });

  registerAuthRoutes(app, options.db);
  registerCatalogRoutes(app, options.db);
  registerHoldRoutes(app, options.db, realtime);
  registerBookingRoutes(app, options.db, realtime, options.payments ?? new DemoPaymentProvider());
  registerAdminRoutes(app, options.db, realtime);
  return { app, realtime };
}
