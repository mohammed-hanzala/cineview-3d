import { buildRankings, useShowtime } from "./useShowtime";
import { useHall } from "./useHall";

/*
 * useHall and useShowtime import each other, so neither can safely use the other while its module is loading
 * (which one loads first depends on the route that is opened). Anything that needs both at load time lives here,
 * where both are guaranteed to be initialised. Import this once, from the page that uses both stores.
 */

/** A new viewing preference changes every score, so the rankings behind Best seat and Best value are rebuilt. */
useHall.subscribe((state, previous) => {
  if (state.immersion === previous.immersion) return;
  const { statusById, centsByTier } = useShowtime.getState();
  useShowtime.setState({ rankings: buildRankings(statusById, centsByTier, state.immersion) });
});
