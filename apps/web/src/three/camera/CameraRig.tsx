import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import { MathUtils, Matrix4, PerspectiveCamera as FitCamera, Quaternion, Vector3, type PerspectiveCamera } from "three";
import { layout, seatById } from "../../lib/hall";
import { prefersReducedMotion } from "../../lib/quality";
import { useHall } from "../../state/useHall";
import { screenPlayer } from "../video/ScreenPlayer";
import { cubicBezier, easeInOutCubic, smootherstep } from "./bezier";

const UP = new Vector3(0, 1, 0);
const AXIS_X = new Vector3(1, 0, 0);
const SCREEN_CENTRE = new Vector3(layout.screen.center.x, layout.screen.center.y, layout.screen.center.z);

export const LOOK_LIMITS = {
  yaw: 55 * MathUtils.DEG2RAD,
  pitchDown: -25 * MathUtils.DEG2RAD,
  pitchUp: 30 * MathUtils.DEG2RAD,
  overshoot: 0.1,
};

const FOV_RANGE = { min: 32, max: 78, initial: 55 };
const OVERVIEW_FOV = 50;
const OVERVIEW_TARGET = new Vector3(0, 2.8, layout.spec.hall.length / 2);
const OVERVIEW_LIMITS = { polarMin: 0.25, polarMax: 1.5, distMin: 5, distMax: 20, azMax: 1.1 };

type Phase = "overview" | "flying" | "pov";

interface Flight {
  t: number;
  duration: number;
  p0: Vector3;
  p1: Vector3;
  p2: Vector3;
  p3: Vector3;
  q0: Quaternion;
  q1: Quaternion;
  fov0: number;
  fov1: number;
  to: "pov" | "overview";
}

interface RigState {
  phase: Phase;
  flight: Flight | null;
  az: number;
  polar: number;
  dist: number;
  tAz: number;
  tPolar: number;
  tDist: number;
  eye: Vector3;
  base: Quaternion;
  yawRaw: number;
  pitchRaw: number;
  yaw: number;
  pitch: number;
  fovBase: number;
  fov: number;
  /** Pixels at the bottom of the canvas currently reserved for the HUD dock (eased). */
  inset: number;
  /** The guest has zoomed or orbited, so the distance is theirs and is no longer re-fitted to the window. */
  touched: boolean;
  fitted: boolean;
}

function createRig(): RigState {
  return {
    phase: "overview",
    flight: null,
    az: 0,
    polar: 1.1,
    dist: 11.5,
    tAz: 0,
    tPolar: 1.1,
    tDist: 11.5,
    eye: new Vector3(),
    base: new Quaternion(),
    yawRaw: 0,
    pitchRaw: 0,
    yaw: 0,
    pitch: 0,
    fovBase: FOV_RANGE.initial,
    fov: OVERVIEW_FOV,
    inset: 0,
    touched: false,
    fitted: false,
  };
}

/** Keeps the horizontal field of view of a 1.3:1 viewport on narrower (portrait) screens. */
function effectiveFov(baseDeg: number, aspect: number): number {
  const widen = Math.max(1, 1.3 / aspect);
  return 2 * Math.atan(Math.tan((baseDeg * MathUtils.DEG2RAD) / 2) * widen) * MathUtils.RAD2DEG;
}

function overviewPosition(az: number, polar: number, dist: number, out: Vector3): Vector3 {
  return out.set(
    OVERVIEW_TARGET.x + dist * Math.sin(polar) * Math.sin(az),
    OVERVIEW_TARGET.y + dist * Math.cos(polar),
    OVERVIEW_TARGET.z + dist * Math.sin(polar) * Math.cos(az),
  );
}

/** Seat points the default overview must keep fully on screen: the near edge of every seat. */
const HALL_POINTS = layout.seats.map((seat) => new Vector3(seat.position.x, seat.position.y, seat.position.z + 0.6));
const FIT_MARGIN = { x: 0.04, bottom: 0.06 };
/** Extra side breathing room on portrait screens, up to this much at the narrowest; landscape is untouched. */
const PORTRAIT_MARGIN_X = 0.09;
const fitCamera = new FitCamera();
const fitPoint = new Vector3();

/**
 * The smallest overview distance (within the allowed range) at which every seat is on screen for this window shape.
 * The default view used to cut off the nearest rows at the bottom edge, which is where the dock sits.
 */
function fitOverviewDistance(aspect: number, az: number, polar: number): number {
  fitCamera.fov = effectiveFov(OVERVIEW_FOV, aspect);
  fitCamera.aspect = aspect;
  fitCamera.near = 0.1;
  fitCamera.far = 200;
  fitCamera.updateProjectionMatrix();
  // aspect >= 1 gives 0, so desktop and landscape framing are exactly as before.
  const marginX = FIT_MARGIN.x + Math.min(PORTRAIT_MARGIN_X, Math.max(0, 1 - aspect) * 0.2);

  const fits = (dist: number): boolean => {
    overviewPosition(az, polar, dist, fitCamera.position);
    fitCamera.quaternion.copy(lookQuaternion(fitCamera.position, OVERVIEW_TARGET));
    fitCamera.updateMatrixWorld(true);
    for (const point of HALL_POINTS) {
      fitPoint.copy(point).applyMatrix4(fitCamera.matrixWorldInverse);
      if (fitPoint.z > -fitCamera.near) return false;
      fitPoint.applyMatrix4(fitCamera.projectionMatrix);
      if (Math.abs(fitPoint.x) > 1 - marginX || fitPoint.y < -1 + FIT_MARGIN.bottom) return false;
    }
    return true;
  };

  let near = OVERVIEW_LIMITS.distMin;
  let far = OVERVIEW_LIMITS.distMax;
  if (fits(near)) return near;
  if (!fits(far)) return far;
  for (let step = 0; step < 18; step += 1) {
    const mid = (near + far) / 2;
    if (fits(mid)) far = mid;
    else near = mid;
  }
  return far;
}

/** The overview never reserves more than this share of the canvas height, however tall the dock is. */
const MAX_INSET_SHARE = 0.4;

/**
 * Frames the picture inside the top (height - inset) pixels of the canvas, so the HUD dock never sits over the hall.
 * It uses a projection view offset: the whole frame is scaled down a little and the freed band at the bottom shows
 * more floor. Picking stays correct because the offset is part of the projection matrix.
 */
function applyFraming(camera: PerspectiveCamera, width: number, height: number, inset: number): void {
  const reserved = Math.min(inset, height * MAX_INSET_SHARE);
  if (reserved < 0.5 || width < 1 || height < 1) {
    if (camera.view?.enabled) {
      camera.clearViewOffset();
    }
    return;
  }
  const scale = (height - reserved) / height;
  const fullWidth = width * scale;
  camera.setViewOffset(fullWidth, height - reserved, -(width - fullWidth) / 2, 0, width, height);
}

const lookMatrix = new Matrix4();
function lookQuaternion(from: Vector3, to: Vector3, out = new Quaternion()): Quaternion {
  lookMatrix.lookAt(from, to, UP);
  return out.setFromRotationMatrix(lookMatrix);
}

const yawQuat = new Quaternion();
const pitchQuat = new Quaternion();
function composeLook(base: Quaternion, yaw: number, pitch: number, out: Quaternion): Quaternion {
  yawQuat.setFromAxisAngle(UP, yaw);
  pitchQuat.setFromAxisAngle(AXIS_X, pitch);
  return out.copy(base).multiply(yawQuat).multiply(pitchQuat);
}

/** Allows a small elastic overshoot past the limit so the end of the range feels soft. */
function soften(raw: number, lo: number, hi: number): number {
  const slack = LOOK_LIMITS.overshoot;
  if (raw > hi) return hi + slack * (1 - Math.exp(-(raw - hi) / slack));
  if (raw < lo) return lo - slack * (1 - Math.exp(-(lo - raw) / slack));
  return raw;
}

function clampLook(rig: RigState): void {
  rig.yawRaw = MathUtils.clamp(rig.yawRaw, -LOOK_LIMITS.yaw, LOOK_LIMITS.yaw);
  rig.pitchRaw = MathUtils.clamp(rig.pitchRaw, LOOK_LIMITS.pitchDown, LOOK_LIMITS.pitchUp);
}

function flyToSeat(rig: RigState, camera: PerspectiveCamera, aspect: number, seatId: string): void {
  const seat = seatById.get(seatId);
  if (!seat) return;
  const p3 = new Vector3(seat.eye.x, seat.eye.y, seat.eye.z);
  const p0 = camera.position.clone();
  const glide = rig.phase === "pov" && p0.distanceTo(p3) < 3.2;
  const distance = p0.distanceTo(p3);
  const lift = glide ? 0 : Math.min(3.5, 0.8 + distance * 0.18);

  rig.eye.copy(p3);
  lookQuaternion(p3, SCREEN_CENTRE, rig.base);
  if (!glide) {
    rig.yawRaw = 0;
    rig.pitchRaw = 0;
    rig.yaw = 0;
    rig.pitch = 0;
  }
  const q1 = composeLook(rig.base, rig.yaw, rig.pitch, new Quaternion());

  const p1 = p0.clone().lerp(p3, 0.22);
  p1.y += lift;
  const p2 = p3.clone().lerp(p0, 0.12);
  p2.y += lift * 0.45;

  rig.flight = {
    t: 0,
    duration: prefersReducedMotion() ? 0.01 : glide ? 0.42 : MathUtils.clamp(0.8 + distance * 0.045, 1, 2),
    p0,
    p1,
    p2,
    p3,
    q0: camera.quaternion.clone(),
    q1,
    fov0: camera.fov,
    fov1: effectiveFov(rig.fovBase, aspect),
    to: "pov",
  };
  rig.phase = "flying";
}

function flyToOverview(rig: RigState, camera: PerspectiveCamera, aspect: number): void {
  const p0 = camera.position.clone();
  const p3 = overviewPosition(rig.tAz, rig.tPolar, rig.tDist, new Vector3());
  const distance = p0.distanceTo(p3);
  const lift = Math.min(3.5, 0.8 + distance * 0.14);
  const p1 = p0.clone().lerp(p3, 0.2);
  p1.y += lift * 0.6;
  const p2 = p3.clone().lerp(p0, 0.25);
  p2.y += lift;

  rig.flight = {
    t: 0,
    duration: prefersReducedMotion() ? 0.01 : MathUtils.clamp(0.8 + distance * 0.04, 1, 1.8),
    p0,
    p1,
    p2,
    p3,
    q0: camera.quaternion.clone(),
    q1: lookQuaternion(p3, OVERVIEW_TARGET),
    fov0: camera.fov,
    fov1: effectiveFov(OVERVIEW_FOV, aspect),
    to: "overview",
  };
  rig.phase = "flying";
}

export function CameraRig() {
  const camera = useThree((state) => state.camera) as PerspectiveCamera;
  const gl = useThree((state) => state.gl);
  const size = useThree((state) => state.size);
  const [rig] = useState(createRig);
  const aspect = size.width / Math.max(1, size.height);

  // A resize resets the projection, so the framing is applied again for the new size.
  useEffect(() => {
    applyFraming(camera, size.width, size.height, rig.inset);
  }, [camera, rig, size.width, size.height]);

  // Until the guest zooms or orbits, the default distance shows the whole seating block for this window shape.
  useEffect(() => {
    if (rig.touched) return;
    const fit = fitOverviewDistance(aspect, rig.tAz, rig.tPolar);
    rig.tDist = fit;
    if (!rig.fitted) {
      rig.dist = fit;
      rig.fitted = true;
    }
  }, [rig, aspect]);

  useEffect(() => {
    overviewPosition(rig.az, rig.polar, rig.dist, camera.position);
    camera.quaternion.copy(lookQuaternion(camera.position, OVERVIEW_TARGET));
    camera.fov = effectiveFov(OVERVIEW_FOV, aspect);
    camera.updateProjectionMatrix();
  }, []);

  useEffect(() => {
    let previous = useHall.getState().focusSeatId;
    return useHall.subscribe((state) => {
      if (state.focusSeatId === previous) return;
      previous = state.focusSeatId;
      if (state.focusSeatId) {
        if (!state.audioPrimed) {
          screenPlayer.unlockAudio();
          state.setAudioPrimed();
        }
        flyToSeat(rig, camera, aspect, state.focusSeatId);
      } else {
        flyToOverview(rig, camera, aspect);
      }
    });
  }, [rig, camera, aspect]);

  useEffect(() => {
    const element = gl.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let dragId = -1;
    let pinchDistance = 0;

    const pinchLength = (): number => {
      const [a, b] = [...pointers.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };

    const zoomBy = (factor: number): void => {
      if (rig.phase === "overview") rig.touched = true;
      if (rig.phase === "pov") {
        rig.fovBase = MathUtils.clamp(rig.fovBase * factor, FOV_RANGE.min, FOV_RANGE.max);
      } else if (rig.phase === "overview") {
        rig.tDist = MathUtils.clamp(rig.tDist * factor, OVERVIEW_LIMITS.distMin, OVERVIEW_LIMITS.distMax);
      }
    };

    const onDown = (event: PointerEvent): void => {
      if (event.target !== element) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) dragId = event.pointerId;
      if (pointers.size === 2) {
        dragId = -1;
        pinchDistance = pinchLength();
      }
    };

    const onMove = (event: PointerEvent): void => {
      const last = pointers.get(event.pointerId);
      if (!last) return;
      const dx = event.clientX - last.x;
      const dy = event.clientY - last.y;
      last.x = event.clientX;
      last.y = event.clientY;

      if (pointers.size === 2) {
        const next = pinchLength();
        if (pinchDistance > 0 && next > 0) zoomBy(pinchDistance / next);
        pinchDistance = next;
        return;
      }
      if (event.pointerId !== dragId) return;

      if (rig.phase === "pov") {
        const perPixel = (camera.fov * MathUtils.DEG2RAD) / Math.max(1, element.clientHeight);
        rig.yawRaw += dx * perPixel;
        rig.pitchRaw += dy * perPixel;
        rig.yawRaw = MathUtils.clamp(rig.yawRaw, -LOOK_LIMITS.yaw - 0.6, LOOK_LIMITS.yaw + 0.6);
        rig.pitchRaw = MathUtils.clamp(rig.pitchRaw, LOOK_LIMITS.pitchDown - 0.6, LOOK_LIMITS.pitchUp + 0.6);
      } else if (rig.phase === "overview") {
        rig.touched = true;
        rig.tAz = MathUtils.clamp(rig.tAz - dx * 0.0055, -OVERVIEW_LIMITS.azMax, OVERVIEW_LIMITS.azMax);
        rig.tPolar = MathUtils.clamp(rig.tPolar - dy * 0.0055, OVERVIEW_LIMITS.polarMin, OVERVIEW_LIMITS.polarMax);
      }
    };

    const onUp = (event: PointerEvent): void => {
      pointers.delete(event.pointerId);
      if (event.pointerId === dragId) dragId = -1;
      if (pointers.size < 2) pinchDistance = 0;
      if (pointers.size === 0 && rig.phase === "pov") clampLook(rig);
    };

    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      zoomBy(Math.exp(event.deltaY * 0.0012));
    };

    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      element.removeEventListener("wheel", onWheel);
    };
  }, [gl, camera, rig]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const follow = 1 - Math.exp(-10 * dt);

    // The dock only matters in the overview (and on the way back to it); seat views use the whole canvas.
    const wantInset = rig.phase === "overview" || rig.flight?.to === "overview" ? useHall.getState().dockInset : 0;
    if (rig.inset !== wantInset) {
      rig.inset = prefersReducedMotion() || Math.abs(rig.inset - wantInset) < 0.5 ? wantInset : rig.inset + (wantInset - rig.inset) * (1 - Math.exp(-7 * dt));
      applyFraming(camera, size.width, size.height, rig.inset);
    }

    if (rig.flight) {
      const flight = rig.flight;
      flight.t = Math.min(1, flight.t + dt / flight.duration);
      const eased = easeInOutCubic(flight.t);
      cubicBezier(flight.p0, flight.p1, flight.p2, flight.p3, eased, camera.position);
      if (flight.to === "pov") composeLook(rig.base, rig.yaw, rig.pitch, flight.q1);
      camera.quaternion.slerpQuaternions(flight.q0, flight.q1, smootherstep(flight.t));
      const fov = MathUtils.lerp(flight.fov0, flight.fov1, eased);
      if (Math.abs(camera.fov - fov) > 1e-3) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      if (flight.t >= 1) {
        rig.flight = null;
        rig.phase = flight.to;
        rig.fov = camera.fov;
        if (flight.to === "overview") {
          rig.az = rig.tAz;
          rig.polar = rig.tPolar;
          rig.dist = rig.tDist;
        }
      }
      return;
    }

    if (rig.phase === "pov") {
      const yawTarget = soften(rig.yawRaw, -LOOK_LIMITS.yaw, LOOK_LIMITS.yaw);
      const pitchTarget = soften(rig.pitchRaw, LOOK_LIMITS.pitchDown, LOOK_LIMITS.pitchUp);
      rig.yaw += (yawTarget - rig.yaw) * follow;
      rig.pitch += (pitchTarget - rig.pitch) * follow;
      camera.position.copy(rig.eye);
      composeLook(rig.base, rig.yaw, rig.pitch, camera.quaternion);
      const wanted = effectiveFov(rig.fovBase, aspect);
      rig.fov += (wanted - rig.fov) * (1 - Math.exp(-8 * dt));
      if (Math.abs(camera.fov - rig.fov) > 1e-3) {
        camera.fov = rig.fov;
        camera.updateProjectionMatrix();
      }
      return;
    }

    rig.az += (rig.tAz - rig.az) * follow;
    rig.polar += (rig.tPolar - rig.polar) * follow;
    rig.dist += (rig.tDist - rig.dist) * follow;
    overviewPosition(rig.az, rig.polar, rig.dist, camera.position);
    camera.quaternion.copy(lookQuaternion(camera.position, OVERVIEW_TARGET));
    const wanted = effectiveFov(OVERVIEW_FOV, aspect);
    if (Math.abs(camera.fov - wanted) > 1e-3) {
      camera.fov = wanted;
      camera.updateProjectionMatrix();
    }
  });

  return null;
}
