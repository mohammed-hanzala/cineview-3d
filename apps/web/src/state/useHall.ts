import { MAX_SEATS_PER_BOOKING } from "@cineview/shared";
import { create } from "zustand";
import { seatById } from "../lib/hall";
import { quantiseImmersion } from "../lib/preference";
import { LADDER, loadQualitySetting, loadView, plan, prefersReducedMotion, saveQualitySetting, saveView, type QualitySetting, type ViewKind } from "../lib/quality";
import { useShowtime } from "./useShowtime";

export type ViewMode = "overview" | "pov";

interface HallState {
  mode: ViewMode;
  focusSeatId: string | null;
  hoverSeatId: string | null;
  selected: string[];
  heatmap: boolean;
  lightsOn: boolean;
  audioPrimed: boolean;
  /** Viewing preference: -1 prefers a comfortable distance, +1 a large immersive image. */
  immersion: number;
  /** Seat pinned for side-by-side comparison with the seat being viewed. */
  compareSeatId: string | null;
  /** Bloom: "auto" follows the quality level, the others are the person's explicit choice. */
  glow: "auto" | "on" | "off";
  /** Chosen quality, and the rung of the quality ladder in use now (the governor moves it under "auto"). */
  qualitySetting: QualitySetting;
  qualityLevel: number;
  /** 3D hall or the flat seat map. */
  view: ViewKind;
  /** The graphics context was taken away (GPU reset, tab discarded). */
  contextLost: boolean;
  /** Shapes the trailer's sound for the seat being viewed. */
  seatAudio: boolean;
  /** Height in px of the controls docked over the bottom of the 3D view; the overview camera frames the hall above it. */
  dockInset: number;
  focusSeat: (id: string) => void;
  backToHall: () => void;
  setHover: (id: string | null) => void;
  toggleSelect: (id: string) => void;
  clearSelection: () => void;
  setHeatmap: (on: boolean) => void;
  setLightsOn: (on: boolean) => void;
  setAudioPrimed: () => void;
  setImmersion: (value: number) => void;
  setCompareSeat: (id: string | null) => void;
  setGlow: (on: boolean) => void;
  setQualitySetting: (setting: QualitySetting) => void;
  setQualityLevel: (level: number) => void;
  setView: (view: ViewKind) => void;
  setContextLost: (lost: boolean) => void;
  setSeatAudio: (on: boolean) => void;
  setDockInset: (px: number) => void;
  removeFromSelection: (ids: string[]) => void;
  setSelection: (ids: string[]) => void;
  resetSession: () => void;
}

export const useHall = create<HallState>((set, get) => ({
  mode: "overview",
  focusSeatId: null,
  hoverSeatId: null,
  selected: [],
  heatmap: false,
  lightsOn: true,
  audioPrimed: false,
  immersion: 0,
  compareSeatId: null,
  glow: "auto",
  qualitySetting: loadQualitySetting(),
  qualityLevel: plan(loadQualitySetting()).top,
  view: loadView(),
  contextLost: false,
  seatAudio: false,
  dockInset: 0,
  focusSeat: (id) => {
    if (!seatById.has(id)) return;
    set({ mode: "pov", focusSeatId: id, hoverSeatId: null });
  },
  backToHall: () => set({ mode: "overview", focusSeatId: null }),
  setHover: (id) => {
    if (get().hoverSeatId !== id) set({ hoverSeatId: id });
  },
  toggleSelect: (id) => {
    const showtime = useShowtime.getState();
    const mineAlready = showtime.myHold?.seatKeys.includes(id) ?? false;
    if (!mineAlready && (showtime.statusById.get(id) ?? "available") !== "available") return;
    const { selected } = get();
    if (selected.includes(id)) {
      set({ selected: selected.filter((seatId) => seatId !== id) });
    } else if (selected.length < MAX_SEATS_PER_BOOKING) {
      set({ selected: [...selected, id] });
    }
  },
  clearSelection: () => set({ selected: [] }),
  setHeatmap: (on) => set({ heatmap: on }),
  setLightsOn: (on) => set({ lightsOn: on }),
  setAudioPrimed: () => set({ audioPrimed: true }),
  setImmersion: (value) => set({ immersion: quantiseImmersion(value) }),
  setCompareSeat: (id) => set({ compareSeatId: id && seatById.has(id) ? id : null }),
  setGlow: (on) => set({ glow: on ? "on" : "off" }),
  setQualitySetting: (setting) => {
    saveQualitySetting(setting);
    set({ qualitySetting: setting, qualityLevel: plan(setting).top });
  },
  setQualityLevel: (level) => set({ qualityLevel: Math.max(0, Math.min(LADDER.length - 1, level)) }),
  setView: (view) => {
    saveView(view);
    set({ view });
  },
  setContextLost: (lost) => set({ contextLost: lost }),
  setSeatAudio: (on) => set({ seatAudio: on }),
  setDockInset: (px) => {
    const next = Math.max(0, Math.round(px));
    if (get().dockInset !== next) set({ dockInset: next });
  },
  setSelection: (ids) => set({ selected: ids.slice(0, MAX_SEATS_PER_BOOKING) }),
  removeFromSelection: (ids) => set({ selected: get().selected.filter((id) => !ids.includes(id)) }),
  resetSession: () =>
    set({ mode: "overview", focusSeatId: null, hoverSeatId: null, selected: [], heatmap: false, compareSeatId: null, seatAudio: false }),
}));

/** Whether bloom is on right now: the person's choice if they made one, else what the quality level allows. */
export function bloomEnabled(state: Pick<HallState, "glow" | "qualityLevel">): boolean {
  if (state.glow !== "auto") return state.glow === "on";
  return (LADDER[state.qualityLevel]?.bloom ?? false) && !prefersReducedMotion();
}
