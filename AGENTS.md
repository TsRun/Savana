# AGENTS.md

Single source of truth for every AI agent working in this repository. Product decisions and their reasons are in `DECISIONS.md`: read it before reversing a choice, and add to it in the commit that applies a new one.

## What is Savana

Savana is a desktop League of Legends account manager built with Electron + Vue 3 + Express + SQLite. It enables 1-click account switching via Riot Client session injection, tracks ranked stats via Riot API, and stores credentials locally.

## Commandes

```bash
# Install (Node 18+, npm; package-lock.json is git-ignored)
npm install

# Run
npm run electron:dev     # Main dev command: starts backend (3000) + Vite (5173) + Electron
npm run server           # Backend only
npm run dev              # Vite frontend only

# Build
npm run electron:build   # Full production build: esbuild backend + vite build + electron-builder
npm run build            # Vite build only (outputs to dist/)
npm run build:backend    # Bundle server with esbuild (outputs to backend-dist/)

# Deploy
npm run release          # Build the Windows installer and publish it to GitHub Releases

# Maintenance
node server/scripts/cleanup_ranks.js   # Wipe all local rank data
```

- **Test**: `npm test` (`node --test`, covers `electron/lolSettings` against a fake LoL client, `electron/notes.cjs`, the Riot launch against fake processes, the sync against a fake Riot API, the real bundled backend (including a DB made by commit 44cd468, invented data), and the composables bundled with esbuild).
- **Lint, typecheck**: none configured.
- **Migrate**: no command. Migrations run in `initDb()` when the backend starts.
- **Push to `master`**: no CI workflow, but it redeploys the landing page (Vercel) and GitHub Pages (served from `docs/`, so everything in that folder is public).

## Architecture

Three processes work together:

1. **Electron main** (`electron/main.cjs`): Forks the backend as a child process (`backend.cjs` tells the user when it does not start or stops), creates a frameless BrowserWindow, allows a single installed instance (`singleInstance.cjs`, each one keeps the whole DB in memory; dev may run beside it), handles IPC for window controls, clipboard, and all Riot Client operations (session save/load/delete, credential injection).

2. **Express backend** (`server/server.js`): Runs on port 3000 (dev) or a dynamic port (prod). Uses sql.js for SQLite with file persistence. In production, sends its port to Electron via `process.send({ type: 'PORT', port })` and serves the Vue frontend as static files. Routes: `auth`, `smurfs`, `friends`, `preferences`, `settings`, `data`. Requests whose `Host` is not `localhost` or `127.0.0.1` get a 403 before anything else (DNS rebinding: every local request is logged in automatically).

3. **Vue 3 frontend** (`src/`): Served by Vite in dev (port 5173, proxies `/api` to backend) or by Express in production. Uses `src/composables/useApi.js` to resolve the API base URL: if loaded over HTTP it uses relative `/api`, otherwise fetches the port from Electron IPC. `App.vue` only wires things together: state and actions live in `src/composables/` (`useAccounts`, `useFriends`, `useSessions`, `useRefresh`...), screens in `src/components/` (`TopBar`, `AccountsView` with `AccountRow` and `AccountPanel`, `FriendsView`, `LolSettingsView`), LoL formatting in `src/utils/`.

### Data flow

- Frontend calls `/api/*` endpoints
- Backend queries Riot API (rate-limited at 1.25s/request in `server/utils/riotApi.js`) and persists to SQLite
- Account and friend syncs share one FIFO queue (`server/utils/syncQueue.js`, state exposed by `GET /api/smurfs/refresh-status` and `/api/friends/refresh-status`). `server/utils/playerSync.js` fetches rank (league-v4, season W/L), level, current Riot ID and, separately for SoloQ (420) and Flex (440), KDA/role/champions over the last 20 games. Other modes (ARAM, Arena, normals) are never fetched
- A refresh always ends: every Riot call has a time limit, and `riotApi.js` pauses all calls after repeated silence or a lasting 429 (`limits`). Automatic refreshes skip players updated or tried less than 10 minutes ago (`isSyncDue`). SQLite dates are UTC without saying so: never pass them to `new Date()` as is
- Match details are cached in `match_cache` (one row per match and tracked player, stats fields only): a refresh only downloads new games, and rows leaving the last 20 or belonging to deleted players are pruned
- Riot Client sessions are YAML files saved to `{userData}/sessions/{session_key}/RiotGamesPrivateSettings.yaml.enc`, encrypted with Electron `safeStorage` (DPAPI). `session_key` is a random per-account key in the DB (never the pseudo, never the id: dev and prod share the sessions folder but not the DB). Legacy pseudo-named folders are migrated by `migrate-sessions` (packaged app only)
- `GET /api/smurfs` never returns passwords (`HasPassword` flag only); credentials are fetched per account via `GET /api/smurfs/:id/credentials`

### LoL settings

`electron/lolSettings/` saves the in-game settings of the account connected to LoL as "Mes réglages", lets the user edit them on their own page, applies them to another account on click (or automatically, off by default), and puts older settings back on click. It uses the LoL client's local API (LCU, lockfile in the League install folder, not the Riot Client one).

- `engine.cjs`: polls the client with GET requests only and runs the actions, no Electron dependency. `settings.cjs`: which settings are copied, and the readable list of changed keys. `catalog.cjs`: category, French label, control and bounds of each setting, with their sources. `page.cjs`: page content, edits, duplicate keys. `leagueClient.cjs`: install detection and HTTP. `store.cjs`: files. `index.cjs`: IPC wiring (`lol-settings:*`), the only part tied to Electron.
- Data lives in `{userData}/lol-settings/`: `mine/{id}.json` ("Mes réglages" and its 20 previous versions), `backups/{client puuid}/original.json` (written once, never rewritten nor deleted) plus the 20 latest dated backups, and `state.json` (account key to client PUUID, automatic mode, exclusions). `profiles/` and `modelKeys` come from the trial version with a model account: read to adopt that model, never erased.
- That folder is shared by the dev and installed apps and by every local Savana user, whose account keys differ. A `mine/{id}.json` belongs to the database sharing at least one account key with it; others are ignored, never erased. Every save re-reads the file first, since two apps can run at once.
- Never guess what a numeric value means nor its bounds: a setting without a source in `catalog.cjs`, an unknown key and the champion sections are shown read-only under "Autres". `tests/lolSettings/fixtures/setting-names.txt` lists every known name.
- Edits are kept apart from the saved settings in `mine/{id}.json` until applied, so a series of edits makes one previous version. The automatic mode (off by default), the excluded accounts and what LoL refused are in `state.json`.
- Keys are written as LoL does: physical key, US name (`src/utils/lolKeys.js`). Only the display follows the keyboard layout.
- Invariants: LoL is written to only by `apply()` and `putBack()` on click, or by the automatic mode when the user turned it on, for accounts not excluded, once per login or series of edits, never again after a failure until the next one. `putBack()` with the automatic mode on excludes the account. Each write needs a Savana account, a saved backup, `ready === true` and phase `None`/`Lobby`. A backup only goes back to the account it came from. Never log the lockfile password. Never make `PersistedSettings.json` read-only.
- The account list comes from the Vue app (`src/composables/useLolSettings.js`), so accounts are only known once the user is logged in.

### Account switch

`electron/riotLaunch.cjs` decides, without touching Windows itself (`main.cjs` gives it `riotTokens.cjs` for processes and `riotLogin.cjs` for the login state): close Riot and check it is closed, inject the session, start Riot, ask it for LoL once logged in, then wait until LoL is really open.

- `electron/riotSession.cjs` handles Riot's active session file (write, erase, put back) and opens Riot without LoL. Each operation throws when it did not work, and the interface says so.
- Riot ignores `--launch-product` when it disables auto-launch remotely, and a second command line only steals the focus: it is sent only while Riot is not running (or asleep, see below). LoL is requested with `POST /product-launcher/v1/products/league_of_legends/patchlines/live` (`requestLeagueLaunch` in `riotLogin.cjs`), retried while refused (`launch-refused` after a minute), never repeated once accepted unless LoL or Riot closed.
- When LoL starts, Riot drops its UI process and falls asleep: `RiotClientServices.exe` stays, its local API answers nothing useful (404 reads as "nobody logged in") and its port changes when it wakes. If LoL dies at once, Riot stays like that. `riotLaunch.cjs` calls it asleep after 4 s without UI, LoL nor a logged-in answer, never while the UI of a Riot it just started has not shown up yet, and never while Riot waits for Vanguard (UI still there). It then runs Riot without arguments to wake it, and asks for LoL again once logged in. No answer after 20 s: Riot is closed and started again, once (`riot-background` if that fails too).
- LoL relaunches wait 4, 8 then 16 s, three at most (`league-closed`), never while LoL runs (processes are read again right before acting) or while Riot says it is updating LoL (`isLeagueUpdating`, silence means no).
- `{userData}/launch.log` (`electron/launchLog.cjs`, 100 KB at most) keeps the steps, HTTP codes and Riot/LoL processes seen. Only fixed texts go in: no account, path, port nor error message.
- LoL is open when its window process (`LeagueClientUx.exe`) stays up, never on `LeagueClient.exe` alone.
- `load-session` and `open-league` return `{ success, opened, reason }`. Only a failure is announced: on `opened`, the LoL window and the "Connecté" row say it; `session-refused` leads to a manual login, then `open-league`.
- Every account switch opens LoL. Only "Refaire toutes les sessions" (`load-session-riot-only`) stops at Riot.
- A session is only saved for the account Riot says is logged in (`storeSession`). `readRiotAccount` gives the local PUUID and Riot ID, `POST /api/smurfs/identify` finds the Savana account. The local PUUID rarely equals the stored one (the Riot API encrypts PUUIDs per key), so a mismatch alone never means another account. Never read the Riot ID from Riot's logs.
- `electron/sessionStore.cjs` owns the saved sessions (atomic writes). `load-session` marks a file as refused (`refused.json` next to it, tied to its mtime) only on `session-refused` while online. Saving a session or opening LoL clears the mark. Any other failure, `signed-out` included (Riot had accepted the account first), never marks.
- `electron/sessionRenewal.cjs` follows Riot's session file for a minute once LoL is open and copies it over the saved one. Each write needs the LoL client to confirm that account twice, an unchanged launcher `operation()`, a stable file with an `ssid` cookie and the same `sub`. Any doubt keeps the saved copy. Riot's servers are never asked whether a session still works.
- The last request wins: `closeRiot()`, a new switch or `cancel()` ends the one in progress.

### Account notes

`electron/notes.cjs` stores them in `{userData}/notes.json`, keyed by `session_key`, over IPC (`notes:*`). They are not in the DB nor in exports.

### IPC bridge

`electron/preload.cjs` exposes `window.electronAPI` with: window controls, clipboard, session management (save/load/delete/getSavedSessions), `openLeague`, resetRiotClient, getApiConfig, `lolSettings` (save, apply, history, put back, page, edit, undo, automatic mode), `notes`, and a `launch-status` event listener for the status bar.

## Database

SQLite via sql.js (`server/models/database.js`). Tables:
- `users`: id, username, password_hash
- `smurfs`: puuid, pseudo, username/password (AES-256-GCM, `server/utils/crypto.js`), soloq/flex rank fields, stats_json, sort_order, session_key, level
- `user_preferences`: stats_queue (soloq/flex; legacy `all` reads as soloq), tour_completed, stats_period (unused)
- `friends`: puuid, pseudo, stats_json (`{ soloq, flex, stats_by_queue }`), last_updated
- `match_cache`: match_id + puuid (PK), queue_id, champion, kills/deaths/assists, win, position, remake

Migrations are inline in `initDb()`. The DB file lives at project root (`smurfs.db`) in dev, `%AppData%/Savana/smurfs.db` in production, and is written atomically (tmp file + flush + rename). `server/models/dbFile.js` opens it: each start checks the file and copies it to `smurfs.db.bak` when it holds at least one account. An empty, damaged or vanished DB is never replaced by a new one: the backend sends `START_ERROR` and exits, `electron/backend.cjs` shows the message and restarts it with `SAVANA_RESTORE_DB=1` only if the user accepts the copy (the damaged file is renamed, not erased). The encryption key is `.savana_key` (plaintext) in dev; in production Electron seals it as `.savana_key.sealed` (DPAPI) and passes it to the forked backend via `SAVANA_DB_KEY`. A sealed key that does not open stops the start with a message (`electron/dbKey.cjs`): no other key is ever created. A credential the key cannot decrypt is never overwritten with an empty value nor exported. The in-app Riot API key (`.riot_api_key`) is encrypted with that same key. Exports (`POST /api/data/export`, format v2) put Riot credentials in a `secrets` blob encrypted with a user password (scrypt + AES-256-GCM); import asks for it, v1 plaintext exports still import. `importUserData` runs in one transaction, matches by PUUID then by Riot ID (an export made with another API key shares no PUUID), and only takes rank and stats from a more recent file.

## Environment

Uses a `.env` file at the project root in dev (see `.env.example`):
- `RIOT_API_KEY`: Riot Games developer API key (takes priority over the key entered in the app)
- `SECRET_KEY`: Express session secret (if missing, a random one is generated and stored in `.session_secret`)
- `ENV`: `development` or `production`

## Design system

L'UI suit le système de design documenté dans `docs/DESIGN.md` (tokens dans `src/style.css`). Toute modification visuelle doit le respecter : pas de couleurs/z-index en dur, styles partagés (`.btn`, `.field-box`) dans `style.css` uniquement, fenêtres par `AppDialog` et `useConfirm`, messages par `useToasts`, un seul style de focus (`--focus-ring`).

## Key patterns

- **Rank memory**: If Riot API returns unranked but DB has a previous rank, the old rank is kept and displayed as "Last Season"
- **PUUID correction**: If API returns 404, the app re-resolves PUUID from Riot ID and updates the DB
- **Session state** (`sessionState` in `useSessions.js`): a saved session can always be tried, whatever its age (shown after 7 days, from the file's mtime, as a hint only). "Session à refaire" means none is saved, or Riot refused this exact file
- **Stats per queue**: smurf `stats_json` is `{ soloq, flex }` (missing key = never computed, `null` = no games). Legacy shapes (`stats_30_soloq`, friend `stats`/`filter`) are normalized at read time by `normalizeSmurfStats` / `normalizeFriendStats`
- **API errors never erase data**: a failed queue keeps its previous stats, an unranked/failed league call keeps the previous rank (accounts and friends alike)
- **Frameless window**: The top bar (`src/components/TopBar.vue`) is also the title bar, window controls go through IPC

## Build output

- `dist/`: Vite frontend build
- `backend-dist/`: esbuild backend bundle (ESM, server.mjs)
- `release/`: Electron Builder output (NSIS installer)

Production bundles `backend-dist` and `dist` as extraResources. `.env` is not bundled.
