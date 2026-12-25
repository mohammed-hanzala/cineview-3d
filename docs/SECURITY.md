# Security review

Scope: the CineView 3D API (`apps/api`), the web client (`apps/web`) and the deploy files (`deploy/`) as of milestone M5.
This is a review by the people who wrote the code, not an independent audit or a penetration test. Section 4 lists what was
tested and what was only read.

## 1. What is protected, and from whom

| Asset | Threat | Main controls |
| --- | --- | --- |
| Seat inventory (no double sales) | Two buyers racing; a script hoarding seats | Row locks in one transaction per hold/checkout, database clock for expiry, partial unique index on active booking seats, per-account rate limits |
| Accounts | Password guessing, enumeration, token theft | scrypt hashes, login limited per IP + email, constant-work login for unknown emails, HS256-only JWTs, 7 day expiry |
| Admin functions | A customer reaching admin routes, a stale token after demotion | Role re-read from the database on every admin request, zod validation, audit log lines |
| Payments | Seats booked without paying | The only provider is a demo that takes no money. The API refuses to start in production unless `ALLOW_DEMO_PAYMENTS=true` |
| Availability | Request floods, socket floods, oversized bodies | Global and per-route limits, 32 KB body cap, per-socket event budget and room cap, 4 KB socket message cap |

## 2. Controls in place (verified by an automated test unless marked)

- **Rate limits** (`apps/api/src/security.ts`): 300/min global, login 10 per 5 min per IP+email, register 10/hour, mutations 60/min, checkout 20/min, admin 120/min. Signed-in callers are keyed by account, others by address. `/health` and `/ready` are exempt. Tested in `tests/security.test.ts`.
- **Headers**: helmet on the API (nosniff, frame denial, no `x-powered-by`, and so on). The web server adds a Content-Security-Policy, frame denial and a permissions policy (`deploy/nginx.conf`, *not run through nginx here*: the same CSP string was served by a stand-in server and the production build, 3D view, trailer and live socket worked with no violations).
- **JWT**: signing and verification are pinned to HS256. A token signed with HS512 using the right secret, and an unsigned `alg: none` token, are both rejected (tested, and the test was shown to fail when the pin is removed).
- **Passwords**: scrypt with a per-password salt. Login for an unknown email runs the same scrypt work against a decoy hash, so response time does not reveal whether an account exists. Tested for identical responses; *timing was not measured*.
- **Input validation**: every body, query and path parameter goes through zod. Admin movie fields rendered as CSS or media URLs are whitelisted: the poster must be a plain `linear-gradient` of hex colours and the trailer a `/trailers/*.mp4` path or an https URL (tested with injection attempts).
- **Holds and checkout**: all-or-nothing, locked in a fixed order (no deadlocks), idempotent by `Idempotency-Key`. Overlapping retries with the same key return the original booking and charge once (regression test added after the load test found this was broken).
- **Admin**: role checked against the database per request (tested: a demoted admin's still-valid token gets 403 at once). Hall scheduling takes an advisory lock so two admins cannot double-book a hall (tested with 6 concurrent requests).
- **WebSockets**: origin check (browsers on other sites cannot open a socket; clients with no Origin header are allowed because they carry no ambient credentials), 4 KB message cap, at most 4 showtime rooms per socket, 30 messages per 10 s with disconnect at 120. Tested.
- **Config guardrails** (`config.ts`): production refuses to start without a 32+ character `JWT_SECRET`, `DATABASE_URL` and `CORS_ORIGINS`; `METRICS_TOKEN` must be 16+ characters; `/metrics` does not exist without a token. The seed script refuses `NODE_ENV=production` because it truncates every table.
- **Logs**: `authorization` and `cookie` headers are redacted. Every response carries an `x-request-id` (a caller's own id is accepted only if it matches `[A-Za-z0-9_-]{8,64}`).

## 3. Known gaps and accepted risks

1. **The JWT is kept in `localStorage`.** Any script injection (XSS) on the site can read it. The CSP and React's escaping reduce that risk but do not remove it. Moving to an `HttpOnly; Secure; SameSite=Lax` cookie plus CSRF protection is the right next step, and is a change to both API and client.
2. **No token revocation.** A stolen token works until it expires (7 days) unless the account is deleted. Admin power is the exception because the role is re-read each time. A short-lived access token with a refresh token, or a `tokenVersion` column checked on each request, would close this.
3. **Registration reveals whether an email exists** (it answers 409). Login does not. Hiding it needs an email-verification flow.
4. **There is no email verification or password reset.**
5. **An invalid or expired token bypasses the per-account limit**, because the limiter runs after authentication and falls back to the address. The global per-IP limit still applies, and the token check itself is cheap.
6. **Demo payments.** The only payment provider books seats without taking money. Nothing may go live with real sales until a real provider is implemented behind `PaymentProvider` and reconciled by webhook. Production refuses to start otherwise.
7. **Rate limits are in memory, per API process.** Running more than one API instance multiplies the effective limits; shared limits need Redis. Live seat updates have the same single-process limit: sockets in one process do not hear changes made through another (use the Socket.IO Redis adapter when scaling out).
8. **`TRUST_PROXY`** must be true only behind a proxy you control. With it off behind a proxy, every client shares the proxy's address and the limits trip together. With it on and no proxy, anyone can forge their address.
9. **The admin UI blocks seats by typing seat codes.** It is correct and tested but not a visual tool.
10. **Dependencies were not scanned.** Run `pnpm audit` in CI. Docker images were never built here.
11. **Dev-only seeded credentials** (`demo@cineview.test`, `admin@cineview.test`) exist only after `pnpm db:seed`, which refuses to run in production. Create the real administrator with `pnpm --filter @cineview/api admin:create`.

## 4. What was and was not tested

Tested here: the automated suites (rate limits, tokens, origin and room limits, admin access and validation, concurrency); a 300-client race against a live API; a production-build run under the CSP in a real browser.
**Not** done: an external penetration test, fuzzing, a dependency audit, TLS configuration (that lives in whatever terminates HTTPS in front of nginx), real-device browser testing, and any run of the Docker images.
