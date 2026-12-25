import { describe, expect, it } from "vitest";
import { clearanceOver, generateLayout, grandHall1, solveRake, type LayoutSpec } from "../src";

const layout = generateLayout(grandHall1);
const spec = grandHall1;

describe("stadium rake (C-value)", () => {
  it("meets the minimum C-value of 0.06 m on every row behind the front", () => {
    for (const row of layout.rows.slice(1)) {
      expect(row.clearance).not.toBeNull();
      expect(row.clearance as number).toBeGreaterThanOrEqual(0.06);
    }
    expect(layout.stats.minClearance).toBeGreaterThanOrEqual(0.06);
  });

  it("never falls below the solver target when riser limits are not binding", () => {
    for (const row of layout.rows.slice(1)) {
      expect(row.clearance as number).toBeGreaterThanOrEqual(spec.rake.targetC - 1e-3);
    }
  });

  it("raises each row above the one in front, within riser limits", () => {
    for (const row of layout.rows.slice(1)) {
      expect(row.floorY).toBeGreaterThan(row.prevFloorY);
      expect(row.riser).toBeGreaterThanOrEqual(spec.rake.minRiser);
      expect(row.riser).toBeLessThanOrEqual(spec.rake.maxRiser);
      expect(row.riser).toBeCloseTo(row.floorY - row.prevFloorY, 3);
    }
  });

  it("keeps the rake angle under the limit", () => {
    expect(layout.stats.maxRakeAngleDeg).toBeLessThanOrEqual(spec.rake.maxRakeAngleDeg);
  });

  it("starts the first row at the configured floor height", () => {
    expect(layout.rows[0]?.floorY).toBe(spec.rake.firstRowFloorY);
    expect(layout.rows[0]?.clearance).toBeNull();
  });

  it("quantises risers to the configured step", () => {
    for (const row of layout.rows.slice(1)) {
      const steps = row.riser / spec.rake.riserQuantum;
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-3);
    }
  });

  it("reproduces the clearance with the standalone formula", () => {
    const radii = layout.rows.map((row) => row.radius);
    const rake = solveRake(radii, spec.rake, spec.seating.eyeHeight, spec.screen.bottomY);
    rake.slice(1).forEach((row, i) => {
      const index = i + 1;
      const frontEye = (rake[index - 1]?.floorY as number) + spec.seating.eyeHeight;
      const rearEye = row.floorY + spec.seating.eyeHeight;
      const c = clearanceOver(
        frontEye,
        rearEye,
        radii[index - 1] as number,
        radii[index] as number,
        spec.screen.bottomY,
      );
      expect(c).toBeCloseTo(row.clearance as number, 3);
    });
  });

  it("flags rows whose clearance drops below 0.06 m when risers are capped too low", () => {
    const capped: LayoutSpec = structuredClone(grandHall1);
    capped.rake.minRiser = 0.05;
    capped.rake.maxRiser = 0.12;
    const result = generateLayout(capped);
    const issues = result.issues.filter((issue) => issue.code === "RAKE_CLEARANCE");
    expect(issues.length).toBeGreaterThan(0);
    expect(result.stats.minClearance as number).toBeLessThan(0.06);
  });

  it("flags rake angles above the permitted maximum", () => {
    const steep: LayoutSpec = structuredClone(grandHall1);
    steep.rake.maxRakeAngleDeg = 5;
    const codes = generateLayout(steep).issues.map((issue) => issue.code);
    expect(codes).toContain("RAKE_ANGLE");
  });

  it("leaves generous headroom above the back row", () => {
    const back = layout.rows[layout.rows.length - 1];
    expect(spec.hall.backCeilingHeight - (back?.floorY as number) - spec.seating.eyeHeight).toBeGreaterThan(2.2);
  });
});
