import { SOCKET_EVENTS, type HoldExpiredEvent, type JoinAck, type SeatChange, type SeatDelta } from "@cineview/shared";
import type { FastifyInstance } from "fastify";
import { Server } from "socket.io";
import { z } from "zod";
import type { Metrics } from "./metrics";

export interface Realtime {
  /** Tells everyone viewing the showtime that these seats changed state. Call only after the transaction committed. */
  publishChanges(showtimeId: string, changes: SeatChange[]): void;
  /** Tells one user that their hold ran out. */
  notifyHoldExpired(userId: string, event: HoldExpiredEvent): void;
  close(): Promise<void>;
}

export const NullRealtime: Realtime = {
  publishChanges: () => undefined,
  notifyHoldExpired: () => undefined,
  close: async () => undefined,
};

const joinPayload = z.uuid();
export const showtimeRoom = (showtimeId: string): string => `showtime:${showtimeId}`;
export const userRoom = (userId: string): string => `user:${userId}`;

/**
 * Single-node Socket.IO hub. Clients join a showtime room, then receive seat deltas.
 * Deltas are best-effort: the client always re-fetches the full state after (re)connecting,
 * so a missed event can never leave it permanently wrong.
 */
/** Join and leave messages a single socket may send per window, and how many showtime rooms it may sit in. */
export const SOCKET_LIMITS = { eventsPerWindow: 30, windowMs: 10_000, abusiveEvents: 120, maxShowtimeRooms: 4 } as const;

export function attachSocketIo(app: FastifyInstance, corsOrigins: string[], metrics?: Metrics): Realtime {
  const io = new Server(app.server, {
    cors: { origin: corsOrigins },
    serveClient: false,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    // Messages here are a uuid at most, so anything large is not a real client.
    maxHttpBufferSize: 4 * 1024,
    // Browsers always send Origin; a page on another site must not be able to open a socket for a visitor.
    // Non-browser clients send none and are let through: they hold no ambient credentials to abuse.
    allowRequest: (request, callback) => {
      const origin = request.headers.origin;
      callback(null, origin === undefined || corsOrigins.includes(origin));
    },
  });

  io.use((socket, next) => {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof token === "string" && token.length > 0) {
      try {
        const payload = app.jwt.verify<{ sub: string }>(token);
        socket.data.userId = payload.sub;
      } catch {
        /* An invalid token degrades to an anonymous viewer; it never blocks watching a hall. */
      }
    }
    next();
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string | undefined;
    if (userId) void socket.join(userRoom(userId));
    metrics?.socketConnections.add(1);
    socket.on("disconnect", () => metrics?.socketConnections.add(-1));

    // A fixed-window budget per socket. Normal clients send a handful of messages in total.
    let windowStart = Date.now();
    let inWindow = 0;
    const overBudget = (): boolean => {
      const now = Date.now();
      if (now - windowStart >= SOCKET_LIMITS.windowMs) {
        windowStart = now;
        inWindow = 0;
      }
      inWindow += 1;
      if (inWindow > SOCKET_LIMITS.abusiveEvents) socket.disconnect(true);
      return inWindow > SOCKET_LIMITS.eventsPerWindow;
    };

    socket.on(SOCKET_EVENTS.join, (payload: unknown, ack?: unknown) => {
      const reply = typeof ack === "function" ? (ack as (answer: JoinAck) => void) : undefined;
      if (overBudget()) {
        metrics?.socketEvents.inc({ kind: "rate_limited" });
        reply?.({ ok: false });
        return;
      }
      const parsed = joinPayload.safeParse(payload);
      const room = parsed.success ? showtimeRoom(parsed.data) : null;
      if (!room) {
        metrics?.socketEvents.inc({ kind: "rejected" });
        reply?.({ ok: false });
        return;
      }
      const joined = [...socket.rooms].filter((name) => name.startsWith("showtime:"));
      if (!joined.includes(room) && joined.length >= SOCKET_LIMITS.maxShowtimeRooms) {
        metrics?.socketEvents.inc({ kind: "rejected" });
        reply?.({ ok: false });
        return;
      }
      void socket.join(room);
      metrics?.socketEvents.inc({ kind: "join" });
      reply?.({ ok: true });
    });

    socket.on(SOCKET_EVENTS.leave, (payload: unknown) => {
      if (overBudget()) return;
      const parsed = joinPayload.safeParse(payload);
      if (parsed.success) void socket.leave(showtimeRoom(parsed.data));
    });
  });

  return {
    publishChanges(showtimeId, changes) {
      if (changes.length === 0) return;
      const delta: SeatDelta = { showtimeId, changes, serverTime: new Date().toISOString() };
      io.to(showtimeRoom(showtimeId)).emit(SOCKET_EVENTS.delta, delta);
      metrics?.deltasPublished.inc();
    },
    notifyHoldExpired(userId, event) {
      io.to(userRoom(userId)).emit(SOCKET_EVENTS.holdExpired, event);
    },
    close: () =>
      new Promise<void>((resolve) => {
        void io.close(() => resolve());
      }),
  };
}
