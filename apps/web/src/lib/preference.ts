import { analyzeLayout, withImmersion, type SeatAnalysis } from "@cineview/layout-engine";
import { layout } from "./hall";

export interface PreferredAnalyses {
  list: SeatAnalysis[];
  byId: Map<string, SeatAnalysis>;
  range: { min: number; max: number };
}

/** Immersion is quantised to tenths so dragging a slider reuses a handful of cached results. */
export function quantiseImmersion(value: number): number {
  return Math.round(Math.max(-1, Math.min(1, value)) * 10) / 10;
}

const cache = new Map<number, PreferredAnalyses>();

/** Scores for every seat under a viewing preference from -1 (comfortable) to +1 (immersive). */
export function analysesFor(immersion: number): PreferredAnalyses {
  const key = quantiseImmersion(immersion);
  const cached = cache.get(key);
  if (cached) return cached;
  const list = analyzeLayout(layout, withImmersion(layout.spec.scoring, key));
  const range = list.reduce(
    (found, analysis) => ({
      min: Math.min(found.min, analysis.score.overall),
      max: Math.max(found.max, analysis.score.overall),
    }),
    { min: Infinity, max: -Infinity },
  );
  const result: PreferredAnalyses = { list, byId: new Map(list.map((analysis) => [analysis.seatId, analysis])), range };
  cache.set(key, result);
  return result;
}
