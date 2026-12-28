import { describe, expect, it } from "vitest";
import { GOVERNOR, QualityGovernor, buildLadder, floorRung, topRung } from "./governor";

/** Feeds one sample per 2 s window. */
function run(governor: QualityGovernor, fps: number, windows: number, from: number): number {
  let now = from;
  for (let index = 0; index < windows; index += 1) {
    now += 2000;
    governor.sample(fps, now);
  }
  return now;
}

describe("buildLadder", () => {
  it("never offers resolutions a 1x display cannot show", () => {
    const ladder = buildLadder(1);
    expect(Math.max(...ladder.map((rung) => rung.dpr))).toBe(1);
    expect(new Set(ladder.map((rung) => `${rung.dpr}:${rung.bloom}`)).size).toBe(ladder.length);
  });

  it("is ordered cheapest first on a 3x phone, and tiers cap how far up it can go", () => {
    const ladder = buildLadder(3);
    for (let index = 1; index < ladder.length; index += 1) {
      expect(ladder[index]!.dpr).toBeGreaterThanOrEqual(ladder[index - 1]!.dpr);
    }
    expect(ladder[topRung(ladder, "low")]).toEqual({ dpr: 1, bloom: false });
    expect(ladder[topRung(ladder, "medium")]!.bloom).toBe(false);
    expect(ladder[topRung(ladder, "medium")]!.dpr).toBe(1.5);
    expect(ladder[topRung(ladder, "high")]).toEqual({ dpr: 2, bloom: true });
  });
});

describe("QualityGovernor", () => {
  it("starts at the top rung and ignores the warm-up period however slow it is", () => {
    const governor = new QualityGovernor({ top: 4, now: 0 });
    expect(governor.level).toBe(4);
    governor.sample(5, 1000);
    governor.sample(5, 2000);
    expect(governor.level).toBe(4);
  });

  it("steps down only after consecutive slow windows, one rung at a time", () => {
    const governor = new QualityGovernor({ top: 4, now: 0 });
    governor.sample(20, 4000);
    expect(governor.level).toBe(4);
    governor.sample(20, 6000);
    expect(governor.level).toBe(3);
    // The window right after a change is not trusted.
    governor.sample(10, 6000 + GOVERNOR.settleMs - 1);
    expect(governor.level).toBe(3);
  });

  it("is not fooled by a single dropped window", () => {
    const governor = new QualityGovernor({ top: 4, now: 0 });
    governor.sample(20, 4000);
    governor.sample(60, 6000);
    governor.sample(20, 8000);
    expect(governor.level).toBe(4);
  });

  it("never goes below the lowest rung", () => {
    const governor = new QualityGovernor({ top: 3, now: 0 });
    run(governor, 5, 40, 0);
    expect(governor.level).toBe(0);
  });

  it("never steps down past its floor, however slow, so a phone stays sharp", () => {
    const ladder = buildLadder(3);
    const top = topRung(ladder, "medium");
    const floor = floorRung(ladder, 1.5);
    expect(ladder[floor]!.dpr).toBe(1.5);
    const governor = new QualityGovernor({ top, floor, now: 0 });
    run(governor, 5, 40, 0);
    expect(governor.level).toBe(floor);
    expect(ladder[governor.level]!.dpr).toBeGreaterThanOrEqual(1.5);
  });

  it("clamps the floor to the tier's top, so choosing Low is still respected", () => {
    const ladder = buildLadder(3);
    const top = topRung(ladder, "low");
    const governor = new QualityGovernor({ top, floor: floorRung(ladder, 1.5), now: 0 });
    expect(governor.level).toBe(top);
    run(governor, 5, 40, 0);
    expect(governor.level).toBe(top);
  });

  it("finds the best available rung when the screen cannot reach the minimum", () => {
    const ladder = buildLadder(1);
    expect(ladder[floorRung(ladder, 1.5)]!.dpr).toBe(1);
  });

  it("leaves a middling frame rate alone, such as a display that is capped near 43 fps", () => {
    const governor = new QualityGovernor({ top: 4, start: 2, now: 0 });
    run(governor, 43, 60, 0);
    expect(governor.level).toBe(2);
  });

  it("climbs back after a sustained fast stretch but never past the tier's top", () => {
    const governor = new QualityGovernor({ top: 3, start: 1, now: 0 });
    run(governor, 60, 80, 0);
    expect(governor.level).toBe(3);
  });

  it("stops retrying a rung it fell straight back from", () => {
    const governor = new QualityGovernor({ top: 3, start: 1, now: 0 });
    let now = run(governor, 60, 8, 0);
    expect(governor.level).toBe(2);
    now = run(governor, 15, 3, now);
    expect(governor.level).toBe(1);
    expect(governor.ceiling).toBe(1);
    run(governor, 60, 60, now);
    expect(governor.level).toBe(1);
  });
});
