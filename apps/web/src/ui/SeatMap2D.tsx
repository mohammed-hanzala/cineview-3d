import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Color } from "three";
import { heatColor, STATE_COLORS } from "../lib/colors";
import { layout, seatById, seatLabel, seats } from "../lib/hall";
import { analysesFor } from "../lib/preference";
import { useHall } from "../state/useHall";
import { useMoney, useShowtime } from "../state/useShowtime";

const SEAT_DEPTH = 0.62;
const MARGIN = 1.4;
const ZOOMS = [1, 1.6, 2.4, 3.4] as const;

const bounds = (() => {
  const half = Math.max(layout.spec.hall.frontHalfWidth, layout.spec.hall.backHalfWidth);
  return { half, length: layout.spec.hall.length };
})();

const hallOutline = (() => {
  const { frontHalfWidth: front, backHalfWidth: back, length } = layout.spec.hall;
  return `${-front},0 ${front},0 ${back},${length} ${-back},${length}`;
})();

/** Row labels sit just outside each row's leftmost seat. */
const rowLabels = (() => {
  const leftmost = new Map<string, { x: number; z: number }>();
  for (const seat of seats) {
    const current = leftmost.get(seat.row);
    if (!current || seat.position.x < current.x) leftmost.set(seat.row, { x: seat.position.x, z: seat.position.z });
  }
  return [...leftmost.entries()].map(([row, at]) => ({ row, x: at.x - 0.85, z: at.z }));
})();

function hexOf(color: Color): string {
  return `#${color.getHexString()}`;
}

/**
 * A flat plan of the hall, screen at the top. It is the way in for devices without WebGL, for people who prefer it,
 * and for anyone using a keyboard or screen reader. It reads and writes exactly the same selection and seat state as the 3D hall.
 */
export function SeatMap2D() {
  const selected = useHall((state) => state.selected);
  const focusSeatId = useHall((state) => state.focusSeatId);
  const heatmap = useHall((state) => state.heatmap);
  const compareSeatId = useHall((state) => state.compareSeatId);
  const immersion = useHall((state) => state.immersion);
  const statusById = useShowtime((state) => state.statusById);
  const centsByTier = useShowtime((state) => state.centsByTier);
  const rankings = useShowtime((state) => state.rankings);
  const money = useMoney();
  const preferred = useMemo(() => analysesFor(immersion), [immersion]);
  const root = useRef<SVGSVGElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(() => (typeof window !== "undefined" && window.innerWidth < 640 ? 1 : 0));
  const chosen = useMemo(() => new Set(selected), [selected]);

  // Zooming in keeps the middle of the hall in view rather than the top-left corner.
  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
  }, [zoom]);

  // The one seat in the tab order: the one being inspected, else the best open seat.
  const entry = focusSeatId ?? rankings.bestOverall[0] ?? seats[0]?.id;

  // When a keyboard move changes the inspected seat, the browser focus follows it.
  useEffect(() => {
    if (!focusSeatId || !root.current?.contains(document.activeElement)) return;
    const target = root.current.querySelector<SVGGElement>(`[data-seat="${CSS.escape(focusSeatId)}"]`);
    if (target && target !== document.activeElement) target.focus({ preventScroll: false });
  }, [focusSeatId]);

  const span = Math.max(1, preferred.range.max - preferred.range.min);
  const scratch = useMemo(() => new Color(), []);

  const fillFor = (seatId: string, tierColor: string): string => {
    const status = statusById.get(seatId) ?? "available";
    if (chosen.has(seatId)) return STATE_COLORS.selected;
    if (heatmap) {
      const score = preferred.byId.get(seatId)?.score.overall ?? preferred.range.min;
      heatColor((score - preferred.range.min) / span, scratch);
      if (status !== "available") scratch.multiplyScalar(0.32);
      return hexOf(scratch);
    }
    if (status === "booked") return STATE_COLORS.booked;
    if (status === "blocked") return STATE_COLORS.blocked;
    if (status === "held") return STATE_COLORS.held;
    return tierColor;
  };

  const describe = (seatId: string): string => {
    const seat = seatById.get(seatId);
    if (!seat) return seatId;
    const tier = layout.tiers[seat.tierId];
    const status = statusById.get(seatId) ?? "available";
    const state = chosen.has(seatId) ? "selected" : status === "held" ? "held by another guest" : status === "available" ? "available" : "not available";
    return `${seatLabel(seat)}, ${tier?.name ?? ""} ${money(centsByTier[seat.tierId] ?? 0)}${seat.accessible ? ", accessible" : ""}, ${state}`;
  };

  const onSeatKey = (event: KeyboardEvent<SVGGElement>, seatId: string): void => {
    const state = useHall.getState();
    const neighbors = seatById.get(seatId)?.neighbors;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      state.toggleSelect(seatId);
      state.focusSeat(seatId);
      return;
    }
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
    if (event.key.startsWith("Arrow")) {
      // Handled here so the window-level shortcut does not move the selection a second time.
      event.preventDefault();
      event.stopPropagation();
      if (next) state.focusSeat(next);
    }
  };

  const viewBox = `${-bounds.half - MARGIN} ${-3.2} ${(bounds.half + MARGIN) * 2} ${bounds.length + 3.2 + MARGIN}`;
  const widthPercent = ZOOMS[zoom] * 100;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto overscroll-contain" tabIndex={-1}>
        <svg
          ref={root}
          viewBox={viewBox}
          role="group"
          aria-label={`Seat map of ${layout.spec.name}. Screen at the top. Use the arrow keys to move between seats and Enter to select.`}
          className="mx-auto block h-auto select-none"
          style={{ width: `${widthPercent}%`, minWidth: 320, maxHeight: zoom === 0 ? "100%" : undefined }}
        >
          <polygon points={hallOutline} fill="#0b0d14" stroke="rgba(255,255,255,0.12)" strokeWidth={0.06} />
          <rect
            x={-layout.screen.width / 2}
            y={-1.2}
            width={layout.screen.width}
            height={0.5}
            rx={0.25}
            fill="#dfe6ff"
            opacity={0.9}
            aria-hidden="true"
          />
          <text x={0} y={-1.6} textAnchor="middle" fontSize={0.8} fill="#9aa3b8" aria-hidden="true">
            SCREEN
          </text>
          {rowLabels.map((label) => (
            <text key={label.row} x={label.x} y={label.z + 0.25} textAnchor="middle" fontSize={0.7} fill="#7d869b" aria-hidden="true">
              {label.row}
            </text>
          ))}
          {seats.map((seat) => {
            const tier = layout.tiers[seat.tierId];
            const status = statusById.get(seat.id) ?? "available";
            const isChosen = chosen.has(seat.id);
            const unavailable = !isChosen && status !== "available";
            const width = Math.max(0.5, (tier?.seatPitch ?? 0.6) - 0.12);
            const fill = fillFor(seat.id, tier?.color ?? "#888");
            const focused = seat.id === focusSeatId;
            const pinned = seat.id === compareSeatId;
            return (
              <g
                key={seat.id}
                data-seat={seat.id}
                role="button"
                tabIndex={seat.id === entry ? 0 : -1}
                aria-label={describe(seat.id)}
                aria-pressed={isChosen}
                aria-disabled={unavailable}
                transform={`translate(${seat.position.x} ${seat.position.z}) rotate(${(-seat.yaw * 180) / Math.PI})`}
                className="cursor-pointer outline-none [&:focus-visible>rect:first-child]:stroke-white"
                onClick={() => {
                  const state = useHall.getState();
                  if (!unavailable) state.toggleSelect(seat.id);
                  state.focusSeat(seat.id);
                }}
                onKeyDown={(event) => onSeatKey(event, seat.id)}
              >
                <rect
                  x={-width / 2}
                  y={-SEAT_DEPTH / 2}
                  width={width}
                  height={SEAT_DEPTH}
                  rx={0.12}
                  fill={fill}
                  opacity={unavailable ? 0.75 : 1}
                  stroke={focused ? "#ffffff" : pinned ? STATE_COLORS.compare : status === "held" && !isChosen ? "#ffd2a8" : "rgba(0,0,0,0.35)"}
                  strokeWidth={focused || pinned ? 0.12 : 0.05}
                  strokeDasharray={status === "held" && !isChosen ? "0.14 0.1" : undefined}
                />
                {/* The back rest, so each seat reads as a seat and its direction is visible. */}
                <rect x={-width / 2} y={SEAT_DEPTH / 2 - 0.16} width={width} height={0.16} rx={0.08} fill="rgba(0,0,0,0.28)" />
                {isChosen ? (
                  <path d="M -0.16 0 L -0.04 0.12 L 0.18 -0.12" fill="none" stroke="#04221a" strokeWidth={0.07} strokeLinecap="round" strokeLinejoin="round" />
                ) : status === "booked" || status === "blocked" ? (
                  <path d="M -0.12 -0.12 L 0.12 0.12 M 0.12 -0.12 L -0.12 0.12" stroke="rgba(255,255,255,0.28)" strokeWidth={0.05} strokeLinecap="round" />
                ) : null}
                {seat.accessible && !unavailable && !isChosen ? <circle cx={0} cy={0} r={0.1} fill="#04101a" opacity={0.75} /> : null}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="pointer-events-none absolute bottom-2 right-2 flex gap-1" role="group" aria-label="Map zoom">
        <button
          type="button"
          aria-label="Zoom out"
          disabled={zoom === 0}
          onClick={() => setZoom((value) => Math.max(0, value - 1))}
          className="glass pointer-events-auto grid h-11 w-11 place-items-center rounded-lg text-lg font-semibold disabled:opacity-40"
        >
          −
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={zoom === ZOOMS.length - 1}
          onClick={() => setZoom((value) => Math.min(ZOOMS.length - 1, value + 1))}
          className="glass pointer-events-auto grid h-11 w-11 place-items-center rounded-lg text-lg font-semibold disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  );
}
