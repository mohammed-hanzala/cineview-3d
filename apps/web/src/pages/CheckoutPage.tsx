import { useTitle } from "../lib/useTitle";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { HoldDto, ShowtimeDetail } from "@cineview/shared";
import { ApiRequestError, api } from "../lib/api";
import { formatCents, formatDay, formatTime } from "../lib/format";
import { layout, seatById } from "../lib/hall";
import { formatCountdown, useCountdown } from "../lib/useCountdown";
import { useAuth } from "../state/useAuth";
import { toMyHold } from "../state/useShowtime";
import { PageShell, Spinner, StatusMessage } from "./chrome";

type Phase =
  | { kind: "loading" }
  | { kind: "ready"; detail: ShowtimeDetail; hold: HoldDto }
  | { kind: "no-hold"; detail: ShowtimeDetail | null }
  | { kind: "error"; message: string };

export function CheckoutPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const token = useAuth((state) => state.token);
  const openDialog = useAuth((state) => state.openDialog);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const idempotencyKey = useRef(crypto.randomUUID());
  useTitle("Checkout");

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setPhase({ kind: "loading" });
    (async () => {
      try {
        const detail = await api.showtime(id, controller.signal);
        try {
          const { hold } = await api.startCheckout(id);
          if (hold) setPhase({ kind: "ready", detail, hold });
          else setPhase({ kind: "no-hold", detail });
        } catch (error) {
          if (error instanceof ApiRequestError && (error.code === "no_active_hold" || error.code === "sales_closed")) {
            setPhase(error.code === "sales_closed" ? { kind: "error", message: error.message } : { kind: "no-hold", detail });
          } else throw error;
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setPhase({ kind: "error", message: error instanceof ApiRequestError ? error.message : "Could not open checkout." });
      }
    })();
    return () => controller.abort();
  }, [id, token]);

  /* Computed once per hold: it reads the clock, so recomputing it every render would restart the countdown forever. */
  const deadline = useMemo(() => (phase.kind === "ready" ? toMyHold(phase.hold).expiresAt : null), [phase]);
  const remaining = useCountdown(deadline);
  const expired = phase.kind === "ready" && remaining === 0;

  const lines = useMemo(() => {
    if (phase.kind !== "ready") return [];
    const prices = new Map(phase.detail.prices.map((price) => [price.tierId, price.priceCents]));
    return phase.hold.seatKeys.map((key) => {
      const seat = seatById.get(key);
      return {
        key,
        label: seat ? `Row ${seat.row} · Seat ${seat.number}` : key,
        tier: seat ? (layout.tiers[seat.tierId]?.name ?? seat.tierId) : "",
        cents: seat ? (prices.get(seat.tierId) ?? 0) : 0,
      };
    });
  }, [phase]);
  const total = lines.reduce((sum, line) => sum + line.cents, 0);

  if (!token) {
    return (
      <PageShell>
        <StatusMessage
          title="Sign in to check out"
          body="Your held seats are tied to your account."
          action={
            <button type="button" onClick={() => openDialog()} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300">
              Sign in
            </button>
          }
        />
      </PageShell>
    );
  }

  if (phase.kind === "loading") {
    return (
      <PageShell>
        <div className="flex justify-center py-24">
          <Spinner label="Preparing checkout…" />
        </div>
      </PageShell>
    );
  }

  if (phase.kind === "error") {
    return (
      <PageShell>
        <StatusMessage title="Checkout is unavailable" body={phase.message} action={<Link to="/" className="rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/15">All movies</Link>} />
      </PageShell>
    );
  }

  if (phase.kind === "no-hold" || expired) {
    return (
      <PageShell>
        <StatusMessage
          title={expired ? "Your seats were released" : "You are not holding any seats"}
          body={expired ? "The hold ran out before payment. The seats may still be free, so you can pick them again." : "Pick seats in the hall first; we hold them for five minutes while you check out."}
          action={
            <Link to={`/showtimes/${id}`} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300">
              Back to the hall
            </Link>
          }
        />
      </PageShell>
    );
  }

  const { detail } = phase;
  const timeZone = detail.theatre.timezone;
  const urgent = (remaining ?? 0) <= 30;

  const pay = async (method: "demo" | "demo-decline"): Promise<void> => {
    setPaying(true);
    setPayError(null);
    try {
      const booking = await api.pay(id, method, idempotencyKey.current);
      void navigate(`/bookings/${booking.id}`, { replace: true });
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "hold_expired") {
        setPhase({ kind: "no-hold", detail });
      } else {
        setPayError(error instanceof ApiRequestError ? error.message : "Payment failed. Please try again.");
        /* A fresh key per attempt: the previous key only guards retries of the same attempt. */
        idempotencyKey.current = crypto.randomUUID();
      }
    } finally {
      setPaying(false);
    }
  };

  const release = async (): Promise<void> => {
    try {
      await api.releaseHold(id);
    } finally {
      void navigate(`/showtimes/${id}`);
    }
  };

  return (
    <PageShell
      trail={
        <>
          <Link to={`/showtimes/${id}`} className="hover:text-neutral-200">
            Back to the hall
          </Link>
          <span className="mx-2 text-neutral-600">/</span>
          <span className="text-neutral-200">Checkout</span>
        </>
      }
    >
      <div className="mx-auto max-w-2xl">
        <div className={`mb-6 flex items-center justify-between rounded-xl border px-4 py-3 ${urgent ? "border-rose-300/40 bg-rose-400/10" : "border-amber-300/30 bg-amber-300/10"}`} role="timer" aria-live="off">
          <span className="text-sm">Your seats are held for</span>
          <span className={`tabular text-xl font-bold ${urgent ? "text-rose-200" : "text-amber-100"}`}>{formatCountdown(remaining ?? 0)}</span>
        </div>

        <h1 className="text-2xl font-bold">{detail.movie.title}</h1>
        <p className="mt-1 text-sm text-neutral-400">
          {formatDay(detail.startsAt, timeZone)} · {formatTime(detail.startsAt, timeZone)} · {detail.hall.name} · {detail.theatre.name}
        </p>

        <ul className="mt-6 divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03]">
          {lines.map((line) => (
            <li key={line.key} className="flex items-center justify-between px-4 py-3 text-sm">
              <span>
                <span className="font-medium">{line.label}</span>
                <span className="ml-2 text-neutral-400">{line.tier}</span>
              </span>
              <span className="tabular">{formatCents(line.cents, detail.currency)}</span>
            </li>
          ))}
          <li className="flex items-center justify-between px-4 py-3 text-base font-semibold">
            <span>Total</span>
            <span className="tabular">{formatCents(total, detail.currency)}</span>
          </li>
        </ul>

        <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm text-neutral-300">
          <p className="font-medium text-neutral-100">Demo payment</p>
          <p className="mt-1 text-neutral-400">No card details are collected or charged. This build uses a stand-in payment provider.</p>
        </div>

        {payError ? (
          <p role="alert" className="mt-4 text-sm text-rose-300">
            {payError}
          </p>
        ) : null}

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            disabled={paying}
            onClick={() => void pay("demo")}
            className="h-12 flex-1 rounded-xl bg-emerald-400 text-base font-semibold text-neutral-950 hover:bg-emerald-300 disabled:opacity-60"
          >
            {paying ? "Processing…" : `Pay ${formatCents(total, detail.currency)} (demo)`}
          </button>
          <button
            type="button"
            disabled={paying}
            onClick={() => void release()}
            className="h-12 rounded-xl border border-white/10 bg-white/5 px-5 text-sm font-medium hover:bg-white/10 disabled:opacity-60"
          >
            Release seats
          </button>
        </div>
        <button
          type="button"
          disabled={paying}
          onClick={() => void pay("demo-decline")}
          className="mt-4 text-xs text-neutral-500 underline-offset-2 hover:text-neutral-300 hover:underline"
        >
          Test a declined payment
        </button>
      </div>
    </PageShell>
  );
}
