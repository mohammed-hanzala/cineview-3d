import { Canvas } from "@react-three/fiber";
import { useCallback, useEffect, useRef, useState } from "react";
import { ACESFilmicToneMapping } from "three";
import { LADDER } from "../lib/quality";
import { bloomEnabled, useHall } from "../state/useHall";
import { AdaptiveQuality } from "./AdaptiveQuality";
import { CameraRig } from "./camera/CameraRig";
import { Effects } from "./effects/Effects";
import { HallShell } from "./hall/HallShell";
import { Lighting } from "./lighting/Lighting";
import { Screen } from "./screen/Screen";
import { ContactShadows } from "./seats/ContactShadows";
import { Seats } from "./seats/Seats";

/** Two context losses inside this window mean the GPU or driver is struggling; settle on the lowest tier. */
const REPEAT_LOSS_MS = 60_000;

export function Scene() {
  const bloom = useHall((state) => bloomEnabled(state));
  const level = useHall((state) => state.qualityLevel);
  const contextLost = useHall((state) => state.contextLost);
  const [epoch, setEpoch] = useState(0);
  const lastLoss = useRef(Number.NEGATIVE_INFINITY);
  // Disposing a canvas makes three.js release its context, which raises the same "lost" event as a GPU reset.
  // Only the current canvas of a mounted scene may report a real loss.
  const generation = useRef(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      useHall.getState().setContextLost(false);
    };
  }, []);
  const dpr = LADDER[level]?.dpr ?? 1;

  const onCreated = useCallback(({ gl }: { gl: import("three").WebGLRenderer }) => {
    gl.toneMapping = ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.15;
    const canvas = gl.domElement;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "3D view of the cinema hall. A 2D seat map is available for keyboard and screen reader use.");
    const mine = generation.current;
    const current = (): boolean => mounted.current && mine === generation.current;
    // Cancelling the event is what tells the browser we can use the context again if it comes back.
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      if (!current()) return;
      const now = performance.now();
      if (now - lastLoss.current < REPEAT_LOSS_MS) useHall.getState().setQualitySetting("low");
      lastLoss.current = now;
      useHall.getState().setContextLost(true);
    });
    // Everything on the GPU is gone, so rebuild the scene from scratch rather than trusting a partial restore.
    canvas.addEventListener("webglcontextrestored", () => {
      if (!current()) return;
      generation.current += 1;
      useHall.getState().setContextLost(false);
      setEpoch((value) => value + 1);
    });
  }, []);

  return (
    <>
      <Canvas
        key={epoch}
        dpr={dpr}
        camera={{ fov: 50, near: 0.05, far: 120, position: [0, 8, 21.7] }}
        gl={{ antialias: dpr < 1.5, powerPreference: "high-performance" }}
        onCreated={onCreated}
        onPointerMissed={() => {
          document.body.style.cursor = "";
        }}
      >
        <color attach="background" args={["#05060a"]} />
        <Lighting />
        <HallShell />
        <Screen />
        <ContactShadows />
        <Seats />
        <CameraRig />
        <AdaptiveQuality />
        {bloom ? <Effects /> : null}
      </Canvas>
      {contextLost ? <ContextLostNotice /> : null}
    </>
  );
}

function ContextLostNotice() {
  const setView = useHall((state) => state.setView);
  return (
    <div role="alert" className="absolute inset-0 z-30 flex items-center justify-center bg-[#05060a]/85 p-6 text-center backdrop-blur-sm">
      <div className="max-w-sm">
        <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-emerald-300" />
        <h2 className="text-lg font-semibold">The graphics card paused the 3D hall</h2>
        <p className="mt-1.5 text-sm text-neutral-400">This usually fixes itself within a few seconds. Your selected seats are safe.</p>
        <button
          type="button"
          onClick={() => setView("2d")}
          className="mt-4 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold hover:bg-white/10"
        >
          Use the 2D seat map instead
        </button>
      </div>
    </div>
  );
}
