# keydash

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

Not deployed yet. The steps below are the intended path; `cf deploy --prebuilt --dry-run` passes, but the real commands have not been run.

```sh
pnpm exec cf auth login
pnpm run deploy                               # builds, then uploads; creates the D1 database on first run
pnpm exec cf d1 list                          # find the new database's ID
pnpm exec cf d1 migrations apply <DATABASE_ID>
```

The API returns errors until the migrations have been applied. For later schema changes, apply the migration before deploying the code that needs it.

## How the game stays fair

The server owns the passage and the clock. Clients only report how many characters they have typed correctly; the room computes speed from its own timestamps and rejects progress faster than 300 WPM. Accuracy is reported by the client and is not verified.

## Free plan budget

Sized for Cloudflare's free plan. The tightest limit is Durable Object duration (13,000 GB-s per day): a room stays awake for the length of a race and hibernates in the lobby and after the finish. Typing progress is kept in memory and only structural changes are written to storage, so a race costs a handful of row writes.

## Not built yet

- Accounts. The schema is ready: a sign-in only needs to add a `sessions` row pointing at an existing `players` row, so guest records carry over.
- Edge caching for the leaderboard (it is only browser-cached for 30 seconds today).
- Bots or ghosts to race against when nobody else is online.
