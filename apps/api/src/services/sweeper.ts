import type { SeatChange } from "@cineview/shared";
import type { Db } from "../db/client";
import type { Metrics } from "../metrics";
import type { Realtime } from "../realtime";
import { sweepExpiredHolds } from "./holds";

export interface SweepSummary {
  released: number;
}

/** Releases expired holds and tells viewers (deltas) and the former holders (hold:expired). */
export async function runSweep(db: Db, realtime: Realtime): Promise<SweepSummary> {
  const expired = await sweepExpiredHolds(db);
  const byShowtime = new Map<string, SeatChange[]>();
  const byUser = new Map<string, Map<string, string[]>>();
  for (const hold of expired) {
    const changes = byShowtime.get(hold.showtimeId) ?? [];
    changes.push({ key: hold.seatKey, status: "available" });
    byShowtime.set(hold.showtimeId, changes);
    if (hold.userId) {
      const perShowtime = byUser.get(hold.userId) ?? new Map<string, string[]>();
      const keys = perShowtime.get(hold.showtimeId) ?? [];
      keys.push(hold.seatKey);
      perShowtime.set(hold.showtimeId, keys);
      byUser.set(hold.userId, perShowtime);
    }
  }
  for (const [showtimeId, changes] of byShowtime) realtime.publishChanges(showtimeId, changes);
  for (const [userId, perShowtime] of byUser) {
    for (const [showtimeId, seatKeys] of perShowtime) realtime.notifyHoldExpired(userId, { showtimeId, seatKeys });
  }
  return { released: expired.length };
}

export function startSweeper(
  db: Db,
  realtime: Realtime,
  intervalMs: number,
  onError: (error: unknown) => void,
  metrics?: Metrics,
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runSweep(db, realtime)
      .then((summary) => {
        metrics?.sweeperRuns.inc({ result: "ok" });
        metrics?.holdsReleased.inc({}, summary.released);
      })
      .catch((error: unknown) => {
        metrics?.sweeperRuns.inc({ result: "error" });
        onError(error);
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
