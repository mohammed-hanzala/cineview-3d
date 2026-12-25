import { useCallback, useEffect, useRef } from "react";
import { useHall } from "../state/useHall";

/** Breathing room kept between the bottom of the hall and the top of the dock. */
const GAP_PX = 10;

/**
 * Returns a ref callback for the element docked at the bottom of the 3D view. It reports how much of the canvas that
 * element covers (including anything stacked in it) so the overview camera can frame the hall above it.
 */
export function useDockInset(): (element: HTMLElement | null) => void {
  const cleanup = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      cleanup.current?.();
      cleanup.current = null;
      useHall.getState().setDockInset(0);
    },
    [],
  );

  return useCallback((element: HTMLElement | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!element) {
      useHall.getState().setDockInset(0);
      return;
    }
    const frame = element.closest("main") ?? element.offsetParent ?? document.body;
    const measure = (): void => {
      const covered = frame.getBoundingClientRect().bottom - element.getBoundingClientRect().top;
      useHall.getState().setDockInset(covered > 0 ? covered + GAP_PX : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(frame);
    cleanup.current = () => observer.disconnect();
  }, []);
}
