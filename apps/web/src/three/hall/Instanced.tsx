import { useLayoutEffect, useRef, type ReactNode } from "react";
import { BoxGeometry, Color, InstancedMesh, Object3D, type BufferGeometry } from "three";

export interface InstanceItem {
  position: [number, number, number];
  rotationY?: number;
  scale?: [number, number, number];
  color?: string;
}

export const UNIT_BOX = new BoxGeometry(1, 1, 1);

interface InstancedProps {
  items: InstanceItem[];
  geometry?: BufferGeometry;
  children: ReactNode;
}

/** A static InstancedMesh whose transforms (and optional colours) come from `items`. */
export function Instanced({ items, geometry = UNIT_BOX, children }: InstancedProps) {
  const ref = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const dummy = new Object3D();
    const color = new Color();
    items.forEach((item, index) => {
      dummy.position.set(...item.position);
      dummy.rotation.set(0, item.rotationY ?? 0, 0);
      dummy.scale.set(...(item.scale ?? [1, 1, 1]));
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      if (item.color) mesh.setColorAt(index, color.set(item.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);

  if (items.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[geometry, undefined, items.length]} frustumCulled={false}>
      {children}
    </instancedMesh>
  );
}
