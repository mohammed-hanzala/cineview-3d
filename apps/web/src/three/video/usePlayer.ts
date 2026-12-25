import { useSyncExternalStore } from "react";
import { screenPlayer, type PlayerSnapshot } from "./ScreenPlayer";

export function usePlayer(): PlayerSnapshot {
  return useSyncExternalStore(screenPlayer.subscribe, screenPlayer.getSnapshot);
}
