import { describe, expect, it } from "vitest";
import { grandHall1, validateSpec, type LayoutSpec } from "../src";

const clone = (): LayoutSpec => structuredClone(grandHall1);

describe("validateSpec", () => {
  it("accepts the bundled Grand Hall spec", () => {
    expect(validateSpec(grandHall1)).toEqual([]);
  });

  it("defines Silver, Gold and Recliner tiers with ascending prices", () => {
    expect(grandHall1.tiers.map((tier) => tier.name)).toEqual(["Silver", "Gold", "Recliner"]);
    const prices = grandHall1.tiers.map((tier) => tier.price);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  });

  it("rejects a row group that references an unknown tier", () => {
    const spec = clone();
    spec.rowGroups.push({ tierId: "platinum", rows: 2 });
    expect(validateSpec(spec).join(" ")).toMatch(/unknown tier "platinum"/);
  });

  it("rejects duplicate tier ids", () => {
    const spec = clone();
    spec.tiers.push({ ...(spec.tiers[0] as LayoutSpec["tiers"][number]) });
    expect(validateSpec(spec).join(" ")).toMatch(/duplicate tier id/);
  });

  it("rejects aisles that sit outside the seating arc or too close together", () => {
    const outside = clone();
    outside.seating.aisleAnglesDeg = [-60, 60];
    expect(validateSpec(outside).join(" ")).toMatch(/outside the seating arc/);

    const close = clone();
    close.seating.aisleAnglesDeg = [-2, 2];
    expect(validateSpec(close).join(" ")).toMatch(/at least 5 degrees apart/);
  });

  it("rejects non-positive dimensions and impossible rake limits", () => {
    const spec = clone();
    spec.screen.width = 0;
    spec.rake.minRiser = 0.9;
    const problems = validateSpec(spec).join(" ");
    expect(problems).toMatch(/screen.width/);
    expect(problems).toMatch(/minRiser/);
  });
});
