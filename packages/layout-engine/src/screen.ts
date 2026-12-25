import type { ScreenGeometry, ScreenSpec, Vec3 } from "./types";

export function computeScreen(spec: ScreenSpec): ScreenGeometry {
  const height = spec.width / spec.aspect;
  const arcAngle = spec.width / spec.curveRadius;
  const centerY = spec.bottomY + height / 2;
  return {
    width: spec.width,
    height,
    aspect: spec.aspect,
    bottomY: spec.bottomY,
    topY: spec.bottomY + height,
    centerY,
    curveRadius: spec.curveRadius,
    arcAngle,
    center: { x: 0, y: centerY, z: 0 },
  };
}

/**
 * Point on the screen surface. `u` runs left to right and `v` bottom to top, both in [0, 1].
 * The screen centre sits at z = 0 and the edges curve towards the audience.
 */
export function screenPoint(screen: ScreenGeometry, u: number, v: number): Vec3 {
  const phi = (u - 0.5) * screen.arcAngle;
  return {
    x: screen.curveRadius * Math.sin(phi),
    y: screen.bottomY + v * screen.height,
    z: screen.curveRadius - screen.curveRadius * Math.cos(phi),
  };
}

/** Unit normal pointing from the screen surface towards the audience. */
export function screenNormal(screen: ScreenGeometry, u: number): Vec3 {
  const phi = (u - 0.5) * screen.arcAngle;
  return { x: -Math.sin(phi), y: 0, z: Math.cos(phi) };
}
