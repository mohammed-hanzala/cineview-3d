import { hallHalfWidth, wallTheta } from "./hall";
import type { GeneratedLayout } from "./types";

export type PlanPoint = [x: number, z: number];

export type FloorPieceKind = "apron" | "tread" | "step" | "landing";

export interface FloorPiece {
  id: string;
  kind: FloorPieceKind;
  rowIndex: number;
  /** Polygon in plan view (x, z). */
  points: PlanPoint[];
  /** Height of the walking surface. */
  topY: number;
}

/** How far the platforms extend into the side walls so no gap can show. */
export const WALL_OVERLAP = 0.15;

const polar = (radius: number, theta: number): PlanPoint => [radius * Math.sin(theta), radius * Math.cos(theta)];

function arc(radius: number, from: number, to: number, maxStep = 0.5): PlanPoint[] {
  const steps = Math.max(1, Math.ceil((Math.abs(to - from) * radius) / maxStep));
  const points: PlanPoint[] = [];
  for (let i = 0; i <= steps; i += 1) points.push(polar(radius, from + ((to - from) * i) / steps));
  return points;
}

function pushUnique(target: PlanPoint[], points: PlanPoint[]): void {
  for (const point of points) {
    const last = target[target.length - 1];
    if (!last || Math.hypot(last[0] - point[0], last[1] - point[1]) > 1e-6) target.push(point);
  }
}

function closeLoop(points: PlanPoint[]): PlanPoint[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (first && last && points.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-6) {
    return points.slice(0, -1);
  }
  return points;
}

export interface AisleStep {
  aisleIndex: number;
  rowIndex: number;
  stepIndex: number;
  angle: number;
  width: number;
  /** Distance along the aisle centre-line from the curve centre to the front and back edge. */
  s0: number;
  s1: number;
  topY: number;
}

/** Stair treads inside each aisle, none taller than `rake.maxStepRise`. */
export function buildAisleSteps(layout: GeneratedLayout): AisleStep[] {
  const { spec, rows, aisles } = layout;
  const half = spec.seating.aisleWidth / 2;
  const steps: AisleStep[] = [];
  for (const row of rows) {
    const rise = row.floorY - row.prevFloorY;
    const count = Math.max(1, Math.ceil(rise / spec.rake.maxStepRise - 1e-9));
    const sIn = Math.sqrt(Math.max(0, row.bandInner * row.bandInner - half * half));
    const sOut = Math.sqrt(Math.max(0, row.bandOuter * row.bandOuter - half * half));
    aisles.forEach((aisle, aisleIndex) => {
      for (let j = 1; j <= count; j += 1) {
        steps.push({
          aisleIndex,
          rowIndex: row.index,
          stepIndex: j,
          angle: aisle.angle,
          width: aisle.width,
          s0: sIn + ((sOut - sIn) * (j - 1)) / count,
          s1: sIn + ((sOut - sIn) * j) / count,
          topY: row.prevFloorY + (rise * j) / count,
        });
      }
    });
  }
  return steps;
}

/**
 * Builds the stepped stadium floor as plan-view polygons with a walking-surface height each.
 * Rows are flat treads; aisles are stair strips with treads no taller than `rake.maxStepRise`.
 */
export function buildFloorPlan(layout: GeneratedLayout): FloorPiece[] {
  const { spec, rows, aisles } = layout;
  const hall = spec.hall;
  const half = spec.seating.aisleWidth / 2;
  const pieces: FloorPiece[] = [];

  const wallAngle = (radius: number): number => wallTheta(hall, radius, WALL_OVERLAP);
  const kink = hall.frontHalfWidth + WALL_OVERLAP;

  const edgeAngles = (radius: number): number[] => {
    const limit = wallAngle(radius);
    const gap = Math.asin(Math.min(1, half / radius));
    return [-limit, ...aisles.flatMap((aisle) => [aisle.angle - gap, aisle.angle + gap]), limit];
  };

  const wallRadii = (from: number, to: number): number[] => {
    const radii: number[] = [];
    const steps = Math.max(1, Math.ceil(Math.abs(to - from) / 0.5));
    for (let i = 0; i <= steps; i += 1) radii.push(from + ((to - from) * i) / steps);
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    if (kink > lo && kink < hi) {
      radii.push(kink);
      radii.sort((a, b) => (from <= to ? a - b : b - a));
    }
    return radii;
  };

  const wallLine = (from: number, to: number, side: 1 | -1): PlanPoint[] =>
    wallRadii(from, to).map((radius) => {
      const theta = wallAngle(radius);
      return [side * radius * Math.sin(theta), radius * Math.cos(theta)] as PlanPoint;
    });

  const firstRow = rows[0];
  if (!firstRow) return pieces;

  const apron: PlanPoint[] = [];
  const apronRadius = firstRow.bandInner;
  const apronTheta = wallAngle(apronRadius);
  if (apronRadius > kink) {
    pushUnique(apron, [[-kink, 0], [kink, 0]]);
    pushUnique(apron, wallLine(kink, apronRadius, 1));
  }
  pushUnique(apron, arc(apronRadius, apronTheta, -apronTheta));
  if (apronRadius > kink) pushUnique(apron, wallLine(apronRadius, kink, -1));
  pieces.push({ id: "apron", kind: "apron", rowIndex: 0, points: closeLoop(apron), topY: firstRow.floorY });

  for (const row of rows) {
    const inner = row.bandInner;
    const outer = row.bandOuter;
    const edgesIn = edgeAngles(inner);
    const edgesOut = edgeAngles(outer);
    const pieceCount = aisles.length + 1;

    for (let k = 0; k < pieceCount; k += 1) {
      const loIn = edgesIn[2 * k] as number;
      const hiIn = edgesIn[2 * k + 1] as number;
      const loOut = edgesOut[2 * k] as number;
      const hiOut = edgesOut[2 * k + 1] as number;
      const points: PlanPoint[] = [];
      pushUnique(points, arc(inner, loIn, hiIn));
      if (k === pieceCount - 1) pushUnique(points, wallLine(inner, outer, 1));
      pushUnique(points, arc(outer, hiOut, loOut));
      if (k === 0) pushUnique(points, wallLine(outer, inner, -1));
      pieces.push({
        id: `tread-${row.index}-${k}`,
        kind: "tread",
        rowIndex: row.index,
        points: closeLoop(points),
        topY: row.floorY,
      });
    }

  }

  for (const step of buildAisleSteps(layout)) {
    const dir: PlanPoint = [Math.sin(step.angle), Math.cos(step.angle)];
    const side: PlanPoint = [Math.cos(step.angle), -Math.sin(step.angle)];
    const corner = (s: number, sign: number): PlanPoint => [
      dir[0] * s + side[0] * half * sign,
      dir[1] * s + side[1] * half * sign,
    ];
    pieces.push({
      id: `step-${step.rowIndex}-${step.aisleIndex}-${step.stepIndex}`,
      kind: "step",
      rowIndex: step.rowIndex,
      points: [corner(step.s0, -1), corner(step.s0, 1), corner(step.s1, 1), corner(step.s1, -1)],
      topY: step.topY,
    });
  }

  const lastRow = rows[rows.length - 1] as GeneratedLayout["rows"][number];
  const landingRadius = lastRow.bandOuter;
  const landingTheta = wallAngle(landingRadius);
  const backHalf = hallHalfWidth(hall, hall.length) + WALL_OVERLAP;
  const landing: PlanPoint[] = [];
  pushUnique(landing, arc(landingRadius, -landingTheta, landingTheta));
  pushUnique(landing, [[backHalf, hall.length], [-backHalf, hall.length]]);
  pieces.push({
    id: "landing",
    kind: "landing",
    rowIndex: lastRow.index,
    points: closeLoop(landing),
    topY: lastRow.floorY,
  });

  return pieces;
}

export function polygonArea(points: PlanPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x0, z0] = points[i] as PlanPoint;
    const [x1, z1] = points[(i + 1) % points.length] as PlanPoint;
    sum += x0 * z1 - x1 * z0;
  }
  return Math.abs(sum) / 2;
}

export function pointInPolygon(point: PlanPoint, points: PlanPoint[]): boolean {
  const [px, pz] = point;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, zi] = points[i] as PlanPoint;
    const [xj, zj] = points[j] as PlanPoint;
    if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
