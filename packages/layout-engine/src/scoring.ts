import { clamp, round2, smoothstep, toDegrees } from "./math";
import { screenNormal, screenPoint } from "./screen";
import type { GeneratedLayout, ScoringSpec, ScreenGeometry, Vec3 } from "./types";

export interface SeatMetrics {
  /** Horizontal angle the screen subtends at the eye, in degrees. */
  screenAngleDeg: number;
  /** Upward pitch from the horizon to the top edge of the screen, in degrees (0 when below eye level). */
  neckTiltDeg: number;
  /** Upward pitch to the screen centre, in degrees (negative when looking down). */
  centrePitchDeg: number;
  /** Angle between the seat and the screen normal, measured in plan, in degrees. */
  offAxisDeg: number;
  /** Straight-line distance from the eye to the screen centre. */
  distance: number;
  /** Plan distance to the reference listening point. */
  audioOffset: number;
  /** C-value over the row in front, `null` for the front row. */
  clearance: number | null;
}

export type ScoreBucket = "prime" | "great" | "okay" | "compromise";

export interface SeatScoreParts {
  size: number;
  neck: number;
  off: number;
  obs: number;
  audio: number;
}

export interface SeatScore extends SeatScoreParts {
  overall: number;
  bucket: ScoreBucket;
}

export interface SeatAnalysis {
  seatId: string;
  metrics: SeatMetrics;
  score: SeatScore;
  price: number;
  /** Overall score per currency unit. */
  valueIndex: number;
}

const SCORE_FLOOR = 0.01;

function angleBetween(a: Vec3, b: Vec3): number {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z;
  const lengths = Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z);
  return Math.acos(clamp(dot / lengths, -1, 1));
}

const subtract = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

export function measureSeat(
  eye: Vec3,
  clearance: number | null,
  screen: ScreenGeometry,
  reference: { x: number; z: number },
): SeatMetrics {
  const left = screenPoint(screen, 0, 0.5);
  const right = screenPoint(screen, 1, 0.5);
  const top = screenPoint(screen, 0.5, 1);
  const centre = screen.center;

  const screenAngle = angleBetween(subtract(left, eye), subtract(right, eye));
  const topHorizontal = Math.hypot(top.x - eye.x, top.z - eye.z);
  const neckTilt = Math.max(0, Math.atan2(top.y - eye.y, topHorizontal));
  const centrePitch = Math.atan2(centre.y - eye.y, Math.hypot(centre.x - eye.x, centre.z - eye.z));

  const normal = screenNormal(screen, 0.5);
  const toEye = { x: eye.x - centre.x, y: 0, z: eye.z - centre.z };
  const offAxis = angleBetween(toEye, { x: normal.x, y: 0, z: normal.z });

  return {
    screenAngleDeg: toDegrees(screenAngle),
    neckTiltDeg: toDegrees(neckTilt),
    centrePitchDeg: toDegrees(centrePitch),
    offAxisDeg: toDegrees(offAxis),
    distance: Math.hypot(centre.x - eye.x, centre.y - eye.y, centre.z - eye.z),
    audioOffset: Math.hypot(eye.x - reference.x, eye.z - reference.z),
    clearance,
  };
}

export function sizeScore(angleDeg: number, scoring: ScoringSpec): number {
  const [lo, hi] = scoring.sizePlateauDeg;
  if (angleDeg < lo) return Math.exp(-(((lo - angleDeg) / scoring.sizeSigmaDeg) ** 2));
  if (angleDeg > hi) return Math.exp(-(((angleDeg - hi) / scoring.sizeSigmaDeg) ** 2));
  return 1;
}

export function neckScore(tiltDeg: number, scoring: ScoringSpec): number {
  return 1 - smoothstep(scoring.neckIdealDeg, scoring.neckMaxDeg, tiltDeg);
}

export function offAxisScore(offAxisDeg: number, scoring: ScoringSpec): number {
  return 1 - smoothstep(scoring.offStartDeg, scoring.offEndDeg, offAxisDeg);
}

export function obstructionScore(clearance: number | null, scoring: ScoringSpec): number {
  if (clearance === null) return 1;
  return smoothstep(scoring.obsMinC, scoring.obsIdealC, clearance);
}

export function audioScore(offsetMetres: number, scoring: ScoringSpec): number {
  return Math.exp(-((offsetMetres / scoring.audioSigma) ** 2));
}

export function bucketFor(overall: number): ScoreBucket {
  if (overall >= 85) return "prime";
  if (overall >= 70) return "great";
  if (overall >= 50) return "okay";
  return "compromise";
}

/**
 * Weighted geometric mean of the five component scores, on a 0-100 scale:
 * 100 * size^w1 * neck^w2 * off^w3 * obs^w4 * audio^w5, with weights normalised to sum to 1.
 * A very poor component pulls the whole score down instead of being averaged away.
 */
export function scoreMetrics(metrics: SeatMetrics, scoring: ScoringSpec): SeatScore {
  const parts: SeatScoreParts = {
    size: sizeScore(metrics.screenAngleDeg, scoring),
    neck: neckScore(metrics.neckTiltDeg, scoring),
    off: offAxisScore(metrics.offAxisDeg, scoring),
    obs: obstructionScore(metrics.clearance, scoring),
    audio: audioScore(metrics.audioOffset, scoring),
  };
  const { weights } = scoring;
  const total = weights.size + weights.neck + weights.off + weights.obs + weights.audio;
  const factor = (value: number, weight: number): number =>
    clamp(value, SCORE_FLOOR, 1) ** (weight / total);
  const overall = round2(
    100 *
      factor(parts.size, weights.size) *
      factor(parts.neck, weights.neck) *
      factor(parts.off, weights.off) *
      factor(parts.obs, weights.obs) *
      factor(parts.audio, weights.audio),
  );
  return { ...parts, overall, bucket: bucketFor(overall) };
}

/**
 * Adjusts a scoring spec for viewer preference. `immersion` runs from -1 (prefers a safe,
 * comfortable distance) to +1 (prefers a large, immersive image).
 */
export function withImmersion(scoring: ScoringSpec, immersion: number): ScoringSpec {
  const t = clamp(immersion, -1, 1);
  const [lo, hi] = scoring.sizePlateauDeg;
  return {
    ...scoring,
    sizePlateauDeg: [lo + 8 * t, hi + 8 * t],
    neckIdealDeg: scoring.neckIdealDeg + 6 * t,
    neckMaxDeg: scoring.neckMaxDeg + 6 * t,
    weights: {
      ...scoring.weights,
      size: scoring.weights.size * (1 + 0.4 * t),
      neck: scoring.weights.neck * (1 - 0.4 * t),
    },
  };
}

export function analyzeLayout(layout: GeneratedLayout, scoring: ScoringSpec = layout.spec.scoring): SeatAnalysis[] {
  return layout.seats.map((seat) => {
    const row = layout.rows[seat.rowIndex];
    const metrics = measureSeat(seat.eye, row ? row.clearance : null, layout.screen, layout.reference);
    const score = scoreMetrics(metrics, scoring);
    return {
      seatId: seat.id,
      metrics,
      score,
      price: seat.price,
      valueIndex: round2(score.overall / seat.price),
    };
  });
}

export type RankBy = "overall" | "value";

/** Seats ordered best first. Ties break on seat id so the order is deterministic. */
export function rankSeats(
  analyses: SeatAnalysis[],
  by: RankBy,
  include: (analysis: SeatAnalysis) => boolean = () => true,
): SeatAnalysis[] {
  const key = (analysis: SeatAnalysis): number => (by === "overall" ? analysis.score.overall : analysis.valueIndex);
  return analyses
    .filter(include)
    .sort((a, b) => key(b) - key(a) || (a.seatId < b.seatId ? -1 : a.seatId > b.seatId ? 1 : 0));
}
