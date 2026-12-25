import type { BufferGeometry } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Nominal width of the seat model in metres; instances scale X to the tier's seat pitch. */
export const SEAT_MODEL_WIDTH = 0.6;

function part(
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number,
  tiltX = 0,
): BufferGeometry {
  const geometry = new RoundedBoxGeometry(width, height, depth, 2, Math.min(0.045, width / 3, height / 3, depth / 3));
  if (tiltX !== 0) geometry.rotateX(tiltX);
  geometry.translate(x, y, z);
  return geometry.toNonIndexed();
}

/**
 * One theatre seat built from rounded boxes. Origin is on the tread, centred on the seat,
 * and the seat faces -Z (towards the screen at yaw 0).
 */
export function createSeatGeometry(): BufferGeometry {
  const merged = mergeGeometries([
    part(0.3, 0.26, 0.36, 0, 0.17, 0.02),
    part(0.5, 0.13, 0.5, 0, 0.4, -0.02),
    part(0.5, 0.64, 0.12, 0, 0.78, 0.27, -0.1),
    part(0.07, 0.1, 0.5, -0.265, 0.6, -0.01),
    part(0.07, 0.1, 0.5, 0.265, 0.6, -0.01),
    part(0.07, 0.28, 0.1, -0.265, 0.45, 0.2),
    part(0.07, 0.28, 0.1, 0.265, 0.45, 0.2),
  ]);
  if (!merged) throw new Error("Failed to merge seat geometry");
  merged.computeBoundingSphere();
  return merged;
}

/** Slightly oversized box used only for pointer picking. */
export function createSeatPickGeometry(): BufferGeometry {
  const geometry = new RoundedBoxGeometry(0.6, 1.1, 0.62, 1, 0.02);
  geometry.translate(0, 0.55, 0.06);
  return geometry;
}
