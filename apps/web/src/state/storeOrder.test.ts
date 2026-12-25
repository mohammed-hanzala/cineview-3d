import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * useHall and useShowtime import each other. Which one the browser loads first depends on the route that is
 * opened, so both orders must work: a store may not use the other one while its own module is loading.
 */
describe("store load order", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("loads when the hall store comes first", async () => {
    vi.resetModules();
    const hall = await import("./useHall");
    const showtime = await import("./useShowtime");
    expect(hall.useHall.getState().immersion).toBe(0);
    expect(showtime.useShowtime.getState().rankings.bestOverall.length).toBeGreaterThan(0);
  });

  it("loads when the showtime store comes first", async () => {
    vi.resetModules();
    const showtime = await import("./useShowtime");
    const hall = await import("./useHall");
    expect(hall.useHall.getState().immersion).toBe(0);
    expect(showtime.useShowtime.getState().rankings.bestOverall.length).toBeGreaterThan(0);
  });

  it("rebuilds the rankings when the viewing preference changes", async () => {
    vi.resetModules();
    const hall = await import("./useHall");
    const showtime = await import("./useShowtime");
    await import("./wireStores");
    const before = showtime.useShowtime.getState().rankings;
    hall.useHall.getState().setImmersion(1);
    const after = showtime.useShowtime.getState().rankings;
    expect(after).not.toBe(before);
    expect(after.bestOverall[0]).toBeDefined();
  });
});
