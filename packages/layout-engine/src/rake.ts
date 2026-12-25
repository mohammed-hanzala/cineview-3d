import { clamp, round4 } from "./math";
import type { RakeSpec } from "./types";

export interface RakeRow {
  floorY: number;
  riser: number;
  /** Head clearance over the row in front. `null` for the front row. */
  clearance: number | null;
}

/**
 * Stadium rake using the C-value method.
 *
 * With the focal point F at the bottom centre of the screen and d the horizontal distance
 * from F, each row's eye height above F follows h(n) = d(n) / d(n-1) * (h(n-1) + C).
 * Risers are rounded up to the quantum so the achieved C never drops below the target,
 * then clamped to the permitted riser range.
 */
export function solveRake(
  radii: number[],
  rake: RakeSpec,
  eyeHeight: number,
  focalY: number,
): RakeRow[] {
  const rows: RakeRow[] = [];
  let prevFloor = rake.firstRowFloorY;
  radii.forEach((radius, index) => {
    if (index === 0) {
      rows.push({ floorY: round4(prevFloor), riser: 0, clearance: null });
      return;
    }
    const prevRadius = radii[index - 1] as number;
    const prevEye = prevFloor + eyeHeight;
    const targetEyeAboveFocal = (radius / prevRadius) * (prevEye - focalY + rake.targetC);
    const targetFloor = focalY + targetEyeAboveFocal - eyeHeight;
    const rawRise = targetFloor - prevFloor;
    const quantised = Math.ceil((rawRise - 1e-9) / rake.riserQuantum) * rake.riserQuantum;
    const riser = round4(clamp(quantised, rake.minRiser, rake.maxRiser));
    const floorY = round4(prevFloor + riser);
    rows.push({
      floorY,
      riser,
      clearance: round4(clearanceOver(prevEye, floorY + eyeHeight, prevRadius, radius, focalY)),
    });
    prevFloor = floorY;
  });
  return rows;
}

/**
 * Height by which the sightline from a rear eye to the focal point clears the eye of the
 * viewer one row in front (the C-value).
 */
export function clearanceOver(
  frontEyeY: number,
  rearEyeY: number,
  frontDistance: number,
  rearDistance: number,
  focalY: number,
): number {
  const sightlineAtFront = focalY + (rearEyeY - focalY) * (frontDistance / rearDistance);
  return sightlineAtFront - frontEyeY;
}
