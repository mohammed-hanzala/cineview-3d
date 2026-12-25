export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TierSpec {
  id: string;
  name: string;
  price: number;
  /** Centre-to-centre seat spacing along the row arc, in metres. */
  seatPitch: number;
  /** Distance from the previous row, in metres. */
  rowPitch: number;
  /** Display colour (CSS hex). */
  color: string;
}

export interface HallSpec {
  /** Distance from the screen wall (z = 0) to the back wall. */
  length: number;
  frontHalfWidth: number;
  backHalfWidth: number;
  /** Absolute ceiling heights above the front floor datum (y = 0). */
  frontCeilingHeight: number;
  backCeilingHeight: number;
  /** Clear walkway between the outermost seat edge and the side wall. */
  wallAisleWidth: number;
}

export interface ScreenSpec {
  /** Arc length of the screen surface. */
  width: number;
  aspect: number;
  bottomY: number;
  /** Radius of the cylindrical screen; its centre of curvature lies on the audience side. */
  curveRadius: number;
}

export interface SeatingSpec {
  /** Radial distance of the first row from the curve centre (the screen centre line). */
  firstRowDistance: number;
  /** Seated eye height above the tread. */
  eyeHeight: number;
  eyeForwardOffset: number;
  maxHalfAngleDeg: number;
  /** Radial aisle centre-lines, degrees from the hall axis. */
  aisleAnglesDeg: number[];
  aisleWidth: number;
  /** Extra clearance between an aisle edge and the nearest seat edge. */
  aisleClearance: number;
}

export interface RakeSpec {
  /** Target C-value (head clearance) used by the solver. */
  targetC: number;
  /** Hard minimum C-value enforced by validation. */
  minC: number;
  minRiser: number;
  maxRiser: number;
  riserQuantum: number;
  maxRakeAngleDeg: number;
  firstRowFloorY: number;
  /** Maximum height of a single stair tread inside an aisle. */
  maxStepRise: number;
}

export interface ScoringSpec {
  sizePlateauDeg: [number, number];
  sizeSigmaDeg: number;
  neckIdealDeg: number;
  neckMaxDeg: number;
  offStartDeg: number;
  offEndDeg: number;
  /** Fraction of the seating depth at which the reference listening point sits. */
  audioRefFraction: number;
  audioSigma: number;
  obsMinC: number;
  obsIdealC: number;
  weights: {
    size: number;
    neck: number;
    off: number;
    obs: number;
    audio: number;
  };
}

export interface RowGroupSpec {
  tierId: string;
  rows: number;
}

export interface LayoutSpec {
  schemaVersion: 1;
  id: string;
  name: string;
  currency: string;
  hall: HallSpec;
  screen: ScreenSpec;
  seating: SeatingSpec;
  rake: RakeSpec;
  tiers: TierSpec[];
  rowGroups: RowGroupSpec[];
  accessibleSeats: string[];
  blockedSeats: string[];
  scoring: ScoringSpec;
}

export interface ScreenGeometry {
  width: number;
  height: number;
  aspect: number;
  bottomY: number;
  topY: number;
  centerY: number;
  curveRadius: number;
  arcAngle: number;
  center: Vec3;
}

export interface AisleGeom {
  /** Radians from the hall axis (+z), positive towards +x. */
  angle: number;
  width: number;
}

export interface SeatBlock {
  lo: number;
  hi: number;
  count: number;
}

export interface RowGeom {
  index: number;
  label: string;
  tierId: string;
  /** Radius of the seat arc from the curve centre. */
  radius: number;
  floorY: number;
  prevFloorY: number;
  riser: number;
  /** C-value over the row in front. `null` for the front row. */
  clearance: number | null;
  rakeAngleDeg: number;
  bandInner: number;
  bandOuter: number;
  seatCount: number;
  blocks: SeatBlock[];
}

export interface SeatNeighbors {
  left?: string;
  right?: string;
  front?: string;
  back?: string;
}

export interface SeatGeom {
  id: string;
  row: string;
  rowIndex: number;
  number: number;
  /** Index of the aisle-separated block the seat belongs to, left to right. */
  block: number;
  tierId: string;
  price: number;
  /** Seat origin on the tread. The seat faces the curve centre. */
  position: Vec3;
  /** Eye position of a seated viewer. */
  eye: Vec3;
  /** Rotation about +Y, in radians. A seat model facing -Z faces the screen at this yaw. */
  yaw: number;
  /** Angle from the hall axis, radians. */
  theta: number;
  radius: number;
  accessible: boolean;
  blocked: boolean;
  neighbors: SeatNeighbors;
}

export type IssueSeverity = "error" | "warning";

export interface ValidationIssue {
  severity: IssueSeverity;
  code: string;
  message: string;
  seatId?: string;
  rowIndex?: number;
}

export interface LayoutStats {
  seatCount: number;
  byTier: Record<string, number>;
  backFloorY: number;
  maxRakeAngleDeg: number;
  minClearance: number | null;
}

export interface GeneratedLayout {
  spec: LayoutSpec;
  screen: ScreenGeometry;
  tiers: Record<string, TierSpec>;
  rows: RowGeom[];
  seats: SeatGeom[];
  aisles: AisleGeom[];
  /** Plan position of the reference listening point. */
  reference: { x: number; z: number };
  stats: LayoutStats;
  issues: ValidationIssue[];
}
