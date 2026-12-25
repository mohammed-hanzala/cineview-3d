import { describe, expect, it } from "vitest";
import { analyzeLayout, findBestGroups, generateLayout, grandHall1, withImmersion } from "../src";

const layout = generateLayout(grandHall1);
const analyses = analyzeLayout(layout);
const everything = (): boolean => true;
const seatOf = new Map(layout.seats.map((seat) => [seat.id, seat]));

describe("findBestGroups", () => {
  it("returns runs of the requested size inside one row and one aisle-separated block", () => {
    for (const size of [1, 2, 4, 6]) {
      const groups = findBestGroups(layout, analyses, { size, isOpen: everything, limit: 50, onePerRow: false });
      expect(groups.length).toBeGreaterThan(0);
      for (const group of groups) {
        expect(group.seatIds).toHaveLength(size);
        const seats = group.seatIds.map((id) => seatOf.get(id)!);
        expect(new Set(seats.map((seat) => seat.rowIndex)).size).toBe(1);
        expect(new Set(seats.map((seat) => seat.block)).size).toBe(1);
        seats.slice(1).forEach((seat, index) => expect(seats[index]!.neighbors.right).toBe(seat.id));
      }
    }
  });

  it("never offers a taken seat and skips runs the taken seat would break", () => {
    const taken = new Set(layout.seats.filter((seat) => seat.row === "J").map((seat) => seat.id));
    const groups = findBestGroups(layout, analyses, { size: 2, isOpen: (id) => !taken.has(id), limit: 100, onePerRow: false });
    expect(groups.some((group) => group.row === "J")).toBe(false);
    for (const group of groups) for (const id of group.seatIds) expect(taken.has(id)).toBe(false);
  });

  it("is sorted best first and the group score is the mean of its seats", () => {
    const groups = findBestGroups(layout, analyses, { size: 3, isOpen: everything, limit: 10 });
    const scoreOf = new Map(analyses.map((analysis) => [analysis.seatId, analysis.score.overall]));
    for (let index = 1; index < groups.length; index += 1) {
      expect(groups[index - 1]!.score).toBeGreaterThanOrEqual(groups[index]!.score);
    }
    const first = groups[0]!;
    const mean = first.seatIds.reduce((sum, id) => sum + scoreOf.get(id)!, 0) / 3;
    expect(first.score).toBeCloseTo(mean, 9);
    expect(first.worstScore).toBeLessThanOrEqual(first.score);
  });

  it("gives one group per row by default and respects the limit", () => {
    const groups = findBestGroups(layout, analyses, { size: 2, isOpen: everything, limit: 4 });
    expect(groups).toHaveLength(4);
    expect(new Set(groups.map((group) => group.row)).size).toBe(4);
  });

  it("filters by the price of the dearest seat and sums prices", () => {
    const cheapest = Math.min(...layout.seats.map((seat) => seat.price));
    const groups = findBestGroups(layout, analyses, { size: 2, isOpen: everything, maxSeatPrice: cheapest, limit: 20 });
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.total).toBeCloseTo(cheapest * 2, 9);
      for (const id of group.seatIds) expect(seatOf.get(id)!.price).toBeLessThanOrEqual(cheapest);
    }
  });

  it("returns nothing when no run is big enough, and the preference moves the answer", () => {
    expect(findBestGroups(layout, analyses, { size: 500, isOpen: everything })).toEqual([]);
    expect(findBestGroups(layout, analyses, { size: 2, isOpen: () => false })).toEqual([]);

    const rowOf = (immersion: number): number => {
      const tuned = analyzeLayout(layout, withImmersion(grandHall1.scoring, immersion));
      const best = findBestGroups(layout, tuned, { size: 2, isOpen: everything, limit: 1 })[0]!;
      return seatOf.get(best.seatIds[0]!)!.rowIndex;
    };
    expect(rowOf(1)).toBeLessThanOrEqual(rowOf(-1));
  });

  it("is deterministic", () => {
    const query = { size: 3, isOpen: everything, limit: 5 };
    expect(findBestGroups(layout, analyses, query)).toEqual(findBestGroups(layout, analyses, query));
  });
});
