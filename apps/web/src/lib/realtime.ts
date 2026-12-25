import { io, type Socket } from "socket.io-client";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "");

/** Same-origin `/api/socket.io` in development (the dev server proxies it); an absolute API URL in production. */
export function connectRealtime(token: string | null): Socket {
  return io(API_URL ?? window.location.origin, {
    path: API_URL ? "/socket.io" : "/api/socket.io",
    auth: token ? { token } : {},
    transports: ["websocket", "polling"],
    reconnectionDelayMax: 8000,
  });
}
