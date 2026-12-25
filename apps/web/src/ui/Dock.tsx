import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { useHall } from "../state/useHall";
import { useShowtime } from "../state/useShowtime";
import { Controls } from "./Controls";
import { Finder } from "./Finder";
import { ChevronIcon, SlidersIcon, StarIcon, TagIcon, UsersIcon } from "./icons";

/** The hint under the dock is for first-timers; once someone has opened a seat it stays away for the session. */
let hintDismissed = false;
const HINT_MS = 12000;

interface ViewToggleProps {
  expanded: boolean;
  controls: string;
  onClick: () => void;
  /** Opens above (a popover) or below (inline) the button; picks the chevron direction. */
  opens?: "up" | "down";
  menuRef?: (element: HTMLButtonElement | null) => void;
  /** Matches the smaller tool buttons in the seat card. */
  compact?: boolean;
}

/** The "View" disclosure button shared by the dock and the seat panel. */
export function ViewToggle({ expanded, controls, onClick, opens = "up", menuRef, compact = false }: ViewToggleProps) {
  return (
    <button
      type="button"
      ref={menuRef}
      aria-label="View options"
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 border font-medium transition-colors ${
        compact ? "h-9 rounded-lg px-2.5 text-xs" : "h-11 rounded-xl px-3 text-sm"
      } ${
        expanded ? "border-emerald-300/50 bg-emerald-300/15 text-emerald-200" : "border-white/10 bg-white/5 text-neutral-100 hover:bg-white/10"
      }`}
    >
      <SlidersIcon />
      View
      <ChevronIcon up={opens === "up" ? !expanded : expanded} />
    </button>
  );
}

type Open = "view" | "find" | null;

/** Slim single-row controls for the 3D overview: three primary actions, and everything else behind "View". */
export function OverviewDock() {
  const [open, setOpen] = useState<Open>(null);
  const [hint, setHint] = useState(!hintDismissed);
  const dock = useRef<HTMLElement>(null);
  const triggers = useRef<Record<"view" | "find", HTMLButtonElement | null>>({ view: null, find: null });
  const viewId = useId();
  const findId = useId();

  const focusSeat = useHall((state) => state.focusSeat);
  const rankings = useShowtime((state) => state.rankings);
  const bestOverall = rankings.bestOverall[0];
  const bestValue = rankings.bestValue[0];

  // Clicking or dragging on the hall closes a popover without getting in the way of the gesture.
  useEffect(() => {
    if (open === null) return;
    const away = (event: PointerEvent): void => {
      if (dock.current && event.target instanceof Node && !dock.current.contains(event.target)) setOpen(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  useEffect(() => {
    if (!hint) return;
    const stop = (): void => {
      hintDismissed = true;
      setHint(false);
    };
    const timer = window.setTimeout(stop, HINT_MS);
    const unsubscribe = useHall.subscribe((state, previous) => {
      if (state.focusSeatId && !previous.focusSeatId) stop();
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [hint]);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || open === null) return;
    event.stopPropagation();
    const closing = open;
    setOpen(null);
    triggers.current[closing]?.focus();
  };

  const onBlur = (event: FocusEvent): void => {
    if (open !== null && event.relatedTarget instanceof Node && dock.current && !dock.current.contains(event.relatedTarget)) setOpen(null);
  };

  return (
    <div className="flex flex-col items-center gap-2">
      {hint ? (
        <p aria-hidden="true" className="rise rounded-full bg-black/45 px-3 py-1 text-center text-xs text-neutral-200 backdrop-blur-sm">
          Pick any seat to see the view from it
        </p>
      ) : null}
      <section
        ref={dock}
        aria-label="Hall controls"
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className="glass rise pointer-events-auto relative w-fit max-w-full rounded-2xl p-1.5"
      >
        <h2 className="sr-only">Choose a seat to see the view</h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!bestOverall}
            onClick={() => bestOverall && focusSeat(bestOverall)}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 text-sm font-semibold text-neutral-950 hover:bg-emerald-300 disabled:opacity-40"
          >
            <StarIcon />
            Best seat
          </button>
          <button
            type="button"
            aria-label="Best value seat"
            disabled={!bestValue}
            onClick={() => bestValue && focusSeat(bestValue)}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-sm font-medium text-neutral-100 hover:bg-white/10 disabled:opacity-40"
          >
            <TagIcon />
            <span className="hidden min-[460px]:inline">Best value</span>
          </button>
          <button
            type="button"
            ref={(element) => {
              triggers.current.find = element;
            }}
            aria-label="Find seats together for a group"
            aria-expanded={open === "find"}
            aria-controls={findId}
            onClick={() => setOpen(open === "find" ? null : "find")}
            className={`inline-flex h-11 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors ${
              open === "find" ? "border-emerald-300/50 bg-emerald-300/15 text-emerald-200" : "border-white/10 bg-white/5 text-neutral-100 hover:bg-white/10"
            }`}
          >
            <UsersIcon />
            <span className="hidden sm:inline">Find seats</span>
          </button>
          <span className="mx-0.5 h-6 w-px bg-white/10" aria-hidden="true" />
          <ViewToggle
            expanded={open === "view"}
            controls={viewId}
            onClick={() => setOpen(open === "view" ? null : "view")}
            menuRef={(element) => {
              triggers.current.view = element;
            }}
          />
        </div>

        {open === "view" ? (
          <div id={viewId} role="group" aria-label="View options" className="glass glass-solid rise absolute bottom-full right-0 mb-2 w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl p-2">
            <Controls menu />
          </div>
        ) : null}
        {open === "find" ? (
          <div
            id={findId}
            className="glass glass-solid rise absolute bottom-full left-1/2 mb-2 max-h-[60dvh] w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-2xl p-3 [&>div]:mt-0"
          >
            <Finder />
          </div>
        ) : null}
      </section>
    </div>
  );
}
