import { generateLayout, type HallSpec } from "@cineview/layout-engine";
import { SOCKET_EVENTS, type AuthResponse, type BookingDto, type HoldDto, type SeatDelta, type SeatStateResponse } from "@cineview/shared";
import { io as connect, type Socket } from "socket.io-client";

/**
 * Races many real HTTP clients against a running API and checks the invariants that matter:
 * one winner per seat, no partial holds, no double bookings, exactly-once checkout, and every
 * watcher hearing about a change.
 *
 *   BASE_URL=http://127.0.0.1:4000 USERS=500 SOCKETS=500 pnpm --filter @cineview/api load
 *
 * Run it against a development database with the API started as RATE_LIMIT=off (one address registering
 * hundreds of accounts would otherwise, correctly, be throttled). It leaves its test accounts behind.
 */
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:4000";
const USERS = Number(process.env.USERS ?? 300);
const SOCKETS = Number(process.env.SOCKETS ?? 300);
const run = `${Date.now().toString(36)}`;

interface Timed<T> {
  status: number;
  ms: number;
  body: T;
}

async function call<T>(method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}): Promise<Timed<T>> {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, ms: performance.now() - started, body: (text ? JSON.parse(text) : null) as T };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number;
}
const summary = (values: number[]): string =>
  `p50 ${percentile(values, 50).toFixed(0)}ms  p95 ${percentile(values, 95).toFixed(0)}ms  p99 ${percentile(values, 99).toFixed(0)}ms  max ${Math.max(0, ...values).toFixed(0)}ms`;

const failures: string[] = [];
function check(condition: boolean, message: string): void {
  console.log(`  ${condition ? "PASS" : "FAIL"}  ${message}`);
  if (!condition) failures.push(message);
}

async function pool<T>(count: number, size: number, task: (index: number) => Promise<T>): Promise<T[]> {
  const results: T[] = new Array(count);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, count) }, async () => {
      while (next < count) {
        const index = next++;
        results[index] = await task(index);
      }
    }),
  );
  return results;
}

async function findShowtime(): Promise<{ id: string; free: string[] }> {
  const movies = (await call<{ slug: string }[]>("GET", "/movies")).body;
  for (const movie of movies) {
    const detail = (await call<{ showtimes: { id: string; startsAt: string }[] }>("GET", `/movies/${movie.slug}`)).body;
    for (const showtime of detail.showtimes) {
      if (new Date(showtime.startsAt).getTime() < Date.now() + 4 * 3_600_000) continue;
      const state = (await call<SeatStateResponse>("GET", `/showtimes/${showtime.id}/seats`)).body;
      const taken = new Set([...state.held, ...state.booked, ...state.blocked]);
      const { spec } = (await call<{ spec: HallSpec }>("GET", `/showtimes/${showtime.id}/layout`)).body;
      const free = generateLayout(spec)
        .seats.map((seat) => seat.id)
        .filter((key) => !taken.has(key));
      if (free.length >= 40) return { id: showtime.id, free };
    }
  }
  throw new Error("No showtime with enough free seats. Run `pnpm db:seed` first.");
}

console.log(`Load test against ${BASE}: ${USERS} users, ${SOCKETS} sockets\n`);
const health = await call("GET", "/health");
if (health.status !== 200) throw new Error(`API not reachable at ${BASE}`);

// 1. Accounts ------------------------------------------------------------------------------------------------------
console.log("1. Registering accounts");
const registerStart = performance.now();
const accounts = await pool(USERS, 40, async (index) => {
  const response = await call<AuthResponse>("POST", "/auth/register", undefined, {
    email: `load-${run}-${index}@example.com`,
    name: `Load ${index}`,
    password: "load-test-password",
  });
  return response;
});
const registered = accounts.filter((account) => account.status === 201);
const registerSeconds = (performance.now() - registerStart) / 1000;
console.log(`  ${registered.length}/${USERS} created in ${registerSeconds.toFixed(1)}s (${(registered.length / registerSeconds).toFixed(0)}/s, scrypt-bound)  ${summary(registered.map((r) => r.ms))}`);
if (registered.length < USERS) {
  throw new Error(`Only ${registered.length} accounts were created (status ${accounts.find((a) => a.status !== 201)?.status}). Is the API running with RATE_LIMIT=off?`);
}
const tokens = registered.map((account) => account.body.token);

const { id: showtimeId, free } = await findShowtime();
console.log(`  using showtime ${showtimeId} with ${free.length} free seats\n`);

// 2. One seat, everyone ---------------------------------------------------------------------------------------------
console.log(`2. ${USERS} users race for ONE seat`);
const target = free[0] as string;
const baselineHeld = (await call<SeatStateResponse>("GET", `/showtimes/${showtimeId}/seats`)).body.held.length;
const race = await Promise.all(tokens.map((token) => call<HoldDto>("PUT", `/showtimes/${showtimeId}/holds`, token, { seatKeys: [target] })));
const winners = race.filter((result) => result.status === 200);
const losers = race.filter((result) => result.status === 409);
console.log(`  ${summary(race.map((r) => r.ms))}`);
check(winners.length === 1, `exactly one winner (got ${winners.length})`);
check(losers.length === USERS - 1, `every other request was refused with 409 (got ${losers.length})`);
check(race.every((result) => result.status === 200 || result.status === 409), `no 5xx or unexpected status (${[...new Set(race.map((r) => r.status))].join(", ")})`);
const winnerIndex = race.findIndex((result) => result.status === 200);

// 3. Overlapping multi-seat requests ---------------------------------------------------------------------------------
console.log(`\n3. ${USERS} users request overlapping seat pairs (deadlock and partial-hold check)`);
const pairPool = free.slice(1, 25);
const pairs = tokens.map((token, index) => {
  const first = pairPool[index % pairPool.length] as string;
  const second = pairPool[(index * 7 + 3) % pairPool.length] as string;
  return { token, seatKeys: first === second ? [first] : [first, second] };
});
const overlap = await Promise.all(pairs.map(({ token, seatKeys }) => call<HoldDto>("PUT", `/showtimes/${showtimeId}/holds`, token, { seatKeys })));
console.log(`  ${summary(overlap.map((r) => r.ms))}`);
check(overlap.every((result) => result.status === 200 || result.status === 409), "no deadlock, timeout or server error");
const granted = overlap.flatMap((result, index) => (result.status === 200 ? [pairs[index]!.seatKeys] : []));
const seen = new Map<string, number>();
for (const keys of granted) for (const key of keys) seen.set(key, (seen.get(key) ?? 0) + 1);
check([...seen.values()].every((count) => count === 1), `no seat was granted to two people (${granted.length} grants over ${seen.size} seats)`);
// A hold request replaces the caller's previous hold when it succeeds, and leaves it alone when it is refused.
const winnerKeptSeat = overlap[winnerIndex]!.status !== 200;
const expectedHeld = baselineHeld + 1 - (winnerKeptSeat ? 0 : 1) + seen.size;
const stateAfter = (await call<SeatStateResponse>("GET", `/showtimes/${showtimeId}/seats`)).body;
check(
  stateAfter.held.length === expectedHeld,
  `held seats on the server match the grants (${stateAfter.held.length} = ${baselineHeld} already held + ${seen.size} granted${winnerKeptSeat ? " + the race winner's seat" : ""})`,
);

// 4. Checkout exactly once --------------------------------------------------------------------------------------------
console.log("\n4. The single-seat winner submits checkout 8 times at once with one Idempotency-Key");
const winnerToken = tokens[winnerIndex] as string;
const key = `load-${run}-checkout`;
// The overlap step above may have replaced the winner's hold; take the seat again so there is something to buy.
await call("PUT", `/showtimes/${showtimeId}/holds`, winnerToken, { seatKeys: [target] });
const pays = await Promise.all(
  Array.from({ length: 8 }, () => call<BookingDto>("POST", `/showtimes/${showtimeId}/bookings`, winnerToken, { paymentMethod: "demo" }, { "idempotency-key": key })),
);
const created = pays.filter((result) => result.status === 201);
const repeats = pays.filter((result) => result.status === 200);
console.log(`  ${summary(pays.map((r) => r.ms))}`);
check(created.length === 1, `exactly one booking created (got ${created.length})`);
check(pays.every((result) => result.status === 201 || result.status === 200), "every duplicate got the same booking back, none failed");
check(new Set(pays.filter((r) => r.body?.id).map((r) => r.body.id)).size === 1, "all eight responses name the same booking");
check(created.length + repeats.length === 8, "no request was lost");

// 5. Fan-out ---------------------------------------------------------------------------------------------------------
console.log(`\n5. ${SOCKETS} sockets watch the showtime; one hold changes 1 seat`);
const sockets: Socket[] = [];
const connectStart = performance.now();
await pool(SOCKETS, 100, async () => {
  const socket = connect(BASE, { transports: ["websocket"], forceNew: true, reconnection: false });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });
  await socket.timeout(10_000).emitWithAck(SOCKET_EVENTS.join, showtimeId);
});
console.log(`  ${sockets.filter((socket) => socket.connected).length}/${SOCKETS} connected and joined in ${((performance.now() - connectStart) / 1000).toFixed(1)}s`);

const probeSeat = free[30] as string;
const heard: number[] = [];
let probeStart = 0;
const everyoneHeard = new Promise<void>((resolve) => {
  for (const socket of sockets) {
    socket.on(SOCKET_EVENTS.delta, (delta: SeatDelta) => {
      if (!delta.changes.some((change) => change.key === probeSeat)) return;
      heard.push(performance.now() - probeStart);
      if (heard.length === sockets.length) resolve();
    });
  }
});
probeStart = performance.now();
await call("PUT", `/showtimes/${showtimeId}/holds`, tokens[1] as string, { seatKeys: [probeSeat] });
const timeout = new Promise<void>((resolve) => setTimeout(resolve, 10_000));
await Promise.race([everyoneHeard, timeout]);
console.log(`  delivery after the request started: ${summary(heard)}`);
check(heard.length === sockets.length, `all ${sockets.length} watchers received the delta (${heard.length})`);

// Tidy up what the test holds. The booking made in step 4 stays; cancel it so the seat returns to sale.
await Promise.all(tokens.map((token) => call("DELETE", `/showtimes/${showtimeId}/holds`, token)));
if (created[0]?.body?.id) await call("POST", `/bookings/${created[0].body.id}/cancel`, winnerToken);
for (const socket of sockets) socket.disconnect();

const metricsToken = process.env.METRICS_TOKEN;
if (metricsToken) {
  const metrics = await fetch(`${BASE}/metrics`, { headers: { authorization: `Bearer ${metricsToken}` } });
  const text = await metrics.text();
  const rss = /cineview_process_resident_memory_bytes (\d+)/.exec(text)?.[1];
  if (rss) console.log(`\nServer resident memory after the run: ${(Number(rss) / 1_048_576).toFixed(0)} MiB`);
}

console.log(failures.length === 0 ? "\nAll invariants held." : `\n${failures.length} check(s) FAILED:\n- ${failures.join("\n- ")}`);
process.exit(failures.length === 0 ? 0 : 1);
