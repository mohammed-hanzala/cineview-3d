# CineView 3D

**Pick the seat, not just the film.** An interactive 3D cinema hall where you choose any seat in real time and preview the screen from that exact seat, with a live trailer.

### [Live demo: web-neon-three-43.vercel.app](https://web-neon-three-43.vercel.app)

![CineView 3D demo: the hall overview, a flight to the best seat, looking around from the seat, switching seats and returning to the hall](docs/media/cineview-demo.webp)

<sub>An 18 s recording of the running app: hall overview, fly to the best seat, look around, move between seats, back to the hall.</sub>

You can browse and walk the hall without an account; create a free account to hold seats and run the checkout. Payments are a **demo provider that charges nothing**. If the API has been idle, the first load can be slow while it wakes up.

**Built with** React 19, React Three Fiber / three.js, Fastify, Socket.IO, PostgreSQL (Drizzle) and TypeScript in a pnpm + Turborepo monorepo. Deployed as web on Vercel, API on Render, database on Supabase.

Milestones: **M1** 3D hall and seat POV · **M2** Postgres, catalogue API and live seat states · **M3** real-time holds and checkout · **M4** experience tools (finder, compare, seat audio, lighting) · **M5** hardening, mobile and launch prep. All built; see *Status and limits* below for what is and is not verified.

Docs: [runbook](docs/RUNBOOK.md) · [security review](docs/SECURITY.md).

## How simultaneous bookings are handled

When many people go for the same seat at once, the **database is the referee**: the API holds no seat state in memory and decides nothing from a stale read. Seven layers, from first click to last line of defence:

1. **Hold first, book later.** Clicking a seat only shows its view. Pressing *Hold seats & checkout* takes an all-or-nothing hold (up to 8 seats, 5 minutes) that is set to exactly the requested set.
2. **Row locks in a fixed order.** Each hold request runs in one transaction that locks the seat rows with `SELECT ... FOR UPDATE ORDER BY seat_id`. Competing requests queue instead of racing, and because everyone locks in the same order, overlapping multi-seat requests cannot deadlock. The loser reads the winner's committed state and gets `409 seats_unavailable` listing the seats that were just taken.
3. **One clock.** Every expiry decision uses the database clock, never the API host's or the browser's. A lapsed hold counts as available at once; a 5 s sweeper tidies up and tells the holder.
4. **Atomic checkout.** Locking the hold, charging, writing the booking and marking the seats booked happen in a single transaction. A decline or error rolls everything back and leaves the hold intact.
5. **The schema says no, too.** A partial unique index on `booking_seats (showtime_id, seat_id) WHERE released_at IS NULL` makes a double booking impossible even if the code above had a bug, and check constraints require every held seat to have an expiry and every booked seat a booking.
6. **Safe retries.** A checkout with an `Idempotency-Key` returns the same booking however many times it is sent. A per-key advisory lock (`pg_advisory_xact_lock`) makes even a retry that overlaps its original wait for it, so the card is charged once.
7. **Everyone sees it live.** Every change is pushed over Socket.IO to the showtime's room. The client joins the room first and then fetches the full snapshot, repeating both after a reconnect, so no update falls in the gap. A 30 s poll is the fallback.

**Evidence.** The API tests run against a real throwaway PostgreSQL, not mocks, including *exactly one of many simultaneous requests wins a seat*, *overlapping multi-seat requests resolve without deadlock or partial holds* ([holds.test.ts](apps/api/tests/holds.test.ts)) and *overlapping retries of one key are answered with the original booking and charged once* ([idempotency.test.ts](apps/api/tests/idempotency.test.ts)). The load test (`pnpm --filter @cineview/api load`) ran a 300-way race for one seat: one winner, no double bookings, and 300 of 300 connected clients received the live update.

**Limits.** The API is a single node with Socket.IO rooms in memory. The database guarantees above hold with more nodes, but live updates would only reach clients on the same node until a shared adapter (for example Redis) is added.

## Layout

| Path | What it is |
|---|---|
| `packages/layout-engine` | Pure TypeScript: `LayoutSpec`, concentric-arc rows, radial aisles, C-value rake solver, screen math, viewing-angle scorer, best-value ranking, layout fingerprint. Unit tested. |
| `packages/shared` | Shared constants and API DTO types. |
| `apps/api` | Fastify + Drizzle + PostgreSQL: catalogue, showtimes, seat state, auth. |
| `apps/web` | Vite + React + R3F client: catalogue pages, the procedural 3D hall, the 2D seat map, checkout and the admin page. |
| `deploy` | Dockerfiles, nginx config and a compose file (**untested**, see the runbook). |
| `docs` | Runbook and security review. |

## Run it

```powershell
pnpm install
pnpm db:dev      # terminal 1: a real PostgreSQL from npm binaries on port 54329 (no Docker needed)
pnpm db:seed     # terminal 2, once: migrate and load demo movies, showtimes and bookings
pnpm api         # terminal 2: API on http://localhost:4000
pnpm dev         # terminal 3: web on http://localhost:5173 (proxies /api to the API)
```

Demo logins (seeded, development only): `demo@cineview.test` / `demo-password-123` (customer) and `admin@cineview.test` / `admin-password-123` (administrator, opens `/admin`). The seeded crowd of bookings and holds belongs to a separate account, so the customer login starts with no bookings. The seed script wipes data and refuses to run with `NODE_ENV=production`.

To use your own Postgres instead, set `DATABASE_URL` (see `apps/api/.env.example`) and skip `pnpm db:dev`.

```powershell
pnpm test        # layout-engine unit tests + API tests against a throwaway Postgres
pnpm typecheck
pnpm build
```

## How the pieces fit

- The hall geometry is generated from `LayoutSpec` by the layout engine, in the browser and in the API seed. Every persisted layout stores a **fingerprint** of its seat ids; the client refuses to open a showtime whose fingerprint differs from its own, so seat ids can never drift.
- Per showtime the API owns what changes: tier prices (`showtime_prices`) and seat state (`showtime_seats`). `GET /showtimes/:id/seats` returns only the non-available seat keys. A hold past its deadline counts as available immediately, before any sweeper runs.
- Double booking is prevented by the database itself: a partial unique index on `booking_seats (showtime_id, seat_id) WHERE released_at IS NULL`.
- Seat changes are pushed over **Socket.IO** (single node, in memory). The client joins the showtime room first, then fetches the full snapshot, and repeats both after every reconnect, so nothing is lost in between. Polling every 30 s and a refresh when the tab regains focus remain as a fallback.
- **Holds:** seats are held when the guest presses *Hold seats & checkout*, not when they click a seat. `PUT /showtimes/:id/holds` sets the guest's hold to exactly the requested set (max 8), all or nothing, for 5 minutes. Re-sending the same set keeps the deadline. Rows are locked in a fixed order (`FOR UPDATE ... ORDER BY seat_id`), so overlapping requests queue rather than deadlock. All expiry decisions use the database clock; a lapsed hold is available at once and a 5 s sweeper tidies it and notifies the holder.
- **Checkout** extends a hold to at least 90 s (never shortens it), then charges the **demo payment provider** and books the seats in one transaction. A decline rolls back and leaves the hold intact. `Idempotency-Key` makes retries and double submits return the same booking. Sales close 15 minutes before the show; cancellation is allowed up to 60 minutes before.
- **Demo payments only.** No card data is collected or sent anywhere, and nothing is charged. A real provider would implement the `PaymentProvider` interface in `apps/api/src/services/payments.ts`.
- The session token (a 7-day JWT) is kept in `localStorage`. That is simple but readable by any script on the page; a production build should move it to an httpOnly cookie.

## API

| Method | Path | |
|---|---|---|
| GET | `/health`, `/ready` | liveness; readiness (checks the database, 503 if down) |
| GET | `/metrics` | Prometheus text, only when `METRICS_TOKEN` is set, with `Authorization: Bearer` |
| GET | `/movies` | movies with next showtime |
| GET | `/movies/:slug` | movie with upcoming showtimes, prices and availability |
| GET | `/showtimes/:id` | showtime, hall, tier prices, layout fingerprint |
| GET | `/showtimes/:id/seats` | non-available seat keys and counts |
| GET | `/showtimes/:id/layout` | the pinned layout spec |
| POST | `/auth/register`, `/auth/login` | returns a JWT |
| GET | `/auth/me` | current user (Bearer token) |
| GET / PUT / DELETE | `/showtimes/:id/holds/mine`, `/showtimes/:id/holds` | read, set or release your hold |
| POST | `/showtimes/:id/holds/checkout` | extend the hold for payment |
| POST | `/showtimes/:id/bookings` | pay with the hold, body `{paymentMethod}`, optional `Idempotency-Key` header |
| GET | `/bookings?limit&offset` | your bookings, newest first (max 100 per page) |
| GET | `/bookings/:id` | one of your bookings |
| POST | `/bookings/:id/cancel` | cancel and release the seats |

Socket.IO (path `/socket.io`, optional JWT in `auth.token`): emit `showtime:join` with a showtime id (acknowledged), receive `seats:delta`; signed-in holders also receive `hold:expired`.

Admin routes (administrator role, re-checked against the database on every call, audit-logged): `GET/POST /admin/movies`, `PATCH /admin/movies/:id`, `GET /admin/halls`, `GET/POST /admin/showtimes`, `POST /admin/showtimes/:id/cancel`, `POST /admin/showtimes/:id/seats/block`.

Every response carries an `x-request-id`. Rate limits (per account when signed in, else per address): 300/min overall, login 10 per 5 min, register 10/hour, hold changes 60/min, checkout 20/min, admin 120/min. Over the limit returns 429 with `retryAfterSeconds`.

## Hardening, mobile and accessibility (M5)

- **Adaptive quality.** `Quality: Auto` measures frame time and steps the resolution and glow down (or back up) through a ladder; Low, Medium and High pin a tier. The choice is remembered. If the GPU context is lost twice within a minute the setting drops to Low and stays there until you change it.
- **Context loss.** A lost WebGL context shows a notice and rebuilds the scene when the browser restores it; there is a button to switch to the 2D map instead.
- **Controls dock.** In the 3D overview the controls are one slim row at the bottom: Best seat, Best value, Find seats and a **View** button. View opens a menu with the trailer, lights, heatmap, glow, quality and the 2D map switch; Find seats opens as a floating panel. Esc closes either and returns focus to its button, and clicking or dragging the hall closes them without blocking the drag. All dock buttons are 44 px tall.
- **Overview framing.** The camera picks the distance at which every seat is on screen for the current window shape, and keeps the picture above the dock (measured, so it follows the dock's height). Once you zoom or orbit, the distance is yours and is no longer re-fitted. On a portrait phone the whole hall fits the width, so seats are small there: pinch to zoom, or use Best seat, Find seats or the 2D map for precise picks.
- **Seat view card.** Score, price and the three view metrics sit above the trailer play/mute, Seat audio, View and Compare buttons, with Back to hall and Select as the main row. A chevron folds the card down to its header and those two buttons; the choice is remembered and phones start folded. The other toggles are in the same View menu as in the overview.
- **2D seat map and keyboard path.** The whole booking flow works without WebGL: an SVG plan with arrow-key movement along neighbouring seats, Enter or Space to select, a heatmap, and non-colour cues for held and booked seats. It is the default when WebGL is unavailable, and is two columns from tablet width up.
- **Accessibility.** Skip links, landmarks, one `h1` per page, focus trapping and return in dialogs, visible focus, reduced-motion support, and a text-contrast fix. Axe (WCAG 2.0 to 2.2 AA and best practices) reports no violations on the catalogue, movie, bookings, admin and hall pages (3D and 2D, with the details panel and heatmap); Lighthouse scored accessibility 100.
- **Admin page** (`/admin`): create and edit movies, schedule and cancel showtimes (with a hall cleaning buffer), block and release seats by typing their codes.
- **Load test.** `pnpm --filter @cineview/api load` runs a seat race, overlapping requests, idempotent checkouts and a socket fan-out against a running API (start it with `RATE_LIMIT=off`; use a throwaway database).

## Trailers

Drop `apps/web/public/trailer.mp4` to replace the animated demo everywhere, or give one movie its own file with `pnpm trailer ./clip.mov <movie-slug>` (needs ffmpeg), then `pnpm db:seed`. See `apps/web/public/trailers/README.md`. Use only footage you have the rights to play.

## Controls

Click a seat (or use Best seat, Best value or Find seats in the dock) to fly to its eye-level view. Drag to look (yaw ±55°, pitch −25°/+30°), scroll or pinch to zoom, arrow keys glide to neighbouring seats, `Esc` returns to the hall, `H` toggles the heatmap, `L` toggles Lights On / Movie Mode, `Enter` selects the seat.

### Experience tools

- **Lights On / Movie Mode** dims the house lights smoothly; the screen's average colour (left, centre, right) is sampled a few times a second and bounced onto the walls and seats.
- **Find seats** (hall view): pick a party size and an optional price ceiling, and it returns the best runs of neighbouring seats (same row, same aisle-separated block, all free), with the mean score and total price. Rows are offered once each so the options differ.
- **Viewing style slider** moves every score between *Comfortable* (a safer distance, less neck tilt) and *Immersive* (a bigger image). It drives the heatmap, Best seat, Best value, the seat panel and the finder together.
- **Compare**: pin a seat, then move to another (arrow keys or the hall) for a side-by-side table; the better figure on each line is highlighted.
- **Seat audio** (seat view): treats the left and right channels as speakers at the screen edges and gives each its own level, delay and stereo position for the seat, with a gentle top-end roll-off for distant seats. **Sound check** plays left, right and centre bursts through the same path, so it works even when the trailer has no soundtrack. The model is geometric (inverse distance, path delay, pan from angle); it does not simulate room reverb.
- **Glow** adds bloom to the screen and light strips (three.js `UnrealBloomPass`). In Auto it follows the quality tier: off on phones, small screens, low core counts and reduced-motion, and dropped first when frame rate falls. You can force it on or off. Seats also get soft contact shadows drawn as one instanced mesh.

## Status and limits

Verified: layout-engine, API (87 tests plus an idempotency regression test) and quality-governor unit tests; a 300-client load run (one winner in a 300-way seat race, no double bookings, 300 of 300 sockets received the live update, server memory about 131 MiB); the production build under the CSP in a desktop browser; keyboard, 2D map, admin and dialog flows in a browser; axe on the main pages; Lighthouse on the catalogue page.

Not verified: real phones (only a phone-sized desktop window); frame rate on a capable GPU (the development machine is an integrated Radeon 520 and reached about 15 to 18 fps in the in-app browser, so 60 fps was never measured); seat audio by ear; the Docker images; 1,000-client load; any real payment provider (none exists: checkout is a demo that charges nothing); an external security test. Known gaps are listed in [docs/SECURITY.md](docs/SECURITY.md).
