import type { HoldDto, HoldExpiredEvent, SeatDelta, SeatStatus, SeatStateResponse, ShowtimeDetail } from "@cineview/shared";
import { create } from "zustand";
import { ApiRequestError, api } from "../lib/api";
import { formatCents } from "../lib/format";
import { LAYOUT_FINGERPRINT, layout, seatById } from "../lib/hall";
import { analysesFor } from "../lib/preference";
import { useAuth } from "./useAuth";
import { useHall } from "./useHall";

export interface Rankings {
  bestOverall: string[];
  bestValue: string[];
  valueRank: Map<string, number>;
  valueIndex: Map<string, number>;
}

function defaultPrices(): Record<string, number> {
  return Object.fromEntries(Object.values(layout.tiers).map((tier) => [tier.id, Math.round(tier.price * 100)]));
}

/**
 * `immersion` is read from the hall store at call time. The first call (while this store is being created) passes 0
 * explicitly: useHall and useShowtime import each other, so neither may touch the other while its module is loading.
 */
export function buildRankings(
  statusById: ReadonlyMap<string, SeatStatus>,
  centsByTier: Record<string, number>,
  immersion: number = useHall.getState().immersion,
): Rankings {
  const analyses = analysesFor(immersion).list;
  const valueIndex = new Map<string, number>();
  for (const analysis of analyses) {
    const seat = seatById.get(analysis.seatId);
    const cents = seat ? (centsByTier[seat.tierId] ?? seat.price * 100) : 0;
    valueIndex.set(analysis.seatId, cents > 0 ? analysis.score.overall / (cents / 100) : 0);
  }
  const ids = analyses.map((analysis) => analysis.seatId);
  const scoreOf = new Map(analyses.map((analysis) => [analysis.seatId, analysis.score.overall]));
  const byValue = [...ids].sort((a, b) => (valueIndex.get(b) ?? 0) - (valueIndex.get(a) ?? 0) || a.localeCompare(b));
  const byOverall = [...ids].sort((a, b) => (scoreOf.get(b) ?? 0) - (scoreOf.get(a) ?? 0) || a.localeCompare(b));
  const open = (id: string): boolean => (statusById.get(id) ?? "available") === "available";
  return {
    bestOverall: byOverall.filter(open),
    bestValue: byValue.filter(open),
    valueRank: new Map(byValue.map((id, index) => [id, index + 1])),
    valueIndex,
  };
}

export interface MyHold {
  seatKeys: string[];
  /** Expiry on the client's clock, corrected for the difference to the server's clock. */
  expiresAt: number;
}

export type HoldResult = "held" | "needs-auth" | "conflict" | "error";

export function toMyHold(hold: HoldDto): MyHold {
  const skew = Date.parse(hold.serverTime) - Date.now();
  return { seatKeys: hold.seatKeys, expiresAt: Date.parse(hold.expiresAt) - skew };
}

export type LoadStatus = "idle" | "loading" | "ready" | "error";

interface ShowtimeState {
  showtimeId: string | null;
  detail: ShowtimeDetail | null;
  loadStatus: LoadStatus;
  error: string | null;
  statusById: ReadonlyMap<string, SeatStatus>;
  centsByTier: Record<string, number>;
  currency: string;
  rankings: Rankings;
  notice: string | null;
  lastSyncedAt: number | null;
  myHold: MyHold | null;
  live: boolean;
  holdBusy: boolean;
  load: (showtimeId: string) => Promise<void>;
  refreshSeats: () => Promise<void>;
  reset: () => void;
  dismissNotice: () => void;
  setLive: (live: boolean) => void;
  applyDelta: (delta: SeatDelta) => void;
  handleHoldExpired: (event: HoldExpiredEvent) => void;
  expireHoldLocally: () => void;
  holdSelected: (onHeld?: () => void) => Promise<HoldResult>;
  releaseMyHold: () => Promise<void>;
  adoptHold: (hold: HoldDto | null) => void;
}

const emptyStatus: ReadonlyMap<string, SeatStatus> = new Map();

function initial(): Pick<
  ShowtimeState,
  "showtimeId" | "detail" | "loadStatus" | "error" | "statusById" | "centsByTier" | "currency" | "rankings" | "notice" | "lastSyncedAt" | "myHold" | "live" | "holdBusy"
> {
  const centsByTier = defaultPrices();
  return {
    showtimeId: null,
    detail: null,
    loadStatus: "idle",
    error: null,
    statusById: emptyStatus,
    centsByTier,
    currency: layout.spec.currency,
    rankings: buildRankings(emptyStatus, centsByTier, 0),
    notice: null,
    lastSyncedAt: null,
    myHold: null,
    live: false,
    holdBusy: false,
  };
}

function toStatusMap(state: SeatStateResponse): Map<string, SeatStatus> {
  const map = new Map<string, SeatStatus>();
  for (const id of state.held) map.set(id, "held");
  for (const id of state.booked) map.set(id, "booked");
  for (const id of state.blocked) map.set(id, "blocked");
  return map;
}

let controller: AbortController | null = null;
/** Bumped by every local hold change, so a slower, older server snapshot can never overwrite a newer one. */
let holdEpoch = 0;

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key) => b.includes(key));
}

function takenNotice(keys: string[]): string {
  return `${keys.length === 1 ? `Seat ${keys[0]} was` : `Seats ${keys.join(", ")} were`} just taken and removed from your selection.`;
}

export const useShowtime = create<ShowtimeState>((set, get) => ({
  ...initial(),

  load: async (showtimeId) => {
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    holdEpoch += 1;
    useHall.getState().resetSession();
    set({ ...initial(), showtimeId, loadStatus: "loading" });
    try {
      const [detail, seatState] = await Promise.all([
        api.showtime(showtimeId, mine.signal),
        api.seatState(showtimeId, mine.signal),
      ]);
      if (detail.layout.fingerprint !== LAYOUT_FINGERPRINT) {
        set({
          loadStatus: "error",
          error: "This showtime uses a hall layout that this version of the app does not know. Please refresh to update.",
        });
        return;
      }
      const centsByTier = { ...defaultPrices(), ...Object.fromEntries(detail.prices.map((price) => [price.tierId, price.priceCents])) };
      const statusById = toStatusMap(seatState);
      set({
        detail,
        loadStatus: "ready",
        statusById,
        centsByTier,
        currency: detail.currency,
        rankings: buildRankings(statusById, centsByTier),
        lastSyncedAt: Date.now(),
      });
      if (seatState.mine.length > 0) {
        void api.myHold(showtimeId, mine.signal).then(
          (result) => {
            if (get().showtimeId === showtimeId) get().adoptHold(result.hold);
          },
          () => undefined,
        );
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message =
        error instanceof ApiRequestError
          ? error.status === 404
            ? "That showtime could not be found."
            : error.message
          : "Something went wrong while loading the hall.";
      set({ loadStatus: "error", error: message });
    }
  },

  refreshSeats: async () => {
    const { showtimeId, loadStatus } = get();
    if (!showtimeId || loadStatus !== "ready") return;
    const epoch = holdEpoch;
    try {
      const seatState = await api.seatState(showtimeId, controller?.signal);
      if (get().showtimeId !== showtimeId || epoch !== holdEpoch) return;
      const statusById = toStatusMap(seatState);
      const { centsByTier, myHold } = get();
      const mineKeys = new Set(seatState.mine);
      const lost = useHall.getState().selected.filter(
        (id) => !mineKeys.has(id) && !myHold?.seatKeys.includes(id) && (statusById.get(id) ?? "available") !== "available",
      );
      set({
        statusById,
        rankings: buildRankings(statusById, centsByTier),
        lastSyncedAt: Date.now(),
        notice: lost.length > 0 ? takenNotice(lost) : get().notice,
      });
      if (lost.length > 0) useHall.getState().removeFromSelection(lost);

      const localKeys = myHold?.seatKeys ?? [];
      if (!sameKeys(localKeys, seatState.mine)) {
        if (seatState.mine.length === 0) get().adoptHold(null);
        else {
          const result = await api.myHold(showtimeId, controller?.signal);
          if (get().showtimeId === showtimeId && epoch === holdEpoch) get().adoptHold(result.hold);
        }
      }
    } catch {
      /* A failed background refresh keeps the last known state; the next poll retries. */
    }
  },

  reset: () => {
    controller?.abort();
    controller = null;
    holdEpoch += 1;
    set(initial());
  },

  dismissNotice: () => set({ notice: null }),
  setLive: (live) => set({ live }),

  applyDelta: (delta) => {
    const { showtimeId, statusById, myHold, centsByTier } = get();
    if (delta.showtimeId !== showtimeId) return;
    const next = new Map(statusById);
    const mine = new Set(myHold?.seatKeys ?? []);
    for (const change of delta.changes) {
      /* Our own seats only ever change through our own actions or the expiry path, never through a stale echo. */
      if (mine.has(change.key) && change.status !== "booked") continue;
      if (change.status === "available") next.delete(change.key);
      else next.set(change.key, change.status);
    }
    const lost = useHall.getState().selected.filter((id) => !mine.has(id) && (next.get(id) ?? "available") !== "available");
    set({
      statusById: next,
      rankings: buildRankings(next, centsByTier),
      lastSyncedAt: Date.now(),
      notice: lost.length > 0 ? takenNotice(lost) : get().notice,
    });
    if (lost.length > 0) useHall.getState().removeFromSelection(lost);
  },

  handleHoldExpired: (event) => {
    if (event.showtimeId !== get().showtimeId || !get().myHold) return;
    get().adoptHold(null);
  },

  expireHoldLocally: () => {
    if (get().myHold) void get().refreshSeats();
  },

  adoptHold: (hold) => {
    holdEpoch += 1;
    const previous = get().myHold;
    const hall = useHall.getState();
    if (hold) {
      const myHold = toMyHold(hold);
      const next = new Map(get().statusById);
      for (const key of myHold.seatKeys) next.set(key, "held");
      set({ myHold, statusById: next, rankings: buildRankings(next, get().centsByTier) });
      hall.setSelection(myHold.seatKeys);
      return;
    }
    if (!previous) return;
    const next = new Map(get().statusById);
    for (const key of previous.seatKeys) if (next.get(key) === "held") next.delete(key);
    set({
      myHold: null,
      statusById: next,
      rankings: buildRankings(next, get().centsByTier),
      notice: "Your hold ended and the seats were released.",
    });
    hall.removeFromSelection(previous.seatKeys);
  },

  holdSelected: async (onHeld) => {
    const { showtimeId } = get();
    const selected = useHall.getState().selected;
    if (!showtimeId || selected.length === 0) return "error";
    if (!useAuth.getState().token) {
      useAuth.getState().openDialog(() => void get().holdSelected(onHeld));
      return "needs-auth";
    }
    set({ holdBusy: true });
    holdEpoch += 1;
    try {
      const { hold } = await api.setHold(showtimeId, selected);
      if (!hold) return "error";
      get().adoptHold(hold);
      onHeld?.();
      return "held";
    } catch (error) {
      holdEpoch += 1;
      if (error instanceof ApiRequestError) {
        if (error.status === 401) {
          useAuth.getState().openDialog(() => void get().holdSelected(onHeld));
          return "needs-auth";
        }
        if (error.code === "seats_unavailable") {
          const conflicts = ((error.details as { conflicts?: string[] } | undefined)?.conflicts ?? []).filter(Boolean);
          set({ notice: conflicts.length > 0 ? takenNotice(conflicts) : error.message });
          useHall.getState().removeFromSelection(conflicts);
          void get().refreshSeats();
          return "conflict";
        }
        set({ notice: error.message });
      } else {
        set({ notice: "Could not hold your seats. Please try again." });
      }
      return "error";
    } finally {
      set({ holdBusy: false });
    }
  },

  releaseMyHold: async () => {
    const { showtimeId, myHold } = get();
    const hall = useHall.getState();
    if (!showtimeId || !myHold) {
      hall.clearSelection();
      return;
    }
    set({ holdBusy: true });
    holdEpoch += 1;
    try {
      await api.releaseHold(showtimeId);
      holdEpoch += 1;
      const next = new Map(get().statusById);
      for (const key of myHold.seatKeys) next.delete(key);
      set({ myHold: null, statusById: next, rankings: buildRankings(next, get().centsByTier) });
      hall.clearSelection();
    } catch (error) {
      set({ notice: error instanceof ApiRequestError ? error.message : "Could not release your seats." });
    } finally {
      set({ holdBusy: false });
    }
  },
}));

export function useSeatCents(tierId: string): number {
  return useShowtime((state) => state.centsByTier[tierId] ?? 0);
}

export function useMoney(): (cents: number) => string {
  const currency = useShowtime((state) => state.currency);
  return (cents) => formatCents(cents, currency);
}

