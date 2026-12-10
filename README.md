# view-prs

## Overview

Utilities for checking open and recently merged pull requests in a GitHub repository.

## Screenshots

All screenshots use generated demo data (a made-up `acme/web` repo).

**Pull requests**: the PR table in sections (smart groups first, then by status), with the selected PR in the detail pane.

![The Pull requests view: smart groups of PRs in a table, with the selected PR in the detail pane](docs/screenshots/pull-requests.png)

**Review stats**: how each reviewer reviews other people's PRs, for the chosen dates.

![The Review stats view: controls, summary cards and the reviewer table](docs/screenshots/review-stats.png)

**Authors**: one author at a time, or several compared side by side. Shown here in the dark theme (Settings › Appearance).

![The Authors view in the dark theme](docs/screenshots/dark.png)

More screenshots sit beside the features they show, further down: [the filter bar](#interactive-web-ui), [the detail pane's Conversations tab](#interactive-web-ui), [tracked branches](#interactive-web-ui), and Review stats' and Authors' tables and charts (under [Local PR state file](#local-pr-state-file)).

## Quick Start

> **Windows:** this project needs a real `bash` (for `check-open-pr-updates.sh` and friends). Install [Git for Windows](https://git-scm.com/download/win) and run every command below from its **Git Bash** terminal (or WSL) - plain `cmd.exe`/PowerShell won't have `bash` on `PATH`. `npm install`/`npm run setup` will also tell you this if `bash` is missing.

```bash
npm run setup   # npm install, then checks deps (jq is auto-provided; bash/gh you provide) and prints next steps
```

Then, to point this at your own repo:

```bash
export VIEW_PRS_REPO='owner/repo'   # or pass --repo owner/repo directly to the CLI script
```

(PowerShell: `$env:VIEW_PRS_REPO = 'owner/repo'`. cmd.exe: `set VIEW_PRS_REPO=owner/repo`. Either way, run the actual commands from Git Bash/WSL as noted above - only the env var needs to be set in your native shell if you're setting it outside Git Bash.)

Authenticate the GitHub CLI once, if you haven't already (`gh auth login`), then start the server:

```bash
npm start
```

- UI (with React HMR): `http://localhost:3456`
- Backend only, no HMR: `http://localhost:9000/view-prs/index.html` (via `npm run start:server-only`)
- Dependency health, once running: `curl -s http://localhost:9000/health/deps`

See `## Requirements` below for what `npm run setup`/`npm run deps:check` actually verify, and the full CLI/script reference further down for every other option.

## Project Layout

Canonical runtime and scripts now live under `src/`:

- Server runtime: `src/server/`
  - Routes: `src/server/routes/`
  - Shared helpers: `src/server/helpers/`
  - State storage internals: `src/server/storage/`
  - Tests: `src/server/integration-tests/`
- UI: `src/ui/` (`index.html`, and `react-app.tsx`, which mounts the app)
  - Components: `src/ui/components/` (the page layout and header in `components/shell/`)
  - Contexts, Providers and hooks: `src/ui/state/`
  - UI helpers: `src/ui/helpers/`
  - Stylesheets: `src/ui/styles/` (one per area, linked from `index.html`; `tokens.css` holds the design tokens)
- UI tests: `src/ui/integration-tests/`
- CLI/update scripts: `src/script/`
  - Script tests: `src/script/integration-tests/`
- Backfill tools: `src/backfill/`
- Schema and validation: `src/schema/`
- End-to-end (real browser) tests: `e2e/`

Compatibility note: migration shims were removed in Phase 3. Use canonical `src/` paths and npm scripts only.

## Architecture Snapshot

- Planning and phased modernization checklist: `AI_MODERNIZATION_PLAN.md`
- Vanilla-to-React UI migration (complete): `docs/history/REACT_MIGRATION_PLAN.md`
- UI redesign (the current layout): `UI_REDESIGN_PLAN.md`
- Window-bridge elimination, the migration's last step (complete): `docs/history/WINDOW_BRIDGE_ELIMINATION_PLAN.md`
- Server-side helper extraction/integration status: `PHASE_8_STATUS.md`

High-level layering intent:

- UI composition/wiring: `src/ui/react-app.tsx` (the Providers) and `src/ui/components/shell/AppShell.tsx` (the page it renders)
- UI components: `src/ui/components/`
- UI pure helpers: `src/ui/helpers/`
- Server routes/orchestration: `src/server/app.js` and `src/server/routes/`
- Server reusable logic: `src/server/helpers/`
- Server state/file I/O boundaries: `src/server/storage/`

## Architecture Guardrails

Target module layout by layer:

- UI composition/orchestration: `src/ui/react-app.tsx` and `src/ui/components/shell/AppShell.tsx` (Providers in `src/ui/components/` and `src/ui/state/`)
- UI components (render/event wiring): `src/ui/components/`
- UI pure helpers (formatters/transformers): `src/ui/helpers/`
- UI test fixtures/factories: `src/ui/test-fixtures/`
- Server route wiring/orchestration: `src/server/app.js`, `src/server/routes/`
- Server reusable business logic: `src/server/helpers/` (and future `src/server/services/`)
- Server state and file access: `src/server/storage/`

Dependency direction rules:

- UI layer (`src/ui/**`) must not import server runtime code (`src/server/**`) or script/backfill/dependency internals.
- Server runtime (`src/server/**`) must not import UI runtime code (`src/ui/**`).
- Server storage (`src/server/storage/**`) should not import route modules (`src/server/routes/**`).
- Shared domain/helper logic should flow inward to helpers/services, not upward to route or page orchestration files.

These boundaries are enforced by ESLint restricted import rules in `eslint.config.mjs`.

Contribution guidance:

- New UI behavior should default to component + helper extraction, not direct growth of `src/ui/react-app.tsx` or `AppShell.tsx`.
- New server behavior should keep routes thin and place reusable logic in helper/service modules.
- New unit tests should be co-located with source files (`src/ui/components/*.test.js`, `src/ui/helpers/*.test.js`).
- Integration/wiring tests should remain in `src/ui/integration-tests/` and server integration test folders.
- Reusable test data builders should be added under `src/ui/test-fixtures/` and validated with fixture contract tests.

## Test Ownership

`view-prs` tests are colocated inside this folder and cover `view-prs`-owned behavior only (for example scheduler/cooldown and `view-prs` routes).

Run from this folder:

```bash
npm run test:app
npm run test:ui
npm run test:script
npm run test:schema
npm run test:deps
npm run test:backfill
npm run test:all
npm run test:coverage
npm run typecheck
npm run check:all
```

Script guide:

- `npm run test:app`: server route/integration/scheduler suites (`src/server/integration-tests/`)
- `npm run test:ui`: UI suites (every test under `src/ui/`: `.test.js`, `.test.jsx`, `.test.ts`)
- `npm run test:script`: shell script Jest harness (`src/script/integration-tests/*.test.js`)
- `npm run test:schema`: schema-focused Jest suites (`src/schema/integration-tests/`)
- `npm run test:deps`: dependency guard/unit suites (`src/dependencies/integration-tests/`)
- `npm run test:backfill`: backfill-focused suites (`src/backfill/integration-tests/`)
- `npm run test:all`: guard + full Jest run (no coverage output)
- `npm run test:coverage` / `npm run test:ci`: guard + full Jest run with coverage output (`coverage/lcov-report`)
- `npm run typecheck`: TypeScript type check, no output files (`tsconfig.json` for UI source, `tsconfig.test.json` for tests; also run by CI)
- `npm run check:all`: dependency check + lint + `typecheck` + persisted-schema validation + `test:coverage` (updates `coverage/lcov-report` automatically)
- `npm run test:e2e`: real-browser Playwright suite (`e2e/*.spec.js`) against a live server; not run as part of `test:all`/`check:all`
- `npm run stability:heap-check`: standalone long-session heap-growth diagnostic (`e2e/stability/long-session-heap-check.js`), run on demand, not part of any `test:*`/`check:*` script

UI test placement conventions:

- Unit tests for UI components and UI helpers should be co-located next to the source file:
  - `src/ui/components/*.test.js`
  - `src/ui/helpers/*.test.js`
- Shared fixture/factory modules should live under `src/ui/test-fixtures/` and expose reusable builders.
- Integration/wiring tests should remain centralized under `src/ui/integration-tests/`:
  - `index.html.test.js`
  - `index.page.memory-leak-prevention.test.jsx` (the three `index.page.*` names predate `index.page.js`'s deletion; they now test React/helper code)
  - `index.page.notifications.test.js`
  - `index.page.trends.test.js`
- `npm run test:ui` runs every test under `src/ui/` (`jest src/ui`).
- Real-browser regressions that jsdom can't see (asset 404s, event-delegation races between vanilla and React, charset handling) belong in `e2e/smoke.spec.js` instead.

Recommended default before opening a PR: `npm run check:all`. Run `npm run test:e2e` too if you touched UI rendering/event wiring — it isn't part of `check:all`.

Test decision flow:

- Fast local iteration: run the smallest relevant `npm run test:*` subset.
- Before PR/merge: run `npm run check:all` (and `npm run test:e2e` for UI changes).

Run from repository root:

```bash
npm run test:view-prs
```

## React Development Scripts

The following scripts support the React migration and development workflow:

```bash
npm start                    # Start both Node.js backend (9000) + Vite dev server (3456)
npm run dev                  # Alias for npm start
npm run start:server-only    # Start Node.js backend only (no Vite)
npm run dev:server           # Alias for start:server-only
npm run dev:ui               # Start Vite dev server only (requires backend running)
npm run build:ui             # Build production React bundle to dist/ui/
npm run preview              # Preview production build locally
npm run verify:react-setup   # Verify React development environment setup
```

Script guide:

- **`npm start`** (recommended): Starts both servers for full React development with Hot Module Replacement (HMR)
  - Node.js backend on `http://localhost:9000` (API server)
  - Vite dev server on `http://localhost:3456` (frontend with HMR)
  - Access UI at: `http://localhost:3456`
  - Use this for React/UI development work
  - The dev server passes the page's `/view-prs` requests to the backend with its own small forwarder (`src/dev/view-prs-api-forwarder.js`), not Vite's `server.proxy`, which sometimes stopped large responses short and left the page waiting for ever (stuck on "Loading…", or no longer updating). The page also gives up on any data request that hasn't fully arrived in 60 seconds, and tries again with its next poll.

- **`npm run start:server-only`**: Backend-only mode for API development
  - Starts only Node.js server on `http://localhost:9000`
  - Serves static files but no HMR
  - Use when working on backend logic without UI changes

- **`npm run dev:ui`**: Frontend-only Vite server
  - Requires backend to be running separately
  - Proxies `/view-prs/*` API calls to backend on port 9000
  - Use for frontend-focused work with backend already running

The backend answers only on this computer (`127.0.0.1`). It has no sign-in, and anyone who can reach it can read your notes and data, start runs, and apply labels on GitHub as your `gh` account. `VIEW_PRS_HOST=0.0.0.0` opens it to your network; `VIEW_PRS_PORT` changes the port. Pages on other websites can't use it through your browser either: a request must be addressed to this computer (`localhost`, `127.0.0.1` or `[::1]`, so a site can't point its own name at it), a change must come from a page on this computer or the server's own address, and only JSON bodies are read. Requests that don't come from a browser page (curl, scripts) aren't affected.

- **`npm run build:ui`**: Production build
  - Compiles React app to optimized static files
  - Output: `dist/ui/` directory
  - Run before deploying or testing production builds
  - The Node server serves this build when started with `NODE_ENV=production` (`NODE_ENV=production node src/server/server.js`; in PowerShell, `$env:NODE_ENV = 'production'; node src/server/server.js`). Without a build it answers with how to make one; rebuild after UI changes, since it doesn't watch `src/ui/`

- **`npm run preview`**: Test production build locally
  - Serves built files from `dist/ui/`
  - Simulates production environment
  - Run after `build:ui` to verify production bundle

- **`npm run verify:react-setup`**: Development environment check
  - Verifies all React dependencies installed
  - Checks configuration files exist
  - Validates project structure
  - Run after cloning repo or updating dependencies

Recommended React development workflow:

1. **First time setup:** `npm run verify:react-setup`
2. **Development:** `npm start` (opens both servers)
3. **Access UI:** `http://localhost:3456`
4. **Before deployment:** `npm run build:ui`
5. **Test build:** `npm run preview`

See [Development Servers](#development-servers) section for more details.

## Key Files

- Script: `src/script/check-open-pr-updates.sh`
- Local launcher (recommended): `./run-prs`
- CLI script mode: `npm run cli-view -- <args>`
- Development server: `npm start` (runs Node.js backend + Vite dev server with React HMR)
- Backend only: `npm run start:server-only` (Node.js server without Vite)
- Interactive page: `src/ui/index.html`
- People (names and logins): `data/actors.json`
- The data folder (`VIEW_PRS_DATA_DIR`, see [Data folder](#data-folder)): `src/server/config/data-dir.js`, `src/script/data-dir.sh`; moving it: `npm run data:move`
- JSON Schema: `src/schema/check-open-pr-updates.data.schema.json`
- Author comments schema: `src/schema/check-open-pr-updates.author-comments.schema.json`
- Persisted data schema: `src/schema/DATA_SCHEMA.md`

> Note: use `./run-prs --help` or `npm run cli-view -- --help` for script options.

## Requirements

- `gh` (GitHub CLI), authenticated (`gh auth login`)
- Bash shell (on Windows: [Git for Windows](https://git-scm.com/download/win)'s Git Bash, or WSL - there's no bash on `PATH` in a native `cmd.exe`/PowerShell terminal)
- Node.js: the script computes each PR's row in `src/script/compute-pr-row.js` - one process a row, where that was dozens of `jq` calls (about 6x faster). From the web UI it uses the server's own Node; run standalone, `node` on `PATH`

`jq` is provided automatically by `npm install` (via the `node-jq` dependency, which downloads a real jq binary into `node_modules`) - no manual install needed. `check-open-pr-updates.sh` prefers that bundled binary over a system-wide `jq`, falling back to one on `PATH` only if `node_modules` is missing.

Run `npm run deps:check` any time to verify all of the above (plus a few coreutils the script also needs) are actually present - it also runs automatically before `npm test` and (as a non-blocking warning) after `npm install`. Once the server is running, `curl -s http://localhost:9000/health/deps` reports the same thing live, plus a `ghAuthenticated` field (`true`/`false`/`null` if `gh` isn't installed at all) - `gh` being installed but not logged in (`gh auth login`) is treated as unhealthy (`ok: false`, `503`) since that's the one dependency issue `deps:check`/`postinstall` can't catch on their own without an extra network call.

Optional for date formatting fallback:

- `gdate` / GNU `date -d` / macOS `date -j`

## Data folder

Everything the app keeps - the PR data, your notes and Acks, People, settings, Sources, backups - is in one folder, `data/` in the app by default (this README's `data/...` paths mean that folder). To keep it somewhere else, for backing it up or tracking it in git, set `VIEW_PRS_DATA_DIR` in `.env` (an absolute path, `~/...` for your home folder, or one from the app's folder; spaces are fine, but put a path with a `#` in single quotes, since `.env` takes everything from a `#` on as a comment, and write Windows paths with `/`, since `\n` in double quotes is a new line). If the folder it names doesn't exist while your data is still in `data/`, the server and the CLI won't start (a mistyped path, or one set before moving the data, would otherwise start an empty dashboard there) - create the folder yourself to start with no data. The server, `check-open-pr-updates.sh` (`./run-prs`, `npm run cli-view`), the background backfill and the npm tools all read it; the server logs the folder it uses when it starts. A `VIEW_PRS_DATA_DIR` in the environment wins over `.env`, and the per-file variables (`VIEW_PRS_DATA_FILE`, `VIEW_PRS_ACTORS_FILE`...) still win over the folder.

To move an existing folder, stop the server and run:

```bash
npm run data:move -- ~/Documents/view-prs-data --dry-run   # what it would do
npm run data:move -- ~/Documents/view-prs-data
```

It copies the folder (the new one must be new or empty, and not inside the old one; a relative path is from where you run it), checks every file arrived, sets `VIEW_PRS_DATA_DIR` in `.env`, and renames the old folder to `data.moved-<time>` - delete that once the app works from the new one. It won't move while a server using the folder answers on its port (one from another copy of the app, with its own folder, doesn't count) (`VIEW_PRS_PORT` or `PORT`, and `VIEW_PRS_HOST`) or a run holds a lock in the folder, and if a step fails it puts the old folder back and leaves `.env` as it was. A folder inside the app's own gets a reminder to add it to the app's `.gitignore`.

A folder that a sync service (iCloud Drive, Dropbox, OneDrive) keeps works, but the app writes several files a minute and uses lock folders, which those services can sync half-way or duplicate as conflicted copies; git, committed now and then, doesn't have that problem.

The move also puts a `.gitignore` in the new folder, so you can `git init` it and commit what's yours: notes and Acks (`check-open-pr-updates.user-state.json`), Authors comments, People (`actors.json`), settings (`user-defaults.json`) and Sources. It leaves out what's fetched again or changes every minute: the PR data (archived PRs included) and live summary, PR details, diffs, descriptions and images, backups, the scheduler state, the action log, locks, logs and temporary files - and where this computer's clones are (`local-repos.json`). A folder moved before 2026-11-13 has an older `.gitignore` without the descriptions, images and clones: add `pr-descriptions/`, `pr-attachments/` and `local-repos.json` to it. Commit while the server is stopped, or at least not mid-save.

## Archived PRs

Merged and closed PRs 120 days after merging or closing (`VIEW_PRS_ARCHIVE_DAYS`; `0` keeps every PR in the data file) move out of `data/check-open-pr-updates.data.json` into `data/check-open-pr-updates.data.archive.json` (`VIEW_PRS_ARCHIVE_FILE` for the server), at the end of each full run (not a run of chosen PRs) - every repo's, PRs added by URL included. The data file otherwise grew with every PR ever tracked, and the page held them all. The archive is backed up before it's replaced, like the data file. A PR saved again after it was archived (reopened, or updated from its row) is the data file's, and the next full run drops its archived copy, or archives it again if it's still past the cutoff.

The page loads archived PRs only when something needs them:

- **The table**: Latest Merged PRs and Closed PRs end with **Show older (N)**, which adds that section's archived PRs until the page reloads. While the search or PR number field has something in it, the table looks through every archived PR too, and shows those it matches in their sections until it's cleared. The Authors and Labels lists end with those only archived PRs have, under **Only in archived PRs**; ticking one loads every archived PR, so its PRs show. The "Showing N of M PRs" count is of the PRs the page always has, with archived ones shown counted apart ("· 3 archived"). They're left out of the smart groups (Needs Attention, In Review...) and of "Quick check all".
- **Review stats**: when its dates reach back to the newest archived PR's activity (or it has no start date), so its numbers are the same as before archiving. Its default dates (the last 3 months) don't, which is why the cutoff is 120 days: a merged PR is still fetched for a while after merging.
- **Authors**: always, since it covers every PR an author has opened.

Their notes, detail, diffs and People are kept as they were; a PR's notes can still be edited from its archived row.

## Reusing unchanged rows

A full run (not a run of chosen PRs, or one that acks) reuses a stored row as it is, instead of fetching the PR's details again (about 6 `gh` calls), when the PR hasn't changed on GitHub - its listed `updatedAt` is the row's `sourceUpdatedAt` (since 2026-11-01; before, every PR was fetched every run unless `VIEW_PRS_SKIP_UNCHANGED=1`, and even then reuse rarely happened). The row also has to be:

- for the same section, the same viewer (`viewerLogin`), and the same local state (`localStateKey`: the PR's ack, re-verify and in-review marks, the change filters and merge-commit rules, and a version the script bumps when it changes what it computes) - acking a PR or changing a filter computes its row again;
- complete (every field a row has);
- for an **open/draft** PR, fetched in full within `VIEW_PRS_OPEN_REVALIDATE_SECONDS` (default 14400, 4 hours), since CI, mergeability, viewed files and resolved threads change without moving `updatedAt`. A **merged/closed** PR's row is reused for as long as the PR doesn't change. Between those full fetches, the quick check's live summary keeps the collapsed row current, and queues for update any open PR whose number of unresolved threads differs from its row's, so its threads (and the status that depends on them) are refetched within minutes, not hours.

A reused row still takes the listing's title, URL, labels and size, and a reused open/draft row this run's CI and mergeability (one call each). It keeps its `fetchedAt` - it wasn't fetched - so the live summary (see the automatic background refresh) keeps its viewed files and open threads current in between, and its CI and mergeability once listed after this run fetched them (`ciFetchedAt`). A merged/closed PR that has changed is fetched without its viewed files when its stored row was already merged/closed: those counts stand. Its first row after merging or closing fetches them, since files pushed or viewed after the open row was fetched would otherwise never be counted.

`VIEW_PRS_SKIP_UNCHANGED=0` fetches every PR in full. A `Run script` from Tools always does.

The PRs to fetch have their details, review threads, review comments, review links and viewed files fetched in parallel before their rows are computed: about `--jobs` `gh` calls at a time for the open/draft PRs, shared among the `VIEW_PRS_PREFETCH_GROUP_CONCURRENCY` (3) kinds fetched together, and as many again for merged/closed ones alongside. Before 2026-11-01 only the details were: the other four silently fetched nothing, and each was fetched one at a time with its row.

The UI also polls scheduler state independently of `dataVersion`, so the Activity popover's scheduled jobs update even when the underlying PR data file has not changed.

## Development Servers

**React Development Mode (Recommended):**

```bash
cd view-prs
npm start
```

This starts TWO servers:
- **Node.js backend** on `http://localhost:9000` (API server)
- **Vite dev server** on `http://localhost:3456` (frontend with Hot Module Replacement)

**Access the UI at:** `http://localhost:3456`

**Benefits:**
- ✅ Hot Module Replacement (HMR) - changes appear instantly without page reload
- ✅ Fast builds with Vite (10-100x faster than Webpack)
- ✅ React DevTools support
- ✅ Modern ESM development

**Backend Only Mode:**

If you only need the Node.js server without React HMR:

```bash
cd view-prs
npm run start:server-only
```

**Access the UI at:** `http://localhost:9000`

Note: This mode serves static files but does not provide Hot Module Replacement.

**Production Build:**

To build the React app for production:

```bash
cd view-prs
npm run build:ui
```

Built files are output to `dist/ui/` and can be served by the Node.js server.

## Usage

### Recommended (local launcher)

```bash
cd view-prs
./run-prs --help
./run-prs --open none
./run-prs --repo owner/name --limit 100 --jobs 10
```

### Via npm

```bash
cd view-prs
npm run cli-view -- --help
npm run cli-view -- --open changed
npm run cli-view -- --ack 912,921
npm start  # Starts Node.js backend (9000) + Vite dev server (3456) with React HMR
npm run start:server-only  # Node.js backend only (no Vite)
npm run backfill:missing:dry -- --max-prs 20
npm run backfill:missing -- --max-prs 50 --delay-ms 3000
npm run backfill:missing:bg
```

Response times in Review stats need when each review was asked for, which rows keep from their next refresh. To fill them in for PRs opened in the last 180 days, tick `Also fill in review request times` in Tools › Backfill and start it (up to 100 PRs a run; start it again until it finds none). From the command line (or `--review-request-times 90` for 90), refresh those rows: `npm run backfill:missing -- --review-request-times --max-prs 50` (each run refreshes up to `--max-prs`; run it again until it finds none), or in the background with `BACKFILL_EXTRA_ARGS=--review-request-times npm run backfill:missing:bg`.

From repository root, `npm test` also runs JSON Schema validation for latest-run `view-prs` persisted rows before route/scheduler tests.

### Backfill missing/old rows

Use `backfill-missing-data.js` to find PR rows with schema-missing data and optionally refresh them one-by-one with `--pr` runs.

- Low-resource defaults: one PR at a time (`--jobs 1`) and throttled delay between refreshes.
- Safe with active localhost usage: writes are serialized via the same state-file lock used by `src/script/check-open-pr-updates.sh`.
- Candidate processing is prioritized by section for faster visible wins: `open` -> `draft` -> `closed` -> `merged`.
- Backfill refreshes can run with a bounded worker pool (`--concurrency`) while keeping each PR update independent.
- Before refreshing, it converts notes saved in the old stories format (separate `rallyStories`/`rallyLinks` lists, paired by position) to `stories: [{ name, url }]` in both the user state and data files. Each changed file is written through the server's state storage (its protected-write policy, plus a backup in `data/backups/` named `*.stories-migration.*.bak`) under the same lock as the refresh script. The dashboard's notes saves take that lock too (before 2026-11-03 they didn't, so the file is still re-read just before writing and the conversion redone if it changed). The conversion covers every note whatever `--repo` is (notes are stored by repo and PR number - see `DATA_SCHEMA.md`). `--dry-run` only reports what would change, and `--migrate-only` skips the refresh. The app reads the old format either way (and any notes save rewrites the whole user state in the new format), so this only tidies the files.
- `--data`/`--user-state`/`--schema`/`--script`/`--backup-dir` override paths are relative to the current directory.

Common commands:

```bash
cd view-prs

# Inspect candidates only
npm run backfill:missing:dry -- --max-prs 30

# Only convert old-format stories (no GitHub refresh)
npm run backfill:missing -- --migrate-only

# Refresh candidates in foreground (throttled)
npm run backfill:missing -- --max-prs 50 --delay-ms 3000

# Include age-based refresh (example: older than 30 days)
npm run backfill:missing -- --max-age-days 30 --max-prs 100 --delay-ms 3000

# Run in background with log output
npm run backfill:missing:bg
npm run backfill:missing:bg:status
tail -f data/backfill-missing.log
npm run backfill:missing:bg:stop

# Run with a larger worker pool for faster throughput
npm run backfill:missing -- --max-prs 50 --delay-ms 1000 --concurrency 4
```

Optional background tuning via env vars:

- `BACKFILL_MAX_PRS` (default `100`)
- `BACKFILL_DELAY_MS` (default `3000`)
- `BACKFILL_JOBS` (default `1`)
- `BACKFILL_CONCURRENCY` (default `2`)
- `BACKFILL_EXTRA_ARGS` (for example `--repo owner/name --max-age-days 30`)

### Interactive web UI

From the repository root, start the local server:

```bash
npm install
npm start
```

Then open:

- `http://localhost:9000/view-prs/index.html`
- `http://localhost:9000/health/deps` (dependency health)

The page has three views, chosen by the tabs in the app header: `Pull requests` (the filter bar, the PR table in sections, and the detail pane docked beside it), `Review stats` and `Authors`. The header also shows the repo (or how many repos the table holds), the latest status, when the data was last updated, `Activity` (a popover of background jobs), `Tools` (a drawer of things to do: running the script and the quick checks, backfill, export and the action log) and `Settings` (a drawer of choices kept: sources, background updates, the rules, people and appearance).

Which repos and PRs the background refresh covers is kept in `data/check-open-pr-updates.sources.json` (`VIEW_PRS_SOURCES_FILE`): repo **subscriptions** - a repo's recent PRs, or only listed PR numbers - and PRs added one by one. The repos it fetches in full are those subscribed to their recent PRs, plus any in `VIEW_PRS_AUTO_REPOS` (comma-separated, read at each check), falling back to `VIEW_PRS_REPO` only before the file exists (so unsubscribing the last repo doesn't bring it back). The file is created the first time it's needed, subscribing every repo the dashboard already had rows for, so nothing changes when it appears; after that, a repo with stored rows isn't fetched in full just for having them. A full manual "Run script" of a repo subscribes it (a run of chosen PRs doesn't). An unreadable file is kept beside it (`.unreadable-<time>`). Once the file has been created, a marker beside it (`.seeded`) stops it being seeded again: a file deleted or set aside later starts empty, rather than subscribing every repo with rows again (those of PRs added one by one included) - and records that it did (`lost`, with where an unreadable one was kept) until the next change, so Settings › Sources can say why every row is hidden.

**Add PR** in the header adds a PR by its URL (`https://github.com/owner/repo/pull/123`, any page of it, or `owner/repo#123`) from any repo, a GitHub Enterprise one included, without subscribing to the rest of that repo (`POST /view-prs/tracked-prs` with `{ url }`; `DELETE` with `{ repo, number }` stops tracking one, leaving its row; `GET /view-prs/sources` lists them). The server checks `gh` finds it, then fetches it - waiting for its repo's run if one is in progress - and answers with whether that worked (`fetched`), or, after 25 seconds, that it's still going (`fetched: null`, 202). PRs added this way, and a `numbers` subscription's, are refreshed on their own (the script's `--prs`; quick checks look them up with `--quick-check-numbers`), never with a full run of their repo, while they're open or merged/closed within the last 30 days; in a repo also subscribed to its recent PRs, each full run is followed by a run of those it didn't refresh (too old for its listings). A run of chosen PRs that fetched some of them counts as done, with the ones it couldn't fetch (deleted, or no longer visible) logged - so one gone PR doesn't fail every run of its repo and trip its circuit breaker; one that fetched none still fails. A repo on a GitHub Enterprise host is fetched with `GH_HOST` set to it - its runs, quick checks, live summary, diffs, labels and backfill alike (only the actor-name and viewer lookups, which aren't a repo's, stay on github.com) (rows are still keyed `owner/repo#number`, so two hosts' repos of the same name would share rows). `POST /view-prs/run`'s `prNumber` takes several, comma-separated, as one run of them (`--prs`).

**Settings › Sources** lists the subscriptions - each following its repo's recent PRs, or only listed PR numbers - and the PRs added one by one, with a mark on any its last run couldn't fetch (deleted, or no longer visible to `gh`; saved with the scheduler state as `unreachablePrSince`, so a restart keeps them, until a run fetches the PR or it's removed). There you can subscribe to a repo, change what a subscription follows, unsubscribe, or remove an added PR (`PUT`/`DELETE /view-prs/subscriptions` with `{ repo, mode, numbers }` / `{ repo }`). The page shows only the rows of repos in view: those fetched in full (subscribed to their recent PRs, or in `VIEW_PRS_AUTO_REPOS` - listed there as fixed, as unsubscribing can't hide them), and each PR added one by one or listed by a subscription. Unsubscribing hides a repo's rows - they stay stored, notes and all, and come back if it's subscribed again - but not PRs added from it by URL. A manual run of chosen PRs in a repo that isn't subscribed adds them, so their rows stay in view. Until the sources file exists, every row shows, and the section still offers to subscribe (which creates it). Subscription repos must be names GitHub could have (letters, digits, `.`, `_`, `-`, not leading). The repo fields (Run & check's options for Run script, and the subscribe form) suggest the repos the page knows of. Beside each repo followed for its recent PRs, `Fetch older merged PRs` fetches up to 30 of its latest 100 merged PRs that aren't stored yet - the background updates only fetch recently merged ones (`POST /view-prs/merged/request-more` with `{ repo, count, scanLimit }`, refused for a repo whose rows wouldn't all show). The Activity popover lists it while it runs and once it's done. It replaced the page's `Request more` button, which fetched them for whichever repo the last run was of. Each repo, and each PR added one by one, has `Timing…`, which opens Settings › Background updates at its repo: one schedule per repo, shared by every PR followed from it.

When localhost is running, the server starts an automatic background refresh for `view-prs` data, driven by a single per-repo-aware dispatcher (replacing three independent timers) so open PRs get checked often and cheaply while merged/closed PRs don't pay for a full re-fetch unless something actually changed:

- **Quick check** (every 5 minutes per repo, configurable via `VIEW_PRS_QUICK_CHECK_INTERVAL_MS`): a cheap listing-only pass (`check-open-pr-updates.sh --quick-check`) that compares each PR's GitHub `updatedAt` against the cached value - no comments/reviews/CI/diff fetching. Because it always re-lists every currently-open PR from GitHub (not just ones already tracked), a brand-new PR is detected the same way a changed one is - there's no cached row to match against, so it's reported pending. When an **open/draft** PR looks changed (or new), the repo's auto refresh runs immediately (a "fast-follow") instead of waiting for the next full-sweep timer - and, unless the full sweep is due anyway, it refreshes only the PRs the quick check queued (`check-open-pr-updates.sh --prs`, open and merged/closed alike), then puts the full sweep back to its time, so a busy repo's fast-follows don't keep pushing the sweep back. When a **merged/closed** PR looks changed, it gets the same immediate treatment through the merged/closed drain. A repo with more than 25 PRs queued gets its full refresh instead (each PR in a run of chosen PRs is looked up on its own; past that, listing them is cheaper). Only the PRs refreshed leave the queue, so one queued while a refresh ran stays queued. A fast-follow whose queue emptied before it ran (a manual run refreshed the repo, say) does nothing. And it only refreshes queued PRs when quick checks are all that asked for it: a manual "run now" from the Activity popover stays a full refresh even if a quick check bumps the same repo before it runs.
  - A quick check does nothing if a full auto refresh for the same repo is already running, to avoid overlapping GitHub API calls. If that happens, it's retried immediately once that refresh finishes, rather than waiting for the next 5-minute tick - otherwise, for a slow multi-repo sweep, detecting a new or changed PR could take noticeably longer than the quick check's interval would suggest.
  - A skipped quick check shows under the Activity popover's `Just finished`, with why (and `lastQuickCheckSkipReason` in the scheduler API) - useful for spotting exactly this kind of delay.
- **Live summary** (with each quick check): one paginated GraphQL listing of the repo's open PRs (`gh api graphql`, 25 a page, newest created first - an order that can't change while the pages are read) with what a collapsed table row shows - title, labels, draft state, CI state, mergeability, viewed files, open threads, size, assignees and requested reviewers. It's saved in `data/check-open-pr-updates.live-summary.json` (`VIEW_PRS_LIVE_SUMMARY_FILE`) and laid over the rows when the server reads them, so these stay current between full refreshes - including what GitHub changes without moving a PR's `updatedAt` (CI finishing, mergeability as the target branch moves, files marked viewed, threads resolved), which the quick check can't see. A listing only replaces a row's values when it's newer than the row's last full refresh (each row's `fetchedAt`, when the script wrote it). Open/draft rows get `data.live` (whether GitHub has activity the full refresh hasn't fetched yet, or the PR is no longer open - the latter only from a complete listing, not one stopped at its 500-PR limit); when each repo was listed, and its last listing error, are in the data meta (`dataMeta.liveSummary`). A failed listing keeps the last good one and is logged; it doesn't fail the quick check. A quick check of entered PR numbers doesn't list. `VIEW_PRS_DISABLE_LIVE_SUMMARY=1` turns it off (the test setups do). The data version the page polls includes the listing and the PRs queued for update, so both reach the page on its next poll. It includes your user state too, and the manifest carries its Acks, flags and confirmations, so an Ack a run clears (or one made in another tab) reaches the page without a full reload.
- **Merged/closed drain** (every 30 minutes per repo, configurable via `VIEW_PRS_MERGED_FULL_SWEEP_INTERVAL_MS`): refreshes whatever the quick check queued for merged/closed PRs - just those PRs (`--prs`), or the whole repo when more than 25 are queued. If nothing was queued, it does nothing - no fetch runs.
- **Full sweep** (every 15 minutes per repo, configurable via `VIEW_PRS_AUTO_INTERVAL_MS`): runs regardless of the quick check, as a safety net. It fetches only the PRs that changed (and open ones not fetched in full for 4 hours), reusing the other rows - see [Reusing unchanged rows](#reusing-unchanged-rows).
- A repo's full refresh (the sweep, or a fast-follow or drain with too many PRs queued) waits if a manual `Run script` of that whole repo completed in the previous 15 minutes (`manualFullRunAtByRepo` in the scheduler state; a run with no repo counts for every repo). A refresh of just the queued PRs doesn't wait - they changed since - and nor does another repo's. A manual run of one PR doesn't start the wait, and takes that PR off the queue. (Before 2026-10-31 any manual run, even of one PR, held off every automatic refresh in every repo.)
- A quick check of entered PR numbers settles only those: the ones it finds unchanged leave the queue, and the repo's other queued PRs stay.
- Settings › `Background updates` sets each repo's cadence and priority. It lists every repo in Settings › Sources first, each saying how it's followed (`From your sources: its recent PRs`, `2 PRs added one by one`...) - and why one isn't checked: a repo whose PRs followed by number were all merged or closed over 30 days ago - then any other repo the server checks, then any with saved settings but no checks (those wait). Which repos the server checks is asked again whenever the sources change, so a repo just subscribed to shows (before 2026-11-09 it listed only the repos checked when the section first opened). Leave a field empty for its default; a change is saved once typing pauses or the field is left - not a keystroke at a time, so "1" on the way to "15" never schedules a check - and applies on the dispatcher's next tick, a few seconds, without a restart. A saved value outside the form's range (a hand-edited file) is shown as still applying, not as an error. They're saved in `user-defaults.json` as `schedulerRepoConfig`, only what differs from the defaults, e.g. `{"schedulerRepoConfig": {"owner/repo": {"priority": 2, "quickCheckIntervalMs": 120000}}}`:
  - `quickCheckIntervalMs`, `autoRefreshIntervalMs`, `mergedDrainIntervalMs` replace that check's interval for the repo (the form takes minutes, at least 1). A changed interval also applies to the wait already under way: shortening the quick check from 5 minutes to 1 doesn't first wait out the 5.
  - `priority` is a boost (a whole number, -10 to 10 in the form) added to each check's default priority - quick check 5, auto refresh 3, merged/closed drain 1 - so a boosted repo's work goes ahead of other repos' when several are due, and its quick checks still go before its full refreshes. A negative boost lets a repo wait behind the others. (Before 2026-10-31 `priority` replaced all three defaults; a saved value now reads as a boost.)
  - A repo that's saved but no longer checked is listed too, so its settings can be removed.
  - The defaults and the checked repos come from `GET /view-prs/dispatcher/settings`. The Activity popover's `Up next` shows each task's effective priority on hover. All of the above - and every repo configured - shares one global ceiling on concurrent `gh` processes (`VIEW_PRS_DISPATCHER_GH_PROCESS_BUDGET`, default `8`), so a burst of due work across many repos degrades gracefully (spilling into the next ~5s tick, `VIEW_PRS_DISPATCHER_TICK_INTERVAL_MS`) instead of spawning unboundedly many `gh` calls at once.
- On successful full refresh, `check-open-pr-updates.data.json` is updated and the UI detects the new run and rerenders automatically.
- While a run is in progress, a PR's row shows the circular arrow beside its number only while that PR is being fetched (the script's per-PR progress markers), and a grey clock while a run of chosen PRs (an update of changed PRs, the drain, a Run script of chosen PRs) hasn't reached it yet - each row on its own, without a full table rerender. Your own actions on a row (Ack, a label, `↻ Update`, a bulk Ack or label) do the same. The server sends them as `activePrNumbers` and `queuedPrNumbers`, `{ repo, prNumber }` pairs. (Before 2026-11-05 no background run's arrows reached the page - they were dropped as not being plain numbers - and a full refresh marked the repo's 15 latest merged PRs busy for its whole run.)
- A PR flagged by the quick check but not yet picked up by a full refresh shows `Details updating` under its title (see [Freshness](#freshness)).
- During long runs, open/draft PR indicators and data refreshes are intentionally prioritized ahead of closed/merged work so the most actionable rows settle first.
- When auto refresh includes multiple repos, refreshes run with bounded repo concurrency (default `2`), configurable via `VIEW_PRS_AUTO_REPO_CONCURRENCY`.
- A merged PR's diff is fetched once and never re-fetched afterward - the diff cache fingerprint for merged PRs depends only on the (immutable) commit set, not on `updatedAt`, so later metadata-only changes (a new comment, a label edit) never trigger a redundant diff re-download.

An **Activity** button in the app header opens a popover under it showing all of this activity in one place, by what you want to know. The button counts what's running or queued (jobs, bulk chunks and your requests - not the page's own data loads), and turns red with a `!` while there's a problem. Its close button, Esc, or a click or Tab outside it closes it; scrolling the page doesn't (it stays where it is in the window - as do the header's other popovers, Add PR and Shortcuts, and the table's legend):

- **Problems**, at the top and only when there are some: repos paused by their circuit breaker after repeated failures (with `Reset`), live updates disconnected or stale, and backfill status that couldn't be read.
- **Now**: everything running, whoever started it - background jobs (full refresh, update changed PRs, quick check, merged/closed drain) with the repos they're working on, your requests from this tab, bulk Ack/Clear or Apply-label batches (`chunk 2 of 4`; a batch larger than 5 PRs runs in chunks a few at a time), and backfill. Each says `Background` or `You` (`Quick check`, `Quick check all` and `Full refresh now`, and an added PR's fetch - `Fetch added PR` - are yours), how far it's got - `12 of 30 PRs` when its PRs are known (a refresh of chosen PRs, `Fetch older merged PRs`, an Ack's refreshes, a Run script of chosen PRs), `3 PRs so far` when they aren't (a full refresh or Run script), `1 of 2 repos` for a quick check - and how long it's run; a request running longer than usual turns amber, then red. The server keeps the list of what's running (`tasks` in the scheduler state, each with its kind, repos, done and total, and start), so every tab sees everything, including requests made from another tab. The page's own data load only shows once it's slow. It's all pushed live over Server-Sent-Events (`GET /view-prs/events`), not polled.
- **Up next**: the dispatcher's queue in the order it'll run - due tasks first (highest priority first), then scheduled ones (`in 6m`), each with `Run now` - plus a quick check waiting for a refresh, and the PRs a quick check queued for the merged/closed drain. A repo's auto refresh due only because a quick check found PRs changed is `Update changed PRs` (it refreshes just those); otherwise it's its `Full refresh` (the dispatcher's queue says which, as `forChangedPrs`). A task's priority (including any `schedulerRepoConfig` boost) is in its tooltip.
- **Just finished**: background jobs (with the error when one failed, and why when one was skipped) and your requests, newest first - the last 8; `Action log` opens Tools › Action log for the rest, and each item's `Log` opens it at that item's entry (of its kind, logged nearest its time; the filters hiding it are cleared, and it's unfolded) - or says the log hasn't got it, for a run with nothing to do. An auto refresh's job events say which it was (`kind`: `autoRefresh`, `changedPrs`, `mergedQueueDrain` or `addPr` - the drain's refresh isn't listed apart from the drain).
- **What these are**, folded at the bottom: what each kind of activity does, and what it doesn't update - a quick check, for instance, keeps open PRs' title, labels, checks, mergeability and the like current from its listing, but not comments, reviews, commits or the diff, which wait for the update it queues. Each item's name says the same on hover.

The popover was reorganised on 2026-11-05 from seven sections (scheduled jobs, dispatcher queue, circuit breaker, bulk queue, backfill, in-flight requests, recent activity).

PR data changes are pushed too. While a page is connected, the server checks the data version (the data file, the live summary, the update queue, your user state, the sources file and the PRs that couldn't be fetched) every few seconds and sends a `data-changed` event when it moved, so a script run's rows, each quick check's listing and the PRs it queues reach the page within seconds; ack, apply-label, a manual "Run script" and "Request more merged PRs" also send one the moment they've written. The page then fetches only the changed rows (one fetch at a time, however many events arrive), and checks for changes each time the connection opens - including the first, once the page's data has loaded, since the server only pushes what changes after that. Its PR-data poll stays as a safety net: every 5 minutes while the connection is open, every 30s while it isn't. (Before 2026-11-01 only those four actions pushed, and the page otherwise polled every 30s.)

Optional tuning via env vars:

- `VIEW_PRS_EVENTS_HEARTBEAT_INTERVAL_MS` (default `25000`): how often a `heartbeat` event is sent on an idle `/view-prs/events` connection. The page says "Live updates may be stale" after a minute without any event, so keep this well under `60000`. (Before 2026-11-10 it was an SSE comment, which the page never sees, so every quiet minute between background runs showed that warning.)
- `VIEW_PRS_EVENTS_MAX_CLIENTS` (default `25`): how many concurrent `/view-prs/events` connections are accepted before a further one gets a 503.
- `VIEW_PRS_EVENTS_DATA_WATCH_INTERVAL_MS` (default `3000`, at least `500`): how often the server checks the data version for `data-changed` while a page is connected. It doesn't check while none is.
- `VIEW_PRS_SCHEDULER_STATE_THROTTLE_MS` (default `250`): caps how often a per-PR progress update (during a refresh) actually pushes an SSE frame - set to `0` to disable throttling entirely.
- `VIEW_PRS_DISPATCHER_GH_PROCESS_BUDGET` (default `8`): the dispatcher's single ceiling on total concurrent `gh` processes across every repo/job-type it runs at once.
- `VIEW_PRS_DISPATCHER_TICK_INTERVAL_MS` (default `5000`): how often the dispatcher re-checks what's due. An urgency bump (a quick check finding a real change) isn't affected by this - it triggers an immediate tick regardless.

Use the Tools drawer's Run & check (with its options for Run script) to run `src/script/check-open-pr-updates.sh` with common update modifiers (`--repo`, `--pr`, `--label`, `--exclude-label`, `--author`, `--limit`, `--merged-limit`, `--jobs`, `--open`, ack/in-review options, and reason/quiet toggles), and view results directly in the page.

UI filter behavior:

![The filter bar opened, showing its Rows, Labels and people, Your notes, Conversations and On this computer groups](docs/screenshots/filters.png)

_The filter bar, open: each filter with a line saying what it does, and the saved views._

- The filter bar above the PR table holds the filters that choose which PRs show. Its header always shows: a `Filters` button (with how many filters are applied) that opens the controls, the search box, `Showing N of M PRs`, and a chip per applied filter - its `×` clears that one - with `Clear all`. It opens as you left it (remembered per browser); closed the first time.
- The controls are in four groups: `Rows` (`PRs`, `Repos`, `Last activity`, `Only PRs that need attention`, `Always show PRs in review`), `Labels and people` (`Labels`, `Excluded labels`, `Authors`, `Assigned to`, `Approved by`), `Your notes` (the custom metadata filters below) and `Conversations` (`Open conversations with me`, `Waiting on me`, `Resolved for you to check`), and, once a clone is saved in Settings › Local clones, `On this computer` (`Checked out locally`, `Behind locally`) - then `Manage saved views` (below).
- Saved views: under the header, a chip per saved view applies its filters in one click - every filter in the bar, the search included, set to the view's (those it doesn't have cleared); the view whose filters are applied is pressed, and clicking it again clears them. Its filters show on hover. `Save as view` names the applied filters while no view has them (another view's name can't be reused, whatever its case). Once you change a filter after applying a view (and no other view has the filters you end up with), it shows `(modified)` with `Update "name"` to save the change into it. `Manage saved views`, at the end of the open bar, lists each view with what it filters on, and `Rename`, `Update to applied filters` and `Delete`; a deleted view can be put back where it was with `Undo`, until you delete another. Until you save one, three starter views are offered - `Needs attention`, `Waiting on me` and `Resolved for you to check` - kept, renamed or deleted like any other once you change the views. The views are saved in `user-defaults.json` (`savedFilterViews`), so every browser has them: a change applies to the views as saved at that moment, so it doesn't undo one made in another browser, and the page reads them again whenever its window regains focus. While `user-defaults.json` can't be read, no views show (one saved then would be lost). A change that can't be saved is undone on the page, which says so, so the views shown are always the ones saved.
- `Search PRs`, beside the `Filters` button, shows the PRs with every word you type - in any order and case - somewhere in their title, author (login or name), branch names, or your notes (comments and their authors, other notes, difficulty, stories' names and URLs, analysis). It works with the other filters (a PR you've marked in review still shows with `Always show PRs in review`, and so does one picked by number in `PRs`). When a word is only in something the row doesn't show, the row says where ("Matches in branch, comments"). `Escape` clears it. Unlike the filters, a search isn't saved: a reload starts without one.
- Filters affect only what is shown in local views; changing one updates the table at once from existing JSON, without new GitHub CLI requests. They're saved to `view-prs/data/user-defaults.json` and restored on reload.
- `Only PRs that need attention` narrows every section to the PRs with the warning icon (Settings › Attention rules decide which). `Open conversations with me` narrows them to PRs with an unresolved conversation you started or replied in (the Review column's speech bubble), and `Waiting on me` to those where such a conversation's latest comment is someone else's or mentions you (the filled bubble, and the Conversations tab's `Waiting on me`). `Resolved for you to check` narrows them to PRs with a conversation you started that someone else resolved, until you confirm it (see the Conversations tab below). `Checked out locally` narrows them to PRs whose local branch is checked out in a worktree of a saved clone, and `Behind locally` to those whose local branch (tracking the PR's, not one found by its name alone) is behind the PR on GitHub, by the exact count or the estimate - not one that differs, which can't say; both read what the page last heard from `GET /view-prs/local-branches`, and are shown while a clone is saved or one of them is ticked (as by a saved view). With several checked, a PR has to match them all. PRs picked by number in `PRs`, and PRs marked in review with `Always show PRs in review`, show whatever they say. They replaced the `View scope` select (2026-11-05): a saved `Needs attention rows` or `Needs attention or interacted rows` scope comes back as the first, `Conversations resolved for you to check` as the second, and `Last run rows` as neither.
- Each filter has a line under it saying what it does; the label and people lists say it at the top when open.
- `Legend`, above the table beside `Detail pane`, explains what each column's icons and cues mean.
- `PRs` takes PR numbers (`912`: that PR in any repo), PRs by repo (`acme/api#921`) or by URL (any page of it; a GitHub Enterprise one too), and repos (`acme/web`, or its URL), comma- or space-separated; repo names match whatever their case. The PRs it names show whatever the checkboxes and the other filters say; a repo filters like the rest, and with a number picks that repo's PR (`acme/api 12`).
- `Repos` is a checkbox dropdown of every repo with a stored PR: it shows the PRs in any of the repos ticked (whatever their case). Saved as `repos` in `user-defaults.json` (`repo` is Run & check's repo).
- `Last activity` (`From` and `To`) shows the PRs last active in that range: when anything last happened on the PR on GitHub - its updated time, which moves with a comment, review, push or label, or its merge or close if later (as the `Updated` sort). Both days count in full, in your browser's time zone. An empty `From` or `To` puts no limit on that side, so `From` alone is "since", `To` alone "up to". With a limit, a PR without any of those times doesn't show. A `From` after the `To` matches nothing, and says so. One chip shows the range (`Last activity: Nov 1, 2026 – Nov 10, 2026`, `from Nov 1, 2026`, `until Nov 10, 2026`); its `×` clears both dates. Saved as `filter-last-activity-from` and `filter-last-activity-to`.
- Like the label and people lists, `Repos` and `Last activity` don't apply to PRs named in `PRs`.
- `Labels` and `Excluded labels` are checkbox dropdowns populated from labels found on currently loaded stored PR rows for the active repo view.
- The `Authors` dropdown displays resolved real names (from `actorsMap`) instead of raw GitHub logins. As in the Authors view's picker, people with a PR updated in the last 30 days (by anyone) come first, newest first, under "Recent PRs", then "Everyone else" by name.
- A dropdown of more than 8 options (here or in Settings) opens on a `Search` box: typing narrows it to options whose name (or login) has the text, ignoring case, keeping what's ticked. `Escape` clears it, then closes the dropdown; closing it clears it too.
- A person can have more than one GitHub login (Settings › `People`): author filters, assigned-user filters, approver filters, author insights, reviewer statistics, and manual author comments treat all of a person's logins as one person.
- The `Assigned to` dropdown filters rows to PRs assigned to any selected user.
- The `Approved by` dropdown filters rows to PRs that have at least one approval from any selected user. Options are populated from `metrics.approvals` data on stored PR rows.
- Each list opens by clicking it and closes by clicking it again or anywhere outside; it says how many of its options are selected.
- A ticked value no loaded PR has - an author with no open PRs in a saved view, a label from another repo - stays ticked, so the filter keeps applying (showing no PRs for it rather than all of them), and is listed at the end of its dropdown as `name · no PRs loaded` so you can untick it. Saved selections apply as soon as the page loads, before the data has.
- Retrieved/stored JSON data remains complete so filters can be adjusted later without refetching.
- `Run script` is the primary update operation for refreshing PR data.
- When `PR numbers` is set, it matches against all stored rows and ignores `Only PRs that need attention`, `Resolved for you to check` and `Excluded labels`.

Custom Metadata Filters:

The filter bar's `Your notes` group filters on your own notes:

- **Custom comments**: Filter by presence/absence of custom review comments
  - `Any (with or without)`: Show all PRs regardless of custom comments
  - `With custom comments`: Show only PRs that have at least one custom comment
  - `Without custom comments`: Show only PRs with no custom comments
- **Other notes**: Filter by presence/absence of "Other notes" text field
  - `Any (with or without)`: Show all PRs regardless of other notes
  - `With other notes`: Show only PRs that have other notes text entered
  - `Without other notes`: Show only PRs with no other notes text
- **PR difficulty**: Filter by difficulty rating (1-5 scale) or unset
  - `Any (set or not set)`: Show all PRs regardless of difficulty setting
  - `1` through `5`: Show only PRs with that specific difficulty rating
  - `Not set`: Show only PRs where difficulty has not been assigned
- **Stories**: Filter by the PR's stories (each a name and/or URL)
  - `Any`: Show all PRs regardless of stories
  - `Without any story details`: Show only PRs with no stories
  - `With only story name`: Show PRs with at least one story that has a name but no URL
  - `With only story URL`: Show PRs with at least one story that has a URL but no name
  - `With story and URL`: Show PRs with at least one story that has both
- **Analysis of PR**: Filter by presence/absence of PR analysis text
  - `Any (with or without)`: Show all PRs regardless of analysis
  - `With analysis`: Show only PRs that have analysis text entered
  - `Without analysis`: Show only PRs with no analysis text

These filters are applied locally and work in combination with other visibility filters (labels, authors, approvers, etc.). All custom metadata filters default to "Any" (no filtering).

On page load, the UI automatically reads stored data and renders sections without requiring a new run.

Date columns in the web table (`YOUR LAST ACTIVITY` and `MERGED AT`) use the same display format as the CLI output (`Mon D, YYYY H:MM AM/PM`, local time).

Stored PR table rows now include a `LABELS` column and each row persists the PR label names in JSON.

The `AUTHOR` column in the PR data table displays resolved real names from `actorsMap` when available. It shows the official PR author (styled distinctly, same treatment as elsewhere in the app) plus every other distinct person with a non-merge commit on the branch (merge commits as defined by the "Merge commits" rules below), deduped so a commit author who is also the PR author only appears once.

Open and draft PR sections are sorted by PR number descending (highest first). Closed PRs sort by close date descending. Merged PRs sort by merge date descending.

The PR section headings are expandable/collapsible in the UI: `Open PRs`, `Draft PRs`, and `Latest Merged PRs` are expanded by default, while `Closed PRs` is collapsed by default. Each heading also shows total PR count and a `Needs attention` count for that section.

Smart Accordion Groups:

The UI features **smart accordion groups** that appear above lifecycle sections (Open, Draft, Closed, Merged). Smart groups provide workflow-based organization where PRs can appear in multiple sections simultaneously:

- **🚩 Flagged**: PRs marked with the flagged flag (collapsed by default)
  - Purpose: User-flagged PRs for quick reference
  - Example use: Star important PRs that need close monitoring
- **👁️ In Review**: PRs marked with the in-review flag (expanded by default)
  - Purpose: Active code review workflow tracking
  - Example use: PRs currently undergoing review cycles
- **⚠️ Needs Attention**: PRs requiring action based on your "Needs Attention rules" settings (expanded by default)
  - Purpose: High-priority PRs needing immediate attention
  - Shows: Open, Draft, and Merged PRs (excludes Closed PRs)
  - Uses the SAME logic as the existing needs attention flag/icon shown in PR rows
  - Respects your custom "Needs Attention" configuration (CHANGED status, pending comments, no activity, etc.)
  - Independent of the `In Review` flag/checkbox - marking a PR in-review does not, by itself, make it need attention or affect its `STATUS`; it only controls membership in the `In Review` smart group above and the row's `In Review` checkbox state
  - Configuration controlled via `user-defaults.json` (see "Needs Attention Configuration" section below)
  - Example use: Open/Draft PRs with new commits, unresolved comments, failing checks, or marked for review
- **My Open & Draft PRs**: your own open and draft PRs (expanded by default)
- **Assigned to Me**: open and draft PRs you're assigned to (expanded by default)
- **Me as Reviewer**: someone else's open and draft PRs where your review is currently requested (expanded by default). Named for the role rather than "review requested", because some projects add reviewers automatically, so it isn't always a to-do. GitHub usually drops the request once you submit a review, so the PR leaves this section then.
  - These three compare people, so any of your logins (Settings › `People`) counts; they stay empty when your login isn't known.
  - A review requested from a team you're in doesn't count: the stored data records requested people, not teams' members.
- **💬 Open PRs I'm Involved In**: PRs where viewer has participated (collapsed by default)
- **Tracked Branches**: branches with no PR that you chose to follow, picked from your clones' local branches (see Tracked branches under Local clones below) - open by default, first among the smart groups.
- **On This Computer**: every PR with a local branch in a clone saved in Settings › Local clones - checked out or not, merged and closed ones too (not archived ones) - collapsed by default; not there at all without a clone saved.
  - Purpose: Personal reference for active PRs you're engaged with
  - Only shows OPEN or DRAFT PRs (excludes merged/closed to keep section actionable)
  - Shows PRs where you are:
    - The author
    - A commenter (have left comments)
    - A reviewer (have submitted reviews)
    - A requested reviewer
    - An assignee
  - Example use: Track all active PRs requiring your attention or where you've contributed

Smart group features:

- **Non-exclusive membership**: A single PR can appear in multiple smart groups AND its lifecycle section
- **Two-tier hierarchy**: Smart groups (Tier 1) display above lifecycle sections (Tier 2), under the headings **Smart groups** and **By status** (shown when both kinds have a section on the page). Settings › `Appearance` reorders the sections within each kind, and makes custom sections (below)
- **Lifecycle badges**: When a PR appears in a smart group, a small pill-shaped badge indicates its lifecycle state:
  - 🟢 **OPEN** (green pill) - Active open PR
  - ⚪ **DRAFT** (gray pill) - Draft PR
  - 🔵 **MERGED** (purple pill) - Merged PR
  - 🔴 **CLOSED** (red pill) - Closed PR (only in Flagged/In Review groups)
  - Badges only appear in smart groups (not in lifecycle sections where they would be redundant)
- **Color-coded sections**: Each smart group has unique visual styling (colored border and gradient background)
- **State persistence**:
  - Section open/closed state persists across page refreshes and auto-refresh cycles
  - "More Insights" expand/collapse state persists independently per section
  - When a PR appears in multiple sections, each section maintains its own "More Insights" state
  - Example: PR #123 can have "More Insights" expanded in "Needs Attention" but collapsed in "Open PRs"
- **Smart defaults**:
  - Smart groups: Actionable groups (In Review, Needs Attention) expand by default; reference groups (Flagged, Open PRs I'm Involved In) collapse by default
  - Lifecycle sections: All sections (Open PRs, Draft PRs, Closed PRs, Latest Merged PRs) collapse by default to reduce clutter

Visual layout example:

```text
┌─ SMART GROUPS ─────────────────────────┐
│ ▼ 🚩 Flagged (3)                       │ ← Red border, pink gradient
│ ▼ 👁️ In Review (5)                     │ ← Blue border, blue gradient
│ ▼ ⚠️ Needs Attention (2)               │ ← Orange border, yellow gradient
│ ▼ 💬 Open PRs I'm Involved In (8)      │ ← Purple border, purple gradient
├─ BY STATUS ────────────────────────────┤
│ ▼ Open PRs (12)                        │
│ ▼ Draft PRs (3)                        │
│ ▶ Closed PRs (5)                       │
│ ▼ Latest Merged PRs (20)               │
└──────────────────────────────────────────┘
```

Each stored row also persists branch metadata used by expandable row insights:

- `sourceBranch` (PR head branch)
- `targetBranch` (base/merge target branch)

The table also includes:

- a leading attention-icon column (blank header)
- a dedicated `CHK` column
- expandable per-row insights in `TITLE` showing source branch, merge target branch, CHK state, mergeability state, source updated timestamp, and baseline timestamp
  - The source branch value has a small copy-icon button beside it to copy the branch name to the clipboard (e.g. for `git checkout`).
- expandable per-row insights in `TITLE` also show approver names + approval timestamps and open (unresolved) conversation count
- expandable per-row insights in `TITLE` also show requested reviewers and assigned users
- The `TITLE` cell itself also has a copy-icon button beside the PR title that copies `<title> #<number>` to the clipboard - when pasted into a rich-text target (Slack, docs, email) the `#<number>` portion is a link to the PR on GitHub; plain-text targets get `<title> #<number>` with no markup.
- expandable per-row insights in `TITLE` also show GitHub viewed-files progress (`viewed/changed`, like `29/37 viewed`)
- expandable per-row insights in `TITLE` also show GitHub-style line-change totals when available (`<files> changed, +<additions>, -<deletions>, <total> lines changed`)
- expandable insights include a compact colored badge strip for `STATUS`, `CHK`, and `MRG`

Needs Attention configuration:

- The rules are in the Settings drawer's `Attention rules` section.
- Non-default values in this section are saved to `view-prs/data/user-defaults.json` and restored on reload.
- The server creates `view-prs/data/user-defaults.json` on startup if it does not exist.
- Configurable rules include:
  - NO_ACTIVITY handling mode (`all`, `mine-only`, `none`)
  - whether pending draft comments trigger attention
  - whether merge-only commit activity should be ignored for CHANGED attention
  - whether closed/merged rows should be eligible for attention
  - draft-specific toggles for CHANGED and NO_ACTIVITY attention
  - PR-author thread-resolution policy (`allow-all`, `allow-only`, `deny-only`)
  - allow/deny lists of people who start threads (Settings › `People`): each pick is a person, saved as their id, and covers every login of theirs; a saved login stays picked even when the loaded data has no such person, listed by its login (an id whose person was removed from People says so)

Default values:

| Setting | Default |
| --- | --- |
| NO_ACTIVITY handling | `all` |
| Include pending draft comments | `on` |
| Ignore merge-only commits for CHANGED | `off` |
| Include closed/merged sections | `on` |
| Include CHANGED drafts | `on` |
| Include NO_ACTIVITY drafts | `off` |
| PR-author thread-resolution policy | `allow-all` |

Merge commits:

- The Settings drawer's `Merge commits` section edits them, saved to `user-defaults.json` as `mergeCommitRules` (only when it differs from the default).
- A commit counts as a merge when its headline matches one of the **headline patterns** (regular expressions, one per line, not case-sensitive; default `^Merge\b`, i.e. any "Merge ..." headline), or when it has author logins and every one of them is in the **logins** list (e.g. `dependabot[bot]`).
- The same definition is used everywhere: merge commits don't mark a PR CHANGED (check-open-pr-updates.sh), aren't listed in the `AUTHOR` column, and are what "Ignore merge-only commits for CHANGED" leaves out.
- An invalid pattern is skipped (the editor names it). An emptied patterns list means no headline counts as a merge. In a hand-edited `user-defaults.json`, a list given as a single string is read as one entry, and a malformed one as its default.
- Patterns are checked by both the browser (JavaScript regular expressions) and check-open-pr-updates.sh (jq's Oniguruma). Plain patterns (anchors, literal text, `\b`, `\s`, groups, alternation) behave the same in both; the editor only validates the JavaScript side.
- The old "Use built-in merge commit filter" checkbox (`changeFilters.useBuiltinMergePattern`) is no longer read; the defaults above apply until you save your own rules, and the next save drops the old setting. If you had turned it off and listed your own merge patterns under "Ignore commits matching patterns", those still keep such commits from marking a PR CHANGED; add them to the headline patterns too if the Author column and the merge-only attention rule should treat them as merges.

```json
{
  "mergeCommitRules": {
    "headlinePatterns": ["^Merge\\b", "^Revert \"Merge"],
    "logins": ["dependabot[bot]", "renovate[bot]"]
  }
}
```

Change Detection Filters:

- The Settings drawer's `Change detection` section configures what activity should NOT trigger CHANGED status.
- These filters are saved to `view-prs/data/user-defaults.json` under `changeFilters`. The two author lists hold people (Settings › `People`): each saved as their id (`actor:dependabot`), which check-open-pr-updates.sh turns into every login `actors.json` lists for them (`VIEW_PRS_ACTORS_FILE`, else `$DATA_DIR/actors.json`) - an id it can't find is left out, and a login saved before ids is used as it is.
- Supported filter types:
  - **Ignore comments from these authors**: Filters out general discussion comments (conversation messages, bot notifications, questions, updates), and review-thread replies on your own PRs, from specified GitHub logins. Use this to ignore informational messages that don't require action.
  - **Ignore reviews from these authors**: Filters out formal code review submissions (created via "Review changes" button with approval/change request states) from specified GitHub logins. Use this to ignore optional reviewers whose approval isn't required.
  - Both lists match a login whatever its case, and a bot's with or without `[bot]` or `app/` (`github-actions[bot]` matches `github-actions`, as GitHub names it in a PR's comments). Before 2026-11-10 they matched exactly, so a bot listed with `[bot]` still flagged PRs, and review-thread replies weren't filtered.
  - **Ignore commits matching patterns**: Filters out commits whose message headline matches specified regex patterns (one per line). Use this to ignore non-code changes like documentation updates (`^docs:`), test-only commits (`^test:`), or dependency updates (`^chore: update dependencies`).
- A commit is new when it was pushed after your last activity (or Ack), whenever it was made: an open PR's commits are matched to the pushes to its branch (GitHub's repository activity, `repos/<owner>/<repo>/activity?ref=<branch>`, one call per PR fetched, none for a fork's PR; the newest 100 pushes). Where that history doesn't reach - a fork's PR, commits from before the oldest push returned, the commits below the one a force-push pushed (after amending the last commit, the others were pushed long before; a rebase or amend gives the commits it rewrites a new date), a GitHub Enterprise server without the API (asked once a run) - a commit is new when it's dated after your last activity, or comes after the commit the PR was at when a run first saw that activity (`viewerSeenHead` in the row), or after the one your latest review was on unless you've commented or committed since. Before 2026-11-10 the history wasn't used, and commits pushed after your review stayed "new" (and the PR in Needs attention) however often you commented.
- Built-in filters:
  - **Approved reviews are always ignored** (cannot be disabled)
  - **Merge commits** never count (see "Merge commits" above)
- Regex patterns for commits:
  - Patterns use PCRE-compatible syntax (jq's `test()` function)
  - Patterns are tested against commit message headline (first line only)
  - Multiple patterns are combined with OR logic
  - Patterns apply in addition to the merge commit rules (unlike those, they're case-sensitive)
  - Example patterns: `^docs:` (ignores doc commits), `^test:` (ignores test commits), `^chore\\(deps\\):` (ignores dependency updates), `(?i)^wip:` (case-insensitive WIP commits)

Comments vs Reviews vs Commits:

- **Comments** (💬) are general discussion messages in the PR conversation tab (created via main comment box). Example: bot notifications, questions, status updates.
- **Reviews** (✅) are formal code review submissions with states (APPROVED, CHANGES_REQUESTED, COMMENTED) created via the "Review changes" button. They affect PR merge status and appear with special badges.
- **Commits** (📝) are code changes pushed to the PR branch. Commit filtering is by headline pattern, plus the merge commit logins.

Example configurations in `user-defaults.json`:

**Example configuration:**

```json
{
  "repo": "owner/repo",
  "changeFilters": {
    "ignoreCommentsFromAuthors": ["dependabot[bot]", "github-actions[bot]", "codecov[bot]"],
    "ignoreReviewsFromAuthors": ["optional-reviewer"],
    "ignoreCommitPatterns": [
      "^docs:",
      "^test:",
      "^style: formatting",
      "^chore: update dependencies"
    ]
  }
}
```

Scope mode behavior:

- `all`: show all rows that match non-scope filters.
- `needs-attention`: show only rows currently flagged as needing attention.
- `needs-attention-or-interacted`: show rows needing attention or rows where you have interaction context.
- PR-number filter (when non-empty) takes precedence over scope and other local filters for row inclusion.

Insights behavior notes:

- The app header shows the app's name and the repo the table shows (or how many, when the stored rows span several - the list on hover), the views (`Pull requests`, `Review stats`, `Authors`; ←/→ move between them), the latest action's result (a row's Ack, a run, a backfill... - its first line, all of it on hover and in Tools › Run & check), how long since the repos were checked (`Checked 3m ago`, each repo and the last run on hover, marked when one is stale or failing - see [Freshness](#freshness); `Updated 5m ago`, from the last run, before any repo has been checked), `Activity` (see below), `Tools`, `Settings` and a link to this README. The quick checks you start yourself are in Tools › `Run & check` (see below).
- A row's chevron (`Show summary for PR #N`) opens a short summary under it: why it needs attention with a status line (checks, conflicts, approvals, viewed files), the three latest activity events, and the two most recently active open conversations. Any number of rows can be open at once.
  - What's new since you last looked (your last activity or Ack, whichever is later - as the Activity tab's `Since I last looked`) is counted: a change's reasons are one line, e.g. `Since you acked on Nov 2: 2 commits · 1 review (changes requested by Sam)` (reasons the counts don't say, like unanswered threads, stay as they are), and the activity column becomes `New since you acked on Nov 2` with the newest three of those events, plus `See all N in Activity` when there are more - the pane's Activity tab, on `Since I last looked`.
- The detail pane, docked to the right of the table, shows the selected PR: a header (title and GitHub link, author, branch with a copy button, what this computer has of the branch - see Local clones below - previous/next, and close - which hides the pane until a row is clicked), its actions (Update, Ack, In review, Flagged, Add label, JSON), and tabs - Overview (grouped as Review / People / Changes, with Approval risk and Data freshness collapsible; Review says when `You last looked` and whether that was your Ack or your last activity, and who's requesting changes now - reviewers whose latest verdict requested changes), Description (the PR's description, rendered from its Markdown and sanitized as comments are; see PR descriptions below), Activity, Conversations (with the open count) and Notes (marked while unsaved), plus Custom insights when the insights hook returns something. The last tab picked stays for the next PR.
  - Select a PR by clicking anywhere on its row that isn't a control (clicking the PR in the pane again closes the pane, like its close button; a click also shows the pane if it was hidden), with ↑/↓ (or j/k) while focus is in the table, or with its summary's `Show details`. Esc clears the selection, and `a` Acks the selected PR - or undoes its Ack - from its row, as its `Ack` button does (whose tooltip says so).
  - Leaving a PR with unsaved notes (another selection, previous/next, closing or hiding the pane) asks first.
  - The `Detail pane` button above the table shows or hides it; the choice is saved in the browser. While it's docked the table keeps every column, narrower, with cells taking two lines where they need to; the pane stays in view as you scroll. Opening or closing the pane keeps the row you clicked (or the selected one) where it is on screen while the table reflows around it; a PR shown in several sections keeps the copy you clicked.
  - Each row's PR number (its link) starts the cell's first line, followed by its labels, with the title under them, so the number is in the same place on every row. `Size` shows `+added −deleted`, each count kept whole (the line breaks between them); counts of 10,000 or more are shortened (`+12k`, `+1.2M`), with the exact numbers on hover.
  - Near the end of the list the docked pane gets shorter (its contents scroll inside it) instead of being pushed up with the list's end, so its header - close, previous/next - stays in the window.
  - Below 900px wide it opens as an overlay drawer instead (Esc or the backdrop closes it).
  - `View in table` and the `Auto update paused` chips select the PR; a chip also opens its Notes tab.
  - Used from Review stats or Authors, a bar stuck to the top of the window over the table says which PR and view (`PR #12, from Authors`) with `Back to Authors`: it shows that view again as you left it - the same author, dates and open rows, scrolled where you were, with the focus on the `View in table` you clicked. Showing another view by its tab, or the bar's `Dismiss`, forgets it.
- An open section's header (its name and count) and, under it, its table's column headers stay at the top of the window while you scroll through its rows, below the `Auto update paused` banner when that's showing. In a window too narrow for the table, the section scrolls sideways instead and only its name stays.
- Open summaries, the selection and the pane's tab stay as they are across automatic data refresh rerenders.
- Open inner insight groups (for example the Activity tab's `Daily summary`) also stay open across rerenders.
- Auto data-refresh rerenders are paused while any Notes field has an unsaved edit (text, selects, and comments or stories added or removed).
- Unsaved manual comment drafts and edits in the `Authors` view also pause auto-refresh until they are saved, canceled, or explicitly discarded.
- When auto-refresh is paused, an `Auto update paused` banner appears under the app header - and stays at the top of the window while you scroll - with clickable blocker chips (PR numbers and author-draft chips) that jump directly to the matching unsaved UI, plus a `Discard unsaved` action (manual override to render the pending update and discard unsaved edits).
- Polling failures now show a persistent warning snackbar that includes `Last successful check` and `Last error at` timestamps.
- The polling warning snackbar is automatically cleared after a successful poll.
- The detail pane's Activity tab lists the PR's events grouped by day, newest first: who did what (approved, requested changes, commented, pushed a commit, merged the PR...), when (the full time on hover), a link to GitHub, and the comment or review text in full - long ones fold behind `Show more`. One person's run of commits on a day is one line that expands to list them. The PR author's name and yours are styled.
  - Your Acks show among the events (your name, then `acknowledged the PR`; the current one adds `(current Ack)`), each at its time - including ones a later change cleared.
  - `Since I last looked` shows only what happened after your last activity on the PR or your last Ack (current or since cleared by a change), whichever is later, with a button to show the earlier events; `All` shows everything, with a divider where the events you'd already seen begin. Without either time, only `All` applies.
  - A commit dated before you last looked but after the one your latest review was on is new too (see below), but its date puts it among the older events, below the divider: it stays by its date, tagged `Not in your last review`, which says why on hover. A run of one person's commits is all tagged or none. The row's summary under the table tags it the same way among its new events.
  - Chips filter by event type (Commits, Reviews, Comments, PR events), each showing its count. The scope and types stay as picked for the next PR.
  - GitHub returns a PR's newest 250 commits at most. For a PR with more, the row keeps how many it has (`commitTotalCount`, from the same query), and `All` ends with `This PR has 389 commits, but GitHub returns only the newest 250: the older ones aren't shown.`
  - The daily summary table (below) is a collapsed group at the end.
- The Activity tab suppresses duplicate `review (COMMENTED)` items when the same event content is already represented by a thread or top-level comment item.
- The detail pane's Conversations tab lists the PR's review threads, grouped by file (in line order, threads not on a file last). Each group collapses.
  - A summary line counts the unresolved threads, those waiting on you, any resolved by the wrong person, and any resolved for you to check.
  - Chips filter to `Unresolved` (the default, which includes threads resolved by the wrong person and those resolved for you to check), `Waiting on me` (unresolved threads you started or replied in whose latest comment is by someone else or mentions you; only shown when your login is known; without it, `Unresolved` applies), `To check` (below; shown once a thread was resolved for you) or `All`. Each shows its count, and the choice is kept per PR. A note says how many threads the filter hides, with a `Show all` link.
  - Each thread is one line: who started it, the start of its first comment, its line, its state, the number of replies, and `outdated`/`Pending` where they apply. It expands to show every comment as markdown, who resolved it, and a link to it on GitHub.
  - `Next unresolved` opens and focuses each thread `Unresolved` shows (so those resolved by the wrong person too) in turn, opening its file group and switching from `Waiting on me` to `Unresolved` if that filter would hide it.
  - Threads the PR author resolved against the thread-resolution rule (Settings › Attention rules) are flagged, with an explanation when opened.
  - Conversations resolved for you: a thread you started that someone else resolved is marked `to check` until you confirm it was handled - for when others may resolve your threads (say, on high-priority PRs) once they've checked. Opened, it says who resolved it (and warns when it was the PR author, who shouldn't), whether the code it was on has changed since (GitHub's `outdated`), and whether the resolver replied, with a `Confirm handled` button (and `Undo`). Confirmations are kept in the user state (`threadChecksByRepo`); a new reply, or the thread resolved again by someone else, asks again. The Review column shows `N to check` on the PR's row, and the `View scope` filter can list just these PRs.
  - Top-level PR comments and review summaries are collapsed groups at the end.
- Review events only show a `View` link when the URL points to a specific anchor, not just the PR root.
- Rows with pending thread comments show a `Pending comments: N` chip in the title cell and a `Needs attention` icon.
- `Open conversations with me` counts unresolved conversations where you participated (started or commented).
  - If viewer identity cannot be determined, it safely falls back to total open conversations and omits `with me` wording.

![The detail pane on its Conversations tab, with one conversation waiting on you](docs/screenshots/conversations.png)

_The detail pane's Conversations tab: the PR's review threads, filtered to the unresolved ones and those waiting on you._

**Keyboard shortcuts.** The header's `Shortcuts`, or `?` from anywhere but a field or a modal (Tools, Settings, a dialog), lists them; opened with `?`, Esc puts the focus back where you were.

- Anywhere:
  - `?`: Show or hide this list (not while typing in a field, or with Tools, Settings or another dialog open).
  - `Esc`: Close the open popover, drawer or dialog.
- Tabs, with focus on them (the views, the detail pane's, the Tools and Settings drawers' sections):
  - `← / →`: Show the tab before or after (↑ / ↓ for the drawers' sections down the left).
  - `Home / End`: Show the first or last tab.
- The PR table, with focus in it:
  - `↑ / ↓` or `j / k`: Select the PR above or below.
  - `a`: Ack the selected PR, or undo its Ack, with focus in its row.
  - `Esc`: Clear the selection.
- Search boxes (Search PRs, a long list's Search):
  - `Esc`: Clear what's typed; in a list with nothing typed, close the list.
- Pickers and menus (Author, More actions):
  - `↑ / ↓`: Move through the options.
  - `Enter`: Choose the option.
  - `Esc`: Close without choosing.

### Custom insights hook

The detail pane can show a `Custom insights` tab populated by your own script, for whatever your team wants surfaced there that isn't already part of the dashboard (a link to an internal tracker, a policy check, org-specific metadata, etc.). It's off by default and never shipped with the repo, since what's worth surfacing here is inherently specific to your org.

To enable it:

1. Write an executable script (any language with a shebang, or a compiled binary) that reads a single JSON argument and prints HTML on stdout.
2. Keep it out of the repo, or under the gitignored `local-hooks/` directory if you'd rather keep it alongside the checkout.
3. Set `VIEW_PRS_INSIGHTS_HOOK_SCRIPT` to its path - absolute (a Git Bash path like `/d/hooks/insights.sh` works), or relative to the project folder - in an optional `.env` file in the project folder (copy `.env.example`; `.env` is gitignored), which the server reads when it starts, so no start command needs changing. Without a `.env`, the server starts as usual with the hook off. Optionally set `VIEW_PRS_INSIGHTS_HOOK_TIMEOUT_MS` (default `10000`) to bound how long it's allowed to run. A variable already set in your shell wins over `.env`; restart the server after changing it.

The script receives one JSON-encoded argument shaped like:

```json
{
  "repoOwner": "acme-org",
  "repoName": "acme-repo",
  "repo": "acme-org/acme-repo",
  "prId": "123",
  "prUrl": "https://github.com/acme-org/acme-repo/pull/123",
  "sourceBranch": "feature/x",
  "targetBranch": "main",
  "title": "Add feature",
  "description": "",
  "status": "open",
  "author": "octocat",
  "lastCommitDate": "2026-01-02T00:00:00Z",
  "lastCommitId": "abc1234"
}
```

Notes and caveats:

- `status` is one of `open`, `draft`, `merged`, or `closed`.
- `description` is currently always empty - the PR body/description isn't part of the data this dashboard persists, so there's nothing to pass through yet.
- `description` is truncated to 4000 characters if it's ever populated, to stay well under OS command-line length limits (the whole JSON blob is passed as a single argument).
- The script is invoked via `bash -c 'exec "$0" "$@"' <scriptPath> <jsonArg>` (not spawned directly), so it's launched through Git Bash the same way every other script in this app is - this matters on Windows, where a script's shebang line is only honored when something (here, bash) actually interprets it; the OS itself won't.
- Anything other than well-formed HTML on stdout is discarded: an unset/missing/non-executable script, a timeout, a non-zero exit, or empty output all just mean the `Custom insights` section doesn't render. Nothing is shown to the end user for a script that isn't configured or fails.
- **When a *configured* script does fail**, the browser console logs a `[insights hook] ...` warning with the failure reason (exit code/timeout plus up to 500 characters of the script's own stderr) so you have something to debug from. That same detail is also in the `GET /view-prs/insights-hook` response body. Because this reaches every browser viewing that PR row (not just whoever maintains the script), avoid having the script print anything sensitive (tokens, internal paths, environment dumps) to stderr on failure.
- The returned HTML is sanitized client-side with DOMPurify (script execution/event handlers stripped, `<style>`/`<link>`/`<base>`/`<meta>`/`<form>` tags forbidden since those can affect the whole page - or, for `<form>`, be used to phish input - rather than just this section, and `target="_blank"` links get `rel="noopener noreferrer"` added automatically) and rendered inside a CSS-contained box (`contain: layout paint style`, scrollable, capped height) so a hook's own layout/positioning can't bleed into or cover the rest of the page. None of that makes the script itself sandboxed, though - it's still something you're trusting to run locally with your server's permissions, the same as any other script you'd add to this repo.

In the UI table, `TITLE` text is shown without embedded `[CHK:...]` and `[MRG:...]` tags.

![The Tools drawer on its Run & check section](docs/screenshots/tools.png)

_The Tools drawer, on Run & check._

The UI includes:

- Two drawers, opened from the app header (Esc, the close button or the backdrop closes one): `Tools`, for things to do or look at, and `Settings`, for choices kept until changed (split 2026-11-09; until then Settings held both). Each has its sections down the left (↑/↓ move between them; in a narrow window they're a row across the top, with ←/→), and opens at the section it last showed. Every section, and every option in it, says what it does under it (an option's text is its description, so screen readers read it too).
  - `Tools`: `Run & check` (the latest status message, `Full refresh now` - the background full refresh of every followed repo, started now; it was `Trigger auto run` - `Quick check` - `Quick check open and latest merged`, what the background quick check covers: a cheap listing of each repo's open PRs and latest merged ones, as a full refresh lists them, and the PRs added one by one; and `Quick check all`, every stored row, older merged and closed ones too, one call per PR (it was in the app header until 2026-11-08) - the PR numbers with the run buttons below (its `Quick check` checks the PR numbers typed, or does what `Quick check open and latest merged` does when there are none), `Options for Run script` folded under them (repo, limits, parallel jobs, open mode, ack/reason/quiet - Settings' `Script options` until 2026-11-09), applying a label, and the latest request output), `Backfill` (the background backfill's status, Start/Stop/Refresh status, and its log), `Export` and `Action log` (the server's log, newest first: what you did, and the background runs - each quick check, each full refresh, update of changed PRs and drain, and each skip that kept one from happening, not one that found nothing to do. One line each - when, what, `You` or `Background`, OK/Failed/Skipped, its repos, what it did or why it failed or skipped, and how long it took - with the rest folded under it, filtered by kind, outcome (`Failed or skipped` together), who and repo. The server keeps your newest 500 entries and the newest 1,000 background ones apart, so a few days of quick checks can't push out your actions).
  - `Settings`, its sections under three headings: PRs followed - `Sources` and `Background updates` (how often each check runs per repo: `Quick check`, `Full refresh` - it was `Auto refresh` there - and `Merged/closed drain`); Rules - `Attention rules` (the Needs Attention rules; the thread starters list shows for the policy that uses it), `Change detection` (the comment/review authors and commit patterns to ignore), `Merge commits` (the headline patterns and logins that mark a merge commit) and `People` (a row per person: their name and logins); Display - `Appearance` (the theme: Light, Dark, or System to follow your computer's setting, Light to start; which PR table sections show and which start open; and grouping rows by repo).
  - Rules for one repo (2026-11-10): `Attention rules`, `Change detection` and `Merge commits` start with `Rules for` - `All repos`, or a repo (those with stored PRs, and any with rules of their own, marked `(has its own rules)`). Four groups can differ per repo, as different repos tag and assign PRs differently, need more or less of your attention, and have their own conventions: the Needs Attention rules (NO_ACTIVITY handling and the five toggles), thread resolution (the policy and its allow/deny lists), the commit patterns to ignore, and the merge commit headline patterns. On a repo, each of those says whether it follows the rules for every repo (shown, greyed out) or has its own, with `Give <repo> its own` - starting as every repo's - and `Use the rules for every repo`; on `All repos`, each says `Can differ per repo` and which repos have their own. The rest - the comment/review authors to ignore, the merge-commit logins, and People - are the same for every repo (someone who never appears in a repo makes no difference there), and say so on a repo. A repo's own rules replace every repo's for that group, rather than adding to them, so one can drop a pattern that's wrong for it; a list emptied is kept (no commit ignored, no headline a merge). They're saved in `user-defaults.json` as `repoRules`, keyed by repo (`{ "acme/api": { "attention": {...}, "threadResolution": { "mode", "allow", "deny" }, "mergeCommitHeadlinePatterns": [...], "ignoreCommitPatterns": [...] } }`), its name matched whatever the case. The page follows each PR's repo's rules (Needs Attention, the Who column and detail pane's merge commits, the Conversations tab's thread policy); check-open-pr-updates.sh uses the two pattern lists of the repo it runs on (CHANGED: a change to a repo's patterns makes its next run compute its rows again, as a change to every repo's does). Which repo the drawer is on isn't saved: it opens on every repo's rules.
  - Backfill loads its status at page load and again each time its section opens; Background updates, Action log, People and Export load the first time their section opens (Action log and People reload each time it opens again - People not over unsaved edits).
- `Run script` (full run to refresh PR data)
  - PR number input accepts numeric IDs separated by commas, whitespace, or mixed delimiters
  - request payload maps form values as: `author` falls back to an empty string when no author is selected, and checkbox fields (`ackChanged`, `showReason`, `quiet`) are sent as booleans
- `Apply ack only` (ack updates only)
- `Undo ack` (undoes the Acks of the PRs in `PR number(s)`, as if they were never made)
- `PR number(s)`: a row's checkbox in the table adds its PR here and takes it out again (the checkboxes show what's in the field, typed numbers too); `Clear`, beside it, empties it, unticking them all. The checkbox in each section's column header ticks every row the section shows (with the filters applied), part-ticked when some are; with all ticked, it unticks them. PRs ticked in other sections stay ticked
- `Apply label` (applies an existing GitHub label to the PR number(s) in the same `pr-numbers` field the Ack buttons use). Under it, a line says which PRs that is (`Applies to 2 PRs: #912, #921.`, the first 8 then `and N more`), or how to pick some when there are none
  - the label dropdown is populated from `GET /view-prs/labels` for the currently selected repo; only labels already defined on the repo (via `gh label list`) can be chosen - there is no free-text/create-new-label input
  - `Reload labels` reloads the dropdown for the current repo
- a row's More menu (`More actions for PR #N`) › `Add label` applies an existing label to just that PR (excludes labels already on the row)
- `Apply filters (local)` (updates visible rows and persisted defaults without calling `/view-prs/run`)
- Tools › `Export` to build and export JSON from currently visible PR rows
- Settings › `Appearance` to pick the theme. It's saved in `user-defaults.json` as `theme` (so it stays after the browser is closed, and in another browser), with a copy in the browser that sets it before the page first draws
- Each section with more than one PR has a sort menu at the end of its table's header row (the arrows in the `Actions` header): date created, PR number or last updated, plus the date merged or closed in the Merged and Closed sections, and the order. Merged sorts by date merged and Closed by date closed by default; every other section by date created, newest first (rows saved before the script kept the date, 2026-11-13, use their `opened` activity event until their next refresh). A choice other than the default is saved with the section's preferences (`prSections` in `user-defaults.json`, as `{ "sort": { "by", "direction" } }`). With grouping by repo, the sort applies within each repo. `Restore default sections` (Settings › Appearance) leaves the sorts as they are.
- While you are working in a section (the pointer over it or a tooltip it opened, keyboard focus in it, or its row open in the detail pane), a refresh does not re-sort its rows, so a row does not move out from under you. New rows still go where the sort puts them, and rows that leave the section are removed. If the sort would now give a different order, the `Actions` header shows `Re-sort`. Otherwise the sort applies again a moment after you leave the section. Choosing another sort applies at once.
- With rows from more than one repo in view, each row says its repo before its number: the name alone (`web` for `acme/web`, in full on hover), or the full `owner/repo` when repos from different owners share a name. A long one is cut short rather than pushing the number onto a line of its own. Settings › `Appearance` › `Group rows by repo` (saved as `prRowsGroupByRepo`) puts each section's rows under a heading per repo, A-Z, keeping their order within it, and then the rows don't each say their repo - the pane's previous/next follows that order.
- Settings › `Appearance` › Sections › Icons and colours of the smart groups (folded under the table): each built-in smart group's icon (the custom sections' set, plus its own) and colour, saved with its other choices in `prSections` as `icon` and `tone` when they differ from its own; `Use the default` puts them back, and `Restore default sections` resets them too. The sections by status keep theirs, which match the status badges on rows.
- Settings › `Appearance` › Custom sections: sections you put PRs in yourself, like Flagged. Each has a name, an icon and a colour (blue, green, orange, red, purple or grey, each with its light and dark version), changed in place; up to 20, each with a name no other section has (ignoring case). A PR goes in or comes out of one from its More actions (`Add to …` / `Remove from …`), kept in the user state's `customSectionsByRepo` so every browser sees it; the sections themselves are saved in `user-defaults.json` as `customSections`. They're listed with the smart groups (last, open on page load), hold PRs of every status but not archived ones, and are shown, opened and moved like the others. Deleting one (after a question) removes its choices and place in the order and takes its PRs out of it.
- Settings › `Appearance` › Sections to hide PR table sections, choose which open when the page loads, and reorder them, saved in `user-defaults.json` as `prSections` (only what differs from the defaults) and `prSectionOrder` (every section's key, only when the order isn't the default). The table lists the smart groups and the sections by status under their own headings, and the move up and down buttons move a section among its own kind; the page and the pane's previous/next follow the order. `Restore default sections` puts back the order too, but not the sections' sorts. A hidden section isn't in the pane's previous/next or in Export; `View in table` for a PR that's only in hidden sections shows it in the detail pane. The filter bar's `Showing N of M PRs` adds how many of them are only in hidden sections. With every section hidden, the table says so and links to the setting. Changing a section's open-on-load choice also opens or closes it now, unless you've opened or closed it yourself since the page loaded. A copy in the browser lets the table draw with the choices straight away; without one (a new browser), the table waits for `user-defaults.json` to be read, so a hidden section never flashes up while the page loads (if it can't be read, the copy stays, or the default sections show). A setting is never saved when `user-defaults.json` can't be read first, since every save writes the whole file back
- Settings › `Background updates` to set how often each repo's background checks run and its priority (see the automatic background refresh above)
- Settings › `People`: everyone the app knows, a row each - the name to show, and every GitHub login that's them (the first is their main one). Replaced `Actor names` (2026-11-09), whose two lists - display names and login aliases - are moved over the first time the people are read: each alias joins the login it pointed to, and every other login is a person of its own (a name that was just the login again isn't kept). The old files are left as they were.
  - stored in `view-prs/data/actors.json` (`VIEW_PRS_ACTORS_FILE`; beside the old name cache by default): `{ "version": 1, "actors": [{ "id": "actor:alice", "name": "Alice Smith", "logins": ["alice", "alice-work"] }] }`. A person's id is made once, from their first login, and kept however their logins change; it can never be a login (GitHub's have no `:`)
  - when `/view-prs/data` sees a login no one has, a person is added for it, named as the data names them, else as GitHub does (`gh api users/<login>`). A person already there is never changed, so a name set in Settings stays - except to take a commit author named as they are (below)
  - each login has a field of its own, with `+ Add login` and an `×` to remove one - not one field split on commas, which broke apart a value with a comma in it (2026-11-10; until then, every save split such a value in two, and the data then added it back as someone new)
  - a commit author is a name or email that commits are listed under because GitHub didn't link them to an account (made with an email it doesn't know): the script records it as the commit's actor, and People adds it like a login, labelled `Commit author (no GitHub account)` - a value with a space, comma or `@`, which a GitHub login never has. One named exactly as one person (ignoring case and extra spaces) joins them, whether it's new or was added before as someone of its own (its id moves to them, as in a merge). With no one, or two people, of that name it stays someone of its own, to add to the person it is by hand; a row with a commit author whose name you've changed is left as it is
  - merging two people (one row given the other's login, the other row removed) records the removed one's id as moved to the one kept (`movedIds` in `actors.json`, `actorIdMoves` in `/view-prs/data`), so what was picked or kept under it - filters, saved views, rules, the change-detection lists check-open-pr-updates.sh reads, the Authors view's comments - becomes theirs; an id that's someone's again moves no longer
  - `GET /view-prs/actors` lists them and `PUT /view-prs/actors` (`{ actors: [...] }`) replaces them all. A save is refused when a login is in two people (ignoring case), when a person has no login, or when it would leave no one
  - edits stay on the page until `Save`; `Undo changes` puts back what's saved, and `Find` narrows the rows by name or login
  - while `actors.json` isn't valid JSON (a bad hand edit), no one is listed or added - the data still loads - and Settings › People says so; a save there keeps a copy of the old file beside it (`actors.json.unreadable-<time>`) before starting it again. A write that fails while adding people seen in the data doesn't fail the data read
  - a login the data spells in another case than a person's (`AHall` for `ahall`) counts as that person's
  - a save here, or someone new added, reaches open pages with their next poll: `actors.json` counts toward the data version, and `/view-prs/data-manifest` carries the names and logins (`actorMaps`) - before, they only changed with a reload
  - the page groups people by id (2026-11-09; until then by each person's main login): the author, assignee and approver filters, Review stats, the Authors view, the thread-resolution and change-detection lists, and saved views all pick a person by id, so renaming a person or changing their logins keeps what's picked. A login saved before ids is read as its person's id once the people load, and saved that way from then on; a saved view saved with logins is the one applied when its people are. `/view-prs/data` sends `actors` (each id and its logins) and `actorsMap` (each id's name, or the id when there's none - the page then shows the PR data's name, else the main login). Avatars, @-mentions and the conversations' checks (who started a thread, whether it waits on you) still compare GitHub's logins, the conversations with the login you're signed in as; elsewhere "you" is any of your logins
  - the Authors view's comments are kept under the person's id (`check-open-pr-updates.author-comments.json`); comments kept under any of their logins before are theirs, and move to the id the next time any comment is saved
- a row's Actions: `Ack` as a button, and in its More menu `Mark in review` / `Remove from in review`, `Flag` / `Remove flag` and `Update PR` (saved at once); whether a PR is in review or flagged shows as an icon in its Signals column
- per-row Notes editor saved to `check-open-pr-updates.user-state.json` via `POST /view-prs/notes`
  - note `createdAt`/`updatedAt` values are normalized to UTC second precision (`YYYY-MM-DDTHH:mm:ssZ`) so persisted user-state remains schema-valid
- The `Authors` view's manual comments editor, saved to `check-open-pr-updates.author-comments.json` via `GET/POST/PUT /view-prs/author-comments`
- how current each row is, and when each repo was last checked (see [Freshness](#freshness))
- `YOUR LAST ACTIVITY` / `MERGED AT` date cells show five small gray indicator boxes per row for saved notes fields (custom comments, other notes, PR difficulty, stories, analysis); boxes are filled when data exists and outlined when empty, and the difficulty box displays the saved numeric level when present
- per-row `View PR JSON details` modal with four expanded-by-default sections:
  - `Data File Entry`
  - `PR Detail File`
  - `User State Entry`
  - `PR Diff`
- per-row `View PR JSON details` modal supports:
  - syntax-highlighted diff rendering
  - `Copy diff` (raw diff only)
  - `Copy all` (AI-chat-friendly combined payload including data file entry, pr-detail file entry, user-state entry, diff metadata, and full diff text)
  - keyboard and modal-accessibility behaviors: Escape closes the dialog, backdrop click closes the dialog, and Tab/Shift+Tab keep focus cycling within the dialog while open
- each modal section (`Data File Entry`, `PR Detail File`, `User State Entry`, `PR Diff`) has its own internal scrollbar for large payloads

Export behavior (Tools › `Export`):

- Field picker supports mixed data-file and user-state fields in any combination.
- The fields are listed under `Data file` and `User state`, each with how many are chosen, as nested lists: each object in the data (`data`, `notesByPrNumber`) is a group, folded until you open it, with a checkbox for all of its fields - ticked when every one is chosen, part-ticked when some are - and how many are chosen (`12 of 34`). A group holding only one other group shows as one row (`a.b`). A field that's a plain value in some PRs and an object in others (`notesByPrNumber` for a PR without notes) is in its group as `(as one value)`: choosing it exports the whole object.
- Export scope uses what is currently visible in `PR data`:
  - applies active local filter values,
  - includes only PR rows inside expanded sections (`Open PRs`, `Draft PRs`, `Closed PRs`, `Latest Merged PRs`),
  - excludes rows in collapsed sections.
- Export actions:
  - `Preview JSON` renders the payload in-page,
  - `Copy JSON` writes payload to clipboard,
  - `Download JSON` saves payload as a local `.json` file.
- Export field selections are persisted in `data/user-defaults.json` when using `Preview JSON`, `Copy JSON`, or `Download JSON`, and re-applied when the Export section is rebuilt.
- Export profiles: a chip per profile, above the field controls, chooses its fields in one click (its fields show on hover); the profile whose fields are chosen is pressed, and clicking it again puts back the fields chosen before you applied it (or every field, when there were none to go back to). `Save as profile` names the chosen fields while no profile has them (another profile's name can't be reused, whatever its case). Once you change a field after applying a profile, it shows `(modified)` with `Update "name"` to save the change into it. `Manage export profiles`, below the export buttons, lists each profile with its fields, and `Rename`, `Update to chosen fields` and `Delete`; a deleted profile can be put back where it was with `Undo`, until you delete another. Profiles are saved in `user-defaults.json` (`exportFieldProfiles`) and kept as the filter bar's saved views are: the same in every browser, read again when the window regains focus, a change applied to the profiles as saved then, and one that can't be saved undone on the page, which says so.
- A chosen field the loaded data doesn't have (from a profile, or the saved choice) is listed after the rest as `name · not in the loaded data`, so it can be unticked.

The detail pane's Notes tab holds your own notes on the PR:

- `Comments`: rows of author, tone (positive, negative, neutral) and note
- `Other notes`
- `PR difficulty` (1-5)
- `Stories`: one row per story, a name such as `US12345` and its URL
- `Analysis of PR`

Each field shows read-only, with an `Edit` button (`Add` while it's empty) that turns it into inputs with their own `Save` and `Cancel`. Saving a field saves it alone: the other fields keep what was saved, so an unsaved edit in another field stays unsaved. A field's `Save` is enabled only once it differs from what's saved; a comment row with neither an author nor a note doesn't count and isn't saved. Notes saved elsewhere (another window) while the PR is open show up after the next refresh, so saving one field never writes the others back as they were; a field you're editing keeps what you typed. Stories show their names (or URL, without one), each with a button opening its link - only for `http(s)` addresses. Unsaved edits survive switching to another pane tab.

Stories are persisted in user state as `stories: [{ name, url }]`. Notes saved before stories existed kept names (`rallyStories`) and URLs (`rallyLinks`) in two separate lists; those are read as stories, paired by position, and saved in the new shape on the next write.

The `Authors` view's manual comment fields include:

- comment text (textarea)
- sentiment (`positive`, `negative`, `neutral`)
- save comment
- inline edit for any saved comment

Unsaved manual-comment drafts and inline edits in the `Authors` view are preserved across internal rerenders and pause auto-refresh until they are saved, canceled, or explicitly discarded.

Saved manual author comments are grouped by `authorLogin` in `data/check-open-pr-updates.author-comments.json`, include `createdAt` and `updatedAt` timestamps, and are loaded lazily for the selected author.

Protected-write and backup behavior for `check-open-pr-updates.author-comments.json` matches existing protected state files:

- destructive clears and large shrink operations are blocked by default unless `VIEW_PRS_ALLOW_DESTRUCTIVE_WRITE=true`
- every successful write creates backup snapshots in `data/backups` with retention pruning

The page calls:

- `POST /view-prs/run`
- `POST /view-prs/ack` (acknowledgment-only updates; no full PR refresh)
- `GET /view-prs/labels?repo=<owner/name>` (list a repo's existing GitHub labels, for the label picker)
- `POST /view-prs/labels/apply` (apply an existing GitHub label to one or more PR numbers)
- `POST /view-prs/notes` (persist notes for a specific PR)
  - Like the server's other user-state writes (conversation confirmations), it reads and writes the file under the script's user-state lock (`check-open-pr-updates.user-state.lock`, `USER_STATE_LOCK_DIR`), so a script run's Ack change and a save can't overwrite each other. It waits up to 3 seconds for the lock, and passes over one more than a minute old (left by a script that stopped early).
- `GET /view-prs/author-comments?authorLogin=<login>` (fetch manual comments for selected author)
- `POST /view-prs/author-comments` (create a manual author comment)
- `PUT /view-prs/author-comments` (edit an existing manual author comment)
- `GET /view-prs/diff?repo=<owner/name>&prNumber=<number>` (read cached PR diff; refreshes when the commit fingerprint changes - for a merged PR that fingerprint depends only on the commit set, so it never changes again once merged)
- `GET /view-prs/user-defaults` (read persisted default filter/visibility/attention overrides)
- `PUT /view-prs/user-defaults` (save persisted default filter/visibility/attention overrides)
- `GET /view-prs/data` (load persisted data for display)
- `GET /view-prs/data-meta` (lightweight data-version polling)
- `GET /view-prs/data-manifest` (per-PR row-version manifest for selective polling, with the user state's Acks, Ack history, flags and confirmations)
- `POST /view-prs/data-delta` (retrieve only changed PR rows by PR number)
- `GET /view-prs/scheduler` (scheduler state, including `activePrNumbers` for per-PR in-progress indicators)
- `GET /view-prs/dispatcher/settings` (the repos checked in the background, and each check's default interval and priority, for Settings › Background updates)
  - The same per-row spinner also lights up while a user-initiated Ack, Clear, `↻ Update`, or `+ Label` request is in flight for that PR (independent of the scheduler's own `activePrNumbers`), and clears once that request settles (success, failure, or error) - so a row stays visibly busy for exactly as long as its own request takes.
  - Also includes `quickCheckIntervalMinutes`, `mergedFullSweepIntervalMinutes`, `lastQuickCheckAt`, `lastQuickCheckError`, `lastMergedDrainAt`, `pendingOpenCount`, and `pendingMergedClosedCount` for the two-tier scheduler described above.

Selective polling behavior:

- The UI still checks `GET /view-prs/data-meta` first for a lightweight file-version change signal.
- When the server advertises manifest support, the UI then compares `GET /view-prs/data-manifest` row versions against the last rendered payload.
- Only changed PR numbers are fetched through `POST /view-prs/data-delta`, reducing unnecessary full-data reloads for row-local changes such as labels or notes.
- If manifest support is unavailable or a delta request fails, the UI falls back to the existing full `GET /view-prs/data` refresh path.

PR descriptions (the detail pane's Description tab):

- Fetched by the server with `gh pr view <number> --json body` the first time a PR's tab is opened (`GET /view-prs/pr-description?repo=&prNumber=`), for any PR the page has, archived ones included; not fetched by the script, so every PR has one straight away.
- Kept per PR in `view-prs/data/pr-descriptions` (`VIEW_PRS_PR_DESCRIPTION_DIR`), with the PR's `sourceUpdatedAt` it was fetched for: the copy is used until that changes (editing a description moves it, at the PR's next full refresh). The page also keeps the last 12 it showed.
- A fetch that fails shows the copy, saying it couldn't be refreshed and offering to try again; with no copy, the tab says why and offers to try again.

Images and videos uploaded to GitHub (in descriptions and comments - the pane's Description, Conversations and Activity tabs):

- GitHub serves them (`https://github.com/user-attachments/assets/<id>`) only to someone signed in, or through short-lived signed links, so the page can't load them itself: the server fetches each with your gh login (`GET /view-prs/attachment?url=&repo=&prNumber=`) and keeps it in `view-prs/data/pr-attachments` (`VIEW_PRS_ATTACHMENT_DIR`) by its id, so each is downloaded once.
- It tries the link with your gh token - sent only to GitHub, or the PR's GitHub Enterprise host, not on to the storage GitHub redirects to - then, if that's refused, the signed link to the same file in the PR's rendered description, comments and reviews from GitHub's API. Nothing but GitHub's own file hosts is fetched - a link found in a comment or a redirect included - so a comment can't point the server elsewhere. A PR's attachments share one fetch of its rendered bodies for a few minutes. Only images and videos (up to 50 MB) are served, from the kept file (so a video can be played from part way), with headers that stop one running as a page if opened on its own.
- A bare attachment link alone on its line is shown as a video player, as GitHub does. An image that can't be fetched shows as a broken image; links open in a new tab.

Local clones (each PR's branch on this computer):

- Settings › `Local clones` takes the folder each repo is cloned in (a path copied with its quotes works too; `PUT`/`DELETE /view-prs/local-repos` with `{ repo, path }` / `{ repo }`). A folder is saved once git finds one of its remotes is that repo; the section says how many branches and worktrees it found, or why it can't read it. They're kept in `data/local-repos.json` (`VIEW_PRS_LOCAL_REPOS_FILE`), not `user-defaults.json`, as the paths only mean something on this computer.
- `Find clones in a folder` searches a folder - itself and up to three levels down (worktrees kept beside a `main` folder, grouped by owner: `<folder>/<owner>/<repo>/main`), skipping hidden folders, `node_modules`, `vendor` and build output, and at most 2000 folders - for clones of the repos the page knows of (`POST /view-prs/local-repos/find` with `{ folder, repos }`; it saves nothing). A clone is a folder with a `.git` folder; a worktree, whose `.git` is a file, is skipped, as its clone is found too - except a folder named `main`, which in the common bare-repo layout (a `.bare` folder with a `main` worktree beside the others) is where the clone is used from. Each is listed with `Use`, and `Use all` saves the first found of each repo with no clone saved, or whose saved one can't be read (a folder named `main` first). In either field, `~` is your home folder, as in a terminal.
- For each PR the server finds the local branch tracking the PR's branch on one of the repo's remotes (or its pull ref, as `gh pr checkout` sets up a fork's PR), else a branch of the same name with no upstream - not for a fork's PR, whose branch name says nothing about this repo's branches (one from a branch named as its base, a fork's `main` into `main`, is taken to be a fork's) - and the worktree it's checked out in (`GET /view-prs/local-branches`).
- Ahead and behind compare it with the PR's newest commit as the dashboard last fetched it, not with the clone's copy of the remote branch (as old as its last `git fetch`): nothing is fetched into the clone unless you ask. When that commit isn't in the clone, it's behind by the PR's commits after the local one (`3+ behind`: merges from the base branch aren't counted), or, when the local commit isn't one of the PR's, `Differs from GitHub`. A row fetched before 2026-11-13 doesn't have the PR's newest commit (`headOid`) until the PR is fetched again (a merged PR's row is reused until it changes), so it compares with the newest commit it has - the same, unless the branch's newest is a merge from the base, which a row's commits leave out. A count git can't work out yet is asked again at the next check, so a `git fetch` makes it exact - for an open PR, the pane's `Fetch` (shown only then; `POST /view-prs/local-branches/fetch`) does it: `git fetch --no-tags` of the PR's branch (a fork's pull ref) from the remote its local branch tracks, else as Check out chooses, then checks again. Only git's objects and remote-tracking refs change - no files, no local branches - and not while a checkout in the same clone runs. If the PR's newest commit still isn't there after (pushed over since the dashboard fetched the PR), it says so: update the PR.
- The rows show `Local · 2 behind` (in the attention colour when behind), with where it's checked out on hover; the pane's header says `On this computer:` with the branch, the count and the worktree's folder, with three buttons for the worktree (`POST /view-prs/open-folder` with `{ repo, path, with }`; only the clone's own folder or one of its worktrees, and only from this computer): `Open in editor` (`with: "editor"`, also `POST /view-prs/open-in-editor`) runs `code` on it - which has to be on your PATH (VS Code's `Shell Command: Install 'code' command in PATH`) - or your editor command; `Terminal` (`"terminal"`) opens your terminal command, else Windows Terminal (a Command Prompt without it), macOS's Terminal or `x-terminal-emulator`, in the folder; and `Explorer`/`Finder` (`"files"`) shows it in Explorer, Finder or, elsewhere, the file manager `xdg-open` opens. Each button's hover text says what it starts.
- `Open worktrees with` in Settings › Local clones (once a clone can be read) takes this computer's editor and terminal commands, one for every repo (`PUT /view-prs/local-repos/open-with` with `{ openWith: { editor, terminal } }`, from this computer only; kept in `local-repos.json` beside the repos, and given by `GET /view-prs/local-repos` and `GET /view-prs/local-branches` with the server's `platform`). Each runs as the checkout commands do (below) - in an interactive shell, Git Bash on Windows, in the folder - given it as `{folder}` (`$VIEW_PRS_FOLDER`), added at the end when the command doesn't name it: `cursor`, `subl`, `zed`, `open -a iTerm {folder}`, `wezterm start --cwd {folder}`. It should start the editor or terminal and return: still running after 3 seconds counts as started, and an exit that isn't 0 is reported (127 as a command your shell doesn't know). `Check commands` there checks them as the checkout commands are checked.
- A PR checked out in a worktree - merged and closed ones too, whose worktrees may still hold work - has a line under the pane's header for the worktree's uncommitted changes, when it has any: `Uncommitted: 1 staged, 2 changed, 3 new` (a file staged and changed again counts as both; a new folder once), with each file on hover as `git status --short` prints it (the first 50), and conflicts - a merge or rebase stopped part way - in the attention colour. One `git status` in the pane's PR's worktree only (`GET /view-prs/local-branches/changes?repo=&number=`), as it's too slow for every row: when the pane opens, when the local branch changes, when the window's focused again and every minute while the page shows. The server finds the worktree itself, never from a folder the page names, and runs it with `--no-optional-locks`, so it never takes the index's lock from your own git. A worktree whose folder was deleted without `git worktree remove` says `The worktree can't be read`, with why on hover. A worktree stopped mid-rebase (on a conflict, or at an edit), which git lists as detached, is still its branch's: the pane says `rebase in progress` after its folder (how to finish it on hover), and Check out answers with that worktree rather than making another. A `git status` that takes over 45s says so.
- Your own PR's local commits GitHub doesn't have are `not pushed`, in the attention colour, in place of `ahead` - `Local · 2 not pushed, 1 behind` in the row's chip and the pane (any PR of yours, merged and closed too: work never pushed). They're the commits on neither the PR's newest commit as the dashboard last fetched it (when that's in the clone) nor the clone's copy of the remote branch the local one tracks (`refs/remotes/<remote>/<branch>`), so a push from this clone counts at once, before the dashboard has fetched the PR again - it's then still `2 ahead`, not in the attention colour, with that said on hover. Not for a branch found by its name alone, nor when the clone has neither to compare with (a fork's PR tracking its pull ref, whose newest commit isn't fetched); someone else's PR says `ahead` as before. The PR is yours when its author is you (Settings › People: any of your logins).
- An open PR whose local branch is behind, with nothing ahead, has `Pull` in the pane (`POST /view-prs/local-branches/pull` with `{ repo, number }`), which asks first and then fast-forwards it - never a merge or rebase. Only for a branch tracking the PR's branch (not one found by its name alone), not differing from GitHub, with no rebase under way and, when checked out, no uncommitted changes (staged, changed or conflicted; new files are fine - git stops if the pull would overwrite one) - checked again by the server before anything changes. The PR's branch is fetched as `Fetch` does; then, in its worktree, `git merge --ff-only`, or for a branch not checked out its ref is moved (only from the commit it was read at). A branch with commits the PR's branch doesn't have is refused, with nothing changed. One checkout, fetch or pull per clone at a time.
- An open PR that isn't checked out in a worktree has `Check out` in the pane's header (`POST /view-prs/local-branches/checkout` with `{ repo, number }`; one checkout per clone at a time), and then `Open in editor`. With plain git, the default, the PR's branch is fetched from the repo's remote (`origin` if it's one of the repo's, else the first that is) into a branch of the same name tracking it, in a worktree beside the clone, `<clone>-<branch>` (`/` as `_`), unless the repo's settings give another folder; a fork's PR has no branch on the repo's remotes, so its pull ref is fetched into `pr-<number>`, tracking it as `gh pr checkout` does; a local branch the clone already has for the PR is checked out as it is. A folder already there, or a branch of that name tracking something else, is left alone, and git's own words say why it failed. `Check out`'s hover text says which of these it will do, as the server decided it (`GET /view-prs/local-branches`' `plans`): the repo's command or git, and for a local branch, that it's taken as it is (with how far behind), the PR's newer commits not fetched. While it runs, the button counts the seconds; what a checkout that failed or warned printed is kept under the line (`What the checkout printed`).
- A local branch found only by having the PR's branch's name - tracking nothing, so perhaps not the PR's code (one a checkout command made from a default branch, say) - is marked `same name only`, in italics and never in the attention colour, in the row's chip and the pane.
- An open PR whose repo has no clone on this computer says `Not on this computer` in the pane (or `the clone can't be read`, with why on hover, for a saved one that can't be), with `Copy checkout command`: plain git to paste into bash, zsh or Git Bash (it joins the commands with `&&`, which Windows PowerShell 5.1 hasn't got) in a clone of the repo, wherever it is - the PR's branch fetched from `origin` into a branch of the same name tracking it (a fork's pull ref into `pr-<number>`, as `gh pr checkout` does), in a worktree at `../<repo>-<branch>`, as Check out's git does it, so a shallow or single-branch clone works too. It assumes the clone's remote for the repo is named `origin`; the commands are in the button's hover text. On the page opened from another computer over plain http (`VIEW_PRS_HOST`), which browsers give no Clipboard API, it copies the older way; where nothing will copy, the commands are shown under the line to select.
- Each repo's `Check out PRs with` in Settings › Local clones (`PUT /view-prs/local-repos/checkout` with `{ repo, checkout }`, kept in `local-repos.json`; `Copy from` fills it in from another repo's) says how its worktrees are made, with nothing assumed about your own tools. As its commands run on this computer as you, they can only be changed from this computer, even with the server opened to the network (`VIEW_PRS_HOST`):
  - `Checkout command`: your own command instead of git, like `my-checkout {branch}` - run in an interactive shell (your `$SHELL` if it's bash, zsh or ksh, else bash; Git Bash on Windows, found from git's own folder, never Windows' `bash.exe`, WSL's), in the clone's folder, so your rc file's aliases and functions work as in a terminal. What the shell prints as it starts (your rc file's greeting, say) is left out of what the dashboard reads and shows - each run prints a marker line once the shell has started, and only what comes after it counts (all of it, when the shell stops before then, to show why). It has to leave a worktree of the clone with a branch tracking the PR's branch (`refs/heads/<branch>`, or a fork's `refs/pull/<number>/head`) on the repo's remote; if it fails, or finishes without one, or makes a branch that tracks nothing (one made from a default branch, say), Check out says so, with what it printed. It's used for forks' PRs only if `Use it for forks' PRs too` is ticked (git makes them otherwise), and not when the clone already has a local branch for the PR (git checks that out as it is).
  - `After git makes a worktree, run`: a command run in each worktree git makes (to link or install, say); if it fails, the worktree stays, with a warning saying why.
  - `Folder for git's worktrees`: where git puts them, relative to the clone's folder or a full path (`~` your home folder), never inside the clone's folder - `{branch}` the branch's name with `/` as `_`, `{clone}` the clone folder's name; `../{clone}-{branch}` unless set.
  - `Clean up: list command` and `Clean up: remove command`: your own commands for Clean up (below), run as the checkout command is. The list command is given the clone as `{clone}` and prints the worktree folders it would remove, one a line, and nothing else on stdout (what it prints on stderr is shown), exiting 0. The remove command removes one, given as `{worktree}` with its branch as `{local}` - and its branch too if you want that gone, as the dashboard leaves the branch to it; it mustn't prompt.
  - `Variables`: `NAME=value` lines (`export` and quotes as in a shell are fine) given to all the commands.
  - `Check commands` (`POST /view-prs/local-repos/checkout/check`, from this computer only) starts your shell as Check out would and says whether it knows each command's first word (past any `NAME=value` words) - a function, an alias, a file - or that it doesn't, as when the rc file that defines it isn't one your interactive shell reads. A placeholder inside single quotes is warned of as you type, and a worktree folder that would be inside the clone's (relative, not starting with `../`) is refused when saved.
  - In a command, `{branch}`, `{number}`, `{repo}`, `{remote}`, `{ref}` and `{clone}` are the PR's (and `{local}` and `{worktree}`, the new branch and its folder, in the after-command), quoted for you - so not inside quotes of your own, where they'd be taken as written; scripts get them as `VIEW_PRS_BRANCH`, `VIEW_PRS_NUMBER`, `VIEW_PRS_REPO`, `VIEW_PRS_REMOTE`, `VIEW_PRS_REF`, `VIEW_PRS_CLONE`, `VIEW_PRS_LOCAL_BRANCH` and `VIEW_PRS_WORKTREE`, with `VIEW_PRS_IS_FORK` (`1` for a fork's PR) and `VIEW_PRS_HEAD_OID`.
- Each saved clone has `Clean up after merged and closed PRs` in Settings › Local clones, from this computer only. `Look` lists (`GET /view-prs/local-repos/cleanup?repo=`) the local branches of the merged and closed PRs on the page (found as the rows find them), with the worktrees they're checked out in - or, with the repo's list command, the worktrees it prints that are the clone's (other lines are left out, and said so). Each is safe to remove, or kept with why: a PR of its branch still open (a fork's PR's `pr-<number>` included, which tools looking for a deleted remote branch may take for one), a long-lived branch (the base of a PR on the page, or one more than one PR has come from - `develop` into `main`, say), the clone's own folder, a locked worktree, a rebase under way, uncommitted changes (new files too: they'd be lost), a branch found by its name alone, or commits not on GitHub (as `Not pushed` counts them; when the clone can't tell, it's kept). A branch no PR on the page has - one the list command printed - isn't checked for what's pushed, and says so. Below the list, `Everything else in the clone` (`others` in the same answer) lists every other local branch and worktree of the clone, checked the same way, with what isn't on GitHub counted by git itself (a branch with nothing of its own says so; one made from the default branch, as `git worktree add -b x path origin/main` makes it, isn't taken for the default branch). `Remove` asks first, in the row: the button becomes Cancel and `Yes, remove` appears below it, so a double click can't confirm (`POST /view-prs/local-repos/cleanup/remove` with `{ repo, branch, worktreePath }`). One that isn't safe has `Remove anyway…`, confirmed the same way and saying what's lost for good (uncommitted changes, commits not on GitHub); it sends `force: true` and the reasons it showed, and the server removes it only if those reasons are still the same, by `git worktree remove --force` or the remove command with `VIEW_PRS_FORCE=1`. The clone's own folder and a locked worktree are never removed. Each item shows its newest commit (age and subject), and `Deleted on GitHub` when its remote branch is gone (deleted, usually once its PR merged, and pruned by a fetch); the list is the safe ones first, then the oldest, and the rest of the clone the oldest first. Tick several (or `Select all safe`) and `Remove selected` removes them one by one after one confirm, which names those that aren't safe. Each removal is listed with `Restore` (`POST /view-prs/local-repos/cleanup/restore` with `{ repo, branch, oid, remote?, merge? }`, as Remove returned it in `restore`): it puts the branch back at the commit it was at, with its tracking settings, if no branch of that name exists and git still has the commit - not the worktree's folder or uncommitted changes. Remove sends `listed` (which list it came from), and the server checks that one item again - not the whole clone - and refuses one that's gone, changed branch, or moved between the lists. Otherwise it removes it only if it's still safe: the worktree by the repo's remove command, else `git worktree remove` (never forced; one whose folder is gone, `git worktree prune`), then, by git, the branch - only from the commit it was listed at - with its tracking settings. One at a time per clone, with Check out, Fetch and Pull.
- Three git calls per clone read every branch and worktree, shared for 10 seconds; a count between two commits is worked out once. The page asks on load, every minute, when its window is focused again and when the data changes.

Tracked branches (branches with no PR):

![The Tracked Branches section beside a branch open in the detail pane](docs/screenshots/tracked-branches.png)

_Tracked branches: each branch's worktree and status, with the selected branch's actions and commits in the detail pane._

- The `Tracked Branches` section, first among the smart groups (hideable, reorderable and given its own icon in Settings › Appearance like them), lists branches you chose to follow that have no PR. It's there once a clone is saved, or a branch is tracked. Its `Track a branch` button - and the header's "N local branches with no PR" while it's closed, and the Add popover's `Branch with no PR` tab - lists a saved clone's local branches that no PR on the page has and that aren't tracked already (`GET /view-prs/local-repos/branches?repo=`), checked out or not: first its main branches, marked `main branch` - the repo's default branch (from the clone's `origin/HEAD`, else `main` or `master`) and open PRs' base branches - then the rest, newest commit first. The header's count leaves the main branches out. `Track` adds one (`POST /view-prs/tracked-branches` with `{ repo, branch }`); the row's `×` stops tracking it (`DELETE` with the same), leaving the branch alone, and `Undo` for a few seconds after puts it back as it was, note and all (`POST` with the entry and `restore: true`). With more than six branches to pick from, a filter box narrows them by name or newest commit's subject.
- The list is `trackedBranches` in the sources file (`{ repo, branch, base?, note?, addedAt }`; `PATCH /view-prs/tracked-branches` with `{ repo, branch, base?, note? }` changes the base or note; the pencil by a row's name, or its note icon, writes the note), so each computer's data folder keeps its own. It changes which branches are shown, not which PRs are fetched.
- Each row says where the branch is (its worktree's folder, `Not checked out`, `Branch not found`, or `Not on this computer` without a clone of its repo), and its state from the clone, with nothing fetched (`GET /view-prs/local-branches`' `branches`, keyed `repo:branch`): uncommitted changes in its worktree (`GET /view-prs/tracked-branches/changes`, a `git status` per tracked branch that's checked out, every minute), commits on none of the repo's remote branches (`Local only` or `not pushed`; asked of git again only when the branch's commit or the clone's remote branches change) - or, for one tracking no remote branch, `On a remote branch` when commits of its own are on one (not when it's still where its base was), behind the remote branch it tracks or that branch gone, ahead/behind its base (the default branch unless the entry names one, compared with the clone's copy of it on the remote) - `No commits yet` while it's on its base's commit, or `All in main · 3 behind` when it has nothing of its own and is behind (never committed to, or merged), its newest commit, and a PR that has since opened for it. `Editor` and `Terminal` open its worktree as the pane's buttons do.
- A click on a branch's row (or its name) opens it in the detail pane, in place of a PR (a PR selected takes its place again; clicked again, or `×`, it closes). ↑/↓ (or j/k) while focus is in the table move to the next or previous branch, and Esc clears it, as in the PR sections. What the pane shows, a PR or a branch, is kept for the tab, so a reload opens it again (a new tab starts with none). One no longer in the data, such as an archived PR or an untracked branch, is dropped, and untracking the branch shown closes it. The pane shows its repo, base, where it's checked out, its state, its note, `Open in editor` and `Terminal`, and its commits since it left its base (`GET /view-prs/tracked-branches/commits?repo=&branch=`, newest first, up to 100) - each with its author and age, `not pushed` when it's on none of the repo's remote branches, and a link to it on GitHub when it is. A main branch (its own base), or one whose base the clone hasn't got, lists its newest commits instead. A commit opens to the files it changed, with lines added and removed (`GET /view-prs/tracked-branches/commit-files?repo=&oid=`; a merge against its first parent). The pane also has the row's `Fetch`, `Pull` and `New branch`, and `Explorer` (`Finder` on a Mac, `Files` on Linux) beside `Open in editor` and `Terminal`. `Check out`, for a branch not checked out anywhere, offers a new worktree beside the clone (its folder shown) or `git switch` in the clone's own worktree (only when that has no uncommitted changes), defaulting to the repo's choice for new branches and saving the one used (`POST /view-prs/tracked-branches/checkout` with `{ repo, branch, mode }`; a new worktree runs the repo's after-command too). `Change base` picks the branch it's compared with from the clone's local and remote branches, or back to the default branch (`PATCH /view-prs/tracked-branches` with `{ repo, branch, base }`). `Create PR` opens GitHub's compare page for the branch against its base, once the branch is pushed (until then it's disabled, saying to `git push -u origin` it). It lists the uncommitted files in its worktree (new, staged, changed or in conflict), and its up and down arrows step through the tracked rows shown.
- A row's Fetch (the circular arrow, for a branch tracking a remote branch) fetches that branch so its behind count is current, changing nothing else (`POST /view-prs/tracked-branches/fetch` with `{ repo, branch }`).
- A row's Pull (the down arrow, for a branch tracking a remote branch) asks first, then fetches that branch and fast-forwards the local one to it (`POST /view-prs/tracked-branches/pull` with `{ repo, branch }`): in its worktree with `git merge --ff-only`, or by moving the ref when it isn't checked out. Nothing changes when the branch has commits of its own, its worktree has uncommitted changes or is mid-rebase.
- New branch - a row's branch button, or `New branch…` in Track a branch, which starts from any of the clone's branches, local or remote (`?starts=1` lists them) - makes a branch from it (`POST /view-prs/tracked-branches/new` with `{ repo, name, start, fetch, mode }`): fetched first unless unticked, so it starts from the newest on GitHub, tracking nothing (push it with `git push -u`). It goes in a new worktree at the repo's worktree folder (Settings › Local clones, `../{clone}-{branch}` by default; the after-command runs there), or with `Switch the clone` the clone's own folder switches to it (`git switch -c`, refused with uncommitted changes there). The choice is kept per repo (`newBranch` in `local-repos.json`) and offered first next time. The form says where it'll go as the name is typed (the worktree folder, or the clone's), and why a name won't do (taken, or one git refuses) before it's tried. Fetching first never leaves a local branch's own commits out: its remote branch is used only when ahead of it. The new branch is tracked, compared with the branch it started from, and the message after has `Open in editor` and `Terminal` for it. The page's search (name, repo, note, newest commit) and repo filter apply; the other filters are about PRs.

PR diff caching behavior:

- Diff files are stored at `view-prs/data/pr-diffs`.
- Each PR writes to its own file (repo + PR number key).
- Diff refresh is queued in background after data loads/runs so it does not block normal UI/API requests.
- Diff is re-downloaded only when that PR's commit fingerprint changes (for example, additional commits).
- If a PR exists only in `data/pr-diffs` (and not in `check-open-pr-updates.data.json`), the server synthesizes a fallback merged row titled `Git Diff only` so the PR remains visible in the table.
- The per-PR JSON modal includes this diff payload via the `/view-prs/diff` endpoint.
- The per-PR JSON modal includes this diff payload via the `/view-prs/diff` endpoint and can copy either raw diff-only or all modal data in a chatbot-friendly format.

Response payload includes:

- `ok`
- `command`
- `output`
- `stderr`
- `error` (on failure)

Ack-only response payload includes:

- `ok`
- `command`
- `output`
- `stderr`
- `refreshedPrs`
- `refreshErrors`
- `error` (on failure)

Dependency health response includes:

- `ok`
- `commands` (per-command availability)
- `packages` (per-package availability)
- `missingCommands`
- `missingPackages`
- `missing`

Example healthy response:

```json
{
  "ok": true,
  "commands": {
    "bash": true,
    "gh": true,
    "jq": true
  },
  "packages": {
    "marked": true
  },
  "missingCommands": [],
  "missingPackages": [],
  "missing": []
}
```

Example missing dependency response:

```json
{
  "ok": false,
  "commands": {
    "bash": true,
    "gh": false,
    "jq": true
  },
  "packages": {
    "marked": false
  },
  "missingCommands": ["gh"],
  "missingPackages": ["marked"],
  "missing": ["gh", "npm:marked"]
}
```

## Date Columns

### Activity Column

The Activity column shows how long ago, in two short lines:

- **Author**: the PR author's last activity - their latest event in the PR's activity (a commit, comment, review...), the same events the detail pane's Activity tab lists. `–` when none is recorded.
- **You**: your own last activity on the PR (the `baseline` field), shown only when you have any.

The tooltip has both exact times, when the PR merged or closed, and how current the row is (see [Freshness](#freshness)). The ages are underlined (dotted) when an open PR is stale, and dimmed while its details are behind GitHub.

### Freshness

An open or draft PR's row has two ages, both in its Activity tooltip:

- **Summary confirmed**: what the collapsed row shows - title, labels, size, CI, mergeability, viewed files, open conversations - as of its repo's latest live summary (the listing with each quick check, every 5 minutes by default), or the last run that refreshed it when that's newer or the PR wasn't listed: a full fetch, or a full run that reused the row (it takes the listing's title, labels and size and fetches the CI; when that CI fetch fails, the run doesn't count).
- **Details fetched**: reviews, approvals and activity, from its last full fetch (`fetchedAt`).

It's **stale** - the Activity ages underlined (dotted), "Stale" in the tooltip - when its summary hasn't been confirmed for about two of its repo's quick-check intervals (plus a minute), or its repo's last listing failed. A repo with no background updates isn't checked, so its rows say `Not checked automatically` instead of going stale. A repo whose background updates are paused after repeated failures (its circuit breaker) says until when, instead of just "not confirmed recently". The interval is each repo's own, whether or not it's listed (with the live summary off, say). Merged and closed rows only change when GitHub says they did, so they're never stale; their tooltip has when their details were fetched.

While GitHub has activity newer than the row's details, or the quick check has queued the PR, the row shows `Details updating` under its title and its Activity ages are dimmed: its summary is current, its reviews, approvals and activity update when the queued refresh runs. A PR that a complete listing no longer has (merged or closed since) shows `No longer open` - and the quick check queues it as a merged/closed change, so it's fetched again within a minute or two whenever it merged (the quick check's own listing of merged PRs only reaches back a few days of merges) - until its refresh moves it. One that can't be fetched (access to it lost, say) leaves the queue after its failed run, and is queued again only after 6 hours, so it doesn't fail every run of its repo.

A row whose last refresh failed shows `Couldn't refresh · data from 2h ago` under its title (the age of its last full fetch), with why on hover - the error, when, and since when its repo's refreshes have been failing - and `Retry`, which updates just that PR (as its menu's `Update PR`; disabled while it's being fetched). That's a row not fetched since its repo's last refresh failed that the refresh would have fetched - an open or draft PR queued for an update (changed on GitHub), or not fetched in full for 4 hours (the script's default `VIEW_PRS_OPEN_REVALIDATE_SECONDS`); the rest it would have left as they were, so they aren't out of date - or one of the PRs a refresh of chosen PRs failed on. A PR added on its own that couldn't be fetched (deleted, or no longer visible to `gh`) shows `Couldn't fetch` instead. It goes once the row is fetched again. The server keeps each repo's last failed refresh until one works (`refreshFailureByRepo`, saved with the scheduler state; a refresh of chosen PRs clears just those) and sends it, with the PRs that couldn't be fetched, in the live scheduler state (`refreshFailures`, `unreachablePrs`), so rows change without a reload.

The header's status pill measures each repo shown against its own schedule (its quick check's interval in Settings › Background updates): with one repo it says when it was checked (`Checked 3m ago`); with several, `Checked on schedule` while none is overdue, else the one that is (`acme/api checked 2h ago`, or `acme/api check failing` / `acme/api paused`, as its last check can be recent) or how many (`2 repos overdue`) - so a repo checked hourly doesn't look late beside ones checked every 5 minutes (until 2026-11-10 it showed the least recently checked repo's time, whatever its schedule). A repo is overdue when it hasn't been checked within about twice its interval, or its check is failing. On hover: each repo's time and schedule (`checked 40m ago · every 1h`) - or its failure - and the last run. It takes the attention tone only for an overdue repo (not for an old full run, while the repos are checked on schedule), and says when a repo's background updates are paused. A repo with no background updates (an old listing from when it had them) is listed as not checked automatically, and doesn't count. Before any repo has been listed, it shows the last run (`Updated 5m ago`).

An automatic update says so in the header's status line once per new run (`Auto-updated from latest run at ...`); other pushed changes, which come every few seconds during a run, leave the status line with the result of your last action.

## Troubleshooting

- `gh: command not found`
  - Install GitHub CLI, then verify with `gh --version`.
- `Please authenticate first: gh auth login`
  - Run `gh auth login`, then confirm with `gh auth status`.
- `jq is required`
  - Install `jq`, then verify with `jq --version`.
- `node is required`
  - The script computes rows with Node (`src/script/compute-pr-row.js`): run standalone, it uses `node` from `PATH` (verify with `node --version`), or the one `VIEW_PRS_NODE` names. Runs from the web UI use the server's own Node.
- `Permission denied` when running scripts
  - Run `chmod +x run-prs src/script/check-open-pr-updates.sh` from `view-prs`.
- `npm start --help` shows npm help instead of script help
  - `npm start` launches the React dev servers, not the CLI script - use `./run-prs --help` or `npm run cli-view -- --help` instead.
- Web UI run fails with endpoint/network errors
  - Start server from repo root with `npm start` and use `http://localhost:9000/view-prs/index.html`.
- Ack toggle button fails in UI
  - Verify the server has restarted after updates and `POST /view-prs/ack` is available.
- Page stays on "Not run" and "Loading..."
  - Hard refresh the browser and ensure the server is restarted so latest `view-prs/src/ui/index.html` is served.
- Browser console shows `content_script.js` errors like `UsernameElementUniqueID` or `ControlLooksLikePasswordCredentialField`
  - These are typically injected by password-manager/autofill browser extensions, not by `view-prs` runtime code.
  - Verify by opening the page in a browser profile/incognito session with extensions disabled.
  - If confirmed, disable that extension for this site (or add a site exclusion) to remove console noise.
- Verify dependency health endpoint
  - Run `curl -s http://localhost:9000/health/deps`.

### Debugging flaky runs

The script's shell tests (`src/script/integration-tests/check-open-pr-updates.test.sh`) run in Jest, one group of test functions per test, spread over three files so they run in parallel (`check-open-pr-updates.sh-tests*.test.js`; the full-run group alone takes about 4.5 minutes). A failing group shows the end of the script's output. They run the script with `bash` (on Linux `sh` is often dash, which can't run it), use the bundled jq, and keep everything they write in a temporary folder, removed afterwards. To run them directly, or just some groups:

```bash
bash src/script/integration-tests/check-open-pr-updates.test.sh
ONLY_TESTS="run_compute_state_tests run_quick_check_tests" bash src/script/integration-tests/check-open-pr-updates.test.sh
```

If they fail intermittently, rerun with retries enabled:

```bash
TEST_RETRIES=2 bash src/script/integration-tests/check-open-pr-updates.test.sh
```

`TEST_RETRIES=N` performs up to `N+1` total attempts and prints run context when an attempt fails.

To capture debug logs from `src/script/check-open-pr-updates.sh`, set `CHECK_OPEN_PR_DEBUG_LOG`:

```bash
CHECK_OPEN_PR_DEBUG_LOG=view-prs/results/check-open-pr-debug.log \
bash view-prs/src/script/check-open-pr-updates.sh --open none --quiet
```

The log includes startup args, parsed settings, cache counters, summary totals, and any trapped command error with line number.

Background runs' entries are `job/quickCheck` (a quick check), `job/<job>` with `skipped: true` (a skip, with its `reason`), and `auto-refresh` (a full refresh, an update of changed PRs, the drain's refresh, or an added PR's fetch), each with `kind` (Activity's) and `origin` (`background` or `you`).

For `auto-refresh` action-log entries, `detail` now also includes timing metrics:

- `repoConcurrency`: effective bounded concurrency used for repo refresh workers.
- `repoMetrics`: per-repo timing breakdown (`startedAt`, `completedAt`, `durationMs`, `queueWaitMs`, `seededPrCount`, `firstPrProgressAt`, `timeToFirstPrProgressMs`).
- `firstPrProgressAt` and `timeToFirstPrProgressMs`: earliest observed PR-progress marker timing across all repos in that run.

Quick report command for recent auto-refresh performance:

```bash
cd view-prs
npm run report:auto-refresh -- --limit 10
npm run report:auto-refresh -- --limit 20 --include-failures
npm run report:auto-refresh -- --limit 15 --json
```

Report command options:

- `--limit <n>`: analyze the most recent `n` auto-refresh runs (default `10`).
- `--include-failures`: include failed auto-refresh runs in summary stats.
- `--file <path>`: read metrics from a specific action-log JSON file.
- `--json`: print machine-readable JSON summary.

Summary output fields:

- `Run duration`: end-to-end auto-refresh runtime across selected runs.
- `Time to first PR progress`: latency to first observed per-PR progress marker.
- `Per-repo duration`: runtime distribution across repo worker runs.
- `Per-repo queue wait`: queue-delay before each repo worker started.

## What the script does

`src/script/check-open-pr-updates.sh` pulls PR data using `gh`, computes per-PR state, and prints four sections:

1. **Open PRs (non-draft)**
2. **Draft PRs**
3. **Latest Closed PRs** (closed but not merged)
4. **Latest Merged PRs**

At the end, it prints a summary count for:

- `CHANGED`
- `NO_CHANGE`
- `NO_ACTIVITY`

You can apply label filters at run time:

- `--label <name(s)>`: include only PRs containing any of the provided labels (comma-separated)
- `--exclude-label <name(s)>`: exclude PRs containing any of the provided labels (comma-separated)

You can also filter by PR author login:

- `--author <login(s)>`: include only PRs authored by the provided login(s) (comma-separated)

## How status is computed

The script compares recent activity from others against your own latest activity (or an acknowledgment timestamp).

- **`CHANGED`**: there is new external activity since your baseline.
- **`NO_CHANGE`**: no relevant new external activity since your baseline.
- **`NO_ACTIVITY`**: you have no baseline activity on that PR yet (mostly for PRs you did not author).

### CHANGED reasons

When status is `CHANGED`, optional reason tags can be shown inline:

- For PRs authored by you:
  - `unanswered-thread`
  - `thread-reply`
  - `comment`
  - `review` (`CHANGES_REQUESTED`, or `COMMENTED` with a body - not approvals, nor the empty review GitHub wraps each inline comment in, which the thread reasons cover)
  - `commit`
- For PRs authored by others:
  - `comment`
  - `review` (non-approval reviews such as `COMMENTED` or `CHANGES_REQUESTED`)
  - `commit` (non-merge commits)

A commit counts as new when it's dated after your baseline, or comes after the commit your latest review was on - a commit's date is when it was made, not pushed, so one made before your review and pushed after it still shows. After an acknowledgment, only the date counts.

## Approval column behavior

`APPROVED` is shown as `YES/NO` with a count in parentheses.

- If **you authored the PR**:
  - `YES` requires at least **2 approvals** from others.
  - count shows **approvals from others only**.
- If **someone else authored the PR**:
  - `YES` means **your latest review state is APPROVED**.
  - count shows **all latest approvals**, including yours.

In the Review column, lines under the signals show people as small initials badges, each group labelled so it reads without hovering. `Assigned` comes first, then `Reviewer`, each on a line of its own, with the badges starting in the same place on every row. With the detail pane docked, a group with three or more badges puts its label above them, so they get the cell's full width. A label never breaks across lines.

- **Assigned**: every assignee.
- **Reviewer**: you, when your review is currently requested but you aren't assigned. It says `Reviewer` rather than `Review requested` because some projects add reviewers automatically, so a request doesn't always mean a review is needed (the badge's tooltip still says `review requested`). GitHub drops the request once you submit a review, and the badge goes with it. Other requested reviewers are in the Reviewers row of the detail pane's Overview.
- Your own badge is highlighted; each badge names its person on hover, with `(you)` and `(review requested)` added where they apply.

## Check indicators in UI vs script

- Script output/title metadata includes `CHK:<state>` where `<state>` is one of `PASS`, `FAIL`, `RUN`, `SKIP`, `NA`.
- UI table shows `CHK` in its own column and removes embedded `CHK`/`MRG` tags from displayed `TITLE` text.

## Browser opening behavior (`--open`)

- `all` (script default): opens every non-draft open PR URL.
- `changed`: opens only non-draft PRs with `CHANGED` status.
- `none`: does not open URLs.

When launched through `npm start` or `./run-prs`, `--open none` is pre-applied by the package script unless you override it with another `--open` value.

## Acknowledgment features

Acknowledgments let you move the baseline forward so already-seen changes stop showing as new.

- Store location: `view-prs/data/check-open-pr-updates.user-state.json` under `ackByRepo`
- Locking is used to avoid concurrent write corruption.
- Acks are namespaced per repo.
- An ack is automatically cleared the moment a PR shows new external activity (a comment/review/commit) after the ack timestamp - the row's status flips to `CHANGED` with the real reason (e.g. `comment`), and the Ack button reverts from "Ack'd" back to "Ack".
- Every Ack is also kept, with its time, under `ackHistoryByRepo`, and shows in the PR's Activity tab (your name, then `acknowledged the PR`; the current one adds `(current Ack)`). Clicking "Ack'd" (or `--ack-clear`) undoes the Ack as if it had never been made: it goes from the history too, and the row is judged as it was before (before 2026-11-05 it also marked the row `CHANGED` with the reason `ack-cleared` until the next Ack, and rows marked then still are); one cleared by new activity stays in the history - it can't be cleared with the button any more, since it's no longer the current Ack - so you can see you'd checked the PR before it changed. The Activity tab's `Since I last looked` counts from your latest Ack, current or not.

### Ack commands

- `--ack <numbers>`: mark one or more PRs as acknowledged
  - supports comma-separated (`--ack 912,921`) or repeated flags (`--ack 912 --ack 921`)
- `--ack-clear <numbers>`: undo the current ack of one or more PRs, as if it had never been made
- `--in-review <numbers>`: mark one or more PRs as in-review (a manual, UI-only flag - it controls the `In Review` smart group and row checkbox state, and does not change `STATUS` or the Needs Attention icon)
- `--in-review-clear <numbers>`: clear in-review toggle for one or more PRs
- `--flagged <numbers>`: mark one or more PRs as flagged
- `--flagged-clear <numbers>`: clear flagged toggle for one or more PRs
- `--ack-changed`: during this run, auto-ack all `CHANGED` open non-draft PRs
- `--ack-only`: apply ack/clear/in-review/flagged options only, skip PR retrieval

## Label management

Applies an existing GitHub label (never a newly typed one) to one or more PRs directly via `gh pr edit --add-label`.

- `GET /view-prs/labels?repo=<owner/name>` lists every label currently defined in the repo's GitHub Labels settings (via `gh label list`), including labels not yet applied to any PR.
- `POST /view-prs/labels/apply` with `{ repo, label, prNumbers }` (`prNumbers` is a comma-separated string, same shape as the Ack endpoints) applies the label to each PR number, then fetches just that PR's current label set (`gh pr view --json labels`) and patches it directly into the stored `data.labels` field for that entry.
  - Deliberately does NOT reuse `/view-prs/ack`'s targeted-refresh pattern (re-running `check-open-pr-updates.sh --pr <n>`), since a full refresh also re-fetches comments, reviews, file diffs, and review threads - for a PR with a lot of history (especially merged PRs) that can take minutes, leaving the just-applied label invisible until it finishes or the next scheduled auto-refresh catches up. The direct label-only patch stays fast regardless of a PR's size.
  - The patch acquires the same lock directory (`check-open-pr-updates.data.lock`) the shell script's `acquire_pr_state_lock`/`release_pr_state_lock` use for `check-open-pr-updates.data.json`, so it can't interleave its read-modify-write with a concurrent script run. It passes over one more than a minute old (the script holds it for one row's write, so that one was left by a run killed mid-write) rather than failing until the next run recovers it.
- Per-PR failures (invalid PR number, `gh` error, no matching stored entry) are collected into `applyErrors`/`refreshErrors` in the response rather than failing the whole request; PRs that did succeed are still applied and reflected in `prData`.
- Both the per-row `+ Label` dropdown and the Tools drawer's `Apply label` control (Run & check) call this same endpoint.

## Local PR state file

The script now persists retrieved/calculated PR state to a local JSON file next to the script:

- `view-prs/data/check-open-pr-updates.data.json`
- `view-prs/data/check-open-pr-updates.user-state.json` (user-authored state: notes + ack/reverify/in-review/flagged)
- Full persisted schema: `view-prs/src/schema/DATA_SCHEMA.md`

Behavior:

- Data is grouped by repo and PR number under `byPrNumber` (`owner/repo#123`: two repos can each have a PR #123; before 2026-11-02 rows were keyed by the bare number, and one replaced the other - see `DATA_SCHEMA.md`).
- Each run updates (upserts) entries for PRs processed in that run.
- PR IDs not processed in a run are **not removed** from the file.
- Display filters do not trim what is stored in this file.
- A full run reuses the rows of PRs that haven't changed on GitHub, and fetches the rest; open/draft rows are fetched in full again at least every 4 hours. See [Reusing unchanged rows](#reusing-unchanged-rows) - this is separate from the `--quick-check` listing pass described in [Usage](#usage), which only ever compares `updatedAt` to decide whether a PR needs a full run *at all*.

Top-level structure:

See `view-prs/src/schema/DATA_SCHEMA.md` for the canonical persisted schema, including:

- main data file buckets (`byPrNumber`, `lastRun`)
- separate user-state file buckets (`notesByPrNumber`, `ackByRepo`, `reverifyByRepo`, `inReviewByRepo`, `flaggedByRepo`)
- the full retrieved `data` object written for each PR row and the notes object shape in user-state

Additional notes:

- Heavy per-PR arrays (`activityTimeline`, `activityEvents`, `reviewThreads`, and `commentEvents`) are now externalized to detail sidecars under `view-prs/data/pr-details/` and linked from each row via `data.detailRef`.
- Existing inline-heavy rows can be migrated once with `npm run migrate:pr-detail:v1` from `view-prs/`.
- `activityTimeline` now collapses only consecutive runs of the same actor and activity type, so interruptions by another person or another type of event are preserved.
- `reviewThreads`, `commentEvents`, and `activityEvents` keep the richer raw history needed for later analytics and reviewer-behavior views.
- **Activity Timeline filtering**: The daily summary on the detail pane's Activity tab displays all dates with activity, and omits weekend dates (Sat-Sun) without activity. A run of consecutive weekdays (Mon-Fri) without activity is consolidated into one "No activity for N days" row (with the date range) instead of a dash row per day; an isolated single no-activity weekday still shows its own dash ("-") row. This reduces visual clutter while maintaining visibility of business-week activity patterns.
- The `Review stats` view has its own controls (`Sort by`, `Show` - all reviewers or those with risky approvals, high-risk approvals or useful comments - `Minimum comments`, `Reviewers to list`, the dates and `Reviewers`) to rank and focus reviewer activity. `Reviewers` (`Everyone` until you pick) lists everyone with activity in the dates, by name: with people picked, only their comments, reviews and approvals count - the cards, charts, trend note and table - and someone picked with no activity in the dates stays listed (`erin · no activity in the dates`) to unpick. Like the other controls, it isn't saved across reloads. Each reviewer shows with an avatar and their `actorsMap` display name (the login on hover). The table scrolls sideways when it's wider than the window, the Reviewer column staying put. `Columns`, above it, picks the columns: Thread comments and Resolved thread comments start hidden, and the choice is saved in `user-defaults.json` (as `reviewStatsColumns`, only what differs from that). With a start date, each of the four cards (PRs, Comments on others' PRs, Approvals, Useful comments) also says how its number changed from the same number of days just before (`up 8 from the previous 3 months`; the earlier number and dates on hover); no end date means up to today. The four cards come first, then the table, then the charts below it:
  - **Response time and queue**: per reviewer, the open PRs waiting on their review now (open the count for the list, with how long each has waited since they were last asked), the longest wait (leaving out stale ones), how many have waited over 30 days (`Over 30 days`: likely forgotten, worth asking again or taking back), and, for asks in the dates, the median time from being asked for a review to their first review or comment after it, and how many asks they answered and didn't. Each count opens its PRs below the row: waiting (for how long), answered (how fast, slowest first) or not answered (when asked). Response times need when each review was asked for (`reviewRequestTimes`), which rows keep from their next refresh. Teams asked for a review get a row of their own (`Core (team)`), with only what's waiting on them, from when the PR was ready (rows keep their team requests, `requestedTeams`, from their next refresh; not shown while reviewers are picked).
  - **Who reviews whom**: the busiest 15 reviewers (rows) by the busiest 15 PR authors (columns); each cell is how many of the author's PRs the reviewer reviewed or commented on (`Count`: or their reviews, or their comments), shaded by how many, with an empty cell for a pair with none and each row's and column's totals. Click a count for the PRs behind it, each with that reviewer's reviews and comments on it. Their own PRs and bots are left out.
  - **Comments and reviews over time per reviewer** and **Approvals over time per reviewer**: a heatmap and a line chart of the top 12 reviewers' activity across the whole date range (with no dates, from the first activity to the last), at most 31 points, each a day or a run of days labelled with its first day. The line chart fits the card's width; its date labels carry the year where it changes, and the note under it gives the whole span. The line chart shows each reviewer's `Running total` by default (lines that only climb, so the highest did the most by then), or `Per day` (`Per period` when a point is several days) for the busy days.
  - **Top reviewers by comments/approvals/useful comments**, folded under `Top reviewers as bars` (the table has the same numbers): each lists the reviewers in the table with the most of its own number (comments split into review-thread and top-level, approvals by how risky they were); click its title to sort the table by it
  - `Download CSV`, beside `Columns`, saves the table as shown (its reviewers in its order, with each one's name and GitHub login, and the columns shown) as `review-stats-<date>.csv`.
  - In the table, each number above 0 is a button that opens, below its row, what it's made of: the PRs behind it, each with its share and `View in table`. A comments cell (`Comments`, `Thread comments`, `Resolved thread comments`, `Comments → author commit`, `Useful comments`) shows the comments themselves, grouped by PR, each with its file and line, when, whether its thread is resolved and a link to it on GitHub; `Show thread` opens the whole thread for context. A `Reviews` or `Approvals` cell shows each review with its outcome and text. Clicking the number again, or `Close`, closes it; one opens at a time. The comments' text is fetched with the PRs' detail when the cell opens (`/view-prs/pr-details`).
  - Each card's `Show the N PRs` lists the PRs behind its number, one line per PR with who made it up (`5 comments: frank 3, bob 2`). Source rows in the statistics view include a `View in table` button that switches to the Pull requests view, scrolls to the matching PR, and shows it in the detail pane.
  - `Start date` begins three months back. When the table lists no one, its one row says why: no reviewer activity in the dates (`No reviewer activity since Aug 6, 2026.`, with `Clear dates`), or `Show` and `Minimum comments` hiding the reviewers who have some (`No reviewers with risky approvals and at least 3 comments.`, with `Show all reviewers`), or the reviewers picked having none (`No activity from the 2 reviewers picked since Aug 6, 2026.`, with `Show everyone`).
  - **How Review stats counts.** Each card's label and each column heading says this on hover and focus (dotted underline). Everything counts only what falls between `Start date` and `End date` (from midnight to midnight in your time zone), and with `Reviewers` picked, only their comments, reviews and approvals. Bots are left out everywhere in Review stats and the Authors view: accounts ending in `[bot]` or starting with `app/`, Copilot, and common bots that GitHub names without `[bot]` (such as `github-actions`, `codecov` and `renovate`; the list is in `src/ui/helpers/bot-actors.helpers.ts`). The Authors view's team figures leave out PRs opened by bots, such as dependabot's.
    - Cards:
      - `PRs`: Stored PRs the numbers come from: with dates set, those with a comment, review, approval or open review thread in them; with no dates, every stored PR. With Reviewers picked, only the PRs they commented on, reviewed or approved, or have an open review thread they commented in.
      - `Comments on others' PRs`: Comments on PRs by anyone but the PR's author, top-level and in review threads. Bots' comments are left out.
      - `Approvals`: Approvals of PRs. Risky: the PR got a comment, review, change request or commit after the approval. High-risk: a change request after it, or 3 or more of those.
      - `Useful comments`: Comments on others' PRs that were acted on: the comment's review thread was resolved, or the PR's author committed within 2 days after it, and for a comment on a line of code, that commit changed the line (GitHub marks the thread outdated). Each comment counts once.
    - Columns:
      - `Reviewer`: Anyone who commented on, reviewed or approved someone else's PR. Bots are left out.
      - `Comments`: Their comments on others' PRs, top-level and in review threads.
      - `Thread comments`: Of those, the ones in review threads (on lines of code).
      - `Reviews`: Reviews they submitted on others' PRs, whatever the outcome: approved, commented, changes requested or dismissed.
      - `Approvals`: Their reviews that approved.
      - `Risky approvals`: Their approvals after which the PR got a comment, review, change request or commit.
      - `High-risk approvals`: Their approvals followed by a change request, or by 3 or more comments, reviews, change requests and commits.
      - `Useful comments`: Their comments that were acted on: the review thread was resolved, or the PR's author committed within 2 days after it, and for a comment on a line of code, that commit changed the line. Each comment counts once.
      - `Comments → author commit`: Their comments the PR's author committed within 2 days after.
      - `Resolved thread comments`: Their comments in review threads that are now resolved.
      - `PRs touched`: Others' PRs they commented on, reviewed or approved.

![Response time and queue table in Review stats](docs/screenshots/review-response.png)

_Response time and queue: who has reviews waiting on them now, for how long, and how fast they usually answer._


![Who reviews whom heatmap in Review stats](docs/screenshots/review-matrix.png)

_Who reviews whom: what each reviewer (row) did on each author's (column) PRs._


![Comments and reviews over time per reviewer, as a heatmap and a running-total line chart](docs/screenshots/review-over-time.png)

_Comments and reviews over time per reviewer, as a heatmap and a running total._

- **One date range for Review stats and Authors**: `Last 30 days` / `Last 90 days` / `All time`, in Review stats (beside its dates) and in the Authors view, set Review stats' Start and End dates, and dates picked in Review stats apply to the Authors view too (shown there as another choice, such as `Since Sep 2, 2026`). The app starts with the last of those choices (other dates aren't kept across reloads). A person's name in Review stats opens them on Authors, and the Authors view's `Their reviewing in Review stats` shows Review stats with only them picked.
- **Leave out trivial PRs**: `Leave out PRs under (lines)` (lines added plus deleted) and `Leave out labels` (dependency bumps, say), in Review stats' controls and above the Authors view, leave those PRs out of Review stats and the Authors view's stats and comparison, with how many that leaves out. Both views share the choice, and it's kept in this browser. A PR whose size isn't stored stays in. Beside them: `Other bots (logins)`, more logins to leave out as bots (beside the built-in list), and `Leave weekends out of waits`, which counts every wait - first response, time to merge, their response time and Review stats' time to respond and waiting times - on weekdays only (Saturdays and Sundays in your time zone). Both are shared by the two views and kept in this browser too.
- **The Authors view's waits**: `First response` is the median time from a PR being ready for review (opened, or marked ready if it was a draft) to the first review or comment - top-level or in a review thread - by someone else (bots left out), the same rule Review stats' time to respond uses. Their open PRs with no response yet are left out of the median and counted beside it (`2 still waiting, longest 5 days`). `Time to merge` also runs from ready for review. Under `Their reviews of others`, `PRs responded to` and `Their response time` count the PRs they reviewed or commented on.
- **Compare authors**: a column where one way is better says so under its heading (`lower is better` for size, waits and review rounds; `higher is better` for threads resolved and PRs responded to), and marks its best value as shown (`4h best`; everyone tied on it). The Team row is the whole team, not only those picked: medians for the measures, and for PRs opened, PRs merged and lines changed the average per author (everyone but bots with a PR opened in the range). A month not over yet is marked `(so far)` in `By month` (its segment dashed, its dot hollow) and in a person's `Over time` table, so its smaller numbers don't read as a drop. Likewise a first month the dates start partway through says from which day (`Nov 2026 (from Nov 7)`), as Last 30 and 90 days usually do. `Download CSV` saves the table in its order as `authors-compared-<date>.csv`, with waits in hours and shares in percent so a spreadsheet can sort and sum them, and the Team row last.
- The `Authors` view shows per-PR review notes grouped by author. The author filter dropdown and metadata cards use resolved real names from `actorsMap`. Each PR in the Authors view is two lines: its state (open, draft, closed or merged), number and title linking to GitHub, and when it was merged, closed or updated; then the table's signals with their tooltips (status, approvals, checks, open conversations, viewed files) and `View in table`. The comment box and a comment's edit form use the app's fields (`New comment`, `Sentiment`) and buttons.
  - `Author` is a text box that narrows its list to what's typed (a name or a login). The list puts the authors with a PR updated in the last 30 days (by anyone) first, newest first, under `Recent PRs`, then `Everyone else` by name; Up and Down move through it, Enter picks, and Escape closes it without a change. Opening the view shows the author of the most recently updated PR.
  - Under it, the chosen author's avatar, name and login, then how many of their stored PRs are open and merged and how many comments you've saved about them.

![The Authors view for one author: what their open PRs wait on and how their PRs go through review](docs/screenshots/authors.png)

_Authors, one author: their open PRs and what each is waiting on, then medians for the chosen dates, each against the team._


![Compare authors: several authors side by side in one table](docs/screenshots/compare-authors.png)

_Compare authors: one row per author, with which way is better under each heading and the best value marked._

- The page-level and per-PR insights now show usefulness and approval-risk signals (for example, comments followed by author commits and high-risk approvals).

## Modifier options

```text
-r, --repo <owner/name>      Repository to scan
-p, --pr <number>            Inspect a single PR number only
    --label <name(s)>        Include only PRs that have these label(s), comma-separated
    --exclude-label <name(s)> Exclude PRs that have these label(s), comma-separated
  --author <login(s)>      Include only PRs authored by these login(s), comma-separated
-l, --limit <number>         Max number of open PRs to inspect (default: 200)
    --merged-limit <number>  Max closed/merged PRs to show per section (overrides default day-based mode)
    --jobs <number>          Parallel workers for API prefetch (default: 6)
    --ack <numbers>          Mark PR number(s) as acknowledged (comma-separated or repeat flag)
    --ack-clear <numbers>    Undo the acknowledgment of PR number(s), as if never made
  --in-review <numbers>    Mark PR number(s) as in-review (UI-only flag; does not change STATUS)
  --in-review-clear <numbers> Clear in-review toggle for PR number(s)
  --flagged <numbers>      Mark PR number(s) as flagged
  --flagged-clear <numbers> Clear flagged toggle for PR number(s)
    --ack-changed            Acknowledge all CHANGED open non-draft PRs from this run
    --ack-only               Apply ack/clear/in-review/flagged operations only; skip PR retrieval
    --backup-list            List available state-file backups
    --backup-restore <file>  Restore a backup file from view-prs/data/backups
    --show-reason            Show changed reason inline beside CHANGED in STATUS (default)
    --hide-reason            Hide inline changed reason in STATUS
    --quiet                  Hide run metadata header
    --open <mode>            Browser behavior: all | changed | none (default: all)
    --quick-check            List PRs and report which changed (by updatedAt) without
                              fetching full details/diffs; prints JSON to stdout and exits
    --prs <numbers>          Fully refresh exactly these PR number(s), comma-separated,
                              looked up directly in whatever state they're in
-h, --help                   Show this help
```

A run of chosen PRs (`-p/--pr` or `--prs`) keeps each existing row's `updatedAt` and the data file's `lastFullRun`, so it still says when the last full run was. `lastRun` is still every run's, so the header's "Updated N minutes ago" counts them. Each repo also has its own, `lastRunByRepo` and `lastFullRunByRepo` - several repos' runs take turns, and the global ones are only the latest repo's. Every row also records when it was written (`fetchedAt`). A run that writes rows backs the data file up once, before its first row, in `data/backups/` (before 2026-11-01, once for every row, so a large run filled the 50 kept with copies from that run alone); a quick check takes none. The newest 50 backups are kept (`STATE_BACKUP_RETENTION`), and beyond them the newest of each day until 7 days have one (`STATE_BACKUP_DAILY_DAYS`): with a run every few minutes, the 50 alone would cover only the last few hours. `--prs` refreshes the PRs it can fetch, then fails, naming the rest, if any couldn't be fetched - so the server keeps those queued rather than treat them as refreshed. A PR whose details or review threads can't be fetched (after retries) keeps its stored row as it was, rather than being written without them: a run of chosen PRs then fails naming it, as above, and a full run says which PRs it kept and still succeeds. (Before 2026-11-02 a failed thread request read as no threads, so the row lost them until a later fetch.)

## Common examples

```bash
# Default run via local launcher (no browser popups unless you override --open)
./run-prs

# No browser popups
./run-prs --open none

# Only open changed PRs
./run-prs --open changed

# Show more merged PRs
./run-prs --merged-limit 25

# Inspect only one PR
./run-prs --pr 923

# Include only PRs with a specific label
./run-prs --label bug,frontend

# Exclude PRs with specific labels
./run-prs --exclude-label dependencies,blocked

# Inspect one PR and avoid opening browser pages
./run-prs --pr 923 --open none

# Acknowledge specific PRs
./run-prs --ack 912,921

# Clear acknowledgments
./run-prs --ack-clear 912

# Acknowledge everything changed in this run
./run-prs --ack-changed

# Lightweight ack-only update (no PR fetch)
./run-prs --ack 912,921 --ack-only

# Lightweight clear-only update (no PR fetch)
./run-prs --ack-clear 912 --ack-only

# Mark a PR in-review (UI-only flag; does not change STATUS)
./run-prs --in-review 923 --ack-only

# Clear in-review for a PR
./run-prs --in-review-clear 923 --ack-only

# List available backups
./run-prs --backup-list

# Restore a specific backup file from view-prs/data/backups
./run-prs --backup-restore check-open-pr-updates.user-state.json.user-state.20260410T182500Z-12345-999.bak
```
