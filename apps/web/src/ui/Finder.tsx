import { MAX_SEATS_PER_BOOKING } from "@cineview/shared";
import { findBestGroups } from "@cineview/layout-engine";
import { useId, useMemo, useState } from "react";
import { layout, seatById } from "../lib/hall";
import { analysesFor } from "../lib/preference";
import { useHall } from "../state/useHall";
import { useMoney, useShowtime } from "../state/useShowtime";

const ANY_PRICE = "any";

function describeGroup(ids: string[]): string {
  const numbers = ids.map((id) => seatById.get(id)?.number ?? 0).sort((a, b) => a - b);
  const row = seatById.get(ids[0] as string)?.row ?? "";
  const first = numbers[0] as number;
  const last = numbers[numbers.length - 1] as number;
  return `Row ${row} · ${first === last ? `seat ${first}` : `seats ${first}–${last}`}`;
}

/** Finds the best run of seats together for a party, for the viewing style the guest prefers. */
export function Finder() {
  const immersion = useHall((state) => state.immersion);
  const setImmersion = useHall((state) => state.setImmersion);
  const focusSeat = useHall((state) => state.focusSeat);
  const statusById = useShowtime((state) => state.statusById);
  const centsByTier = useShowtime((state) => state.centsByTier);
  const myHold = useShowtime((state) => state.myHold);
  const money = useMoney();
  const [size, setSize] = useState(2);
  const [cap, setCap] = useState(ANY_PRICE);
  const sliderId = useId();
  const capId = useId();

  const tiers = useMemo(
    () => Object.values(layout.tiers).sort((a, b) => (centsByTier[a.id] ?? 0) - (centsByTier[b.id] ?? 0)),
    [centsByTier],
  );

  const groups = useMemo(() => {
    const mine = new Set(myHold?.seatKeys ?? []);
    const capCents = cap === ANY_PRICE ? undefined : centsByTier[cap];
    return findBestGroups(layout, analysesFor(immersion).list, {
      size,
      isOpen: (id) => mine.has(id) || (statusById.get(id) ?? "available") === "available",
      priceOf: (id) => centsByTier[seatById.get(id)?.tierId ?? ""] ?? 0,
      ...(capCents === undefined ? {} : { maxSeatPrice: capCents }),
      limit: 3,
    });
  }, [size, cap, immersion, statusById, centsByTier, myHold]);

  const pick = (ids: string[]): void => {
    useHall.getState().setSelection(ids);
    focusSeat(ids[0] as string);
  };

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3" role="group" aria-label="Seat finder">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2 text-xs text-neutral-300">
          <span id={`${sliderId}-size`}>Seats together</span>
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-white/10" role="group" aria-labelledby={`${sliderId}-size`}>
            <button type="button" aria-label="Fewer seats" disabled={size <= 1} onClick={() => setSize(size - 1)} className="h-8 w-8 hover:bg-white/10 disabled:opacity-40">
              −
            </button>
            <span className="tabular w-6 text-center text-sm font-semibold" aria-live="polite">
              {size}
            </span>
            <button
              type="button"
              aria-label="More seats"
              disabled={size >= MAX_SEATS_PER_BOOKING}
              onClick={() => setSize(size + 1)}
              className="h-8 w-8 hover:bg-white/10 disabled:opacity-40"
            >
              +
            </button>
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs text-neutral-300" htmlFor={capId}>
          Up to
          <select
            id={capId}
            value={cap}
            onChange={(event) => setCap(event.target.value)}
            className="h-8 rounded-lg border border-white/10 bg-neutral-900 px-2 text-xs text-neutral-100"
          >
            <option value={ANY_PRICE}>any price</option>
            {tiers.map((tier) => (
              <option key={tier.id} value={tier.id}>
                {tier.name} · {money(centsByTier[tier.id] ?? 0)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3">
        <label htmlFor={sliderId} className="flex justify-between text-[11px] text-neutral-400">
          <span>Comfortable</span>
          <span className="font-medium text-neutral-200">Viewing style</span>
          <span>Immersive</span>
        </label>
        <input
          id={sliderId}
          type="range"
          min={-1}
          max={1}
          step={0.1}
          value={immersion}
          onChange={(event) => setImmersion(Number(event.target.value))}
          aria-valuetext={immersion === 0 ? "Balanced" : immersion < 0 ? "Comfortable" : "Immersive"}
          className="mt-1 w-full accent-emerald-400"
        />
        <p className="mt-0.5 text-[10.5px] text-neutral-500">Moves every score, the heatmap and Best seat.</p>
      </div>

      {groups.length === 0 ? (
        <p className="mt-3 text-xs text-amber-200">
          No {size} seats together are free{cap === ANY_PRICE ? "" : " at that price"}. Try fewer seats or a higher price.
        </p>
      ) : (
        <ol className="mt-3 grid gap-1.5">
          {groups.map((group, index) => (
            <li key={group.seatIds.join("-")} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-xs">
              <span className="tabular w-4 text-neutral-500">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-neutral-100">{describeGroup(group.seatIds)}</span>
                <span className="tabular text-neutral-400">
                  score {Math.round(group.score)} · {money(group.total)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => pick(group.seatIds)}
                className="rounded-lg bg-emerald-400 px-2.5 py-1.5 font-semibold text-neutral-950 hover:bg-emerald-300"
              >
                View & select
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
