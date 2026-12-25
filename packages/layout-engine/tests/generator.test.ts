import { describe, expect, it } from "vitest";
import { generateLayout, grandHall1, LayoutSpecError, rowLabel, type LayoutSpec } from "../src";

const layout = generateLayout(grandHall1);

describe("generateLayout", () => {
  it("produces a valid hall of roughly 250 seats", () => {
    expect(layout.issues).toEqual([]);
    expect(layout.stats.seatCount).toBe(layout.seats.length);
    expect(layout.seats.length).toBeGreaterThanOrEqual(240);
    expect(layout.seats.length).toBeLessThanOrEqual(265);
  });

  it("is deterministic", () => {
    const again = generateLayout(structuredClone(grandHall1));
    expect(JSON.stringify(again)).toBe(JSON.stringify(layout));
  });

  it("assigns tiers by row group and counts every seat", () => {
    const counts = layout.rows.reduce<Record<string, number>>((acc, row) => {
      acc[row.tierId] = (acc[row.tierId] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ silver: 4, gold: 6, recliner: 3 });
    const total = Object.values(layout.stats.byTier).reduce((sum, n) => sum + n, 0);
    expect(total).toBe(layout.seats.length);
    for (const seat of layout.seats) {
      expect(seat.price).toBe(layout.tiers[seat.tierId]?.price);
    }
  });

  it("gives every seat a unique id of row label plus number", () => {
    const ids = new Set(layout.seats.map((seat) => seat.id));
    expect(ids.size).toBe(layout.seats.length);
    for (const seat of layout.seats) expect(seat.id).toBe(`${seat.row}${seat.number}`);
  });

  it("numbers seats left to right across each row", () => {
    for (const row of layout.rows) {
      const seats = layout.seats.filter((seat) => seat.rowIndex === row.index);
      expect(seats).toHaveLength(row.seatCount);
      for (let i = 1; i < seats.length; i += 1) {
        expect((seats[i] as (typeof seats)[number]).position.x).toBeGreaterThan(
          (seats[i - 1] as (typeof seats)[number]).position.x,
        );
      }
    }
  });

  it("places each row on a concentric arc around the screen centre line", () => {
    for (const seat of layout.seats) {
      expect(Math.hypot(seat.position.x, seat.position.z)).toBeCloseTo(seat.radius, 2);
    }
    const radii = layout.rows.map((row) => row.radius);
    for (let i = 1; i < radii.length; i += 1) {
      expect(radii[i] as number).toBeGreaterThan(radii[i - 1] as number);
    }
  });

  it("orients every seat to face the curve centre", () => {
    for (const seat of layout.seats) {
      const forward = { x: -Math.sin(seat.yaw), z: -Math.cos(seat.yaw) };
      const toCentre = { x: -seat.position.x / seat.radius, z: -seat.position.z / seat.radius };
      expect(forward.x).toBeCloseTo(toCentre.x, 3);
      expect(forward.z).toBeCloseTo(toCentre.z, 3);
    }
  });

  it("places the eye 1.1 m above the tread, nudged forward", () => {
    for (const seat of layout.seats) {
      expect(seat.eye.y - seat.position.y).toBeCloseTo(grandHall1.seating.eyeHeight, 3);
      expect(Math.hypot(seat.eye.x, seat.eye.z)).toBeLessThan(seat.radius);
    }
  });

  it("keeps all seats out of the radial aisles", () => {
    for (const seat of layout.seats) {
      for (const aisle of layout.aisles) {
        const along = seat.position.x * Math.sin(aisle.angle) + seat.position.z * Math.cos(aisle.angle);
        const across = Math.abs(seat.position.x * Math.cos(aisle.angle) - seat.position.z * Math.sin(aisle.angle));
        if (along > 0) expect(across).toBeGreaterThanOrEqual(aisle.width / 2);
      }
    }
  });

  it("splits every row into aisle-separated blocks", () => {
    const widest = layout.rows.find((row) => row.blocks.length === layout.aisles.length + 1);
    expect(widest).toBeDefined();
    const blocks = new Set(layout.seats.map((seat) => seat.block));
    expect([...blocks].sort()).toEqual([0, 1, 2]);
  });

  it("links neighbours consistently", () => {
    const byId = new Map(layout.seats.map((seat) => [seat.id, seat]));
    for (const seat of layout.seats) {
      if (seat.neighbors.right) expect(byId.get(seat.neighbors.right)?.neighbors.left).toBe(seat.id);
      if (seat.neighbors.left) expect(byId.get(seat.neighbors.left)?.neighbors.right).toBe(seat.id);
      if (seat.neighbors.front) expect(byId.get(seat.neighbors.front)?.rowIndex).toBe(seat.rowIndex - 1);
      if (seat.neighbors.back) expect(byId.get(seat.neighbors.back)?.rowIndex).toBe(seat.rowIndex + 1);
    }
    const front = layout.seats.find((seat) => seat.rowIndex === 0);
    expect(front?.neighbors.front).toBeUndefined();
  });

  it("flags configured accessible seats", () => {
    const accessible = layout.seats.filter((seat) => seat.accessible).map((seat) => seat.id);
    expect(accessible).toEqual(["A1", "A2"]);
  });

  it("rejects an invalid spec with a descriptive error", () => {
    const spec: LayoutSpec = structuredClone(grandHall1);
    spec.rowGroups = [{ tierId: "ghost", rows: 3 }];
    expect(() => generateLayout(spec)).toThrow(LayoutSpecError);
  });

  it("reports an issue when the rows do not fit in the hall", () => {
    const spec: LayoutSpec = structuredClone(grandHall1);
    spec.hall.length = 18;
    const codes = generateLayout(spec).issues.map((issue) => issue.code);
    expect(codes).toContain("HALL_LENGTH");
  });

  it("reports unknown seat references in the spec", () => {
    const spec: LayoutSpec = structuredClone(grandHall1);
    spec.blockedSeats = ["Z99"];
    const codes = generateLayout(spec).issues.map((issue) => issue.code);
    expect(codes).toContain("SEAT_UNKNOWN");
  });
});

describe("rowLabel", () => {
  it("runs A..Z then AA", () => {
    expect(rowLabel(0)).toBe("A");
    expect(rowLabel(25)).toBe("Z");
    expect(rowLabel(26)).toBe("AA");
    expect(rowLabel(27)).toBe("AB");
  });
});
