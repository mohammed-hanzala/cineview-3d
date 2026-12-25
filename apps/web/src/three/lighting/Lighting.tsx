import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { MathUtils, type HemisphereLight, type PointLight } from "three";
import { floorHeightAt } from "@cineview/layout-engine";
import { WARM_LED } from "../../lib/colors";
import { layout } from "../../lib/hall";
import { useHall } from "../../state/useHall";
import { lightingState } from "../lightingState";
import { screenPlayer } from "../video/ScreenPlayer";

const hall = layout.spec.hall;
const screenY = layout.screen.centerY;

const HOUSE_LIGHTS: [number, number, number][] = [
  [0, hall.frontCeilingHeight - 1.2, 6],
  [0, hall.frontCeilingHeight - 1.4, 13],
  [0, hall.backCeilingHeight - 1.2, 19.5],
];

const SCREEN_LIGHTS: [number, number, number][] = [
  [-5.2, screenY, 3.2],
  [0, screenY, 3.4],
  [5.2, screenY, 3.2],
];

const AISLE_LIGHTS: [number, number, number][] = layout.aisles.map((aisle) => {
  const s = 12;
  const x = Math.sin(aisle.angle) * s;
  const z = Math.cos(aisle.angle) * s;
  return [x, floorHeightAt(layout, x, z) + 1.3, z];
});

const SAMPLE_INTERVAL = 0.18;

/**
 * Drives house lights, Movie Mode and the ambient screen bounce.
 * The screen colour is sampled a few times a second and eased so it never flickers.
 */
export function Lighting() {
  const lightsOn = useHall((state) => state.lightsOn);
  const hemisphere = useRef<HemisphereLight>(null);
  const house = useRef<(PointLight | null)[]>([]);
  const bounce = useRef<(PointLight | null)[]>([]);
  const sinceSample = useRef(0);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const target = lightsOn ? 1 : 0;
    lightingState.level = MathUtils.damp(lightingState.level, target, 2.4, dt);
    const level = lightingState.level;

    sinceSample.current += dt;
    if (sinceSample.current >= SAMPLE_INTERVAL) {
      sinceSample.current = 0;
      const sample = screenPlayer.sampleGlow();
      if (sample) {
        const ease = 0.35;
        const mix = (color: typeof lightingState.glowLeft, rgb: [number, number, number]): void => {
          color.r += (rgb[0] - color.r) * ease;
          color.g += (rgb[1] - color.g) * ease;
          color.b += (rgb[2] - color.b) * ease;
        };
        mix(lightingState.glowLeft, sample.left);
        mix(lightingState.glowCentre, sample.centre);
        mix(lightingState.glowRight, sample.right);
        lightingState.glowLuma += (sample.luma - lightingState.glowLuma) * ease;
      }
    }

    if (hemisphere.current) hemisphere.current.intensity = 0.06 + 0.9 * level;
    for (const light of house.current) if (light) light.intensity = 140 * level;

    const zones = [lightingState.glowLeft, lightingState.glowCentre, lightingState.glowRight];
    const strength = (0.18 + lightingState.glowLuma * 2.6) * (1 - 0.55 * level);
    bounce.current.forEach((light, index) => {
      if (!light) return;
      const zone = zones[index];
      if (zone) light.color.copy(zone);
      light.intensity = 220 * strength;
    });
  });

  return (
    <>
      <hemisphereLight ref={hemisphere} args={["#c7d2ff", "#1a1410", 1]} />
      {HOUSE_LIGHTS.map((position, index) => (
        <pointLight
          key={`house-${index}`}
          ref={(light) => {
            house.current[index] = light;
          }}
          position={position}
          color="#ffe9d0"
          intensity={140}
          distance={28}
          decay={2}
        />
      ))}
      {SCREEN_LIGHTS.map((position, index) => (
        <pointLight
          key={`bounce-${index}`}
          ref={(light) => {
            bounce.current[index] = light;
          }}
          position={position}
          color="#445"
          intensity={0}
          distance={34}
          decay={1.6}
        />
      ))}
      {AISLE_LIGHTS.map((position, index) => (
        <pointLight key={`aisle-${index}`} position={position} color={WARM_LED} intensity={9} distance={9} decay={2} />
      ))}
    </>
  );
}
