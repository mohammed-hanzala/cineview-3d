import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { AdminHallDto, AdminShowtimeDto, MovieDto } from "@cineview/shared";
import { ApiRequestError, api } from "../lib/api";
import { formatDay, formatTime } from "../lib/format";
import { useAsync } from "../lib/useAsync";
import { useTitle } from "../lib/useTitle";
import { useAuth } from "../state/useAuth";
import { PageShell, PosterArt, Spinner, StatusMessage } from "./chrome";

type Tab = "showtimes" | "movies" | "seats";
const TABS: { id: Tab; label: string }[] = [
  { id: "showtimes", label: "Showtimes" },
  { id: "movies", label: "Movies" },
  { id: "seats", label: "Block seats" },
];

const FIELD =
  "mt-1 h-10 w-full rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-white placeholder:text-neutral-500 focus:border-emerald-300/60";
const BUTTON = "inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold disabled:opacity-50";
const PRIMARY = `${BUTTON} bg-emerald-400 text-neutral-950 hover:bg-emerald-300`;
const SECONDARY = `${BUTTON} border border-white/10 bg-white/5 text-neutral-100 hover:bg-white/10`;

function messageOf(failure: unknown): string {
  return failure instanceof ApiRequestError ? failure.message : "Something went wrong. Please try again.";
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-xs font-medium text-neutral-300">
      {label}
      {children}
      {hint ? <span className="mt-1 block font-normal text-neutral-500">{hint}</span> : null}
    </label>
  );
}

function Feedback({ error, done }: { error: string | null; done: string | null }) {
  if (error) return <p role="alert" className="text-sm text-rose-300">{error}</p>;
  if (done) return <p role="status" className="text-sm text-emerald-300">{done}</p>;
  return null;
}

/* ---------------------------------------------------------------- showtimes */

function ShowtimesTab({ movies, halls }: { movies: MovieDto[]; halls: AdminHallDto[] }) {
  const list = useAsync((signal) => api.adminShowtimes(signal), []);
  const [movieId, setMovieId] = useState(movies[0]?.id ?? "");
  const [hallId, setHallId] = useState(halls[0]?.id ?? "");
  const [startsAt, setStartsAt] = useState("");
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const hall = halls.find((candidate) => candidate.id === hallId);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hallById = useMemo(() => new Map(halls.map((candidate) => [candidate.id, candidate])), [halls]);

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!hall) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const cents: Record<string, number> = {};
      for (const tier of hall.tierIds) {
        const dollars = Number(prices[tier]);
        if (!Number.isFinite(dollars) || dollars < 0) throw new ApiRequestError(0, "invalid", `Enter a price for ${tier}.`);
        cents[tier] = Math.round(dollars * 100);
      }
      await api.adminCreateShowtime({ movieId, hallId, startsAt: new Date(startsAt).toISOString(), prices: cents });
      setDone("Showtime created.");
      list.reload();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (showtime: AdminShowtimeDto): Promise<void> => {
    setError(null);
    setDone(null);
    try {
      await api.adminCancelShowtime(showtime.id);
      setDone(`Cancelled ${showtime.movieTitle}.`);
      setConfirming(null);
      list.reload();
    } catch (failure) {
      setError(messageOf(failure));
      setConfirming(null);
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section aria-labelledby="st-list">
        <h2 id="st-list" className="text-lg font-semibold">Upcoming showtimes</h2>
        <div className="mt-3 min-h-6"><Feedback error={error} done={done} /></div>
        {list.loading ? (
          <Spinner label="Loading showtimes…" />
        ) : list.error ? (
          <p role="alert" className="text-sm text-rose-300">{list.error}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Showtimes with seat counts</caption>
              <thead className="bg-white/5 text-xs uppercase tracking-wider text-neutral-400">
                <tr>
                  <th scope="col" className="px-3 py-2">Film</th>
                  <th scope="col" className="px-3 py-2">When</th>
                  <th scope="col" className="px-3 py-2">Hall</th>
                  <th scope="col" className="px-3 py-2 text-right">Sold</th>
                  <th scope="col" className="px-3 py-2 text-right">Held</th>
                  <th scope="col" className="px-3 py-2 text-right">Blocked</th>
                  <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {(list.data ?? []).map((showtime) => {
                  const zoneOf = hallById.get(showtime.hallId)?.timezone ?? "UTC";
                  const cancelled = showtime.status === "cancelled";
                  return (
                    <tr key={showtime.id} className={cancelled ? "text-neutral-500" : ""}>
                      <td className="px-3 py-2 font-medium">{showtime.movieTitle}{cancelled ? " (cancelled)" : ""}</td>
                      <td className="tabular px-3 py-2">{formatDay(showtime.startsAt, zoneOf)} · {formatTime(showtime.startsAt, zoneOf)}</td>
                      <td className="px-3 py-2">{showtime.hallName}</td>
                      <td className="tabular px-3 py-2 text-right">{showtime.seatsBooked}/{showtime.seatCount}</td>
                      <td className="tabular px-3 py-2 text-right">{showtime.seatsHeld}</td>
                      <td className="tabular px-3 py-2 text-right">{showtime.seatsBlocked}</td>
                      <td className="px-3 py-2 text-right">
                        {cancelled ? null : confirming === showtime.id ? (
                          <span className="inline-flex gap-2">
                            <button type="button" className="text-rose-300 underline underline-offset-2" onClick={() => void cancel(showtime)}>
                              Confirm cancel<span className="sr-only"> {showtime.movieTitle}</span>
                            </button>
                            <button type="button" className="text-neutral-400 underline underline-offset-2" onClick={() => setConfirming(null)}>Keep</button>
                          </span>
                        ) : (
                          <button type="button" className="text-neutral-300 underline underline-offset-2 hover:text-white" onClick={() => setConfirming(showtime.id)}>
                            Cancel<span className="sr-only"> {showtime.movieTitle} at {formatTime(showtime.startsAt, zoneOf)}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <form onSubmit={create} className="h-fit space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4" aria-labelledby="st-new">
        <h2 id="st-new" className="text-lg font-semibold">New showtime</h2>
        <Field label="Film">
          <select className={FIELD} value={movieId} onChange={(event) => setMovieId(event.target.value)} required>
            {movies.map((movie) => <option key={movie.id} value={movie.id}>{movie.title} ({movie.runtimeMinutes} min)</option>)}
          </select>
        </Field>
        <Field label="Hall">
          <select className={FIELD} value={hallId} onChange={(event) => setHallId(event.target.value)} required>
            {halls.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.theatreName} · {candidate.name} ({candidate.seatCount} seats)</option>)}
          </select>
        </Field>
        <Field label="Starts" hint={`Entered in your time zone (${zone}). The hall is in ${hall?.timezone ?? "its own zone"}. The hall is blocked for the film plus a 15 minute clean.`}>
          <input className={FIELD} type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} required />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-neutral-300">Ticket prices (USD)</legend>
          {(hall?.tierIds ?? []).map((tier) => (
            <Field key={tier} label={tier[0]!.toUpperCase() + tier.slice(1)}>
              <input
                className={FIELD}
                type="number"
                inputMode="decimal"
                min={0}
                max={1000}
                step="0.01"
                value={prices[tier] ?? ""}
                onChange={(event) => setPrices({ ...prices, [tier]: event.target.value })}
                required
              />
            </Field>
          ))}
        </fieldset>
        <button type="submit" disabled={busy || !hall} className={`${PRIMARY} w-full`}>{busy ? "Creating…" : "Create showtime"}</button>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------- movies */

const toHex = (value: string): string => (/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#444444");

function parseGradient(css: string): [string, string, string] {
  const colours = css.match(/#[0-9a-fA-F]{6}/g) ?? [];
  return [toHex(colours[0] ?? ""), toHex(colours[1] ?? colours[0] ?? ""), toHex(colours[colours.length - 1] ?? "")];
}

function MovieForm({ movie, onSaved }: { movie: MovieDto | null; onSaved: () => void }) {
  const [form, setForm] = useState({
    slug: movie?.slug ?? "",
    title: movie?.title ?? "",
    tagline: movie?.tagline ?? "",
    synopsis: movie?.synopsis ?? "",
    runtimeMinutes: String(movie?.runtimeMinutes ?? 110),
    rating: movie?.rating ?? "PG-13",
    genres: movie?.genres.join(", ") ?? "",
    trailerUrl: movie?.trailerUrl ?? "",
    releaseDate: movie?.releaseDate ?? new Date().toISOString().slice(0, 10),
  });
  const [colours, setColours] = useState(parseGradient(movie?.posterGradient ?? "#1b1464 #6a2bd9 #ff8bd1"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const gradient = `linear-gradient(160deg,${colours[0]} 0%,${colours[1]} 55%,${colours[2]} 100%)`;
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setDone(null);
    const fields = {
      title: form.title.trim(),
      tagline: form.tagline.trim(),
      synopsis: form.synopsis.trim(),
      runtimeMinutes: Number(form.runtimeMinutes),
      rating: form.rating.trim(),
      genres: form.genres.split(",").map((genre) => genre.trim()).filter(Boolean),
      posterGradient: gradient,
      trailerUrl: form.trailerUrl.trim() === "" ? null : form.trailerUrl.trim(),
      releaseDate: form.releaseDate,
    };
    try {
      if (movie) await api.adminUpdateMovie(movie.id, fields);
      else await api.adminCreateMovie({ slug: form.slug.trim(), ...fields });
      setDone(movie ? "Saved." : "Movie created.");
      onSaved();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-2" aria-label={movie ? `Edit ${movie.title}` : "New movie"}>
      {movie ? null : (
        <Field label="Slug" hint="Lowercase letters, digits and hyphens. Used in the web address and cannot be changed later.">
          <input className={FIELD} value={form.slug} onChange={set("slug")} required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={60} />
        </Field>
      )}
      <Field label="Title"><input className={FIELD} value={form.title} onChange={set("title")} required maxLength={120} /></Field>
      <Field label="Tagline"><input className={FIELD} value={form.tagline} onChange={set("tagline")} maxLength={160} /></Field>
      <Field label="Rating"><input className={FIELD} value={form.rating} onChange={set("rating")} required maxLength={8} /></Field>
      <Field label="Runtime (minutes)"><input className={FIELD} type="number" min={1} max={600} value={form.runtimeMinutes} onChange={set("runtimeMinutes")} required /></Field>
      <Field label="Release date"><input className={FIELD} type="date" value={form.releaseDate} onChange={set("releaseDate")} required /></Field>
      <Field label="Genres" hint="Comma separated, up to 6."><input className={FIELD} value={form.genres} onChange={set("genres")} /></Field>
      <div className="sm:col-span-2">
        <Field label="Synopsis"><textarea className={`${FIELD} h-24 py-2`} value={form.synopsis} onChange={set("synopsis")} required maxLength={2000} /></Field>
      </div>
      <Field label="Trailer" hint="A /trailers/name.mp4 file served by the site, or an https address. Leave empty for the default clip.">
        <input className={FIELD} value={form.trailerUrl} onChange={set("trailerUrl")} />
      </Field>
      <fieldset>
        <legend className="text-xs font-medium text-neutral-300">Poster colours</legend>
        <div className="mt-1 flex items-center gap-2">
          {colours.map((colour, index) => (
            <input
              key={index}
              type="color"
              aria-label={["Top-left", "Middle", "Bottom-right"][index] + " poster colour"}
              value={colour}
              onChange={(event) => setColours(colours.map((entry, at) => (at === index ? event.target.value : entry)) as [string, string, string])}
              className="h-10 w-12 cursor-pointer rounded-lg border border-white/10 bg-transparent"
            />
          ))}
          <div className="ml-2 w-16"><PosterArt title={form.title || "Title"} gradient={gradient} rating={form.rating || "NR"} /></div>
        </div>
      </fieldset>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={busy} className={PRIMARY}>{busy ? "Saving…" : movie ? "Save changes" : "Create movie"}</button>
        <Feedback error={error} done={done} />
      </div>
    </form>
  );
}

function MoviesTab({ movies, reload }: { movies: MovieDto[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Movies</h2>
        <button type="button" className={SECONDARY} onClick={() => setEditing(editing === "new" ? null : "new")}>{editing === "new" ? "Close" : "Add a movie"}</button>
      </div>
      {editing === "new" ? <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4"><MovieForm movie={null} onSaved={reload} /></div> : null}
      <ul className="divide-y divide-white/5 rounded-xl border border-white/10">
        {movies.map((movie) => (
          <li key={movie.id} className="p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-medium">{movie.title}</div>
                <div className="text-xs text-neutral-400">{movie.rating} · {movie.runtimeMinutes} min · {movie.slug}</div>
              </div>
              <button type="button" className={SECONDARY} aria-expanded={editing === movie.id} onClick={() => setEditing(editing === movie.id ? null : movie.id)}>
                {editing === movie.id ? "Close" : "Edit"}<span className="sr-only"> {movie.title}</span>
              </button>
            </div>
            {editing === movie.id ? <div className="mt-3"><MovieForm movie={movie} onSaved={reload} /></div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------- seats */

function SeatsTab() {
  const list = useAsync((signal) => api.adminShowtimes(signal), []);
  const [showtimeId, setShowtimeId] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const scheduled = (list.data ?? []).filter((showtime) => showtime.status === "scheduled");
  const chosen = showtimeId || scheduled[0]?.id || "";

  const load = async (id: string): Promise<void> => {
    try {
      setBlocked((await api.seatState(id)).blocked);
    } catch {
      setBlocked(null);
    }
  };

  const apply = async (block: boolean): Promise<void> => {
    const seatKeys = [...new Set(text.toUpperCase().split(/[\s,;]+/).filter(Boolean))];
    if (seatKeys.length === 0) {
      setError("Enter at least one seat, such as A1 A2 A3.");
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const { changed } = await api.adminBlockSeats(chosen, seatKeys, block);
      setDone(changed.length === 0 ? "Nothing to change: those seats were already in that state." : `${block ? "Blocked" : "Released"} ${changed.join(", ")}.`);
      void load(chosen);
      list.reload();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="seats-h" className="max-w-xl space-y-3">
      <h2 id="seats-h" className="text-lg font-semibold">Block seats</h2>
      <p className="text-sm text-neutral-400">Take unsold seats out of sale, for example for a broken seat or a private party. Seats that are held or sold cannot be blocked.</p>
      <Field label="Showtime">
        <select
          className={FIELD}
          value={chosen}
          onChange={(event) => {
            setShowtimeId(event.target.value);
            setBlocked(null);
          }}
        >
          {scheduled.map((showtime) => (
            <option key={showtime.id} value={showtime.id}>
              {showtime.movieTitle} · {new Date(showtime.startsAt).toLocaleString()} · {showtime.hallName}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Seats" hint="Row letter and number, separated by spaces or commas.">
        <input className={FIELD} value={text} onChange={(event) => setText(event.target.value)} placeholder="K1 K2 K3" autoComplete="off" />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !chosen} className={PRIMARY} onClick={() => void apply(true)}>Block seats</button>
        <button type="button" disabled={busy || !chosen} className={SECONDARY} onClick={() => void apply(false)}>Release seats</button>
        <button type="button" disabled={!chosen} className={SECONDARY} onClick={() => void load(chosen)}>Show blocked seats</button>
      </div>
      <Feedback error={error} done={done} />
      {blocked ? (
        <p className="text-sm text-neutral-300" role="status">
          Currently blocked: {blocked.length === 0 ? "none" : blocked.join(", ")}
        </p>
      ) : null}
    </section>
  );
}

/* --------------------------------------------------------------------- page */

export function AdminPage() {
  useTitle("Admin");
  const user = useAuth((state) => state.user);
  const token = useAuth((state) => state.token);
  const openDialog = useAuth((state) => state.openDialog);
  const [tab, setTab] = useState<Tab>("showtimes");
  const isAdmin = user?.role === "admin";
  const movies = useAsync((signal) => (isAdmin ? api.adminMovies(signal) : Promise.resolve([] as MovieDto[])), [isAdmin]);
  const halls = useAsync((signal) => (isAdmin ? api.adminHalls(signal) : Promise.resolve([] as AdminHallDto[])), [isAdmin]);

  if (!token) {
    return (
      <PageShell>
        <StatusMessage
          title="Sign in to continue"
          action={<button type="button" onClick={() => openDialog()} className={PRIMARY}>Sign in</button>}
        />
      </PageShell>
    );
  }
  if (!user) {
    return (
      <PageShell>
        <div className="flex justify-center py-24"><Spinner label="Checking your account…" /></div>
      </PageShell>
    );
  }
  if (!isAdmin) {
    return (
      <PageShell>
        <StatusMessage title="Administrators only" body="This area is not available to your account." />
      </PageShell>
    );
  }

  return (
    <PageShell trail="Admin">
      <h1 className="text-3xl font-bold tracking-tight">Admin</h1>
      <div role="tablist" aria-label="Admin sections" className="mt-5 flex gap-1 border-b border-white/10">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            id={`tab-${entry.id}`}
            aria-selected={tab === entry.id}
            aria-controls={`panel-${entry.id}`}
            tabIndex={tab === entry.id ? 0 : -1}
            onClick={() => setTab(entry.id)}
            onKeyDown={(event) => {
              const at = TABS.findIndex((candidate) => candidate.id === tab);
              const next = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : -1;
              if (next < 0) return;
              const target = TABS[(next + TABS.length) % TABS.length]!;
              setTab(target.id);
              document.getElementById(`tab-${target.id}`)?.focus();
            }}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === entry.id ? "border-emerald-300 text-white" : "border-transparent text-neutral-400 hover:text-neutral-200"}`}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-6">
        {(movies.loading && !movies.data) || (halls.loading && !halls.data) ? (
          <Spinner label="Loading…" />
        ) : movies.error || halls.error ? (
          <StatusMessage nested title="Could not load admin data" body={movies.error ?? halls.error ?? undefined} />
        ) : tab === "showtimes" ? (
          <ShowtimesTab movies={movies.data ?? []} halls={halls.data ?? []} />
        ) : tab === "movies" ? (
          <MoviesTab movies={movies.data ?? []} reload={movies.reload} />
        ) : (
          <SeatsTab />
        )}
      </div>
    </PageShell>
  );
}
