import { clamp, lerp } from "./math";
import type { HallSpec } from "./types";

/** Half-width of the splayed hall at distance z from the screen wall. */
export function hallHalfWidth(hall: HallSpec, z: number): number {
  return lerp(hall.frontHalfWidth, hall.backHalfWidth, clamp(z / hall.length, 0, 1));
}

export function ceilingHeightAt(hall: HallSpec, z: number): number {
  return lerp(hall.frontCeilingHeight, hall.backCeilingHeight, clamp(z / hall.length, 0, 1));
}

/**
 * Angle (radians from the hall axis) at which an arc of the given radius,
 * centred on the screen centre line, meets the side wall pushed out by `offset`.
 * Returns PI/2 when the arc ends on the screen wall before reaching the side wall.
 */
export function wallTheta(hall: HallSpec, radius: number, offset = 0): number {
  const gap = (theta: number): number =>
    hallHalfWidth(hall, radius * Math.cos(theta)) + offset - radius * Math.sin(theta);
  if (gap(Math.PI / 2) >= 0) return Math.PI / 2;
  let lo = 0;
  let hi = Math.PI / 2;
  for (let i = 0; i < 48; i += 1) {
    const mid = (lo + hi) / 2;
    if (gap(mid) >= 0) lo = mid;
    else hi = mid;
  }
  return lo;
}
