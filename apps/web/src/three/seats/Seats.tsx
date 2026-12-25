import { Html } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Color, InstancedMesh, MeshStandardMaterial, Object3D } from "three";
import { layout, seatLabel, seats } from "../../lib/hall";
import { analysesFor } from "../../lib/preference";
import { heatColor, STATE_COLORS } from "../../lib/colors";
import { useHall } from "../../state/useHall";
import { useMoney, useShowtime } from "../../state/useShowtime";
import { lightingState } from "../lightingState";
import { createSeatGeometry, createSeatPickGeometry, SEAT_MODEL_WIDTH } from "./seatGeometry";

const MODEL_FULL_WIDTH = SEAT_MODEL_WIDTH + 0.04;
const CLICK_DRAG_LIMIT = 6;

const tierColor = new Map(Object.values(layout.tiers).map((tier) => [tier.id, new Color(tier.color)]));
const WHITE = new Color("#ffffff");

export function Seats() {
  const seatMesh = useRef<InstancedMesh>(null);
  const pickMesh = useRef<InstancedMesh>(null);
  const colorScratch = useMemo(() => new Color(), []);

  const geometry = useMemo(() => createSeatGeometry(), []);
  const pickGeometry = useMemo(() => createSeatPickGeometry(), []);
  const { material, glow } = useMemo(() => {
    const uniform = { value: 0 };
    const standard = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.78, metalness: 0.04 });
    standard.onBeforeCompile = (shader) => {
      shader.uniforms.uGlow = uniform;
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform float uGlow;\nvoid main() {")
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * uGlow;",
        );
    };
    return { material: standard, glow: uniform };
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      pickGeometry.dispose();
      material.dispose();
    },
    [geometry, pickGeometry, material],
  );

  useLayoutEffect(() => {
    const dummy = new Object3D();
    for (const mesh of [seatMesh.current, pickMesh.current]) {
      if (!mesh) continue;
      seats.forEach((seat, index) => {
        const tier = layout.tiers[seat.tierId];
        const pitch = tier ? tier.seatPitch : 0.6;
        dummy.position.set(seat.position.x, seat.position.y, seat.position.z);
        dummy.rotation.set(0, seat.yaw, 0);
        dummy.scale.set(Math.max(0.8, (pitch - 0.03) / MODEL_FULL_WIDTH), 1, tier?.id === "recliner" ? 1.22 : 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }, []);

  const selected = useHall((s) => s.selected);
  const focusSeatId = useHall((s) => s.focusSeatId);
  const hoverSeatId = useHall((s) => s.hoverSeatId);
  const heatmap = useHall((s) => s.heatmap);
  const compareSeatId = useHall((s) => s.compareSeatId);
  const immersion = useHall((s) => s.immersion);
  const preferred = useMemo(() => analysesFor(immersion), [immersion]);
  const statusById = useShowtime((s) => s.statusById);
  const centsByTier = useShowtime((s) => s.centsByTier);
  const money = useMoney();

  useLayoutEffect(() => {
    const mesh = seatMesh.current;
    if (!mesh) return;
    const chosen = new Set(selected);
    const { byId, range } = preferred;
    const span = Math.max(1, range.max - range.min);
    seats.forEach((seat, index) => {
      const status = statusById.get(seat.id) ?? "available";
      const color = colorScratch;
      if (heatmap) {
        const score = byId.get(seat.id)?.score.overall ?? range.min;
        heatColor((score - range.min) / span, color);
        if (status !== "available") color.multiplyScalar(0.32);
      } else if (status === "booked") color.set(STATE_COLORS.booked);
      else if (status === "blocked") color.set(STATE_COLORS.blocked);
      else if (status === "held") color.set(STATE_COLORS.held);
      else color.copy(tierColor.get(seat.tierId) ?? WHITE);

      if (chosen.has(seat.id)) color.set(STATE_COLORS.selected);
      if (seat.id === compareSeatId) color.set(STATE_COLORS.compare);
      if (seat.id === hoverSeatId) color.lerp(WHITE, 0.4);
      if (seat.id === focusSeatId) color.set(STATE_COLORS.focus);
      mesh.setColorAt(index, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [selected, focusSeatId, hoverSeatId, heatmap, compareSeatId, preferred, statusById, colorScratch]);

  useFrame(() => {
    const dimmed = (1 - lightingState.level) * 0.24;
    glow.value = Math.max(dimmed, heatmap ? 0.7 : 0);
  });

  const hovered = hoverSeatId ? seats.find((seat) => seat.id === hoverSeatId) : undefined;
  const hoveredAnalysis = hovered ? preferred.byId.get(hovered.id) : undefined;

  const idAt = (event: ThreeEvent<PointerEvent | MouseEvent>): string | undefined =>
    event.instanceId === undefined ? undefined : seats[event.instanceId]?.id;

  return (
    <group>
      <instancedMesh ref={seatMesh} args={[geometry, material, seats.length]} frustumCulled={false} castShadow={false} />
      <instancedMesh
        ref={pickMesh}
        args={[pickGeometry, undefined, seats.length]}
        frustumCulled={false}
        onPointerMove={(event) => {
          event.stopPropagation();
          const id = idAt(event);
          if (id) {
            useHall.getState().setHover(id);
            document.body.style.cursor = "pointer";
          }
        }}
        onPointerOut={() => {
          useHall.getState().setHover(null);
          document.body.style.cursor = "";
        }}
        onClick={(event) => {
          if (event.delta > CLICK_DRAG_LIMIT) return;
          event.stopPropagation();
          const id = idAt(event);
          if (id) useHall.getState().focusSeat(id);
        }}
      >
        <meshBasicMaterial colorWrite={false} depthWrite={false} />
      </instancedMesh>

      {hovered && hovered.id !== focusSeatId && (
        <Html
          position={[hovered.position.x, hovered.position.y + 1.55, hovered.position.z]}
          center
          zIndexRange={[20, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="glass tabular whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] leading-tight text-neutral-100">
            <div className="font-semibold">{seatLabel(hovered)}</div>
            <div className="text-neutral-400">
              {layout.tiers[hovered.tierId]?.name} · {money(centsByTier[hovered.tierId] ?? 0)}
              {hoveredAnalysis ? ` · score ${Math.round(hoveredAnalysis.score.overall)}` : ""}
            </div>
          </div>
        </Html>
      )}
    </group>
  );
}
