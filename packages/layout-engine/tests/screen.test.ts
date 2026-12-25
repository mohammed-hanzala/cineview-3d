import { describe, expect, it } from "vitest";
import { computeScreen, grandHall1, screenNormal, screenPoint } from "../src";

const screen = computeScreen(grandHall1.screen);

describe("screen geometry", () => {
  it("is a 2.39:1 screen", () => {
    expect(screen.width / screen.height).toBeCloseTo(2.39, 6);
    expect(screen.height).toBeCloseTo(14 / 2.39, 6);
  });

  it("stacks bottom, centre and top consistently", () => {
    expect(screen.topY - screen.bottomY).toBeCloseTo(screen.height, 9);
    expect(screen.centerY).toBeCloseTo(screen.bottomY + screen.height / 2, 9);
    expect(screen.center).toEqual({ x: 0, y: screen.centerY, z: 0 });
  });

  it("spans the configured arc length", () => {
    expect(screen.arcAngle * screen.curveRadius).toBeCloseTo(screen.width, 9);
  });

  it("puts the centre at z = 0 and curves the edges towards the audience", () => {
    const centre = screenPoint(screen, 0.5, 0.5);
    const left = screenPoint(screen, 0, 0.5);
    const right = screenPoint(screen, 1, 0.5);
    expect(centre.x).toBeCloseTo(0, 9);
    expect(centre.z).toBeCloseTo(0, 9);
    expect(left.z).toBeGreaterThan(0.5);
    expect(left.z).toBeCloseTo(right.z, 9);
    expect(left.x).toBeCloseTo(-right.x, 9);
  });

  it("maps v to height", () => {
    expect(screenPoint(screen, 0.5, 0).y).toBeCloseTo(screen.bottomY, 9);
    expect(screenPoint(screen, 0.5, 1).y).toBeCloseTo(screen.topY, 9);
  });

  it("has unit normals that point at the centre of curvature", () => {
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const normal = screenNormal(screen, u);
      expect(Math.hypot(normal.x, normal.y, normal.z)).toBeCloseTo(1, 9);
      const point = screenPoint(screen, u, 0.5);
      const toCentre = { x: -point.x, z: screen.curveRadius - point.z };
      const length = Math.hypot(toCentre.x, toCentre.z);
      expect(normal.x).toBeCloseTo(toCentre.x / length, 9);
      expect(normal.z).toBeCloseTo(toCentre.z / length, 9);
    }
  });
});
