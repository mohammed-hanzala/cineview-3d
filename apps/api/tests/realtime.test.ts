import { SOCKET_EVENTS, type HoldExpiredEvent, type JoinAck, type SeatDelta } from "@cineview/shared";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { attachSocketIo } from "../src/realtime";
import { runSweep } from "../src/services/sweeper";
import {
  createTestContext,
  expireHolds,
  freeSeatKeys,
  holdRequest,
  pickShowtime,
  registerUser,
  type TestContext,
  type TestUser,
} from "./helpers";

let ctx: TestContext;
let url: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  ctx = await createTestContext({ realtime: (app) => attachSocketIo(app, ["http://localhost:5173"]) });
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});

afterEach(() => {
  while (sockets.length) sockets.pop()!.disconnect();
});

afterAll(async () => {
  await ctx.close();
});

async function client(token?: string): Promise<Socket> {
  const socket = connect(url, { auth: token ? { token } : {}, transports: ["websocket"], forceNew: true });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });
  return socket;
}

function join(socket: Socket, showtimeId: string): Promise<JoinAck> {
  return socket.timeout(3000).emitWithAck(SOCKET_EVENTS.join, showtimeId) as Promise<JoinAck>;
}

function nextEvent<T>(socket: Socket, event: string, ms = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function stays<T>(socket: Socket, event: string, ms = 600): Promise<boolean> {
  return new Promise((resolve) => {
    const handler = (): void => resolve(false);
    socket.once(event, handler as (payload: T) => void);
    setTimeout(() => {
      socket.off(event, handler);
      resolve(true);
    }, ms);
  });
}

describe("socket hub", () => {
  it("pushes a delta to viewers of the showtime and to nobody else", async () => {
    const showtimeId = await pickShowtime(ctx);
    const otherShowtime = await pickShowtime(ctx, 1);
    const [seat] = await freeSeatKeys(ctx, showtimeId, 1, 5);
    const holder = await registerUser(ctx.app);

    const watcher = await client();
    const elsewhere = await client();
    expect(await join(watcher, showtimeId)).toEqual({ ok: true });
    expect(await join(elsewhere, otherShowtime)).toEqual({ ok: true });

    const deltaPromise = nextEvent<SeatDelta>(watcher, SOCKET_EVENTS.delta);
    const quiet = stays(elsewhere, SOCKET_EVENTS.delta);
    expect((await holdRequest(ctx, showtimeId, holder, [seat!])).statusCode).toBe(200);

    const delta = await deltaPromise;
    expect(delta.showtimeId).toBe(showtimeId);
    expect(delta.changes).toEqual([{ key: seat, status: "held" }]);
    expect(await quiet).toBe(true);
  });

  it("rejects a malformed join without dropping the connection", async () => {
    const socket = await client();
    expect(await join(socket, "not-a-uuid")).toEqual({ ok: false });
    expect(socket.connected).toBe(true);
  });

  it("stops deltas after leaving a showtime", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [seat] = await freeSeatKeys(ctx, showtimeId, 1, 15);
    const holder = await registerUser(ctx.app);
    const watcher = await client();
    await join(watcher, showtimeId);
    watcher.emit(SOCKET_EVENTS.leave, showtimeId);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const quiet = stays(watcher, SOCKET_EVENTS.delta);
    await holdRequest(ctx, showtimeId, holder, [seat!]);
    expect(await quiet).toBe(true);
  });

  it("tells only the former holder when a hold expires, and everyone the seat is free", async () => {
    const showtimeId = await pickShowtime(ctx);
    const [seat] = await freeSeatKeys(ctx, showtimeId, 1, 25);
    const holder: TestUser = await registerUser(ctx.app);
    const bystander: TestUser = await registerUser(ctx.app);

    const holderSocket = await client(holder.token);
    const bystanderSocket = await client(bystander.token);
    const anonymous = await client();
    for (const socket of [holderSocket, bystanderSocket, anonymous]) await join(socket, showtimeId);

    await holdRequest(ctx, showtimeId, holder, [seat!]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await expireHolds(ctx, showtimeId, holder.id);

    const expiredForHolder = nextEvent<HoldExpiredEvent>(holderSocket, SOCKET_EVENTS.holdExpired);
    const releasedForAnonymous = nextEvent<SeatDelta>(anonymous, SOCKET_EVENTS.delta);
    const bystanderQuiet = stays(bystanderSocket, SOCKET_EVENTS.holdExpired);
    await runSweep(ctx.handle.db, ctx.realtime);

    expect(await expiredForHolder).toEqual({ showtimeId, seatKeys: [seat] });
    expect((await releasedForAnonymous).changes).toEqual([{ key: seat, status: "available" }]);
    expect(await bystanderQuiet).toBe(true);
  });

  it("treats an invalid token as an anonymous viewer instead of refusing the connection", async () => {
    const socket = await client("garbage");
    expect(socket.connected).toBe(true);
  });
});
