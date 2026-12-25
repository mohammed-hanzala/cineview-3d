import { Color } from "three";

/** Mutable lighting values shared between the lighting controller and emissive materials. */
export const lightingState = {
  /** 1 = house lights fully up, 0 = Movie Mode. */
  level: 1,
  glowLeft: new Color(0, 0, 0),
  glowCentre: new Color(0, 0, 0),
  glowRight: new Color(0, 0, 0),
  glowLuma: 0,
};
