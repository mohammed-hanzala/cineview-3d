import { hallHalfWidth } from "./hall";
import { DEG, round4, rowLabel } from "./math";
import { solveRake } from "./rake";
import { computeScreen } from "./screen";
import { validateSpec } from "./spec";
import type {
  AisleGeom,
  GeneratedLayout,
  LayoutSpec,
  RowGeom,
  SeatBlock,
  SeatGeom,
  TierSpec,
} from "./types";
import { validateLayout } from "./validate";

/** Depth added behind the last seat arc before the back landing begins. */
const BACK_OF_SEAT_MARGIN = 0.65;

export class LayoutSpecError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid LayoutSpec: ${problems.join("; ")}`);
    this.name = "LayoutSpecError";
    this.problems = problems;
  }
}

interface Interval {
  lo: number;
  hi: number;
  block: number;
}

/**
 * Deterministic concentric-arc generator.
 *
 * Rows are arcs centred on the screen centre line (x = 0, z = 0), so every seat in a row is
 * equidistant from the focal point and shares one rake height. Aisles are straight strips of
 * constant width laid along radial lines. The same input always yields the same output.
 */
export function generateLayout(spec: LayoutSpec): GeneratedLayout {
  const problems = validateSpec(spec);
  if (problems.length > 0) throw new LayoutSpecError(problems);

  const screen = computeScreen(spec.screen);
  const tiers: Record<string, TierSpec> = Object.fromEntries(spec.tiers.map((tier) => [tier.id, tier]));
  const rowTiers: TierSpec[] = spec.rowGroups.flatMap((group) =>
    Array.from({ length: group.rows }, () => tiers[group.tierId] as TierSpec),
  );

  const radii: number[] = [];
  rowTiers.forEach((tier, index) => {
    radii.push(round4(index === 0 ? spec.seating.firstRowDistance : (radii[index - 1] as number) + tier.rowPitch));
  });

  const rake = solveRake(radii, spec.rake, spec.seating.eyeHeight, screen.bottomY);

  const aisleAngles = [...spec.seating.aisleAnglesDeg].sort((a, b) => a - b).map((deg) => deg * DEG);
  const aisles: AisleGeom[] = aisleAngles.map((angle) => ({ angle, width: spec.seating.aisleWidth }));
  const aisleHalf = spec.seating.aisleWidth / 2;
  const maxHalfAngle = spec.seating.maxHalfAngleDeg * DEG;

  const accessible = new Set(spec.accessibleSeats);
  const blocked = new Set(spec.blockedSeats);

  const seatIntervals = (radius: number, pitch: number): Interval[] => {
    const edgeGap = (theta: number): number =>
      hallHalfWidth(spec.hall, radius * Math.cos(theta)) -
      spec.hall.wallAisleWidth -
      (radius * Math.sin(theta) + pitch / 2);
    let limit = maxHalfAngle;
    if (edgeGap(0) < 0) {
      limit = 0;
    } else if (edgeGap(maxHalfAngle) < 0) {
      let lo = 0;
      let hi = maxHalfAngle;
      for (let i = 0; i < 48; i += 1) {
        const mid = (lo + hi) / 2;
        if (edgeGap(mid) >= 0) lo = mid;
        else hi = mid;
      }
      limit = lo;
    }

    const intervals: Interval[] = [];
    let cursor = -limit;
    aisleAngles.forEach((angle, block) => {
      const half = Math.asin(Math.min(1, (aisleHalf + spec.seating.aisleClearance) / radius));
      const hi = Math.min(angle - half, limit);
      if (hi - cursor > 0) intervals.push({ lo: cursor, hi, block });
      cursor = Math.max(cursor, angle + half);
    });
    if (limit - cursor > 0) intervals.push({ lo: cursor, hi: limit, block: aisleAngles.length });
    return intervals;
  };

  const rows: RowGeom[] = [];
  const seats: SeatGeom[] = [];
  const rowSeatIds: string[][] = [];

  rowTiers.forEach((tier, rowIndex) => {
    const radius = radii[rowIndex] as number;
    const rakeRow = rake[rowIndex]!;
    const label = rowLabel(rowIndex);
    const blocks: SeatBlock[] = [];
    const placements: { theta: number; block: number }[] = [];

    for (const interval of seatIntervals(radius, tier.seatPitch)) {
      const count = Math.floor((radius * (interval.hi - interval.lo) + 1e-9) / tier.seatPitch);
      if (count <= 0) continue;
      const mid = (interval.lo + interval.hi) / 2;
      const step = tier.seatPitch / radius;
      for (let k = 0; k < count; k += 1) {
        placements.push({ theta: mid + (k - (count - 1) / 2) * step, block: interval.block });
      }
      blocks.push({ lo: round4(interval.lo), hi: round4(interval.hi), count });
    }

    const ids: string[] = [];
    placements.forEach((placement, k) => {
      const number = k + 1;
      const id = `${label}${number}`;
      const sin = Math.sin(placement.theta);
      const cos = Math.cos(placement.theta);
      const position = { x: round4(radius * sin), y: rakeRow.floorY, z: round4(radius * cos) };
      const eye = {
        x: round4(position.x - sin * spec.seating.eyeForwardOffset),
        y: round4(position.y + spec.seating.eyeHeight),
        z: round4(position.z - cos * spec.seating.eyeForwardOffset),
      };
      seats.push({
        id,
        row: label,
        rowIndex,
        number,
        block: placement.block,
        tierId: tier.id,
        price: tier.price,
        position,
        eye,
        yaw: round4(placement.theta),
        theta: round4(placement.theta),
        radius,
        accessible: accessible.has(id),
        blocked: blocked.has(id),
        neighbors: {},
      });
      ids.push(id);
    });
    rowSeatIds.push(ids);

    const bandInner =
      rowIndex === 0 ? radius - tier.rowPitch / 2 : (radius + (radii[rowIndex - 1] as number)) / 2;
    const bandOuter =
      rowIndex === rowTiers.length - 1
        ? radius + BACK_OF_SEAT_MARGIN
        : (radius + (radii[rowIndex + 1] as number)) / 2;
    const prevFloorY = rowIndex === 0 ? rakeRow.floorY : (rake[rowIndex - 1] as { floorY: number }).floorY;

    rows.push({
      index: rowIndex,
      label,
      tierId: tier.id,
      radius,
      floorY: rakeRow.floorY,
      prevFloorY,
      riser: rakeRow.riser,
      clearance: rakeRow.clearance,
      rakeAngleDeg: round4(rowIndex === 0 ? 0 : (Math.atan2(rakeRow.riser, tier.rowPitch) / DEG)),
      bandInner: round4(bandInner),
      bandOuter: round4(bandOuter),
      seatCount: ids.length,
      blocks,
    });
  });

  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  rowSeatIds.forEach((ids, rowIndex) => {
    ids.forEach((id, k) => {
      const seat = byId.get(id) as SeatGeom;
      if (k > 0) seat.neighbors.left = ids[k - 1];
      if (k < ids.length - 1) seat.neighbors.right = ids[k + 1];
      const nearest = (targetRow: number): string | undefined => {
        const candidates = rowSeatIds[targetRow];
        if (!candidates || candidates.length === 0) return undefined;
        let best: string | undefined;
        let bestDelta = Infinity;
        for (const candidate of candidates) {
          const delta = Math.abs((byId.get(candidate) as SeatGeom).theta - seat.theta);
          if (delta < bestDelta - 1e-9) {
            bestDelta = delta;
            best = candidate;
          }
        }
        return best;
      };
      const front = nearest(rowIndex - 1);
      const back = nearest(rowIndex + 1);
      if (front) seat.neighbors.front = front;
      if (back) seat.neighbors.back = back;
    });
  });

  const byTier: Record<string, number> = {};
  for (const seat of seats) byTier[seat.tierId] = (byTier[seat.tierId] ?? 0) + 1;
  const clearances = rows.map((row) => row.clearance).filter((c): c is number => c !== null);
  const lastRadius = radii[radii.length - 1] as number;
  const firstRadius = radii[0] as number;

  const partial = {
    spec,
    screen,
    tiers,
    rows,
    seats,
    aisles,
    reference: {
      x: 0,
      z: round4(firstRadius + spec.scoring.audioRefFraction * (lastRadius - firstRadius)),
    },
    stats: {
      seatCount: seats.length,
      byTier,
      backFloorY: (rows[rows.length - 1] as RowGeom).floorY,
      maxRakeAngleDeg: Math.max(...rows.map((row) => row.rakeAngleDeg)),
      minClearance: clearances.length > 0 ? Math.min(...clearances) : null,
    },
  };

  return { ...partial, issues: validateLayout(partial) };
}

/** Floor height of the stadium platform at a plan position. */
export function floorHeightAt(layout: GeneratedLayout, x: number, z: number): number {
  const radius = Math.hypot(x, z);
  const rows = layout.rows;
  for (const row of rows) {
    if (radius < row.bandOuter) return row.floorY;
  }
  return (rows[rows.length - 1] as RowGeom).floorY;
}
