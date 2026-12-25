import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { SOCKET_EVENTS, type JoinAck } from "@cineview/shared";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { SOCKET_LIMITS, attachSocketIo } from "../src/realtime";
import { LIMITS } from "../src/security";
import { createTestContext, pickShowtime, registerUser, TEST_JWT_SECRET, type TestContext } from "./helpers";

const METRICS_TOKEN = "metrics-token-for-tests-0123456789";
let ctx: TestContext;
let url: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  ctx = await createTestContext({
    config: { rateLimit: true, metricsToken: METRICS_TOKEN },
    realtime: (app) => attachSocketIo(app, ["http://localhost:5173"], app.metrics),
  });
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});

afterEach(() => {
  while (sockets.length) sockets.pop()!.disconnect();
});

afterAll(async () => {
  await ctx.close();
});

const base64url = (value: string | Buffer): string => Buffer.from(value).toString("base64url");

describe("request budgets", () => {
  it("throttles repeated login attempts for one account from one address, but not other accounts", async () => {
    const attempt = (email: string) =>
      ctx.app.inject({ method: "POST", url: "/auth/login", remoteAddress: "10.1.1.1", payload: { email, password: "wrong-password" } });
    for (let index = 0; index < LIMITS.login.max; index += 1) expect((await attempt("victim@example.com")).statusCode).toBe(401);

    const blocked = await attempt("victim@example.com");
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: "rate_limited", details: { retryAfterSeconds: expect.any(Number) } });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

    expect((await attempt("someone-else@example.com")).statusCode).toBe(401);
  });

  it("counts signed-in mutations per account and leaves other accounts alone", async () => {
    const showtimeId = await pickShowtime(ctx, 2);
    const busy = await registerUser(ctx.app);
    const calm = await registerUser(ctx.app);
    const release = (user: typeof busy) =>
      ctx.app.inject({ method: "DELETE", url: `/showtimes/${showtimeId}/holds`, headers: user.auth, remoteAddress: "10.2.2.2" });
    for (let index = 0; index < LIMITS.mutate.max; index += 1) expect((await release(busy)).statusCode).toBe(200);
    expect((await release(busy)).statusCode).toBe(429);
    expect((await release(calm)).statusCode).toBe(200);
  });

  it("never throttles the health and readiness probes", async () => {
    for (let index = 0; index < LIMITS.global.max + 20; index += 1) {
      expect((await ctx.app.inject({ method: "GET", url: "/health", remoteAddress: "10.3.3.3" })).statusCode).toBe(200);
    }
    expect((await ctx.app.inject({ method: "GET", url: "/ready" })).json()).toEqual({ status: "ready" });
  });
});

describe("headers, ids and body size", () => {
  it("sends hardening headers and echoes a sane request id but replaces a hostile one", async () => {
    const plain = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(plain.headers["x-content-type-options"]).toBe("nosniff");
    expect(plain.headers["x-frame-options"]).toBeDefined();
    expect(plain.headers["x-powered-by"]).toBeUndefined();

    const honoured = await ctx.app.inject({ method: "GET", url: "/health", headers: { "x-request-id": "trace-12345678" } });
    expect(honoured.headers["x-request-id"]).toBe("trace-12345678");
    const replaced = await ctx.app.inject({ method: "GET", url: "/health", headers: { "x-request-id": 'bad id"\nwith newline' } });
    expect(replaced.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("rejects oversized request bodies", async () => {
    const response = await ctx.app.inject({
      method: "POST",
      url: "/auth/login",
      remoteAddress: "10.4.4.4",
      payload: { email: "a@example.com", password: "x".repeat(40_000) },
    });
    expect(response.statusCode).toBe(413);
  });
});

describe("tokens", () => {
  const claims = (sub: string) => ({ sub, role: "admin", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600 });

  it("rejects an unsigned token and a token signed with a different algorithm, even with the right secret", async () => {
    const user = await registerUser(ctx.app);
    const payload = base64url(JSON.stringify(claims(user.id)));

    const unsigned = `${base64url(JSON.stringify({ alg: "none", typ: "JWT" }))}.${payload}.`;
    const header512 = base64url(JSON.stringify({ alg: "HS512", typ: "JWT" }));
    const hs512 = `${header512}.${payload}.${base64url(createHmac("sha512", TEST_JWT_SECRET).update(`${header512}.${payload}`).digest())}`;
    const header256 = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const hs256 = `${header256}.${payload}.${base64url(createHmac("sha256", TEST_JWT_SECRET).update(`${header256}.${payload}`).digest())}`;

    const call = (token: string) => ctx.app.inject({ method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${token}` } });
    expect((await call(unsigned)).statusCode).toBe(401);
    expect((await call(hs512)).statusCode).toBe(401);
    expect((await call(hs256)).statusCode).toBe(200);
  });

  it("answers an unknown email exactly like a wrong password", async () => {
    const registered = await registerUser(ctx.app);
    void registered;
    const wrong = await ctx.app.inject({ method: "POST", url: "/auth/login", remoteAddress: "10.5.5.5", payload: { email: "nobody@example.com", password: "whatever-123" } });
    const alsoWrong = await ctx.app.inject({ method: "POST", url: "/auth/login", remoteAddress: "10.5.5.6", payload: { email: "demo@cineview.test", password: "whatever-123" } });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual(alsoWrong.json());
  });
});

describe("operations endpoints", () => {
  it("protects /metrics with the token and reports traffic", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/metrics", headers: { authorization: "Bearer wrong-token-wrong-token" } })).statusCode).toBe(401);
    await ctx.app.inject({ method: "GET", url: "/movies" });
    const response = await ctx.app.inject({ method: "GET", url: "/metrics", headers: { authorization: `Bearer ${METRICS_TOKEN}` } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/plain");
    expect(response.body).toMatch(/cineview_http_requests_total\{method="GET",route="\/movies",status="200"\} \d+/);
    expect(response.body).toContain("cineview_http_request_duration_seconds_bucket");
    expect(response.body).toContain("cineview_socket_connections");
  });

  it("does not expose /metrics at all when no token is configured", async () => {
    const plain = await createTestContext();
    try {
      expect((await plain.app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(404);
    } finally {
      await plain.close();
    }
  });
});

describe("configuration", () => {
  const production = { NODE_ENV: "production", JWT_SECRET: "x".repeat(40), DATABASE_URL: "postgres://db/cineview", CORS_ORIGINS: "https://shop.example" };

  it("refuses unsafe production settings", () => {
    expect(() => loadConfig({ ...production, JWT_SECRET: "short" })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...production, CORS_ORIGINS: undefined })).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig({ ...production, METRICS_TOKEN: "tiny" })).toThrow(/METRICS_TOKEN/);
  });

  it("defaults to safe values: limits on, no proxy trust, demo payments off in production", () => {
    const config = loadConfig(production);
    expect(config).toMatchObject({ rateLimit: true, trustProxy: false, allowDemoPayments: false, metricsToken: null });
    expect(loadConfig({ ...production, ALLOW_DEMO_PAYMENTS: "true", TRUST_PROXY: "1", RATE_LIMIT: "off" })).toMatchObject({
      allowDemoPayments: true,
      trustProxy: true,
      rateLimit: false,
    });
    expect(loadConfig({}).allowDemoPayments).toBe(true);
  });
});

describe("socket abuse limits", () => {
  const open = async (options: { origin?: string } = {}): Promise<Socket> => {
    const socket = connect(url, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      ...(options.origin ? { extraHeaders: { origin: options.origin } } : {}),
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("connect_error", reject);
    });
    return socket;
  };
  const join = (socket: Socket, id: string) => socket.timeout(3000).emitWithAck(SOCKET_EVENTS.join, id) as Promise<JoinAck>;

  it("only lets pages from allowed origins open a socket", async () => {
    await expect(open({ origin: "https://evil.example" })).rejects.toBeDefined();
    const ok = await open({ origin: "http://localhost:5173" });
    expect(ok.connected).toBe(true);
  });

  it("caps how many showtime rooms one socket can watch", async () => {
    const socket = await open();
    const ids = await Promise.all([0, 1, 2, 3, 4].map((skip) => pickShowtime(ctx, skip)));
    for (let index = 0; index < SOCKET_LIMITS.maxShowtimeRooms; index += 1) expect((await join(socket, ids[index]!)).ok).toBe(true);
    expect((await join(socket, ids[SOCKET_LIMITS.maxShowtimeRooms]!)).ok).toBe(false);
    expect((await join(socket, ids[0]!)).ok).toBe(true);
  });

  it("answers a flood of joins with refusals and then drops the connection", async () => {
    const socket = await open();
    const id = await pickShowtime(ctx, 0);
    const closed = new Promise<void>((resolve) => socket.once("disconnect", () => resolve()));
    const answers: boolean[] = [];
    for (let index = 0; index < SOCKET_LIMITS.eventsPerWindow + 5; index += 1) answers.push((await join(socket, id)).ok);
    expect(answers.slice(0, SOCKET_LIMITS.eventsPerWindow).every(Boolean)).toBe(true);
    expect(answers.slice(SOCKET_LIMITS.eventsPerWindow).every((ok) => !ok)).toBe(true);

    for (let index = 0; index < SOCKET_LIMITS.abusiveEvents; index += 1) socket.emit(SOCKET_EVENTS.leave, id);
    await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(new Error("socket was not dropped")), 3000))]);
    expect(socket.connected).toBe(false);
  });
});
