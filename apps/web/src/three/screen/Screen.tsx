import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BufferGeometry, Float32BufferAttribute, ShaderMaterial, Vector2 } from "three";
import { layout } from "../../lib/hall";
import { screenPlayer } from "../video/ScreenPlayer";

const { screen } = layout;

/** Keeps the screen centre line off the front wall plane so the two never z-fight. */
const WALL_CLEARANCE = 0.1;

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uScale;
  uniform float uBrightness;
  varying vec2 vUv;
  void main() {
    vec2 uv = (vUv - 0.5) * uScale + 0.5;
    vec3 color = vec3(0.0);
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      color = texture2D(uMap, uv).rgb;
    }
    gl_FragColor = vec4(color * uBrightness, 1.0);
    #include <colorspace_fragment>
  }
`;

/** A cylindrical patch of the screen surface with UVs running across the visible area. */
function createCurvedPatch(padU: number, padV: number, inset: number, segments = 72): BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rows = 2;
  for (let j = 0; j <= rows; j += 1) {
    const v = -padV + ((1 + 2 * padV) * j) / rows;
    for (let i = 0; i <= segments; i += 1) {
      const u = -padU + ((1 + 2 * padU) * i) / segments;
      const phi = (u - 0.5) * screen.arcAngle;
      const x = screen.curveRadius * Math.sin(phi);
      const z = screen.curveRadius - screen.curveRadius * Math.cos(phi);
      const nx = -Math.sin(phi);
      const nz = Math.cos(phi);
      positions.push(x - nx * inset, screen.bottomY + v * screen.height, z - nz * inset);
      uvs.push(u, v);
    }
  }
  const stride = segments + 1;
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < segments; i += 1) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function Screen() {
  const surface = useMemo(() => createCurvedPatch(0, 0, 0), []);
  const mask = useMemo(() => createCurvedPatch(0.06, 0.16, 0.05), []);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uMap: { value: screenPlayer.texture },
          uScale: { value: new Vector2(1, 1) },
          uBrightness: { value: 1 },
        },
        toneMapped: false,
      }),
    [],
  );
  const lastTexture = useRef(screenPlayer.texture);

  useEffect(
    () => () => {
      surface.dispose();
      mask.dispose();
      material.dispose();
    },
    [surface, mask, material],
  );

  useFrame(() => {
    const texture = screenPlayer.texture;
    if (texture !== lastTexture.current) {
      lastTexture.current = texture;
      material.uniforms.uMap!.value = texture;
    }
    const mediaAspect = screenPlayer.aspect;
    const scale = material.uniforms.uScale!.value as Vector2;
    if (mediaAspect < screen.aspect) scale.set(screen.aspect / mediaAspect, 1);
    else scale.set(1, mediaAspect / screen.aspect);
  });

  return (
    <group position={[0, 0, WALL_CLEARANCE]}>
      <mesh geometry={mask}>
        <meshStandardMaterial color="#030304" roughness={0.95} metalness={0} />
      </mesh>
      <mesh geometry={surface} material={material} />
    </group>
  );
}
