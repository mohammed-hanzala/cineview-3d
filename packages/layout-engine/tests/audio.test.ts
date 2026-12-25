import { describe, expect, it } from "vitest";
import { audioProfile, generateLayout, grandHall1, NEUTRAL_AUDIO } from "../src";

const layout = generateLayout(grandHall1);
const profileOf = (id: string) => {
  const seat = layout.seats.find((candidate) => candidate.id === id)!;
  return audioProfile(seat.eye, layout.screen, layout.reference);
};
const rowSeats = (row: string) => layout.seats.filter((seat) => seat.row === row).sort((a, b) => a.eye.x - b.eye.x);

describe("audioProfile", () => {
  it("is symmetric for a seat on the hall axis", () => {
    const row = rowSeats("H");
    const centre = row.reduce((best, seat) => (Math.abs(seat.eye.x) < Math.abs(best.eye.x) ? seat : best));
    const profile = audioProfile({ ...centre.eye, x: 0 }, layout.screen, layout.reference);
    expect(profile.left.pan).toBeLessThan(0);
    expect(profile.right.pan).toBeGreaterThan(0);
    expect(profile.left.pan).toBeCloseTo(-profile.right.pan, 6);
    expect(profile.left.gain).toBeCloseTo(profile.right.gain, 6);
    expect(profile.left.delayMs).toBeCloseTo(profile.right.delayMs, 6);
  });

  it("favours the nearer speaker for a seat off to one side", () => {
    const row = rowSeats("H");
    const farLeft = profileOf(row[0]!.id);
    const farRight = profileOf(row[row.length - 1]!.id);
    expect(farLeft.left.gain).toBeGreaterThan(farLeft.right.gain);
    expect(farLeft.right.delayMs).toBeGreaterThan(0);
    expect(farLeft.left.delayMs).toBe(0);
    expect(farRight.right.gain).toBeGreaterThan(farRight.left.gain);
    expect(farRight.left.delayMs).toBeGreaterThan(0);
  });

  it("keeps every value in range and narrows the stereo image compared with the mix", () => {
    for (const seat of layout.seats) {
      const profile = audioProfile(seat.eye, layout.screen, layout.reference);
      for (const feed of [profile.left, profile.right]) {
        expect(feed.gain).toBeGreaterThanOrEqual(0.5);
        expect(feed.gain).toBeLessThanOrEqual(1.6);
        expect(Math.abs(feed.pan)).toBeLessThanOrEqual(1);
        expect(feed.delayMs).toBeGreaterThanOrEqual(0);
        expect(feed.delayMs).toBeLessThan(60);
      }
      expect(profile.left.pan).toBeLessThan(profile.right.pan);
      expect(profile.lowpassHz).toBeGreaterThanOrEqual(9000);
      expect(profile.lowpassHz).toBeLessThanOrEqual(20000);
    }
  });

  it("rolls off the top end with distance", () => {
    const front = profileOf(layout.seats.find((seat) => seat.rowIndex === 0)!.id);
    const back = profileOf(layout.seats.find((seat) => seat.rowIndex === layout.rows.length - 1)!.id);
    expect(back.lowpassHz).toBeLessThan(front.lowpassHz);
  });

  it("exposes a neutral profile that leaves the mix alone", () => {
    expect(NEUTRAL_AUDIO.left.pan).toBe(-1);
    expect(NEUTRAL_AUDIO.right.pan).toBe(1);
    expect(NEUTRAL_AUDIO.left.gain).toBe(1);
    expect(NEUTRAL_AUDIO.lowpassHz).toBe(20000);
  });
});
