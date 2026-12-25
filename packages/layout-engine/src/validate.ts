import { ceilingHeightAt, hallHalfWidth } from "./hall";
import type { GeneratedLayout, ValidationIssue } from "./types";

/** Geometric validation of a generated layout. Errors mean the hall is not buildable as specified. */
export function validateLayout(layout: Omit<GeneratedLayout, "issues">): ValidationIssue[] {
  const { spec, rows, seats, aisles, screen } = layout;
  const issues: ValidationIssue[] = [];
  const error = (code: string, message: string, extra: Partial<ValidationIssue> = {}): void => {
    issues.push({ severity: "error", code, message, ...extra });
  };

  rows.forEach((row) => {
    if (row.seatCount === 0) {
      error("ROW_EMPTY", `Row ${row.label} has no seats`, { rowIndex: row.index });
    }
    if (row.clearance !== null && row.clearance < spec.rake.minC) {
      error(
        "RAKE_CLEARANCE",
        `Row ${row.label} C-value ${row.clearance.toFixed(3)} m is below the minimum ${spec.rake.minC} m`,
        { rowIndex: row.index },
      );
    }
    if (row.riser > spec.rake.maxRiser + 1e-9) {
      error("RAKE_RISER", `Row ${row.label} riser ${row.riser} m exceeds ${spec.rake.maxRiser} m`, {
        rowIndex: row.index,
      });
    }
    if (row.rakeAngleDeg > spec.rake.maxRakeAngleDeg) {
      error(
        "RAKE_ANGLE",
        `Row ${row.label} rake angle ${row.rakeAngleDeg.toFixed(1)} deg exceeds ${spec.rake.maxRakeAngleDeg} deg`,
        { rowIndex: row.index },
      );
    }
  });

  const lastRow = rows[rows.length - 1];
  if (lastRow && lastRow.bandOuter + 0.5 > spec.hall.length) {
    error("HALL_LENGTH", "The back row does not fit inside the hall length");
  }
  if (screen.topY > ceilingHeightAt(spec.hall, 0) - 0.3) {
    error("SCREEN_HEIGHT", "The screen is taller than the front ceiling allows");
  }

  const ids = new Set<string>();
  const halfWidthAisle = aisles.map((aisle) => aisle.width / 2);
  for (const seat of seats) {
    if (ids.has(seat.id)) error("SEAT_DUPLICATE", `Duplicate seat id ${seat.id}`, { seatId: seat.id });
    ids.add(seat.id);

    const { x, y, z } = seat.position;
    if (z <= 0 || z > spec.hall.length - 0.5 || Math.abs(x) > hallHalfWidth(spec.hall, z) - 0.3) {
      error("SEAT_OUTSIDE_HALL", `Seat ${seat.id} is outside the hall`, { seatId: seat.id });
    }
    if (ceilingHeightAt(spec.hall, z) - y - spec.seating.eyeHeight < 2.2) {
      error("HEADROOM", `Seat ${seat.id} has less than 2.2 m of headroom above eye level`, {
        seatId: seat.id,
      });
    }
    aisles.forEach((aisle, index) => {
      const along = x * Math.sin(aisle.angle) + z * Math.cos(aisle.angle);
      const across = Math.abs(x * Math.cos(aisle.angle) - z * Math.sin(aisle.angle));
      if (along > 0 && across < (halfWidthAisle[index] as number)) {
        error("SEAT_IN_AISLE", `Seat ${seat.id} intrudes into an aisle`, { seatId: seat.id });
      }
    });
  }

  for (let i = 0; i < seats.length; i += 1) {
    const a = seats[i]!;
    for (let j = i + 1; j < seats.length; j += 1) {
      const b = seats[j]!;
      const dx = a.position.x - b.position.x;
      const dz = a.position.z - b.position.z;
      if (dx * dx + dz * dz < 0.45 * 0.45) {
        error("SEAT_OVERLAP", `Seats ${a.id} and ${b.id} overlap`, { seatId: a.id });
      }
    }
  }

  const known = new Set(seats.map((seat) => seat.id));
  for (const id of [...spec.accessibleSeats, ...spec.blockedSeats]) {
    if (!known.has(id)) error("SEAT_UNKNOWN", `Spec references unknown seat ${id}`, { seatId: id });
  }

  return issues;
}

export function assertValidLayout(layout: GeneratedLayout): void {
  const errors = layout.issues.filter((issue) => issue.severity === "error");
  if (errors.length > 0) {
    throw new Error(`Layout ${layout.spec.id} is invalid:\n${errors.map((e) => `- ${e.message}`).join("\n")}`);
  }
}
