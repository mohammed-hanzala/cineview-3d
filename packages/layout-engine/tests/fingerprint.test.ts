import { describe, expect, it } from "vitest";
import { generateLayout, grandHall1, layoutFingerprint, type LayoutSpec } from "../src";

describe("layoutFingerprint", () => {
  it("is deterministic for the same spec", () => {
    const a = layoutFingerprint(generateLayout(grandHall1));
    const b = layoutFingerprint(generateLayout(grandHall1));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
  });

  it("changes when the seat structure changes", () => {
    const spec = structuredClone(grandHall1) as LayoutSpec;
    spec.seating.maxHalfAngleDeg -= 6;
    expect(layoutFingerprint(generateLayout(spec))).not.toBe(layoutFingerprint(generateLayout(grandHall1)));
  });
});
