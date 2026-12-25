import { NEUTRAL_AUDIO, audioProfile } from "@cineview/layout-engine";
import { useEffect } from "react";
import { layout, seatById } from "../../lib/hall";
import { useHall } from "../../state/useHall";
import { seatAudio } from "./SeatAudio";

/** Keeps the audio graph tuned to the seat being viewed while Seat audio is on, and neutral otherwise. */
export function useSeatAudio(): void {
  const enabled = useHall((state) => state.seatAudio);
  const seatId = useHall((state) => state.focusSeatId);

  useEffect(() => {
    const seat = enabled && seatId ? seatById.get(seatId) : undefined;
    seatAudio.setProfile(seat ? audioProfile(seat.eye, layout.screen, layout.reference) : NEUTRAL_AUDIO);
  }, [enabled, seatId]);

  useEffect(
    () => () => {
      seatAudio.stopSoundCheck();
      seatAudio.setProfile(NEUTRAL_AUDIO);
    },
    [],
  );
}
