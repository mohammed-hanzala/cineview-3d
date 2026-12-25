import {
  analyzeLayout,
  buildAisleSteps,
  buildFloorPlan,
  generateLayout,
  grandHall1,
  layoutFingerprint,
  type SeatAnalysis,
  type SeatGeom,
} from "@cineview/layout-engine";

/**
 * Geometry is generated from the same engine and spec the API persists, so it is bundled with the app.
 * The API is only asked for what changes per showtime: seat states and prices.
 * `LAYOUT_FINGERPRINT` is compared with the fingerprint stored with each showtime's layout.
 */
export const layout = generateLayout(grandHall1);
export const LAYOUT_FINGERPRINT = layoutFingerprint(layout);
export const analyses: SeatAnalysis[] = analyzeLayout(layout);
export const floorPieces = buildFloorPlan(layout);
export const aisleSteps = buildAisleSteps(layout);

export const seats: SeatGeom[] = layout.seats;
export const seatById = new Map(seats.map((seat) => [seat.id, seat]));
export const seatIndexById = new Map(seats.map((seat, index) => [seat.id, index]));
export const analysisById = new Map(analyses.map((analysis) => [analysis.seatId, analysis]));

export const scoreRange = analyses.reduce(
  (range, analysis) => ({
    min: Math.min(range.min, analysis.score.overall),
    max: Math.max(range.max, analysis.score.overall),
  }),
  { min: Infinity, max: -Infinity },
);

export function seatLabel(seat: SeatGeom): string {
  return `Row ${seat.row} · Seat ${seat.number}`;
}
