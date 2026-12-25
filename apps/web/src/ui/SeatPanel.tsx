import type { ScoreBucket, SeatAnalysis } from "@cineview/layout-engine";
import { useEffect, useId, useState } from "react";
import { layout, seatById, seatLabel } from "../lib/hall";
import { analysesFor } from "../lib/preference";
import { useHall } from "../state/useHall";
import { useMoney, useShowtime } from "../state/useShowtime";
import { ComparePanel } from "./Compare";
import { Controls, SeatQuickControls, ToolButton } from "./Controls";
import { OverviewDock, ViewToggle } from "./Dock";
import { Finder } from "./Finder";
import { BackIcon, CheckIcon, ChevronIcon, PinIcon, StarIcon, TagIcon, UsersIcon } from "./icons";

const BUCKET_STYLE: Record<ScoreBucket, { label: string; color: string }> = {
  prime: { label: "Prime seat", color: "#5ec962" },
  great: { label: "Great seat", color: "#21c3b0" },
  okay: { label: "Okay seat", color: "#e9b949" },
  compromise: { label: "Compromise", color: "#ff7a5c" },
};

function tone(score: number): string {
  if (score >= 0.8) return "border-emerald-300/30 bg-emerald-300/10 text-emerald-200";
  if (score >= 0.45) return "border-amber-300/30 bg-amber-300/10 text-amber-200";
  return "border-rose-300/30 bg-rose-300/10 text-rose-200";
}

function Chip({ label, value, score }: { label: string; value: string; score: number }) {
  return (
    <div className={`flex-1 rounded-xl border px-3 py-2 ${tone(score)}`}>
      <div className="text-[10px] uppercase tracking-wider opacity-70">{label}</div>
      <div className="tabular text-base font-semibold leading-tight">{value}</div>
    </div>
  );
}

function ScoreRing({ analysis }: { analysis: SeatAnalysis }) {
  const bucket = BUCKET_STYLE[analysis.score.bucket];
  const value = Math.round(analysis.score.overall);
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative h-[68px] w-[68px] shrink-0" role="img" aria-label={`Overall score ${value} out of 100, ${bucket.label}`}>
      <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90">
        <circle cx="32" cy="32" r={radius} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="6" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke={bucket.color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${(circumference * value) / 100} ${circumference}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="tabular text-xl font-bold leading-none">{value}</span>
        <span className="text-[9px] uppercase tracking-wider text-neutral-400">score</span>
      </div>
    </div>
  );
}

const DETAILS_KEY = "cineview.povDetails";

/** Whether the seat card shows its stats and tools. Remembered; a phone starts with it folded away. */
function useDetailsOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(DETAILS_KEY);
      if (saved === "open" || saved === "closed") return saved === "open";
    } catch {
      // Storage can be blocked; fall through to the default.
    }
    return window.innerWidth >= 640;
  });
  useEffect(() => {
    try {
      localStorage.setItem(DETAILS_KEY, open ? "open" : "closed");
    } catch {
      // Not remembering is fine.
    }
  }, [open]);
  return [open, setOpen];
}

function PovPanel({ seatId }: { seatId: string }) {
  const selected = useHall((state) => state.selected);
  const toggleSelect = useHall((state) => state.toggleSelect);
  const backToHall = useHall((state) => state.backToHall);
  const flat = useHall((state) => state.view === "2d");

  const statusById = useShowtime((state) => state.statusById);
  const centsByTier = useShowtime((state) => state.centsByTier);
  const rankings = useShowtime((state) => state.rankings);
  const myHold = useShowtime((state) => state.myHold);
  const currencyCode = useShowtime((state) => state.currency);
  const money = useMoney();

  const [details, setDetails] = useDetailsOpen();
  const [viewOpen, setViewOpen] = useState(false);
  const detailsId = useId();
  const viewId = useId();

  const immersion = useHall((state) => state.immersion);
  const compareSeatId = useHall((state) => state.compareSeatId);
  const setCompareSeat = useHall((state) => state.setCompareSeat);
  const seat = seatById.get(seatId);
  const preferred = analysesFor(immersion);
  const analysis = preferred.byId.get(seatId);
  if (!seat || !analysis) return null;

  const tier = layout.tiers[seat.tierId];
  const heldByMe = myHold?.seatKeys.includes(seat.id) ?? false;
  const status = heldByMe ? "available" : (statusById.get(seat.id) ?? "available");
  const isSelected = selected.includes(seat.id);
  const bucket = BUCKET_STYLE[analysis.score.bucket];
  const rank = rankings.valueRank.get(seat.id);
  const valueIndex = rankings.valueIndex.get(seat.id) ?? 0;
  const { metrics, score } = analysis;

  const actionLabel = isSelected
    ? "Selected · remove"
    : status === "available"
      ? "Select this seat"
      : status === "held"
        ? "Held by another guest"
        : "Not available";

  return (
    <section
      className="glass rise pointer-events-auto max-h-[calc(100dvh-7rem)] w-full overflow-y-auto overscroll-contain rounded-2xl p-4 sm:ml-auto sm:max-w-[380px]"
      aria-label="Seat details"
    >
      <div className="flex items-start gap-4">
        <ScoreRing analysis={analysis} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="text-lg font-semibold leading-tight">{seatLabel(seat)}</h2>
            {seat.accessible ? (
              <span className="rounded-md bg-sky-400/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">Accessible</span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-neutral-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: tier?.color }} />
              {tier?.name}
            </span>
            <span className="tabular font-semibold text-white">{money(centsByTier[seat.tierId] ?? 0)}</span>
            <span style={{ color: bucket.color }} className="font-medium">
              {bucket.label}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-neutral-400">
            <TagIcon />
            <span className="tabular">
              Value {valueIndex.toFixed(1)} pts/{currencyCode === "USD" ? "$" : currencyCode}
              {rank ? ` · #${rank} of ${preferred.list.length}` : ""}
            </span>
          </div>
        </div>
        <button
          type="button"
          aria-label={details ? "Hide seat details and tools" : "Show seat details and tools"}
          aria-expanded={details}
          aria-controls={detailsId}
          onClick={() => setDetails(!details)}
          className="-mr-1 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-neutral-300 hover:bg-white/10"
        >
          <ChevronIcon up={!details} />
        </button>
      </div>

      <div id={detailsId} hidden={!details}>
      <div className="mt-3 flex gap-2">
        <Chip label="Screen size" value={`${metrics.screenAngleDeg.toFixed(1)}°`} score={score.size} />
        <Chip label="Neck tilt" value={`${metrics.neckTiltDeg.toFixed(1)}°`} score={score.neck} />
        <Chip label="Off-axis" value={`${metrics.offAxisDeg.toFixed(1)}°`} score={score.off} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {flat ? null : (
          <>
            <SeatQuickControls />
            <ViewToggle compact expanded={viewOpen} controls={viewId} opens="down" onClick={() => setViewOpen(!viewOpen)} />
          </>
        )}
        {compareSeatId === seat.id ? (
          <ToolButton label="Unpin this seat from comparison" active onClick={() => setCompareSeat(null)} text="Pinned · unpin">
            <PinIcon />
          </ToolButton>
        ) : (
          <ToolButton
            label={compareSeatId ? "Pin this seat instead" : "Pin this seat to compare it with another"}
            onClick={() => setCompareSeat(seat.id)}
            text={compareSeatId ? "Pin this one" : "Compare"}
          >
            <PinIcon />
          </ToolButton>
        )}
      </div>
      {flat || !viewOpen ? null : (
        <div id={viewId} role="group" aria-label="View options" className="mt-2">
          <Controls menu withoutPlayback />
        </div>
      )}
      {compareSeatId && compareSeatId !== seat.id ? (
        <ComparePanel pinnedId={compareSeatId} currentId={seat.id} analyses={preferred.byId} />
      ) : compareSeatId === seat.id ? (
        <p className="mt-2 text-[11px] text-neutral-400">Pinned. Use the arrow keys or the hall to view another seat and see them side by side.</p>
      ) : null}
      </div>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={backToHall}
          className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-sm font-medium text-neutral-100 hover:bg-white/10"
        >
          <BackIcon />
          {flat ? "Close details" : "Back to hall"}
        </button>
        <button
          type="button"
          disabled={status !== "available"}
          onClick={() => toggleSelect(seat.id)}
          className={`inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
            isSelected
              ? "bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-300/40 hover:bg-emerald-400/30"
              : "bg-emerald-400 text-neutral-950 hover:bg-emerald-300"
          }`}
        >
          {isSelected ? <CheckIcon /> : null}
          {actionLabel}
        </button>
      </div>
      <p className="mt-2.5 hidden text-center text-[10.5px] leading-snug text-neutral-500 sm:block">
        {flat
          ? "Arrow keys change seat · Enter selects · Esc closes"
          : "Drag to look around · Scroll to zoom · Arrow keys change seat · Esc returns to the hall"}
      </p>
    </section>
  );
}

function OverviewBar() {
  const [finderOpen, setFinderOpen] = useState(false);
  const focusSeat = useHall((state) => state.focusSeat);
  const rankings = useShowtime((state) => state.rankings);
  const bestOverall = rankings.bestOverall[0];
  const bestValue = rankings.bestValue[0];
  const flat = useHall((state) => state.view === "2d");
  return (
    <section className="glass rise pointer-events-auto mx-auto w-full max-w-[680px] rounded-2xl p-4" aria-label="Hall controls">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{flat ? "Choose your seats" : "Choose a seat to see the view"}</h2>
          <p className="text-xs text-neutral-400">
            {flat ? "Tap a seat to select it. Scores come from the same view analysis as the 3D hall." : "Click any seat for a live seat-level preview of the screen."}
          </p>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={!bestOverall}
            onClick={() => bestOverall && focusSeat(bestOverall)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-400 px-3 text-xs font-semibold text-neutral-950 hover:bg-emerald-300 disabled:opacity-40"
          >
            <StarIcon />
            Best seat
          </button>
          <button
            type="button"
            disabled={!bestValue}
            onClick={() => bestValue && focusSeat(bestValue)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 text-xs font-semibold text-neutral-100 hover:bg-white/10 disabled:opacity-40"
          >
            <TagIcon />
            Best value
          </button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Controls />
        <span className="mx-0.5 hidden h-5 w-px bg-white/10 sm:block" />
        <ToolButton label="Find seats together for a group" active={finderOpen} onClick={() => setFinderOpen(!finderOpen)} text="Find seats">
          <UsersIcon />
        </ToolButton>
      </div>
      {finderOpen ? <Finder /> : null}
    </section>
  );
}

export function SeatPanel() {
  const focusSeatId = useHall((state) => state.focusSeatId);
  const flat = useHall((state) => state.view === "2d");
  if (focusSeatId) return <PovPanel seatId={focusSeatId} />;
  return flat ? <OverviewBar /> : <OverviewDock />;
}
