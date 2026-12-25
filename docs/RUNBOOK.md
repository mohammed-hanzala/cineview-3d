# Runbook

For whoever runs CineView 3D. Written against the code as of M5. Anything marked **untested** could not be run in the environment it was written in (no Docker was available).

## 1. Pieces

| Piece | What it does | Port |
| --- | --- | --- |
| `apps/api` | Fastify API, Socket.IO live seat updates, hold sweeper (every 5 s). One process. | 4000 |
| `apps/web` | Static files from `vite build`. Served by nginx in `deploy/`. | 80 |
| PostgreSQL 15+ | The only state. Seat inventory, holds, bookings, users. | 5432 |

The API is a **single process** by design: live updates, rate limits and the sweeper are in memory. Do not run two API replicas without first adding the Socket.IO Redis adapter and a shared rate-limit store (see `docs/SECURITY.md`, gap 7).

## 2. Configuration (API environment variables)

| Variable | Production | Meaning |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables the guards below. |
| `DATABASE_URL` | required | `postgres://user:pass@host:5432/db`. |
| `JWT_SECRET` | required, 32+ chars | Signs sessions. Changing it logs everyone out. |
| `CORS_ORIGINS` | required | Comma-separated web origins, e.g. `https://tickets.example.com`. Also used to vet WebSocket origins. |
| `ALLOW_DEMO_PAYMENTS` | `true` only knowingly | The only payment provider books seats **without charging**. The API refuses to start in production without this. |
| `TRUST_PROXY` | `true` behind your proxy | Use `X-Forwarded-For` for client addresses (rate limits depend on it). Never `true` with no proxy. |
| `RATE_LIMIT` | default on | `off` only for load tests. |
| `METRICS_TOKEN` | optional, 16+ chars | Enables `GET /metrics` for `Authorization: Bearer <token>`. Unset means the route does not exist. |
| `LOG_LEVEL` | `info` | pino level. |
| `PORT`, `HOST` | `4000`, `0.0.0.0` | |
| `SWEEP_INTERVAL_MS` | `5000` | Hold sweeper period. |

Startup fails fast with a clear message if a required value is missing or too short.

## 3. First deploy

1. Provision Postgres and set the variables above.
2. Start the API. **Migrations run automatically at startup** (`apps/api/drizzle`). To run them without starting the server: `pnpm --filter @cineview/api db:migrate`.
3. Create the first administrator (never use the seed script in production; it wipes data and refuses to run there):

```powershell
$env:ADMIN_EMAIL = "you@example.com"; $env:ADMIN_PASSWORD = "<12+ characters>"; $env:ADMIN_NAME = "Your Name"
pnpm --filter @cineview/api admin:create
```

4. Sign in on the site, open **/admin**, add a movie, then a showtime.
5. Put TLS in front (load balancer or proxy). The nginx config in `deploy/` listens on plain HTTP and expects that.

### With the files in `deploy/` (untested)

```powershell
Copy-Item deploy/.env.example deploy/.env      # then fill it in
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up --build -d
```

Build the images once in CI or on a machine with Docker and fix anything that breaks before relying on them.

## 4. Health, readiness, metrics

- `GET /health`: process is up. Use for liveness. Not rate limited.
- `GET /ready`: runs `select 1` against the database; 503 if it fails. Use for readiness and as the load-balancer check. Not rate limited.
- `GET /metrics` (Prometheus text, needs the bearer token). Useful series:
  - `cineview_http_requests_total{method,route,status}` and `cineview_http_request_duration_seconds`
  - `cineview_socket_connections`, `cineview_socket_events_total{kind}` (watch `rejected` and `rate_limited`)
  - `cineview_seat_deltas_published_total`
  - `cineview_sweeper_runs_total{result}` (a rising `error` count means holds are not being released) and `cineview_holds_released_total`
  - `cineview_process_resident_memory_bytes` (about 130 MiB under the 300-client load test)

Suggested alerts: `/ready` failing for 1 minute; 5xx ratio above 2% for 5 minutes; sweeper errors rising; 429 responses far above normal (an attack, or `TRUST_PROXY` set wrongly, see section 6).

Logs are JSON on stdout. Every response has an `x-request-id`; quote it when investigating. Admin actions log with `"audit":true` and the acting user id. `authorization` and `cookie` headers are redacted.

## 5. Routine operations

**Add or change a showtime, block seats, cancel a show:** use `/admin`. Cancelling is refused if there are bookings (cancel those first). Showtimes in one hall must be 15 minutes apart (cleaning buffer).

**Back up:** `pg_dump` the database. Nothing else holds state. Take one before every deploy that includes a migration.

**Deploy a new version:** build the new API image or checkout, restart the process. Holds survive restarts (they live in Postgres); connected browsers reconnect and refetch on their own. Restarting drops live sockets for a few seconds, nothing more.

**Rotate `JWT_SECRET`:** change it and restart. All users must sign in again.

**Release a stuck hold by hand:** wait for the sweeper (5 s). A lapsed hold already counts as available to everyone, before the sweeper runs, so there is rarely anything to do.

## 6. Troubleshooting

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| API exits at start with "Refusing to start: the demo payment provider…" | Production without `ALLOW_DEMO_PAYMENTS` | Decide on purpose: set it, or implement a real `PaymentProvider`. |
| API exits with a message naming a variable | Missing or short secret | Fix the variable. |
| Everyone gets 429 at the same time | `TRUST_PROXY` is off behind a proxy, so all clients share the proxy address | Set `TRUST_PROXY=true` (only if the proxy is yours and overwrites `X-Forwarded-For`). |
| Users can forge their address / limits seem ignored | `TRUST_PROXY=true` with no proxy in front | Set it to `false`. |
| Browser shows "reconnecting" and seat colours stop updating | WebSocket blocked: proxy not forwarding `Upgrade`, or origin not in `CORS_ORIGINS` | Check nginx `/api/` block and `CORS_ORIGINS` matches the browser's exact origin. Polling every 30 s still works meanwhile. |
| Sockets disconnect with "abusive" | A client exceeded 120 messages in 10 s | Expected for a misbehaving client. Look at `cineview_socket_events_total{kind="rate_limited"}`. |
| `/ready` returns 503 | Database unreachable | Check Postgres and `DATABASE_URL`. The API recovers by itself when the database returns. |
| Seats stay held after their owner left | Sweeper failing | Check `cineview_sweeper_runs_total{result="error"}` and the logs ("hold sweep failed"). |
| Checkout says the hold expired but the user was quick | Clock skew is not a factor (the database clock decides). Check whether the user's hold really lapsed (5 minutes, extended to at least 90 s at checkout). |

## 7. Rollback

- **Code:** redeploy the previous image or checkout.
- **Database:** migrations are forward-only. A rollback of a release that included a migration means restoring the pre-deploy backup (losing writes since) or writing a corrective migration. Prefer additive migrations (new nullable columns, new tables) so the previous code keeps working against the new schema.

## 8. Before going live

1. A real `PaymentProvider` with webhook reconciliation, then remove `ALLOW_DEMO_PAYMENTS`.
2. Move the session token from `localStorage` to an httpOnly cookie (with CSRF protection).
3. Email verification and password reset.
4. Run the deploy files once with Docker; run `pnpm audit`.
5. Test on real phones (iOS Safari, Android Chrome) and fix tap-target sizes on the small seat map.
6. Re-run the load test (`pnpm --filter @cineview/api load`) against the real environment with `RATE_LIMIT=off` on a staging copy only.
