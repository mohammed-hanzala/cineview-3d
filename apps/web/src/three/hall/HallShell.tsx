import { wallTheta, ceilingHeightAt, floorHeightAt, hallHalfWidth } from "@cineview/layout-engine";
import type { FloorPiece } from "@cineview/layout-engine";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  BufferGeometry,
  CircleGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  MeshStandardMaterial,
  PlaneGeometry,
  Shape,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { WARM_LED } from "../../lib/colors";
import { aisleSteps, floorPieces, layout } from "../../lib/hall";
import { lightingState } from "../lightingState";
import { Instanced, type InstanceItem } from "./Instanced";
import { createCarpetTexture, createGlowRampTexture } from "./textures";

const hall = layout.spec.hall;
const LENGTH = hall.length;
const FLOOR_BASE = 0.4;
const BACK_FLOOR = layout.stats.backFloorY;

const wallSplay = Math.atan2(hall.backHalfWidth - hall.frontHalfWidth, LENGTH);

function extrudePiece(piece: FloorPiece): BufferGeometry {
  const shape = new Shape(piece.points.map(([x, z]) => new Vector2(x, -z)));
  const geometry = new ExtrudeGeometry(shape, {
    depth: piece.topY + FLOOR_BASE,
    bevelEnabled: false,
    steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, -FLOOR_BASE, 0);
  return geometry;
}

function mergePieces(pieces: FloorPiece[]): BufferGeometry {
  const merged = mergeGeometries(pieces.map(extrudePiece), false);
  if (!merged) throw new Error("Failed to merge floor geometry");
  return merged;
}

/** A single quad facing `inside`, wound so that its front side looks into the hall. */
function quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, inside: Vector3): BufferGeometry {
  const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
  const facing = normal.dot(new Vector3().subVectors(inside, a)) > 0;
  const order = facing ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(order.flatMap((v) => [v.x, v.y, v.z]), 3));
  geometry.computeVertexNormals();
  return geometry;
}

const sideSlats = (sign: 1 | -1): InstanceItem[] => {
  const items: InstanceItem[] = [];
  let index = 0;
  for (let z = 1.8; z < LENGTH - 1.2; z += 0.52) {
    const x = sign * (hallHalfWidth(hall, z) - 0.07);
    const bottom = floorHeightAt(layout, x, z) + 0.45;
    const top = ceilingHeightAt(hall, z) - 0.7;
    items.push({
      position: [x, (bottom + top) / 2, z],
      rotationY: sign * wallSplay,
      scale: [0.12, top - bottom, 0.3],
      color: index % 3 === 0 ? "#3a2a20" : "#1c1f2a",
    });
    index += 1;
  }
  return items;
};

const sideFixtures = (zs: number[], lift: number, scale: [number, number, number]): InstanceItem[] =>
  ([1, -1] as const).flatMap((sign) =>
    zs.map((z) => {
      const x = sign * (hallHalfWidth(hall, z) - 0.1);
      return {
        position: [x, floorHeightAt(layout, x, z) + lift, z] as [number, number, number],
        rotationY: sign * wallSplay,
        scale,
      };
    }),
  );

export function HallShell() {
  const carpet = useMemo(() => createCarpetTexture(), []);
  const glowRamp = useMemo(() => createGlowRampTexture(), []);

  const carpetGeometry = useMemo(
    () => mergePieces(floorPieces.filter((piece) => piece.kind !== "step")),
    [],
  );
  const stairGeometry = useMemo(() => mergePieces(floorPieces.filter((piece) => piece.kind === "step")), []);

  const shell = useMemo(() => {
    const hwF = hall.frontHalfWidth;
    const hwB = hall.backHalfWidth;
    const chF = hall.frontCeilingHeight;
    const chB = hall.backCeilingHeight;
    const low = -FLOOR_BASE;
    const inside = new Vector3(0, 3, LENGTH / 2);
    return {
      left: quad(new Vector3(-hwF, low, 0), new Vector3(-hwB, low, LENGTH), new Vector3(-hwB, chB, LENGTH), new Vector3(-hwF, chF, 0), inside),
      right: quad(new Vector3(hwF, low, 0), new Vector3(hwB, low, LENGTH), new Vector3(hwB, chB, LENGTH), new Vector3(hwF, chF, 0), inside),
      front: quad(new Vector3(-hwF, low, 0), new Vector3(hwF, low, 0), new Vector3(hwF, chF, 0), new Vector3(-hwF, chF, 0), inside),
      back: quad(new Vector3(-hwB, low, LENGTH), new Vector3(hwB, low, LENGTH), new Vector3(hwB, chB, LENGTH), new Vector3(-hwB, chB, LENGTH), inside),
      ceiling: quad(new Vector3(-hwF, chF, 0), new Vector3(hwF, chF, 0), new Vector3(hwB, chB, LENGTH), new Vector3(-hwB, chB, LENGTH), inside),
    };
  }, []);

  const slats = useMemo(() => [...sideSlats(1), ...sideSlats(-1)], []);
  const speakers = useMemo(
    () => sideFixtures([3, 7.5, 12, 16.5, 21], 3.1, [0.4, 0.75, 0.38]),
    [],
  );
  const sconces = useMemo(() => sideFixtures([4.5, 9, 13.5, 18, 21.6], 2.1, [0.07, 0.55, 0.2]), []);

  const ceilingLights = useMemo<InstanceItem[]>(() => {
    const items: InstanceItem[] = [];
    for (let z = 2.6; z < LENGTH - 1.5; z += 3.2) {
      for (const x of [-6.6, -3.3, 0, 3.3, 6.6]) {
        if (Math.abs(x) < hallHalfWidth(hall, z) - 1.6) {
          items.push({ position: [x, ceilingHeightAt(hall, z) - 0.02, z] });
        }
      }
    }
    return items;
  }, []);
  const discGeometry = useMemo(() => new CircleGeometry(0.2, 24).rotateX(Math.PI / 2), []);
  const glowPlane = useMemo(() => new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), []);

  const stepLeds = useMemo<InstanceItem[]>(
    () =>
      aisleSteps.map((step) => {
        const s = step.s0 + 0.045;
        return {
          position: [Math.sin(step.angle) * s, step.topY + 0.018, Math.cos(step.angle) * s] as [number, number, number],
          rotationY: step.angle,
          scale: [step.width - 0.16, 0.026, 0.05] as [number, number, number],
        };
      }),
    [],
  );
  const stepGlows = useMemo<InstanceItem[]>(
    () =>
      aisleSteps.map((step) => {
        const s = step.s0 + 0.3;
        return {
          position: [Math.sin(step.angle) * s, step.topY + 0.03, Math.cos(step.angle) * s] as [number, number, number],
          rotationY: step.angle,
          scale: [step.width - 0.1, 1, 0.6] as [number, number, number],
        };
      }),
    [],
  );

  const wallLeds = useMemo<InstanceItem[]>(() => {
    const items: InstanceItem[] = [];
    for (const row of layout.rows) {
      const reachesWall =
        wallTheta(hall, row.bandInner, -0.05) < Math.PI / 2 - 1e-3 ||
        wallTheta(hall, row.bandOuter, -0.05) < Math.PI / 2 - 1e-3;
      if (!reachesWall) continue;
      for (const sign of [1, -1] as const) {
        const at = (radius: number): Vector2 => {
          const theta = wallTheta(hall, radius, -0.05);
          return new Vector2(sign * radius * Math.sin(theta), radius * Math.cos(theta));
        };
        const a = at(row.bandInner);
        const b = at(row.bandOuter);
        const length = a.distanceTo(b);
        items.push({
          position: [(a.x + b.x) / 2, row.floorY + 0.14, (a.y + b.y) / 2],
          rotationY: Math.atan2(b.x - a.x, b.y - a.y),
          scale: [0.035, 0.03, length],
        });
      }
    }
    return items;
  }, []);

  const exitSignsBack = useMemo<InstanceItem[]>(
    () => [
      { position: [-(hall.backHalfWidth - 1.3), BACK_FLOOR + 3.1, LENGTH - 0.03], scale: [0.55, 0.22, 1] },
      { position: [hall.backHalfWidth - 1.3, BACK_FLOOR + 3.1, LENGTH - 0.03], scale: [0.55, 0.22, 1] },
    ],
    [],
  );
  const exitSignsFront = useMemo<InstanceItem[]>(
    () => [
      { position: [-(hall.frontHalfWidth - 1.3), 2.9, 0.03], scale: [0.55, 0.22, 1] },
      { position: [hall.frontHalfWidth - 1.3, 2.9, 0.03], scale: [0.55, 0.22, 1] },
    ],
    [],
  );
  const unitPlane = useMemo(() => new PlaneGeometry(1, 1), []);
  const flipPlane = useMemo(() => new PlaneGeometry(1, 1).rotateY(Math.PI), []);
  const boothWindows = useMemo<InstanceItem[]>(
    () =>
      [-3.2, 0, 3.2].map((x) => ({
        position: [x, hall.backCeilingHeight - 1.5, LENGTH - 0.03] as [number, number, number],
        scale: [1.5, 0.62, 1] as [number, number, number],
      })),
    [],
  );

  const sconceMaterial = useRef<MeshStandardMaterial>(null);
  const discMaterial = useRef<MeshStandardMaterial>(null);

  useFrame(() => {
    const level = lightingState.level;
    if (sconceMaterial.current) sconceMaterial.current.emissiveIntensity = 0.25 + 1.5 * level;
    if (discMaterial.current) discMaterial.current.emissiveIntensity = 0.04 + 2.2 * level;
  });

  useEffect(
    () => () => {
      carpet.dispose();
      glowRamp.dispose();
      carpetGeometry.dispose();
      stairGeometry.dispose();
      discGeometry.dispose();
      glowPlane.dispose();
      unitPlane.dispose();
      flipPlane.dispose();
      Object.values(shell).forEach((geometry) => geometry.dispose());
    },
    [carpet, glowRamp, carpetGeometry, stairGeometry, discGeometry, glowPlane, unitPlane, flipPlane, shell],
  );

  return (
    <group>
      <mesh geometry={carpetGeometry}>
        <meshStandardMaterial map={carpet} color="#ffffff" roughness={1} metalness={0} />
      </mesh>
      <mesh geometry={stairGeometry}>
        <meshStandardMaterial map={carpet} color="#8a90a8" roughness={1} metalness={0} />
      </mesh>

      <mesh geometry={shell.left}>
        <meshStandardMaterial color="#12141c" roughness={0.95} />
      </mesh>
      <mesh geometry={shell.right}>
        <meshStandardMaterial color="#12141c" roughness={0.95} />
      </mesh>
      <mesh geometry={shell.front}>
        <meshStandardMaterial color="#0b0c11" roughness={0.98} />
      </mesh>
      <mesh geometry={shell.back}>
        <meshStandardMaterial color="#10121a" roughness={0.95} />
      </mesh>
      <mesh geometry={shell.ceiling}>
        <meshStandardMaterial color="#0d0e14" roughness={1} />
      </mesh>

      <Instanced items={slats}>
        <meshStandardMaterial color="#ffffff" roughness={0.8} />
      </Instanced>
      <Instanced items={speakers}>
        <meshStandardMaterial color="#07080b" roughness={0.6} metalness={0.3} />
      </Instanced>
      <Instanced items={sconces}>
        <meshStandardMaterial ref={sconceMaterial} color="#2a1c10" emissive={WARM_LED} emissiveIntensity={1.7} />
      </Instanced>
      <Instanced items={ceilingLights} geometry={discGeometry}>
        <meshStandardMaterial ref={discMaterial} color="#101014" emissive="#fff1dc" emissiveIntensity={2.2} side={2} />
      </Instanced>

      <Instanced items={stepLeds}>
        <meshBasicMaterial color={WARM_LED} toneMapped={false} />
      </Instanced>
      <Instanced items={stepGlows} geometry={glowPlane}>
        <meshBasicMaterial
          color={WARM_LED}
          map={glowRamp}
          transparent
          opacity={0.55}
          blending={AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </Instanced>
      <Instanced items={wallLeds}>
        <meshBasicMaterial color={WARM_LED} toneMapped={false} />
      </Instanced>

      <Instanced items={exitSignsBack} geometry={flipPlane}>
        <meshBasicMaterial color="#3dff95" toneMapped={false} />
      </Instanced>
      <Instanced items={exitSignsFront} geometry={unitPlane}>
        <meshBasicMaterial color="#3dff95" toneMapped={false} />
      </Instanced>
      <Instanced items={boothWindows} geometry={flipPlane}>
        <meshStandardMaterial color="#0a0c12" emissive="#7fb4ff" emissiveIntensity={0.18} />
      </Instanced>
    </group>
  );
}
