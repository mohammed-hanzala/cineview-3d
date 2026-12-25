import type { SeatAnalysis } from "./scoring";
import type { GeneratedLayout } from "./types";

export interface SeatGroup {
  /** Seat ids from one end of the run to the other, in `neighbors.right` order. */
  seatIds: string[];
  row: string;
  /** Mean overall score of the seats in the group. */
  score: number;
  /** Lowest overall score in the group: a group is only as good as its worst seat. */
  worstScore: number;
  /** Sum of the seat prices, in the same unit as `priceOf`. */
  total: number;
}

export interface GroupQuery {
  /** Number of seats that must sit together, at least 1. */
  size: number;
  /** Seats that may be offered, normally the ones nobody has taken. */
  isOpen: (seatId: string) => boolean;
  /** Price of one seat. Defaults to the seat's catalogue price. */
  priceOf?: (seatId: string) => number;
  /** Groups with any seat above this price are dropped. */
  maxSeatPrice?: number;
  /** How many groups to return, best first. Default 3. */
  limit?: number;
  /** Return at most one group per row, so the answers are genuinely different options. Default true. */
  onePerRow?: boolean;
}

/**
 * Finds runs of neighbouring seats in the same row and aisle-separated block that are all open,
 * and ranks them by the mean viewing score. Ties break on the lower total price, then on the
 * first seat id, so the answer is deterministic.
 */
export function findBestGroups(layout: GeneratedLayout, analyses: SeatAnalysis[], query: GroupQuery): SeatGroup[] {
  const size = Math.max(1, Math.floor(query.size));
  const limit = query.limit ?? 3;
  const onePerRow = query.onePerRow ?? true;
  const scoreOf = new Map(analyses.map((analysis) => [analysis.seatId, analysis.score.overall]));
  const seatById = new Map(layout.seats.map((seat) => [seat.id, seat]));
  const priceOf = query.priceOf ?? ((id: string) => seatById.get(id)?.price ?? 0);

  const usable = (id: string | undefined): boolean => {
    if (!id) return false;
    const seat = seatById.get(id);
    if (!seat || seat.blocked || !query.isOpen(id)) return false;
    return query.maxSeatPrice === undefined || priceOf(id) <= query.maxSeatPrice;
  };

  const hasLeftNeighbour = new Set<string>();
  for (const seat of layout.seats) {
    const right = seat.neighbors.right ? seatById.get(seat.neighbors.right) : undefined;
    if (right && right.rowIndex === seat.rowIndex && right.block === seat.block) hasLeftNeighbour.add(right.id);
  }

  const groups: SeatGroup[] = [];
  for (const start of layout.seats) {
    if (hasLeftNeighbour.has(start.id)) continue;
    // `start` is the left end of a run of seats within one block of one row.
    const run: string[] = [];
    let cursor: string | undefined = start.id;
    while (cursor) {
      const seat = seatById.get(cursor);
      if (!seat || seat.rowIndex !== start.rowIndex || seat.block !== start.block) break;
      run.push(cursor);
      cursor = seat.neighbors.right;
    }
    for (let from = 0; from + size <= run.length; from += 1) {
      const ids = run.slice(from, from + size);
      if (!ids.every(usable)) continue;
      const scores = ids.map((id) => scoreOf.get(id) ?? 0);
      groups.push({
        seatIds: ids,
        row: start.row,
        score: scores.reduce((sum, value) => sum + value, 0) / size,
        worstScore: Math.min(...scores),
        total: ids.reduce((sum, id) => sum + priceOf(id), 0),
      });
    }
  }

  groups.sort(
    (a, b) =>
      b.score - a.score || a.total - b.total || (a.seatIds[0] as string).localeCompare(b.seatIds[0] as string),
  );
  if (!onePerRow) return groups.slice(0, limit);
  const seenRows = new Set<string>();
  const picked: SeatGroup[] = [];
  for (const group of groups) {
    if (seenRows.has(group.row)) continue;
    seenRows.add(group.row);
    picked.push(group);
    if (picked.length >= limit) break;
  }
  return picked;
}
