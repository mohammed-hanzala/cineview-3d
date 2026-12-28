import { buildLadder, floorRung, topRung, type QualityTier, type Rung } from "./governor";

export type QualitySetting = "auto" | QualityTier;
export type ViewKind = "3d" | "2d";

const SETTING_KEY = "cineview.quality";
const VIEW_KEY = "cineview.view";

export const QUALITY_SETTINGS: QualitySetting[] = ["auto", "low", "medium", "high"];

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or a full quota: the choice simply lasts for this visit.
  }
}

export function loadQualitySetting(): QualitySetting {
  const stored = read(SETTING_KEY);
  return QUALITY_SETTINGS.includes(stored as QualitySetting) ? (stored as QualitySetting) : "auto";
}

export function saveQualitySetting(setting: QualitySetting): void {
  write(SETTING_KEY, setting);
}

export interface GpuProbe {
  supported: boolean;
  /** True for software rasterisers, which technically work but cannot sustain a 3D scene. */
  software: boolean;
  renderer: string;
}

let probe: GpuProbe | null = null;

/** Asks the browser for a WebGL context once and reports what it is. */
export function probeGpu(): GpuProbe {
  if (probe) return probe;
  probe = { supported: false, software: false, renderer: "" };
  if (typeof document === "undefined") return probe;
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return probe;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    probe = { supported: true, software: /swiftshader|llvmpipe|software|softpipe|basic render/i.test(renderer), renderer };
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    // Treated as unsupported.
  }
  return probe;
}

/** The tier a device should start on. People can change it; the governor lowers it further if it struggles. */
export function detectTier(): QualityTier {
  if (typeof window === "undefined") return "low";
  const gpu = probeGpu();
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = navigator.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const small = Math.min(window.screen.width, window.screen.height) < 700;
  if (gpu.software || cores <= 2 || memory <= 2) return "low";
  if (coarse || small || cores <= 4) return "medium";
  return "high";
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export const LADDER: Rung[] = buildLadder(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);

/**
 * Touch screens are small and dense, so a drop below this looks soft the moment it happens. On them Auto keeps this
 * resolution and accepts a lower frame rate instead; "Low" in the quality menu is still there for a phone that struggles.
 */
const TOUCH_MIN_DPR = 1.5;

/** The rung a setting starts on, the highest it may reach, and the lowest Auto may step down to. */
export function plan(setting: QualitySetting): { top: number; floor: number } {
  const tier: QualityTier = setting === "auto" ? detectTier() : setting;
  const top = topRung(LADDER, tier);
  const touch = typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches ?? false);
  return { top, floor: touch ? Math.min(top, floorRung(LADDER, TOUCH_MIN_DPR)) : 0 };
}

export function loadView(): ViewKind {
  if (!probeGpu().supported) return "2d";
  const stored = read(VIEW_KEY);
  return stored === "2d" ? "2d" : "3d";
}

export function saveView(view: ViewKind): void {
  write(VIEW_KEY, view);
}
