import { HEAT_GRADIENT_CSS, STATE_COLORS } from "../lib/colors";
import { Link, useNavigate } from "react-router-dom";
import { formatCountdown, useCountdown } from "../lib/useCountdown";
import { formatDay, formatTime } from "../lib/format";
import { layout, seatById } from "../lib/hall";
import { analysesFor } from "../lib/preference";
import { useHall } from "../state/useHall";
import { useMoney, useShowtime } from "../state/useShowtime";
import { usePlayer } from "../three/video/usePlayer";

export function Brand() {
  const player = usePlayer();
  const detail = useShowtime((state) => state.detail);
  const timeZone = detail?.theatre.timezone ?? "UTC";
  const live = useShowtime((state) => state.live);
  return (
    <div className="glass pointer-events-auto max-w-[min(360px,calc(100vw-2rem))] rounded-2xl px-4 py-3">
      <div className="flex items-center gap-2">
        <Link to={detail ? `/movies/${detail.movie.slug}` : "/"} className="inline-flex items-center gap-2 hover:opacity-80" aria-label="CineView 3D, back to showtimes">
          <span className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_10px_2px_rgba(45,212,167,0.7)]" />
          <span className="text-sm font-bold tracking-[0.18em]">CINEVIEW 3D</span>
        </Link>
        {detail ? (
          <span
            className={`ml-auto inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider ${live ? "text-emerald-300" : "text-amber-300"}`}
            title={live ? "Seat changes appear instantly" : "Reconnecting; seats refresh every 30 seconds"}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-emerald-300" : "animate-pulse bg-amber-300"}`} />
            {live ? "Live" : "Reconnecting"}
          </span>
        ) : null}
      </div>
      {detail ? (
        <>
          <div className="mt-1.5 truncate text-sm font-semibold">{detail.movie.title}</div>
          <div className="mt-0.5 text-xs text-neutral-400">
            {formatDay(detail.startsAt, timeZone)} · {formatTime(detail.startsAt, timeZone)} · {detail.hall.name}
          </div>
        </>
      ) : (
        <div className="mt-1 text-xs text-neutral-400">
          {layout.spec.name} · {layout.seats.length} seats · {player.label}
        </div>
      )}
    </div>
  );
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-[3px] ring-1 ring-white/20" style={{ background: color }} />
      {label}
    </li>
  );
}

/** In the 3D hall the legend is hidden on small screens to leave room for the view; the flat map has the space. */
export function Legend({ always = false }: { always?: boolean }) {
  const heatmap = useHall((state) => state.heatmap);
  const immersion = useHall((state) => state.immersion);
  const scoreRange = analysesFor(immersion).range;
  const centsByTier = useShowtime((state) => state.centsByTier);
  const money = useMoney();
  return (
    <div className={`glass pointer-events-auto rounded-2xl px-4 py-3 text-[11px] text-neutral-300 ${always ? "" : "hidden sm:block"}`}>
      {heatmap ? (
        <div className="w-44">
          <div className="mb-1.5 font-medium text-neutral-100">Viewing-angle score</div>
          <div className="h-2.5 rounded-full" style={{ background: HEAT_GRADIENT_CSS }} />
          <div className="tabular mt-1 flex justify-between text-neutral-400">
            <span>{Math.round(scoreRange.min)}</span>
            <span>{Math.round(scoreRange.max)}</span>
          </div>
          <div className="mt-1 text-neutral-500">Dimmed seats are unavailable</div>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-1.5">
          {Object.values(layout.tiers).map((tier) => (
            <Swatch key={tier.id} color={tier.color} label={`${tier.name} ${money(centsByTier[tier.id] ?? 0)}`} />
          ))}
          <Swatch color={STATE_COLORS.selected} label="Selected" />
          <Swatch color={STATE_COLORS.held} label="Held" />
          <Swatch color={STATE_COLORS.booked} label="Booked" />
        </ul>
      )}
    </div>
  );
}

export function SelectionTray() {
  const selected = useHall((state) => state.selected);
  const focusSeat = useHall((state) => state.focusSeat);
  const centsByTier = useShowtime((state) => state.centsByTier);
  const myHold = useShowtime((state) => state.myHold);
  const busy = useShowtime((state) => state.holdBusy);
  const showtimeId = useShowtime((state) => state.showtimeId);
  const money = useMoney();
  const navigate = useNavigate();
  const remaining = useCountdown(myHold?.expiresAt ?? null);
  if (selected.length === 0) return null;

  const total = selected.reduce((sum, id) => sum + (centsByTier[seatById.get(id)?.tierId ?? ""] ?? 0), 0);
  const unchanged = myHold !== null && myHold.seatKeys.length === selected.length && selected.every((id) => myHold.seatKeys.includes(id));
  const goToCheckout = (): void => {
    void navigate(`/checkout/${showtimeId}`);
  };

  return (
    <div className="glass rise pointer-events-auto w-[min(260px,calc(100vw-2rem))] rounded-2xl px-4 py-3 md:w-full" aria-live="polite">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-xs font-medium uppercase tracking-wider text-neutral-400">Your seats</span>
        <span className="tabular text-base font-bold">{money(total)}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {selected.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => focusSeat(id)}
            className="tabular rounded-md bg-emerald-400/15 px-2 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/25"
          >
            {id}
          </button>
        ))}
      </div>

      {unchanged && remaining !== null ? (
        <>
          <p className="tabular mt-3 text-xs text-amber-200">
            Held for you · <span className="font-semibold">{formatCountdown(remaining)}</span> left
          </p>
          <button
            type="button"
            onClick={goToCheckout}
            className="mt-2 h-10 w-full rounded-xl bg-emerald-400 text-sm font-semibold text-neutral-950 hover:bg-emerald-300"
          >
            Checkout
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void useShowtime.getState().holdSelected(goToCheckout)}
          className="mt-3 h-10 w-full rounded-xl bg-emerald-400 text-sm font-semibold text-neutral-950 hover:bg-emerald-300 disabled:opacity-60"
        >
          {busy ? "Holding…" : myHold ? "Update hold & checkout" : "Hold seats & checkout"}
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => void useShowtime.getState().releaseMyHold()}
        className="mt-2 text-[11px] text-neutral-400 underline-offset-2 hover:text-neutral-200 hover:underline"
      >
        {myHold ? "Release seats" : "Clear selection"}
      </button>
    </div>
  );
}

export function Notice() {
  const notice = useShowtime((state) => state.notice);
  const dismiss = useShowtime((state) => state.dismissNotice);
  if (!notice) return null;
  return (
    <div
      role="status"
      className="glass rise pointer-events-auto mx-auto max-w-md rounded-xl border-amber-300/30 px-4 py-2.5 text-xs text-amber-100"
    >
      <span>{notice}</span>
      <button type="button" onClick={dismiss} className="ml-3 font-semibold underline underline-offset-2">
        Dismiss
      </button>
    </div>
  );
}
