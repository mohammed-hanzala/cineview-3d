import { useTitle } from "../lib/useTitle";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { BookingDto } from "@cineview/shared";
import { ApiRequestError, api } from "../lib/api";
import { formatCents, formatDay, formatTime } from "../lib/format";
import { layout } from "../lib/hall";
import { useAsync } from "../lib/useAsync";
import { useAuth } from "../state/useAuth";
import { PageShell, PosterArt, Spinner, StatusMessage } from "./chrome";

function SignInGate() {
  const openDialog = useAuth((state) => state.openDialog);
  return (
    <PageShell>
      <StatusMessage
        title="Sign in to see your bookings"
        action={
          <button type="button" onClick={() => openDialog()} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300">
            Sign in
          </button>
        }
      />
    </PageShell>
  );
}

function BookingCard({ booking, onChange, headline }: { booking: BookingDto; onChange: (next: BookingDto) => void; headline?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { showtime, movie } = booking;
  const cancelled = booking.status === "cancelled";

  const cancel = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onChange(await api.cancelBooking(booking.id));
      setConfirming(false);
    } catch (failure) {
      setError(failure instanceof ApiRequestError ? failure.message : "Could not cancel this booking.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`grid gap-5 rounded-2xl border border-white/10 bg-white/[0.04] p-5 sm:grid-cols-[110px_1fr] ${cancelled ? "opacity-70" : ""}`}>
      <div className="w-[110px]">
        <PosterArt title={movie.title} gradient={movie.posterGradient} rating={movie.rating} />
      </div>
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className={headline ? "text-2xl font-bold" : "text-lg font-semibold"}>{movie.title}</h2>
          <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${cancelled ? "bg-rose-400/15 text-rose-200" : "bg-emerald-400/15 text-emerald-200"}`}>
            {cancelled ? "Cancelled" : "Confirmed"}
          </span>
        </div>
        <p className="mt-1 text-sm text-neutral-300">
          {formatDay(showtime.startsAt, showtime.timezone)} · {formatTime(showtime.startsAt, showtime.timezone)} · {showtime.hallName}, {showtime.theatreName}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {booking.seats.map((seat) => (
            <span key={seat.seatKey} className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs">
              <span className="font-semibold">{seat.seatKey}</span>
              <span className="ml-1.5 text-neutral-400">{layout.tiers[seat.tierId]?.name ?? seat.tierId}</span>
            </span>
          ))}
        </div>
        <p className="tabular mt-3 text-sm text-neutral-300">
          Total {formatCents(booking.totalCents, booking.currency)} · Ref <span className="font-mono text-neutral-100">{booking.id.slice(0, 8).toUpperCase()}</span>
        </p>

        {error ? (
          <p role="alert" className="mt-3 text-sm text-rose-300">
            {error}
          </p>
        ) : null}

        {!cancelled && booking.canCancel ? (
          confirming ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-neutral-300">Cancel and release these seats?</span>
              <button type="button" disabled={busy} onClick={() => void cancel()} className="rounded-lg bg-rose-400 px-3 py-1.5 font-semibold text-neutral-950 hover:bg-rose-300 disabled:opacity-60">
                {busy ? "Cancelling…" : "Yes, cancel"}
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="rounded-lg border border-white/10 px-3 py-1.5 hover:bg-white/10">
                Keep booking
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} className="mt-4 text-sm text-neutral-400 underline-offset-2 hover:text-neutral-100 hover:underline">
              Cancel booking
            </button>
          )
        ) : null}
        {!cancelled && !booking.canCancel ? <p className="mt-4 text-xs text-neutral-500">Bookings can be cancelled up to an hour before the show.</p> : null}
      </div>
    </article>
  );
}

export function BookingPage() {
  const { id = "" } = useParams();
  const token = useAuth((state) => state.token);
  const { data, error, loading, reload } = useAsync((signal) => (token ? api.booking(id, signal) : Promise.resolve(null)), [id, token]);
  const [override, setOverride] = useState<BookingDto | null>(null);
  useTitle("Your tickets");

  if (!token) return <SignInGate />;
  if (loading) {
    return (
      <PageShell>
        <div className="flex justify-center py-24">
          <Spinner label="Loading your booking…" />
        </div>
      </PageShell>
    );
  }
  const booking = override ?? data;
  if (error || !booking) {
    return (
      <PageShell>
        <StatusMessage
          title="Booking not found"
          body={error ?? undefined}
          action={
            <>
              <Link to="/bookings" className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold hover:bg-white/10">
                My bookings
              </Link>
              <button type="button" onClick={reload} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300">
                Try again
              </button>
            </>
          }
        />
      </PageShell>
    );
  }
  return (
    <PageShell>
      <div className="mx-auto max-w-3xl">
        {booking.status === "confirmed" ? (
          <div className="mb-6">
            <h1 className="text-3xl font-bold tracking-tight">You&apos;re booked.</h1>
            <p className="mt-1 text-neutral-400">Show this reference at the door. Enjoy the film.</p>
          </div>
        ) : null}
        <BookingCard booking={booking} onChange={setOverride} headline />
        <Link to="/" className="mt-6 inline-block text-sm text-emerald-300 hover:underline">
          Browse more movies
        </Link>
      </div>
    </PageShell>
  );
}

const PAGE_SIZE = 20;

export function BookingsPage() {
  const token = useAuth((state) => state.token);
  const first = useAsync((signal) => (token ? api.bookings({ limit: PAGE_SIZE, offset: 0 }, signal) : Promise.resolve([])), [token]);
  const [more, setMore] = useState<BookingDto[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, BookingDto>>({});
  useTitle("My bookings");

  useEffect(() => {
    setMore([]);
    setExhausted(false);
    setMoreError(null);
  }, [token, first.data]);

  if (!token) return <SignInGate />;
  const loaded = [...(first.data ?? []), ...more];
  const bookings = loaded.map((booking) => updates[booking.id] ?? booking);
  const mayHaveMore = !exhausted && loaded.length > 0 && loaded.length % PAGE_SIZE === 0;

  const showMore = async (): Promise<void> => {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await api.bookings({ limit: PAGE_SIZE, offset: loaded.length });
      setMore((current) => [...current, ...next]);
      if (next.length < PAGE_SIZE) setExhausted(true);
    } catch (failure) {
      setMoreError(failure instanceof ApiRequestError ? failure.message : "Could not load more bookings.");
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <PageShell>
      <h1 className="text-3xl font-bold tracking-tight">My bookings</h1>
      {first.loading ? (
        <div className="flex justify-center py-20">
          <Spinner label="Loading…" />
        </div>
      ) : first.error ? (
        <StatusMessage
          nested
          title="Could not load your bookings"
          body={first.error}
          action={
            <button type="button" onClick={first.reload} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300">
              Try again
            </button>
          }
        />
      ) : bookings.length === 0 ? (
        <p className="mt-6 text-neutral-400">
          Nothing here yet.{" "}
          <Link to="/" className="text-emerald-300 underline underline-offset-2 hover:text-emerald-200">
            Find a movie
          </Link>
        </p>
      ) : (
        <div className="mt-6 grid gap-4">
          {bookings.map((booking) => (
            <BookingCard key={booking.id} booking={booking} onChange={(next) => setUpdates((current) => ({ ...current, [next.id]: next }))} />
          ))}
          {moreError ? (
            <p role="alert" className="text-sm text-rose-300">
              {moreError}
            </p>
          ) : null}
          {mayHaveMore ? (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void showMore()}
              className="justify-self-center rounded-lg border border-white/10 bg-white/5 px-5 py-2 text-sm font-medium hover:bg-white/10 disabled:opacity-60"
            >
              {loadingMore ? "Loading…" : "Show more"}
            </button>
          ) : null}
        </div>
      )}
    </PageShell>
  );
}
