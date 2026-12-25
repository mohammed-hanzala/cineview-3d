import { describe, expect, it } from "vitest";
import {
  analyzeLayout,
  audioScore,
  bucketFor,
  generateLayout,
  grandHall1,
  measureSeat,
  neckScore,
  obstructionScore,
  offAxisScore,
  rankSeats,
  scoreMetrics,
  sizeScore,
  withImmersion,
  type LayoutSpec,
  type SeatAnalysis,
} from "../src";

const layout = generateLayout(grandHall1);
const analyses = analyzeLayout(layout);
const byId = new Map(analyses.map((analysis) => [analysis.seatId, analysis]));
const scoring = grandHall1.scoring;

function centreSeat(row: string): string {
  const seats = layout.seats.filter((seat) => seat.row === row);
  return seats.reduce((best, seat) => (Math.abs(seat.theta) < Math.abs(best.theta) ? seat : best)).id;
}

const overall = (id: string): number => (byId.get(id) as SeatAnalysis).score.overall;

describe("component scores", () => {
  it("scores screen size 1 on the plateau and decays outside it", () => {
    expect(sizeScore(34, scoring)).toBe(1);
    expect(sizeScore(42, scoring)).toBe(1);
    expect(sizeScore(50, scoring)).toBe(1);
    expect(sizeScore(62, scoring)).toBeCloseTo(Math.exp(-1), 9);
    expect(sizeScore(22, scoring)).toBeCloseTo(Math.exp(-1), 9);
    expect(sizeScore(100, scoring)).toBeLessThan(sizeScore(60, scoring));
  });

  it("scores neck tilt 1 up to the ideal and 0 at the maximum", () => {
    expect(neckScore(0, scoring)).toBe(1);
    expect(neckScore(20, scoring)).toBe(1);
    expect(neckScore(30, scoring)).toBeCloseTo(0.5, 9);
    expect(neckScore(40, scoring)).toBe(0);
    expect(neckScore(55, scoring)).toBe(0);
  });

  it("penalises off-axis seating beyond 10 degrees", () => {
    expect(offAxisScore(0, scoring)).toBe(1);
    expect(offAxisScore(10, scoring)).toBe(1);
    expect(offAxisScore(25, scoring)).toBeCloseTo(0.5, 9);
    expect(offAxisScore(40, scoring)).toBe(0);
  });

  it("scores obstruction from the C-value", () => {
    expect(obstructionScore(null, scoring)).toBe(1);
    expect(obstructionScore(0.06, scoring)).toBe(0);
    expect(obstructionScore(0.09, scoring)).toBeCloseTo(0.5, 9);
    expect(obstructionScore(0.12, scoring)).toBe(1);
    expect(obstructionScore(0.3, scoring)).toBe(1);
  });

  it("scores audio by distance from the reference listening point", () => {
    expect(audioScore(0, scoring)).toBe(1);
    expect(audioScore(4, scoring)).toBeCloseTo(Math.exp(-1), 9);
    expect(audioScore(8, scoring)).toBeLessThan(audioScore(4, scoring));
  });
});

describe("overall score (weighted geometric mean)", () => {
  const ideal = {
    screenAngleDeg: 40,
    neckTiltDeg: 10,
    centrePitchDeg: 5,
    offAxisDeg: 0,
    distance: 15,
    audioOffset: 0,
    clearance: 0.15,
  };

  it("is 100 when every component is perfect", () => {
    const score = scoreMetrics(ideal, scoring);
    expect(score.overall).toBe(100);
    expect(score.bucket).toBe("prime");
  });

  it("is invariant to the scale of the weights", () => {
    const metrics = { ...ideal, screenAngleDeg: 62, neckTiltDeg: 28, offAxisDeg: 18, audioOffset: 5 };
    const scaled: LayoutSpec["scoring"] = {
      ...scoring,
      weights: {
        size: scoring.weights.size * 3,
        neck: scoring.weights.neck * 3,
        off: scoring.weights.off * 3,
        obs: scoring.weights.obs * 3,
        audio: scoring.weights.audio * 3,
      },
    };
    expect(scoreMetrics(metrics, scaled).overall).toBeCloseTo(scoreMetrics(metrics, scoring).overall, 6);
  });

  it("lets one terrible component drag the whole score down", () => {
    const score = scoreMetrics({ ...ideal, neckTiltDeg: 60 }, scoring);
    expect(score.neck).toBe(0);
    expect(score.overall).toBeLessThan(35);
    const arithmeticMean =
      100 * (scoring.weights.size + scoring.weights.off + scoring.weights.obs + scoring.weights.audio);
    expect(score.overall).toBeLessThan(arithmeticMean);
  });

  it("matches the product formula", () => {
    const metrics = { ...ideal, screenAngleDeg: 56, neckTiltDeg: 24, offAxisDeg: 14, audioOffset: 3, clearance: 0.1 };
    const parts = scoreMetrics(metrics, scoring);
    const w = scoring.weights;
    const expected =
      100 * parts.size ** w.size * parts.neck ** w.neck * parts.off ** w.off * parts.obs ** w.obs * parts.audio ** w.audio;
    expect(parts.overall).toBeCloseTo(expected, 1);
  });

  it("buckets scores", () => {
    expect(bucketFor(90)).toBe("prime");
    expect(bucketFor(85)).toBe("prime");
    expect(bucketFor(72)).toBe("great");
    expect(bucketFor(55)).toBe("okay");
    expect(bucketFor(20)).toBe("compromise");
  });
});

describe("layout analysis", () => {
  it("analyses every seat with scores in range", () => {
    expect(analyses).toHaveLength(layout.seats.length);
    for (const analysis of analyses) {
      expect(analysis.score.overall).toBeGreaterThanOrEqual(0);
      expect(analysis.score.overall).toBeLessThanOrEqual(100);
    }
  });

  it("is deterministic", () => {
    expect(JSON.stringify(analyzeLayout(layout))).toBe(JSON.stringify(analyses));
  });

  it("penalises the front rows and rewards the back half", () => {
    expect(overall(centreSeat("A"))).toBeLessThan(15);
    expect(overall(centreSeat("A"))).toBeLessThan(overall(centreSeat("F")));
    expect(overall(centreSeat("F"))).toBeLessThan(overall(centreSeat("J")));
    const best = rankSeats(analyses, "overall")[0] as SeatAnalysis;
    const bestSeat = layout.seats.find((seat) => seat.id === best.seatId);
    expect(bestSeat?.rowIndex).toBeGreaterThanOrEqual(8);
    expect(best.score.bucket).toBe("prime");
  });

  it("scores centre seats above extreme side seats in the same row", () => {
    const row = layout.seats.filter((seat) => seat.row === "J");
    const edge = row[0] as (typeof row)[number];
    expect(overall(centreSeat("J"))).toBeGreaterThan(overall(edge.id));
  });

  it("measures a seat's viewing angles geometrically", () => {
    const seat = layout.seats.find((s) => s.id === centreSeat("J")) as (typeof layout.seats)[number];
    const metrics = measureSeat(seat.eye, 0.12, layout.screen, layout.reference);
    expect(metrics.offAxisDeg).toBeLessThan(3);
    expect(metrics.screenAngleDeg).toBeGreaterThan(40);
    expect(metrics.screenAngleDeg).toBeLessThan(60);
    expect(metrics.neckTiltDeg).toBeGreaterThan(0);
    expect(metrics.centrePitchDeg).toBeGreaterThan(0);
  });
});

describe("best value", () => {
  it("is the overall score divided by price", () => {
    for (const analysis of analyses) {
      expect(analysis.valueIndex).toBeCloseTo(analysis.score.overall / analysis.price, 1);
    }
  });

  it("ranks best first and breaks ties by seat id", () => {
    const ranked = rankSeats(analyses, "value");
    for (let i = 1; i < ranked.length; i += 1) {
      const a = ranked[i - 1] as SeatAnalysis;
      const b = ranked[i] as SeatAnalysis;
      expect(a.valueIndex).toBeGreaterThanOrEqual(b.valueIndex);
      if (a.valueIndex === b.valueIndex) expect(a.seatId < b.seatId).toBe(true);
    }
  });

  it("can prefer cheaper tiers over the overall best", () => {
    const topValue = rankSeats(analyses, "value")[0] as SeatAnalysis;
    const topOverall = rankSeats(analyses, "overall")[0] as SeatAnalysis;
    expect(topValue.price).toBeLessThanOrEqual(topOverall.price);
  });

  it("honours a filter", () => {
    const gold = rankSeats(analyses, "value", (a) => a.price === 16);
    expect(gold.length).toBeGreaterThan(0);
    expect(gold.every((a) => a.price === 16)).toBe(true);
  });
});

describe("withImmersion", () => {
  it("shifts the preference towards bigger or safer images", () => {
    const id = centreSeat("G");
    const base = overall(id);
    const immersive = analyzeLayout(layout, withImmersion(scoring, 1)).find((a) => a.seatId === id) as SeatAnalysis;
    const safe = analyzeLayout(layout, withImmersion(scoring, -1)).find((a) => a.seatId === id) as SeatAnalysis;
    expect(immersive.score.overall).toBeGreaterThan(base);
    expect(safe.score.overall).toBeLessThan(base);
  });

  it("leaves the spec untouched at zero and clamps out-of-range input", () => {
    expect(withImmersion(scoring, 0)).toEqual(scoring);
    expect(withImmersion(scoring, 5)).toEqual(withImmersion(scoring, 1));
  });
});
