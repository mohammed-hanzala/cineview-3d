import { useEffect } from "react";
import { seatById } from "../lib/hall";
import { useHall } from "../state/useHall";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Arrow keys move between seats, Esc returns to the hall, Enter selects, H and L toggle overlays. */
export function useKeyboard(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const state = useHall.getState();

      if (event.key === "h" || event.key === "H") {
        state.setHeatmap(!state.heatmap);
        return;
      }
      if (event.key === "l" || event.key === "L") {
        state.setLightsOn(!state.lightsOn);
        return;
      }
      if (!state.focusSeatId) return;

      if (event.key === "Escape") {
        state.backToHall();
        return;
      }
      if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
        state.toggleSelect(state.focusSeatId);
        return;
      }

      const neighbors = seatById.get(state.focusSeatId)?.neighbors;
      const next =
        event.key === "ArrowLeft"
          ? neighbors?.left
          : event.key === "ArrowRight"
            ? neighbors?.right
            : event.key === "ArrowUp"
              ? neighbors?.front
              : event.key === "ArrowDown"
                ? neighbors?.back
                : undefined;
      if (event.key.startsWith("Arrow")) event.preventDefault();
      if (next) state.focusSeat(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
