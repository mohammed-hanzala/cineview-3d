import { useState, type ReactNode } from "react";
import { QUALITY_SETTINGS, LADDER, probeGpu } from "../lib/quality";
import { bloomEnabled, useHall } from "../state/useHall";
import { seatAudio } from "../three/audio/SeatAudio";
import { screenPlayer } from "../three/video/ScreenPlayer";
import { usePlayer } from "../three/video/usePlayer";
import { FilmIcon, GridIcon, HeatIcon, CubeIcon, GaugeIcon, MuteIcon, PauseIcon, PlayIcon, SparkleIcon, SpeakerIcon, SunIcon, VolumeIcon } from "./icons";

interface ToolButtonProps {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  text?: string;
  /** Inside the View menu: full width, label always shown. */
  menu?: boolean;
  /** Icon only, at every width. The label stays as the accessible name and tooltip. */
  iconOnly?: boolean;
}

export function ToolButton({ label, active = false, onClick, children, text, menu = false, iconOnly = false }: ToolButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors ${
        menu ? "h-11 w-full justify-start px-3" : "h-9 justify-center px-2.5"
      } ${
        active
          ? "border-emerald-300/50 bg-emerald-300/15 text-emerald-200"
          : "border-white/10 bg-white/5 text-neutral-200 hover:bg-white/10"
      }`}
    >
      {children}
      {text && !iconOnly ? <span className={menu ? "" : "hidden sm:inline"}>{text}</span> : null}
    </button>
  );
}

/** State and handlers shared by the inline controls, the View menu and the seat-view quick row. */
function useControlActions() {
  const player = usePlayer();
  const lightsOn = useHall((state) => state.lightsOn);
  const heatmap = useHall((state) => state.heatmap);
  const setLightsOn = useHall((state) => state.setLightsOn);
  const setHeatmap = useHall((state) => state.setHeatmap);
  const bloom = useHall((state) => bloomEnabled(state));
  const setGlow = useHall((state) => state.setGlow);
  const view = useHall((state) => state.view);
  const setView = useHall((state) => state.setView);
  const qualitySetting = useHall((state) => state.qualitySetting);
  const qualityLevel = useHall((state) => state.qualityLevel);
  const setQualitySetting = useHall((state) => state.setQualitySetting);
  const seatAudioOn = useHall((state) => state.seatAudio);
  const [checking, setChecking] = useState(false);

  const toggleSeatAudio = (): void => {
    if (seatAudioOn) {
      seatAudio.stopSoundCheck();
      useHall.getState().setSeatAudio(false);
      return;
    }
    // Built here, inside the click, because browsers only start audio from a user gesture.
    if (!seatAudio.prepare(screenPlayer.mediaElement)) return;
    screenPlayer.unlockAudio();
    useHall.getState().setSeatAudio(true);
  };

  const runSoundCheck = (): void => {
    setChecking(true);
    void seatAudio.soundCheck().finally(() => setChecking(false));
  };

  const cycleQuality = (): void => {
    const next = QUALITY_SETTINGS[(QUALITY_SETTINGS.indexOf(qualitySetting) + 1) % QUALITY_SETTINGS.length] ?? "auto";
    setQualitySetting(next);
  };
  const rung = LADDER[qualityLevel];
  const qualityText = qualitySetting === "auto" ? "Auto" : qualitySetting[0]!.toUpperCase() + qualitySetting.slice(1);

  return {
    player,
    lightsOn,
    heatmap,
    setLightsOn,
    setHeatmap,
    bloom,
    setGlow,
    view,
    setView,
    seatAudioOn,
    checking,
    toggleSeatAudio,
    runSoundCheck,
    cycleQuality,
    rung,
    qualityText,
  };
}

/** Play or pause, and mute, for the trailer on the screen. */
function TrailerButtons({ menu = false, iconOnly = false }: { menu?: boolean; iconOnly?: boolean }) {
  const { player } = useControlActions();
  return (
    <>
      <ToolButton menu={menu} iconOnly={iconOnly} label={player.playing ? "Pause trailer" : "Play trailer"} onClick={screenPlayer.toggle} text={player.playing ? "Pause" : "Play"}>
        {player.playing ? <PauseIcon /> : <PlayIcon />}
      </ToolButton>
      <ToolButton
        menu={menu}
        iconOnly={iconOnly}
        label={player.muted ? "Unmute trailer" : "Mute trailer"}
        active={!player.muted}
        onClick={screenPlayer.toggleMuted}
        text={player.muted ? "Muted" : "Sound"}
      >
        {player.muted ? <MuteIcon /> : <VolumeIcon />}
      </ToolButton>
    </>
  );
}

/** Trailer and seat-audio buttons, shown on the main row while a seat is being viewed. */
export function SeatQuickControls() {
  const { seatAudioOn, checking, toggleSeatAudio, runSoundCheck } = useControlActions();
  return (
    <>
      <TrailerButtons iconOnly />
      <ToolButton
        label={seatAudioOn ? "Use the original sound mix" : "Hear the sound as it reaches this seat"}
        active={seatAudioOn}
        onClick={toggleSeatAudio}
        text="Seat audio"
      >
        <SpeakerIcon />
      </ToolButton>
      {seatAudioOn ? (
        <ToolButton label="Play a left, right and centre sound check" onClick={runSoundCheck} text={checking ? "Playing…" : "Sound check"}>
          <VolumeIcon />
        </ToolButton>
      ) : null}
    </>
  );
}

interface ControlsProps {
  /** Stacked, full-width buttons for the View menu. */
  menu?: boolean;
  /** Leave out the trailer and seat-audio buttons because they are shown elsewhere. */
  withoutPlayback?: boolean;
}

/** Lights, heatmap, glow, quality and the switch between 3D and the flat map (plus the trailer unless left out). */
export function Controls({ menu = false, withoutPlayback = false }: ControlsProps) {
  const { lightsOn, heatmap, setLightsOn, setHeatmap, bloom, setGlow, view, setView, rung, qualityText, cycleQuality } = useControlActions();
  const can3d = probeGpu().supported;
  const container = menu ? "grid grid-cols-2 gap-1.5" : "flex flex-wrap items-center gap-1.5";

  if (view === "2d") {
    return (
      <div className={container}>
        <ToolButton menu={menu} label="Toggle viewing-angle heatmap" active={heatmap} onClick={() => setHeatmap(!heatmap)} text="Heatmap">
          <HeatIcon />
        </ToolButton>
        {can3d ? (
          <ToolButton menu={menu} label="Switch to the 3D hall" onClick={() => setView("3d")} text="3D hall">
            <CubeIcon />
          </ToolButton>
        ) : (
          <span className="text-[11px] text-neutral-500">3D view is not available on this device</span>
        )}
      </div>
    );
  }

  return (
    <div className={container}>
      {withoutPlayback ? null : <TrailerButtons menu={menu} />}
      {withoutPlayback || menu ? null : <span className="mx-0.5 hidden h-5 w-px bg-white/10 sm:block" />}
      <ToolButton
        menu={menu}
        label={lightsOn ? "Lights On, switch to Movie Mode" : "Movie Mode, switch to Lights On"}
        active={!lightsOn}
        onClick={() => setLightsOn(!lightsOn)}
        text={lightsOn ? "Lights On" : "Movie Mode"}
      >
        {lightsOn ? <SunIcon /> : <FilmIcon />}
      </ToolButton>
      <ToolButton menu={menu} label="Toggle viewing-angle heatmap" active={heatmap} onClick={() => setHeatmap(!heatmap)} text="Heatmap">
        <HeatIcon />
      </ToolButton>
      <ToolButton menu={menu} label={bloom ? "Turn off glow effects" : "Turn on glow effects"} active={bloom} onClick={() => setGlow(!bloom)} text="Glow">
        <SparkleIcon />
      </ToolButton>
      <ToolButton
        menu={menu}
        label={`Graphics quality: ${qualityText}${rung ? `, rendering at ${rung.dpr}× resolution` : ""}. Activate to change.`}
        onClick={cycleQuality}
        text={`Quality: ${qualityText}`}
      >
        <GaugeIcon />
      </ToolButton>
      <ToolButton menu={menu} label="2D map: switch to the flat seat map" onClick={() => setView("2d")} text="2D map">
        <GridIcon />
      </ToolButton>
    </div>
  );
}
