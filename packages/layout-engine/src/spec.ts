import raw from "./specs/grand-hall-1.json";
import type { LayoutSpec } from "./types";

/** A ~250 seat curved stadium auditorium with Silver, Gold and Recliner tiers. */
export const grandHall1: LayoutSpec = raw as unknown as LayoutSpec;

function positive(problems: string[], name: string, value: unknown): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    problems.push(`${name} must be a positive number`);
  }
}

/** Structural checks on a spec. Returns a list of problems; empty means the spec is usable. */
export function validateSpec(spec: LayoutSpec): string[] {
  const problems: string[] = [];
  if (spec.schemaVersion !== 1) problems.push("schemaVersion must be 1");

  positive(problems, "hall.length", spec.hall.length);
  positive(problems, "hall.frontHalfWidth", spec.hall.frontHalfWidth);
  positive(problems, "hall.backHalfWidth", spec.hall.backHalfWidth);
  positive(problems, "hall.frontCeilingHeight", spec.hall.frontCeilingHeight);
  positive(problems, "hall.backCeilingHeight", spec.hall.backCeilingHeight);
  positive(problems, "screen.width", spec.screen.width);
  positive(problems, "screen.aspect", spec.screen.aspect);
  positive(problems, "screen.curveRadius", spec.screen.curveRadius);
  positive(problems, "seating.firstRowDistance", spec.seating.firstRowDistance);
  positive(problems, "seating.eyeHeight", spec.seating.eyeHeight);
  positive(problems, "seating.maxHalfAngleDeg", spec.seating.maxHalfAngleDeg);
  positive(problems, "seating.aisleWidth", spec.seating.aisleWidth);
  positive(problems, "rake.riserQuantum", spec.rake.riserQuantum);
  positive(problems, "rake.maxRiser", spec.rake.maxRiser);
  positive(problems, "rake.maxStepRise", spec.rake.maxStepRise);

  if (spec.screen.width / spec.screen.curveRadius >= Math.PI) {
    problems.push("screen arc must span less than 180 degrees");
  }
  if (spec.seating.maxHalfAngleDeg >= 90) problems.push("seating.maxHalfAngleDeg must be below 90");
  if (spec.rake.minRiser > spec.rake.maxRiser) problems.push("rake.minRiser must not exceed rake.maxRiser");
  if (spec.rake.minC > spec.rake.targetC) problems.push("rake.minC must not exceed rake.targetC");

  const tierIds = new Set<string>();
  for (const tier of spec.tiers) {
    if (tierIds.has(tier.id)) problems.push(`duplicate tier id "${tier.id}"`);
    tierIds.add(tier.id);
    positive(problems, `tier ${tier.id} price`, tier.price);
    positive(problems, `tier ${tier.id} seatPitch`, tier.seatPitch);
    positive(problems, `tier ${tier.id} rowPitch`, tier.rowPitch);
  }
  if (spec.tiers.length === 0) problems.push("at least one tier is required");

  if (spec.rowGroups.length === 0) problems.push("at least one row group is required");
  for (const group of spec.rowGroups) {
    if (!tierIds.has(group.tierId)) problems.push(`row group references unknown tier "${group.tierId}"`);
    if (!Number.isInteger(group.rows) || group.rows < 1) problems.push("row group rows must be a positive integer");
  }

  const angles = [...spec.seating.aisleAnglesDeg].sort((a, b) => a - b);
  angles.forEach((angle, index) => {
    if (Math.abs(angle) >= spec.seating.maxHalfAngleDeg) {
      problems.push(`aisle angle ${angle} lies outside the seating arc`);
    }
    if (index > 0 && angle - (angles[index - 1] as number) < 5) {
      problems.push("aisle angles must be at least 5 degrees apart");
    }
  });

  const weightSum = Object.values(spec.scoring.weights).reduce((sum, w) => sum + w, 0);
  if (!(weightSum > 0)) problems.push("scoring weights must sum to a positive number");

  return problems;
}
