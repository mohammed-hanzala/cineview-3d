import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { formatDay, formatRuntime, formatTime } from "../lib/format";
import { useAsync } from "../lib/useAsync";
import { useTitle } from "../lib/useTitle";
import { PageShell, PosterArt, Spinner, StatusMessage } from "./chrome";

export function CatalogPage() {
  const { data, error, loading, reload } = useAsync((signal) => api.movies(signal), []);
  useTitle("Now showing");

  return (
    <PageShell>
      <section className="mb-10 max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Pick the seat, not just the film.</h1>
        <p className="mt-3 text-neutral-400">
          Choose a movie, then walk the hall in 3D. Sit in any seat and see the screen exactly as you would from there.
        </p>
      </section>

      {loading ? (
        <div className="flex justify-center py-20">
          <Spinner label="Loading movies…" />
        </div>
      ) : error ? (
        <StatusMessage
          nested
          title="Could not load movies"
          body={error}
          action={
            <button type="button" onClick={reload} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300">
              Try again
            </button>
          }
        />
      ) : (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-6">
          {data?.map((movie) => (
            <li key={movie.id}>
              <Link to={`/movies/${movie.slug}`} className="group block">
                <div className="transition-transform duration-200 group-hover:-translate-y-1">
                  <PosterArt title={movie.title} gradient={movie.posterGradient} rating={movie.rating} />
                </div>
                <h2 className="mt-3 text-sm font-semibold leading-tight">{movie.title}</h2>
                <p className="mt-1 text-xs text-neutral-400">
                  {movie.genres.join(" · ")} · {formatRuntime(movie.runtimeMinutes)}
                </p>
                <p className="mt-1.5 text-xs text-emerald-300/90">
                  {movie.nextStartsAt
                    ? `Next: ${formatDay(movie.nextStartsAt, "UTC")}, ${formatTime(movie.nextStartsAt, "UTC")}`
                    : "No upcoming showtimes"}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
