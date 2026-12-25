import { Color } from "three";

export const STATE_COLORS = {
  held: "#ff7a1a",
  booked: "#2b2f38",
  blocked: "#1b1d23",
  selected: "#22d3a6",
  focus: "#ffffff",
  compare: "#7dd3fc",
} as const;

const VIRIDIS = ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"].map((hex) => new Color(hex));

/** Colour-blind-safe sequential ramp (viridis-like). `t` in [0, 1]. */
export function heatColor(t: number, target: Color): Color {
  const clamped = Math.min(1, Math.max(0, t));
  const scaled = clamped * (VIRIDIS.length - 1);
  const index = Math.min(VIRIDIS.length - 2, Math.floor(scaled));
  return target.copy(VIRIDIS[index] as Color).lerp(VIRIDIS[index + 1] as Color, scaled - index);
}

export const HEAT_GRADIENT_CSS = "linear-gradient(90deg, #440154, #3b528b, #21918c, #5ec962, #fde725)";

/** 2700 K warm white, as sRGB. */
export const WARM_LED = "#ffa957";
