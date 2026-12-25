import { describe, expect, it } from "vitest";
import {
  buildAisleSteps,
  buildFloorPlan,
  floorHeightAt,
  generateLayout,
  grandHall1,
  pointInPolygon,
  polygonArea,
} from "../src";

const layout = generateLayout(grandHall1);
const pieces = buildFloorPlan(layout);

describe("floor plan", () => {
  it("builds apron, treads, steps and a landing", () => {
    const kinds = new Set(pieces.map((piece) => piece.kind));
    expect([...kinds].sort()).toEqual(["apron", "landing", "step", "tread"]);
  });

  it("produces polygons with positive area and finite heights", () => {
    for (const piece of pieces) {
      expect(piece.points.length).toBeGreaterThanOrEqual(3);
      expect(polygonArea(piece.points)).toBeGreaterThan(0);
      expect(Number.isFinite(piece.topY)).toBe(true);
    }
  });

  it("puts every seat on a tread at exactly its tread height", () => {
    const treads = pieces.filter((piece) => piece.kind === "tread");
    for (const seat of layout.seats) {
      const hit = treads.find((piece) => pointInPolygon([seat.position.x, seat.position.z], piece.points));
      expect(hit, `seat ${seat.id} has no tread`).toBeDefined();
      expect(hit?.topY).toBeCloseTo(seat.position.y, 3);
    }
  });

  it("builds stair treads no taller than the permitted step rise", () => {
    const steps = buildAisleSteps(layout);
    expect(steps.length).toBeGreaterThan(layout.rows.length);
    for (const aisleIndex of [0, 1]) {
      const column = steps.filter((step) => step.aisleIndex === aisleIndex);
      let previous = layout.rows[0]?.floorY as number;
      for (const step of column) {
        expect(step.topY - previous).toBeLessThanOrEqual(grandHall1.rake.maxStepRise + 1e-6);
        expect(step.topY - previous).toBeGreaterThanOrEqual(-1e-9);
        expect(step.s1).toBeGreaterThan(step.s0);
        previous = step.topY;
      }
      expect(previous).toBeCloseTo(layout.stats.backFloorY, 3);
    }
  });

  it("ends the aisle stairs level with the back landing", () => {
    const landing = pieces.find((piece) => piece.kind === "landing");
    expect(landing?.topY).toBeCloseTo(layout.stats.backFloorY, 3);
  });

  it("reports floor height by plan position", () => {
    const first = layout.rows[0];
    const last = layout.rows[layout.rows.length - 1];
    expect(floorHeightAt(layout, 0, 2)).toBe(first?.floorY);
    expect(floorHeightAt(layout, 0, (last?.radius as number) + 0.2)).toBe(last?.floorY);
  });
});
