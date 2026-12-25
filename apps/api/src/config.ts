export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  jwtSecret: string;
  corsOrigins: string[];
  sweepIntervalMs: number;
  /** Per-client request limits. On by default; switch off only for load tests. */
  rateLimit: boolean;
  /** Trust X-Forwarded-For. Turn on only behind a proxy you control, or clients can pick their own address. */
  trustProxy: boolean;
  /** Bearer token for GET /metrics. The route does not exist when this is unset. */
  metricsToken: string | null;
  /** The demo payment provider books seats without charging. Refused in production unless this is set on purpose. */
  allowDemoPayments: boolean;
  logLevel: string;
}

export const DEV_DATABASE_URL = "postgres://cineview:cineview@127.0.0.1:54329/cineview";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const jwtSecret = env.JWT_SECRET ?? (production ? "" : "dev-only-secret-change-me-please-0123456789");
  if (jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters in production");
  }
  const databaseUrl = env.DATABASE_URL ?? (production ? "" : DEV_DATABASE_URL);
  if (!databaseUrl) throw new Error("DATABASE_URL must be set in production");
  const corsDefault = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5291,http://127.0.0.1:5291";
  if (production && !env.CORS_ORIGINS) throw new Error("CORS_ORIGINS must list the web origin(s) in production");
  const metricsToken = env.METRICS_TOKEN && env.METRICS_TOKEN.length > 0 ? env.METRICS_TOKEN : null;
  if (metricsToken !== null && metricsToken.length < 16) throw new Error("METRICS_TOKEN must be at least 16 characters");
  const flag = (value: string | undefined, fallback: boolean): boolean =>
    value === undefined ? fallback : ["1", "true", "on", "yes"].includes(value.toLowerCase());
  return {
    rateLimit: flag(env.RATE_LIMIT, true),
    trustProxy: flag(env.TRUST_PROXY, false),
    metricsToken,
    allowDemoPayments: flag(env.ALLOW_DEMO_PAYMENTS, !production),
    logLevel: env.LOG_LEVEL ?? "info",
    port: Number(env.PORT ?? 4000),
    sweepIntervalMs: Number(env.SWEEP_INTERVAL_MS ?? 5000),
    host: env.HOST ?? "0.0.0.0",
    databaseUrl,
    jwtSecret,
    corsOrigins: (env.CORS_ORIGINS ?? corsDefault)
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}
