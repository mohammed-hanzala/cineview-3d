import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { CanvasTexture, DoubleSide, InstancedMesh, MeshBasicMaterial, Object3D, PlaneGeometry } from "three";
import { layout, seats } from "../../lib/hall";

const SEAT_DEPTH = 0.95;
const LIFT = 0.012;

function createBlobTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(0,0,0,0.85)");
  gradient.addColorStop(0.55, "rgba(0,0,0,0.4)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return new CanvasTexture(canvas);
}

/**
 * A soft dark footprint under every seat. The hall is lit by a handful of point lights without shadow maps,
 * so this is the grounding that stops the seats floating on the carpet. It is drawn once as one instanced
 * mesh and costs next to nothing per frame.
 */
export function ContactShadows() {
  const mesh = useRef<InstancedMesh>(null);
  const geometry = useMemo(() => {
    const plane = new PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    return plane;
  }, []);
  const texture = useMemo(createBlobTexture, []);
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }),
    [texture],
  );

  useLayoutEffect(() => {
    const instanced = mesh.current;
    if (!instanced) return;
    const dummy = new Object3D();
    seats.forEach((seat, index) => {
      const pitch = layout.tiers[seat.tierId]?.seatPitch ?? 0.6;
      dummy.position.set(seat.position.x, seat.position.y + LIFT, seat.position.z);
      dummy.rotation.set(0, seat.yaw, 0);
      dummy.scale.set(pitch * 1.25, 1, SEAT_DEPTH * (seat.tierId === "recliner" ? 1.3 : 1));
      dummy.updateMatrix();
      instanced.setMatrixAt(index, dummy.matrix);
    });
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingSphere();
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
    [geometry, material, texture],
  );

  return <instancedMesh ref={mesh} args={[geometry, material, seats.length]} frustumCulled={false} renderOrder={1} />;
}
