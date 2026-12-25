import type { SeatAnalysis } from "@cineview/layout-engine";
import { seatById, seatLabel } from "../lib/hall";
import { useHall } from "../state/useHall";
import { useMoney, useShowtime } from "../state/useShowtime";

interface Row {
  label: string;
  a: string;
  b: string;
  /** Which seat is better on this line, or null for a tie. */
  better: "a" | "b" | null;
}

function pick(a: number, b: number, higherIsBetter: boolean, tolerance = 1e-6): "a" | "b" | null {
  if (Math.abs(a - b) <= tolerance) return null;
  return a > b === higherIsBetter ? "a" : "b";
}

function buildRows(a: SeatAnalysis, b: SeatAnalysis, centsA: number, centsB: number, money: (cents: number) => string): Row[] {
  const valueA = centsA > 0 ? a.score.overall / (centsA / 100) : 0;
  const valueB = centsB > 0 ? b.score.overall / (centsB / 100) : 0;
  return [
    { label: "Overall score", a: `${Math.round(a.score.overall)}`, b: `${Math.round(b.score.overall)}`, better: pick(Math.round(a.score.overall), Math.round(b.score.overall), true) },
    { label: "Screen size", a: `${a.metrics.screenAngleDeg.toFixed(1)}°`, b: `${b.metrics.screenAngleDeg.toFixed(1)}°`, better: pick(a.score.size, b.score.size, true, 0.005) },
    { label: "Neck tilt", a: `${a.metrics.neckTiltDeg.toFixed(1)}°`, b: `${b.metrics.neckTiltDeg.toFixed(1)}°`, better: pick(a.score.neck, b.score.neck, true, 0.005) },
    { label: "Off-axis", a: `${a.metrics.offAxisDeg.toFixed(1)}°`, b: `${b.metrics.offAxisDeg.toFixed(1)}°`, better: pick(a.score.off, b.score.off, true, 0.005) },
    { label: "Sound", a: `${Math.round(a.score.audio * 100)}%`, b: `${Math.round(b.score.audio * 100)}%`, better: pick(a.score.audio, b.score.audio, true, 0.005) },
    { label: "Price", a: money(centsA), b: money(centsB), better: pick(centsA, centsB, false) },
    { label: "Value (pts/$)", a: valueA.toFixed(1), b: valueB.toFixed(1), better: pick(Math.round(valueA * 10), Math.round(valueB * 10), true) },
  ];
}

/** Side by side figures for the pinned seat and the seat being viewed. The better figure on each line is highlighted. */
export function ComparePanel({ pinnedId, currentId, analyses }: { pinnedId: string; currentId: string; analyses: Map<string, SeatAnalysis> }) {
  const centsByTier = useShowtime((state) => state.centsByTier);
  const focusSeat = useHall((state) => state.focusSeat);
  const setCompareSeat = useHall((state) => state.setCompareSeat);
  const money = useMoney();
  const pinned = seatById.get(pinnedId);
  const current = seatById.get(currentId);
  const a = analyses.get(pinnedId);
  const b = analyses.get(currentId);
  if (!pinned || !current || !a || !b) return null;

  const rows = buildRows(a, b, centsByTier[pinned.tierId] ?? 0, centsByTier[current.tierId] ?? 0, money);
  const wins = { a: rows.filter((row) => row.better === "a").length, b: rows.filter((row) => row.better === "b").length };
  const cell = (side: "a" | "b", row: Row): string =>
    `tabular text-right ${row.better === side ? "font-semibold text-emerald-300" : "text-neutral-300"}`;

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-3 text-xs" aria-label="Seat comparison" role="group">
      <table className="w-full">
        <thead>
          <tr className="text-[11px] text-neutral-400">
            <th className="text-left font-medium" scope="col">
              &nbsp;
            </th>
            <th className="text-right font-medium" scope="col">
              <button type="button" className="underline-offset-2 hover:text-neutral-100 hover:underline" onClick={() => focusSeat(pinnedId)} title="Go to the pinned seat">
                {pinned.id}
              </button>
              <span className="ml-1 text-neutral-500">pinned</span>
            </th>
            <th className="text-right font-medium text-neutral-100" scope="col">
              {current.id}
              <span className="ml-1 text-neutral-500">viewing</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-t border-white/5">
              <th className="py-1 text-left font-normal text-neutral-400" scope="row">
                {row.label}
              </th>
              <td className={cell("a", row)}>{row.a}</td>
              <td className={cell("b", row)}>{row.b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-neutral-400" aria-live="polite">
        {wins.a === wins.b
          ? `${seatLabel(pinned)} and ${seatLabel(current)} are evenly matched.`
          : `${wins.a > wins.b ? seatLabel(pinned) : seatLabel(current)} wins on ${Math.max(wins.a, wins.b)} of ${rows.length} lines.`}
      </p>
      <button type="button" className="mt-1 text-neutral-500 underline-offset-2 hover:text-neutral-200 hover:underline" onClick={() => setCompareSeat(null)}>
        Stop comparing
      </button>
    </div>
  );
}
