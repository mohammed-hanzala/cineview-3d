import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppError } from "./lib/errors";

export interface Limit {
  max: number;
  timeWindow: string;
}

/**
 * Named request budgets. Signed-in routes are counted per account, everything else per client address.
 * The login budget is per address and per email, so one address cannot grind away at one account.
 */
export const LIMITS = {
  global: { max: 300, timeWindow: "1 minute" },
  login: { max: 10, timeWindow: "5 minutes" },
  register: { max: 10, timeWindow: "1 hour" },
  mutate: { max: 60, timeWindow: "1 minute" },
  checkout: { max: 20, timeWindow: "1 minute" },
  admin: { max: 120, timeWindow: "1 minute" },
} as const satisfies Record<string, Limit>;

function emailOf(request: FastifyRequest): string {
  const body = request.body as { email?: unknown } | undefined;
  return typeof body?.email === "string" ? body.email.trim().toLowerCase().slice(0, 254) : "";
}

/** Config to put on a route to apply one of the named budgets. A no-op when rate limiting is not registered. */
export function limited(limit: Limit, keyByEmail = false): { config: { rateLimit: Limit & { keyGenerator?: (request: FastifyRequest) => string } } } {
  return {
    config: {
      rateLimit: keyByEmail ? { ...limit, keyGenerator: (request) => `${request.ip}|${emailOf(request)}` } : { ...limit },
    },
  };
}

export async function registerSecurity(app: FastifyInstance, options: { rateLimit: boolean }): Promise<void> {
  // The API serves JSON only, so the defaults are right; the body is never rendered as a page.
  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } });
  if (!options.rateLimit) return;
  await app.register(rateLimit, {
    global: true,
    ...LIMITS.global,
    // preHandler runs after authentication, so signed-in clients are counted by account rather than by address.
    hook: "preHandler",
    keyGenerator: (request) => (request.user?.sub ? `user:${request.user.sub}` : `ip:${request.ip}`),
    allowList: (request) => request.url === "/health" || request.url === "/ready",
    errorResponseBuilder: (_request, context) =>
      new AppError(429, "rate_limited", "Too many requests. Please slow down and try again shortly.", {
        retryAfterSeconds: Math.ceil(context.ttl / 1000),
      }),
  });
}
