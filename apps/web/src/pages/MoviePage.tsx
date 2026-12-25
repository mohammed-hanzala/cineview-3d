import { useTitle } from "../lib/useTitle";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { ShowtimeListItem } from "@cineview/shared";
import { api } from "../lib/api";
import { dayKey, formatCents, formatDay, formatRuntime, formatTime } from "../lib/format";
import { useAsync } from "../lib/useAsync";
import { PageShell, PosterArt, Spinner, StatusMessage } from "./chrome";

function Availability({ showtime }: { showtime: ShowtimeListItem }) {
  const ratio = showtime.totalSeats > 0 ? showtime.availableSeats / showtime.totalSeats : 0;
  const tone = ratio > 0.5 ? "bg-emerald-400" : ratio > 0.2 ? "bg-amber-400" : "bg-rose-400";
  return (
    <div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
      <p className="tabular mt-1.5 text-xs text-neutral-400">
        {showtime.availableSeats} of {showtime.totalSeats} seats left
      </p>
    </div>
  );
}

export function MoviePage() {
  const { slug = "" } = useParams();
  const { data, error, loading, reload } = useAsync((signal) => api.movie(slug, signal), [slug]);
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  useTitle(data?.movie.title);

  const days = useMemo(() => {
    const groups = new Map<string, { label: string; items: ShowtimeListItem[] }>();
    for (const showtime of data?.showtimes ?? []) {
      const key = dayKey(showtime.startsAt, showtime.timezone);
      const group = groups.get(key) ?? { label: formatDay(showtime.startsAt, showtime.timezone), items: [] };
      group.items.push(showtime);
      groups.set(key, group);
    }
    return [...groups.entries()].map(([key, value]) => ({ key, ...value }));
  }, [data]);

  const activeKey = days.some((day) => day.key === chosenDay) ? chosenDay : (days[0]?.key ?? null);
  const active = days.find((day) => day.key === activeKey);

  if (loading) {
    return (
      <PageShell>
        <div className="flex justify-center py-24">
          <Spinner label="Loading showtimes…" />
        </div>
      </PageShell>
    );
  }
  if (error || !data) {
    return (
      <PageShell>
        <StatusMessage
          title={error?.includes("exist") ? "Movie not found" : "Could not load this movie"}
          body={error ?? undefined}
          action={
            <>
              <Link to="/" className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold hover:bg-white/10">
                All movies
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

  const { movie } = data;
  return (
    <PageShell
      trail={
        <>
          <Link to="/" className="hover:text-neutral-200">
            Movies
          </Link>
          <span className="mx-2 text-neutral-600">/</span>
          <span className="text-neutral-200">{movie.title}</span>
        </>
      }
    >
      <section className="grid gap-8 md:grid-cols-[220px_1fr]">
        <div className="mx-auto w-[200px] md:w-full">
          <PosterArt title={movie.title} gradient={movie.posterGradient} rating={movie.rating} large />
        </div>
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{movie.title}</h1>
          <p className="mt-1 text-neutral-400">{movie.tagline}</p>
          <p className="mt-3 text-sm text-neutral-300">
            {movie.rating} · {formatRuntime(movie.runtimeMinutes)} · {movie.genres.join(", ")}
          </p>
          <p className="mt-4 max-w-2xl text-neutral-300">{movie.synopsis}</p>
        </div>
      </section>

      <section className="mt-12" aria-labelledby="showtimes-heading">
        <h2 id="showtimes-heading" className="text-xl font-semibold">
          Showtimes
        </h2>
        {days.length === 0 ? (
          <p className="mt-4 text-neutral-400">There are no upcoming showtimes for this movie.</p>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Day">
              {days.map((day) => (
                <button
                  key={day.key}
                  type="button"
                  role="tab"
                  aria-selected={day.key === activeKey}
                  onClick={() => setChosenDay(day.key)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                    day.key === activeKey ? "bg-emerald-400 text-neutral-950" : "bg-white/5 text-neutral-200 hover:bg-white/10"
                  }`}
                >
                  {day.label}
                </button>
              ))}
            </div>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {active?.items.map((showtime) => (
                <li key={showtime.id}>
                  <Link
                    to={`/showtimes/${showtime.id}`}
                    className="block rounded-xl border border-white/10 bg-white/[0.04] p-4 transition-colors hover:border-emerald-300/40 hover:bg-white/[0.07]"
                  >
                    <div className="flex items-baseline justify-between">
                      <span className="tabular text-lg font-semibold">{formatTime(showtime.startsAt, showtime.timezone)}</span>
                      <span className="tabular text-xs text-neutral-400">from {formatCents(showtime.fromPriceCents, showtime.currency)}</span>
                    </div>
                    <p className="mb-3 mt-0.5 text-xs text-neutral-400">
                      {showtime.hallName} · {showtime.theatreName}
                    </p>
                    <Availability showtime={showtime} />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </PageShell>
  );
}
