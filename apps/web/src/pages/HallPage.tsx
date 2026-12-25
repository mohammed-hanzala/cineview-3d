import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { SOCKET_EVENTS, type HoldExpiredEvent, type JoinAck, type SeatDelta } from "@cineview/shared";
import { connectRealtime } from "../lib/realtime";
import { useSeatAudio } from "../three/audio/useSeatAudio";
import "../state/wireStores";
import { useDockInset } from "../lib/useDockInset";
import { useTitle } from "../lib/useTitle";
import { useAuth } from "../state/useAuth";
import { useShowtime } from "../state/useShowtime";
import { useHall } from "../state/useHall";
import { Scene } from "../three/Scene";
import { SeatMap2D } from "../ui/SeatMap2D";
import { screenPlayer } from "../three/video/ScreenPlayer";
import { Brand, Legend, Notice, SelectionTray } from "../ui/Hud";
import { SeatPanel } from "../ui/SeatPanel";
import { useKeyboard } from "../ui/useKeyboard";
import { Spinner, StatusMessage } from "./chrome";

const POLL_INTERVAL_MS = 30_000;
const FALLBACK_TRAILER = "/trailer.mp4";

export default function HallPage() {
  const { id = "" } = useParams();
  const loadStatus = useShowtime((state) => state.loadStatus);
  const error = useShowtime((state) => state.error);
  const detail = useShowtime((state) => state.detail);
  const token = useAuth((state) => state.token);
  const holdDeadline = useShowtime((state) => state.myHold?.expiresAt ?? null);
  const view = useHall((state) => state.view);
  useTitle(detail ? `Choose seats · ${detail.movie.title}` : null);
  useKeyboard();
  useSeatAudio();
  const dockRef = useDockInset();

  useEffect(() => {
    void useShowtime.getState().load(id);
    return () => useShowtime.getState().reset();
  }, [id]);

  useEffect(() => {
    if (loadStatus !== "ready") return;
    const refresh = (): void => void useShowtime.getState().refreshSeats();
    const timer = window.setInterval(refresh, POLL_INTERVAL_MS);
    const onVisible = (): void => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadStatus]);

  useEffect(() => {
    if (loadStatus !== "ready") return;
    const socket = connectRealtime(token);
    const store = useShowtime.getState();
    /* Join first, then fetch the full state: anything that changes in between arrives as a delta. */
    const subscribe = (): void => {
      socket.emit(SOCKET_EVENTS.join, id, (ack: JoinAck) => {
        if (!ack?.ok) return;
        useShowtime.getState().setLive(true);
        void useShowtime.getState().refreshSeats();
      });
    };
    socket.on("connect", subscribe);
    socket.on("disconnect", () => useShowtime.getState().setLive(false));
    socket.on(SOCKET_EVENTS.delta, (delta: SeatDelta) => useShowtime.getState().applyDelta(delta));
    socket.on(SOCKET_EVENTS.holdExpired, (event: HoldExpiredEvent) => useShowtime.getState().handleHoldExpired(event));
    return () => {
      socket.emit(SOCKET_EVENTS.leave, id);
      socket.removeAllListeners();
      socket.disconnect();
      store.setLive(false);
    };
  }, [loadStatus, id, token]);

  useEffect(() => {
    if (holdDeadline === null) return;
    const timer = window.setTimeout(() => useShowtime.getState().expireHoldLocally(), Math.max(0, holdDeadline - Date.now()) + 1200);
    return () => window.clearTimeout(timer);
  }, [holdDeadline]);

  // The flat seat map has no screen, so the trailer is not fetched at all.
  const trailerUrl = detail && view === "3d" ? (detail.movie.trailerUrl ?? FALLBACK_TRAILER) : null;
  useEffect(() => {
    if (!trailerUrl) return;
    void screenPlayer.setTrailer(trailerUrl);
    screenPlayer.play();
    return () => {
      screenPlayer.pause();
      void screenPlayer.setTrailer(null);
    };
  }, [trailerUrl]);

  if (loadStatus === "error") {
    return (
      <div className="h-full bg-[#07080c]">
        <StatusMessage
          title="Could not open this hall"
          body={error ?? undefined}
          action={
            <>
              <Link to="/" className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold hover:bg-white/10">
                All movies
              </Link>
              <button
                type="button"
                onClick={() => void useShowtime.getState().load(id)}
                className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300"
              >
                Try again
              </button>
            </>
          }
        />
      </div>
    );
  }

  if (view === "2d") {
    return (
      <div className="flex h-full flex-col overflow-y-auto bg-[#05060a] md:flex-row md:overflow-hidden">
        {loadStatus !== "ready" ? (
          <main id="main" className="flex flex-1 items-center justify-center">
            <h1 className="sr-only">Choose seats</h1>
            <Spinner label="Opening the hall…" />
          </main>
        ) : (
          <>
            <main id="main" tabIndex={-1} aria-labelledby="hall-title" className="flex min-h-[62dvh] flex-1 flex-col outline-none md:min-h-0">
              <h1 id="hall-title" className="sr-only">
                {detail ? `Choose seats for ${detail.movie.title}` : "Choose seats"}
              </h1>
              <header className="p-3 sm:p-5">
                <Brand />
              </header>
              <div className="min-h-0 flex-1 px-2 sm:px-5">
                <SeatMap2D />
              </div>
            </main>
            <aside
              aria-label="Selection and seat details"
              className="flex flex-col gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5 md:w-[400px] md:shrink-0 md:overflow-y-auto"
            >
              <SelectionTray />
              <Legend always />
              <Notice />
              <SeatPanel />
            </aside>
          </>
        )}
      </div>
    );
  }

  return (
    <main id="main" tabIndex={-1} className="relative h-full w-full overflow-hidden bg-[#05060a] outline-none">
      <h1 className="sr-only">{detail ? `Choose seats for ${detail.movie.title}` : "Choose seats"}</h1>
      <button type="button" className="skip-link" onClick={() => useHall.getState().setView("2d")}>
        Use the accessible 2D seat map
      </button>
      <div className="absolute inset-0">
        <Scene />
      </div>
      {loadStatus !== "ready" ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#05060a]">
          <Spinner label="Opening the hall…" />
        </div>
      ) : (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 sm:p-5">
          <header className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-3">
              <Brand />
              <Legend />
            </div>
            <SelectionTray />
          </header>
          <footer ref={dockRef} className="flex flex-col gap-2 pb-[env(safe-area-inset-bottom)]">
            <Notice />
            <SeatPanel />
          </footer>
        </div>
      )}
    </main>
  );
}
