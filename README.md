# typo

Multiplayer typing races on Cloudflare. Play with friends through a private room link, or get matched with whoever is online. No account needed: a guest identity is created on first visit and keeps your records.

## Stack

- **Worker** (`worker/`): Hono API, served together with the React app as static assets.
- **`RaceRoom` Durable Object**: one per room. Holds the WebSockets (Hibernation API), runs the countdown and deadline with alarms, validates progress, and writes results.
- **`Matchmaker` Durable Object**: single instance that points quick-race players at the public room that is currently filling.
- **D1**: players, sessions, races, and results (`migrations/`).
- **React + Vite + Tailwind** (`src/`), with protocol types and scoring rules shared from `shared/`.

Configuration lives in `cloudflare.config.ts` and is driven by the Cloudflare CLI (`cf`).

## Develop

```sh
pnpm install
pnpm dev          # applies local D1 migrations, then starts Vite + the Worker
pnpm test         # unit and Durable Object tests, run inside the Workers runtime
pnpm typecheck
pnpm lint
```

To race yourself, open the room link in a second browser profile or a private window so it gets its own guest identity. A second tab in the same profile is the same player and takes over the connection.

## Deploy

Live at https://typo.reubenmark.workers.dev

```sh
pnpm exec cf auth login     # once per machine
pnpm run deploy             # builds, then uploads
```

The first deploy created the D1 database. For schema changes, apply the migration before deploying the code that needs it:

```sh
pnpm exec cf d1 list                              # find the typo database ID
pnpm exec cf d1 migrations apply <DATABASE_ID>
```

## How the game stays fair

The server owns the passage and the clock. Clients only report how many characters they have typed correctly; the room computes speed from its own timestamps and rejects progress faster than 300 WPM. Accuracy is reported by the client and is not verified.

## Abuse protection

Cloudflare absorbs network-level floods before they reach the Worker. What is left is someone using the app itself to burn through the daily quotas, so every path that costs something is bounded:

- **Room cap**: at most `MAX_ACTIVE_ROOMS` (3) rooms exist at once, private and public combined. The `Matchmaker` keeps the registry. When it is full it first checks that the busy rooms really are busy; after that, creating a room or starting a quick race returns 503 `rooms_full`.
- **No hoarding**: a player gets their existing private room back instead of a second one. Asking for a quick race twice does not take two seats. Rooms with nobody connected are reclaimed after a minute, or after 7 seconds for a quick race that has already started, and a lobby or results screen left untouched for 10 minutes is closed even if someone is still connected.
- **Per-IP rate limits** (`worker/limits.ts`): 120 API calls a minute, and 20 a minute for anything that creates a guest, a room, or a matchmaking seat.
- **Socket floods**: a connection sending more than 30 messages a second, or one oversized message, is dropped.
- **Leaderboard**: cached for 30 seconds so a burst of visitors costs one database query.

All of the numbers live in `shared/protocol.ts`, `cloudflare.config.ts`, and `worker/race-room.ts`.

Known gaps: requests refused by the rate limiter still count toward the free plan's 100,000 requests a day, because the limiter runs inside the Worker. Blocking at the edge needs a WAF rate limiting rule, which requires a custom domain. Guest creation has no bot check (Turnstile would be the next step). On the free plan the worst case is the app pausing until quotas reset at 00:00 UTC, not a bill.

## Free plan budget

Sized for Cloudflare's free plan. The tightest limit is Durable Object duration (13,000 GB-s per day): a room stays awake for the length of a race and hibernates in the lobby and after the finish. Typing progress is kept in memory and only structural changes are written to storage, so a race costs a handful of row writes.

## Not built yet

- Accounts. The schema is ready: a sign-in only needs to add a `sessions` row pointing at an existing `players` row, so guest records carry over.
- Bots or ghosts to race against when nobody else is online.
