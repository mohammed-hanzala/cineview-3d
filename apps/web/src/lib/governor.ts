/**
 * Picks how much the GPU is asked to do, from how it is actually coping.
 * Pure and clock-free (callers pass the time) so its behaviour can be tested exactly.
 */

export interface Rung {
  /** Render resolution as a multiple of CSS pixels. */
  dpr: number;
  /** Bloom post-processing. */
  bloom: boolean;
}

export type QualityTier = "low" | "medium" | "high";

/** What each tier is allowed to reach. Rungs above it are never used. */
export const TIER_LIMITS: Record<QualityTier, Rung> = {
  low: { dpr: 1, bloom: false },
  medium: { dpr: 1.5, bloom: false },
  high: { dpr: 2, bloom: true },
};

const BASE_LADDER: Rung[] = [
  { dpr: 0.75, bloom: false },
  { dpr: 1, bloom: false },
  { dpr: 1.25, bloom: false },
  { dpr: 1.5, bloom: false },
  { dpr: 1.5, bloom: true },
  { dpr: 2, bloom: true },
];

/** Cheapest first. Rungs a screen cannot tell apart (a 1× display cannot render at 2×) are dropped. */
export function buildLadder(devicePixelRatio: number): Rung[] {
  const cap = Math.max(0.75, devicePixelRatio);
  const seen = new Set<string>();
  const ladder: Rung[] = [];
  for (const rung of BASE_LADDER) {
    const dpr = Math.min(rung.dpr, cap);
    const key = `${dpr}:${rung.bloom}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ladder.push({ dpr, bloom: rung.bloom });
  }
  return ladder;
}

/** Index of the best rung a tier permits. */
export function topRung(ladder: readonly Rung[], tier: QualityTier): number {
  const limit = TIER_LIMITS[tier];
  let top = 0;
  ladder.forEach((rung, index) => {
    if (rung.dpr <= limit.dpr + 1e-9 && (limit.bloom || !rung.bloom)) top = index;
  });
  return top;
}

/** Index of the cheapest rung that renders at least `minDpr` (or the best one the screen offers, if none does). */
export function floorRung(ladder: readonly Rung[], minDpr: number): number {
  const found = ladder.findIndex((rung) => rung.dpr >= minDpr - 1e-9);
  return found === -1 ? Math.max(0, ladder.length - 1) : found;
}

export interface GovernorOptions {
  top: number;
  start?: number;
  /** The governor never steps down past this rung (clamped to `top`). Lets phones trade frame rate for sharpness. */
  floor?: number;
  now: number;
}

export const GOVERNOR = {
  /** Shader compilation and texture uploads make the first seconds unrepresentative. */
  warmupMs: 3000,
  /** Below this the page feels broken. */
  slowFps: 30,
  slowSamples: 2,
  /** At or above this the frame budget is being met with room to spare. */
  fastFps: 55,
  fastSamples: 5,
  /** Right after a change the first window mixes old and new settings. */
  settleMs: 1500,
  /** Minimum time between an increase and the next one. */
  upCooldownMs: 6000,
  /** Dropping straight back after an increase means that rung does not hold. */
  regretMs: 20_000,
} as const;

export class QualityGovernor {
  level: number;
  /** The highest rung this session has shown it can sustain. Lowered when an increase is regretted. */
  ceiling: number;
  private readonly top: number;
  private readonly floor: number;
  private readonly startedAt: number;
  private settleUntil = 0;
  private slowStreak = 0;
  private fastStreak = 0;
  private lastUpAt = Number.NEGATIVE_INFINITY;
  private lastUpTo = -1;

  constructor(options: GovernorOptions) {
    this.top = options.top;
    this.ceiling = options.top;
    this.floor = Math.min(Math.max(0, options.floor ?? 0), options.top);
    this.level = Math.max(this.floor, Math.min(options.start ?? options.top, options.top));
    this.startedAt = options.now;
  }

  /** Feeds one measured frame rate. Returns the rung to use from now on. */
  sample(fps: number, now: number): number {
    if (now - this.startedAt < GOVERNOR.warmupMs || now < this.settleUntil) return this.level;

    if (fps < GOVERNOR.slowFps) {
      this.fastStreak = 0;
      this.slowStreak += 1;
      if (this.slowStreak >= GOVERNOR.slowSamples && this.level > this.floor) {
        if (this.level === this.lastUpTo && now - this.lastUpAt <= GOVERNOR.regretMs) {
          this.ceiling = Math.min(this.ceiling, this.level - 1);
        }
        this.change(this.level - 1, now);
      }
      return this.level;
    }

    this.slowStreak = 0;
    if (fps >= GOVERNOR.fastFps) {
      this.fastStreak += 1;
      const room = Math.min(this.top, this.ceiling);
      if (this.fastStreak >= GOVERNOR.fastSamples && this.level < room && now - this.lastUpAt >= GOVERNOR.upCooldownMs) {
        this.lastUpAt = now;
        this.lastUpTo = this.level + 1;
        this.change(this.level + 1, now);
      }
    } else {
      this.fastStreak = 0;
    }
    return this.level;
  }

  private change(level: number, now: number): void {
    this.level = level;
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.settleUntil = now + GOVERNOR.settleMs;
  }
}
