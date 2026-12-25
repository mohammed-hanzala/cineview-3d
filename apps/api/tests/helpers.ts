import type { AuthResponse, HoldExpiredEvent, SeatChange } from "@cineview/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { inject } from "vitest";
import { buildAppWithRealtime } from "../src/app";
import { createDb, type DbHandle } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedDatabase, type SeedSummary } from "../src/db/seed";
import type { Config } from "../src/config";
import { seats, showtimeSeats, showtimes } from "../src/db/schema";
import type { Realtime } from "../src/realtime";
import type { PaymentProvider } from "../src/services/payments";

export interface RecordingRealtime extends Realtime {
  published: { showtimeId: string; changes: SeatChange[] }[];
  expired: { userId: string; event: HoldExpiredEvent }[];
}

export function recordingRealtime(): RecordingRealtime {
  const published: RecordingRealtime["published"] = [];
  const expired: RecordingRealtime["expired"] = [];
  return {
    published,
    expired,
    publishChanges: (showtimeId, changes) => {
      if (changes.length > 0) published.push({ showtimeId, changes });
    },
    notifyHoldExpired: (userId, event) => {
      expired.push({ userId, event });
    },
    close: async () => undefined,
  };
}

export interface TestContext {
  handle: DbHandle;
  app: FastifyInstance;
  summary: SeedSummary;
  realtime: Realtime;
  close: () => Promise<void>;
}

export const TEST_JWT_SECRET = "test-secret-test-secret-test-secret-123";

export async function createTestContext(
  options: {
    realtime?: (app: FastifyInstance) => Realtime;
    config?: Partial<Pick<Config, "rateLimit" | "trustProxy" | "metricsToken">>;
    payments?: PaymentProvider;
  } = {},
): Promise<TestContext> {
  const handle = createDb(inject("databaseUrl"));
  await runMigrations(handle.db);
  const summary = await seedDatabase(handle.db);
  const recording = recordingRealtime();
  const { app, realtime } = await buildAppWithRealtime({
    db: handle.db,
    config: { jwtSecret: TEST_JWT_SECRET, corsOrigins: ["http://localhost:5173"], ...options.config },
    realtime: options.realtime ?? (() => recording),
    ...(options.payments ? { payments: options.payments } : {}),
  });
  await app.ready();
  return {
    handle,
    app,
    summary,
    realtime,
    close: async () => {
      await app.close();
      await handle.close();
    },
  };
}

let counter = 0;

export interface TestUser {
  id: string;
  token: string;
  auth: { authorization: string };
}

export async function registerUser(app: FastifyInstance): Promise<TestUser> {
  counter += 1;
  const response = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { email: `user${counter}-${Date.now()}@example.com`, name: `User ${counter}`, password: "a-long-password" },
  });
  const body = response.json<AuthResponse>();
  return { id: body.user.id, token: body.token, auth: { authorization: `Bearer ${body.token}` } };
}

export async function loginAdmin(app: FastifyInstance): Promise<TestUser> {
  const response = await app.inject({ method: "POST", url: "/auth/login", payload: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  const body = response.json<AuthResponse>();
  return { id: body.user.id, token: body.token, auth: { authorization: `Bearer ${body.token}` } };
}

/** A showtime far enough in the future that sales are open, whatever time the tests run at. */
export async function pickShowtime(ctx: TestContext, skip = 0): Promise<string> {
  const rows = await ctx.handle.db
    .select({ id: showtimes.id })
    .from(showtimes)
    .where(sql`${showtimes.startsAt} > now() + interval '3 hours'`)
    .orderBy(showtimes.startsAt, showtimes.id)
    .limit(1)
    .offset(skip);
  return rows[0]!.id;
}

export async function freeSeatKeys(ctx: TestContext, showtimeId: string, count: number, offset = 0): Promise<string[]> {
  const rows = await ctx.handle.db
    .select({ key: seats.seatKey })
    .from(showtimeSeats)
    .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
    .where(and(eq(showtimeSeats.showtimeId, showtimeId), eq(showtimeSeats.status, "available")))
    .orderBy(seats.seatKey)
    .limit(count)
    .offset(offset);
  return rows.map((row) => row.key);
}

export function holdRequest(ctx: TestContext, showtimeId: string, user: TestUser, seatKeys: string[]) {
  return ctx.app.inject({ method: "PUT", url: `/showtimes/${showtimeId}/holds`, headers: user.auth, payload: { seatKeys } });
}

export async function seatRow(ctx: TestContext, showtimeId: string, seatKey: string) {
  const [row] = await ctx.handle.db
    .select({
      status: showtimeSeats.status,
      holdUserId: showtimeSeats.holdUserId,
      holdExpiresAt: showtimeSeats.holdExpiresAt,
      bookingId: showtimeSeats.bookingId,
    })
    .from(showtimeSeats)
    .innerJoin(seats, eq(seats.id, showtimeSeats.seatId))
    .where(and(eq(showtimeSeats.showtimeId, showtimeId), eq(seats.seatKey, seatKey)));
  return row!;
}

export async function expireHolds(ctx: TestContext, showtimeId: string, userId: string): Promise<void> {
  await ctx.handle.db
    .update(showtimeSeats)
    .set({ holdExpiresAt: sql`now() - interval '1 second'` })
    .where(and(eq(showtimeSeats.showtimeId, showtimeId), eq(showtimeSeats.holdUserId, userId), eq(showtimeSeats.status, "held")));
}
