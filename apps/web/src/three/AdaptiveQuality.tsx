import { useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { QualityGovernor } from "../lib/governor";
import { plan } from "../lib/quality";
import { useHall } from "../state/useHall";

const WINDOW_MS = 2000;
/** A frame this long means the tab was hidden or the machine stalled, not that rendering is slow. */
const STALL_SECONDS = 0.5;

/**
 * Measures the real frame rate and lowers resolution and effects when the device cannot keep up,
 * then raises them again if it can. Does nothing unless the quality setting is Auto.
 */
export function AdaptiveQuality() {
  const setting = useHall((state) => state.qualitySetting);
  const governor = useRef<QualityGovernor | null>(null);
  const frames = useRef(0);
  const windowStart = useRef(0);

  useEffect(() => {
    const { top, floor } = plan("auto");
    governor.current =
      setting === "auto" ? new QualityGovernor({ top, floor, start: useHall.getState().qualityLevel, now: performance.now() }) : null;
    frames.current = 0;
    windowStart.current = performance.now();
  }, [setting]);

  useFrame((_, delta) => {
    const current = governor.current;
    if (!current) return;
    const now = performance.now();
    if (delta > STALL_SECONDS) {
      frames.current = 0;
      windowStart.current = now;
      return;
    }
    frames.current += 1;
    const elapsed = now - windowStart.current;
    if (elapsed < WINDOW_MS) return;
    const level = current.sample((frames.current * 1000) / elapsed, now);
    frames.current = 0;
    windowStart.current = now;
    if (level !== useHall.getState().qualityLevel) useHall.getState().setQualityLevel(level);
  });

  return null;
}
