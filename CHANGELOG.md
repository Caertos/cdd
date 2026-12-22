# Changelog

All notable changes to this project will be documented in this file.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [5.2.0] - 2026-12-22

The Projects view is real now. Containers created by Docker Compose are grouped under their project, with a summary of the whole project and the existing actions applied to the group. Images remains a placeholder.

The Projects view can now also operate Compose projects. Docker Compose becomes CDD's first external optional dependency: when it is missing, the Compose actions disappear, the view explains why, and the rest of CDD keeps working unchanged.

### Added
- **Projects view groups containers by Docker Compose project.** CDD groups them using the `com.docker.compose.project` and `com.docker.compose.service` labels. Containers without project labels appear under **Loose** at the end. (TASK-13)
- **Project summaries**: each header shows a state symbol and running count — up, partial, failing (naming the failing service(s)) or down/stopped. (TASK-13)
- **Fold and unfold with `Enter` / `→`**; the folded state is kept across refreshes. Services show the Compose service name instead of the full container name. (TASK-13)
- **Grouped `I` / `P` / `R` actions** on a project header act on the whole project; on a service or loose row they act only on that container. Only containers in an actionable state are targeted, batches run sequentially with visible progress, a failure does not stop the rest and failed containers are named at the end, and only one batch runs at a time. (TASK-13)
- **The view states that starting containers only starts the existing ones**; it does not recreate them from the YAML file. (TASK-13)
- **Operate Compose projects from the Projects view.** On a project header, `U` runs `docker compose up -d`, `D` runs `docker compose down`, `R` runs `docker compose restart` and `B` rebuilds with `docker compose build --no-cache` followed by `docker compose up -d --force-recreate`; on a service or loose row `R` keeps the container/batch restart and `I`/`P` are unchanged.
- **Disk Compose projects in the current folder and known working dirs.** CDD discovers `compose.yaml`, `compose.yml`, `docker-compose.yaml` and `docker-compose.yml` only in `process.cwd()` and known `working_dir`s (never recursive), plus a matching override file loaded automatically as a second `-f`. Discovery runs when entering the view and after each command, never on the 3-second poll. They appear under **In this folder** as `never started` with their service count; broken YAML or missing variables still show the project with its Compose error.
- **Every Compose action shows the exact command and waits for `Enter` / `Esc`.** `D` and `B` state that volumes are preserved; CDD never uses `-v`, `--volumes`, `--remove-orphans`, `--rmi` or `builder prune`, and if `B`'s build fails or is cancelled, `up` does not run.
- **Real project identity from labels.** `-p` with the raw project name, every `config_files` path with `-f` in order, `working_dir` as cwd and `--env-file` when the environment-file label exists; untrusted labels are validated (safe name, absolute existing paths) and output is sanitized. Custom compose filenames remembered from labels stay available after `down` during the session, and two `-p` projects sharing a file remain independent.
- **Live output panel.** Sanitized output (`COMPOSE_ANSI=never`, `COMPOSE_PROGRESS=plain`) with a bounded buffer shared with the log retention policy, long errors that wrap and keep the useful tail, and a frame that stays within 80x24 and 80x15.
- **`Ctrl+C` cancels a running command without closing CDD**, killing the whole process group (`SIGTERM`, then `SIGKILL` after a grace period) and warning the project may be left partially up. Quitting with `q`, `SIGTERM` or `SIGHUP` leaves no orphan processes; only one Compose process runs at a time and no batch action runs while it does. The view refreshes automatically after each command.
- **Docker Compose is an optional dependency.** Without the Compose plugin, or without an accessible compose file for a label project, `U`/`D`/`B` are hidden, `R` on a project header keeps the container batch restart, and the UI explains why with the install link — everything else in CDD works unchanged.

### Fixed
- **Project batch messages stay on one row and use Compose service names.** Failure messages list at most three services plus `+N more`, keeping only the first failure's short Docker reason, and progress messages also use the service names. (TASK-13)
- **The log viewer title stays pinned to the container whose logs were opened**, even when that container disappears on refresh and the selection moves, in both Containers and Projects. (TASK-13)
- **The key hints no longer break in narrow terminals.** They are cut cleanly with `? more` instead of losing brackets at 80 columns.

### Security
- **`es-toolkit` (pulled in by `ink`) updated to 1.54.0** for a code injection advisory in its `template` helper. (GHSA-mc5p-3gj7-h877)
- **Building CDD from source now needs pnpm 12.10 or newer**, because older 12.x versions have a path traversal advisory. It does not affect the published package. (GHSA-jg5c-8mvg-5wph)

## [5.0.0] - 2026-11-05

The interface is now organised in views by subject, inside a frame that never goes away. Before, opening something (the creation wizard, the logs) replaced the whole screen and you lost sight of the header and the list. Now the header, the tabs and the key hints stay put and what you open appears inside them. This is the major jump of the roadmap: the shape of the app changes, `Tab` and the digits mean something new, and `App.jsx` is rewritten.

### Added
- **Three views with tabs under the header**: Containers (the default), Projects and Images. Projects and Images are placeholders that say what is coming. (TASK-12)
- **`Tab` / `Shift+Tab` switch to the next / previous view, and `1`, `2`, `3` jump straight to one.** `?` and `Q` work in every view. Action keys keep their meaning and only act in Containers.
- **Each view keeps its state**: going to another view and coming back keeps the selection, the filter and the sort order.
- **`src/views/`, `AppShell`, `ViewTabs` and `useViewRouter`**: the persistent frame and the view navigation.

### Changed
- **The creation wizard and its help open inside the content area**, with the header and tabs visible, instead of replacing the screen. (D11)
- **The log viewer fills the content area** in place of the list, with the header, tabs and key hints on screen. It uses every row the content has left instead of a fixed 10 lines.
- **A terminal under 20 rows drops the footer and the inner margin**; the header, tabs and key hints stay.
- **The connection screen still takes the whole terminal**: with no connection to Docker there is nothing to frame.
- **The debug panel (`D`) now sits above the key hints** instead of below them.
- **`Tab` is now global** (next view) outside the wizard. Inside the wizard it still searches Docker Hub or inserts an environment variable, and `Shift+Tab` does the same there as before.

## [4.13.0] - 2026-11-04

You now see a stopped container's whole log, and when CDD had to leave something out, it tells you. The old limit was not wrong, it was silent: the viewer kept the last 1,000 lines, counted in lines rather than memory, and gave no sign that the top had been cut.

### Added
- **A stopped container's log is read whole.** A container that has stopped has a finite log, and it is the one you read to find out why, so the viewer now asks Docker for all of it. A running container opens with its last 2,000 lines instead of 100. (TASK-11)
- **The top of the log says what it is.** Either `start of log` or `N earlier lines dropped (memory limit)`; a cut is never silent. (D13)
- **`Ctrl+U` loads earlier lines** of a running container, 2,000 at a time, and keeps the lines you were reading where they were. It only appears when the start of the log is not loaded.
- **A noisy container is flagged.** When one writes so fast that the buffer is renewed within a minute, the header warns that lines are being dropped.
- **`CDD_LOG_BUFFER_BYTES` and `CDD_LOG_MAX_LINES`** change the viewer's memory ceiling (16 MB and 100,000 lines by default).

### Changed
- **The log buffer is capped in bytes, not in lines.** 1,000 lines could be 100 KB or 50 MB; the ceiling now protects the memory it says it protects. A single line over 1 MB is cut and marked `… [line cut: N MB]`.
- **The diagnosis reads the last 200 log lines** instead of 50, so the start-up output of a failing container is more likely to be inside what the rules see.
- **The title of the log panel stays on one row** however narrow the terminal is, so it can never grow past the rows reserved for it.

## [4.12.1] - 2026-10-25

A maintenance release: no change in what CDD does, but a cleaner, audited codebase and patched development dependencies.

### Security
- **Patched 19 known advisories in development dependencies** (denial of service in `brace-expansion`, `js-yaml`, `markdown-it`, `linkify-it` and `browserslist`, all pulled in by the build and test tooling). They were never part of the published package; `pnpm audit` is now clean.

### Changed
- **Static audit in the project.** Biome and Knip are now devDependencies with their own configuration, and the codebase passes both with no findings.
- **Internal cleanups with no behaviour change.** Unused imports, parameters, variables and exports were removed, the 19 functions over the complexity limit were split into smaller helpers, list keys no longer use the array index, hook dependencies are now exhaustive, and the unused `useContainerCommandRouter` hook and `babel-plugin-module-resolver` were dropped. The unit suite (1907 tests) and the end-to-end suite (36 tests, real Docker daemon) pass.

## [4.12.0] - 2026-10-22

The log viewer becomes scrollable and searchable, and CDD can tell you — and help you — when there is a newer release on npm.

### Added
- **CDD tells you when a newer version is on npm, and can update itself.** On start it checks the npm registry (at most once a day, in the background, 3 s timeout); when there is a newer release the header shows `↑ vX.Y.Z [U]`, and `U` runs the right command for how CDD was installed (npm, pnpm, yarn or bun) after asking. Turn it off with `CDD_NO_UPDATE_CHECK=1` or `NO_UPDATE_NOTIFIER=1`. (TASK-20)
- **The log viewer can be searched and navigated.** `/` searches (matches are highlighted and counted, `n`/`N` jump between them, `Ctrl+F` shows only the matching lines), `Home`/`End` go to the first and the newest line, and a paused view says how many lines arrived while it was paused. The search is literal text and ignores case. (TASK-10)
- **The log viewer scrolls** with `↑`/`↓` and `PgUp`/`PgDn`, and pauses following when you scroll up. These keys were declared but had no handler (D21).

### Fixed
- **The stats bars no longer touch the row above and below.** The bars use seven-eighths blocks instead of full cells, which leaves a thin gap between rows, there is more room between the CPU and the MEM group, and the gauge is six cells wide so the published ports still fit on the row.
- **A stopped container is no longer reported as unhealthy.** Docker keeps the last health status of a stopped container, so one that had been stopped (with every probe passing) showed as `unhealthy` and got a diagnosis panel. The health check now only counts while the container runs.
- **Log lines no longer start with stray bytes.** The 8-byte header of Docker's multiplexed log stream is now stripped, including when a frame is split across chunks.
- **Opening the logs or the help no longer stacks copies of the screen.** Ink repaints the whole terminal once a frame is as tall as the terminal; the logs, the help and the diagnosis panel now reserve their rows, and give way on short terminals.
- **The logs panel shows the container's name** in its title.

### Changed
- **The minimum supported Node is now 22.** The manifest said `>=18` while the dependency tree had required Node 22 for a while — `ink` (7 and now 8), `chalk` 6, `cli-truncate` 6 and `slice-ansi` 9 all declare `engines: node >=22`. The supported range is now stated honestly, and CI runs on Node 22 and 24 instead of 18, 20 and 22.
- **`ink` 7 → 8.** The TUI dependency moves to the major release. No behaviour change for users; the rendered output is the same.

## [4.11.1] - 2026-10-22

> Never published to npm; the fix ships in 4.12.0.

### Fixed
- **D9** — closing the logs viewer now closes the log stream for real. `getLogsStream` returns a `{ stop() }` handle that is stored, stopped on close (including on quit and on unmount) and replaced on reopen, so opening and closing the viewer no longer leaks one live stream per round.

## [4.11.0] - 2026-10-08

Make the list scale — search it, order it, and fit it to the terminal.

### Added
- **`/` opens a live search over the list.** Matches name, image and state, case- and accent-insensitively, with every word required (`node exit`). `Enter` keeps the query applied, `Esc` clears it, and the header reads `12 of 25 containers · search: "pg"`.
- **`O` cycles the sort order** — problems first (new default), by name, or newest first. `o` and `Shift+O` work too.
- **The container list is windowed to the terminal.** It renders the rows that fit and reports `↑ N more` / `↓ N more`.

### Changed
- **The default order is now "problems first"**, not Docker's order. Containers CDD has a health verdict for rise to the top. This is the most visible change when opening the new version.
- `ContainerRow` receives its stats as props; `useContainerStats` is deprecated in favour of `useSharedContainerStats`.

### Fixed
- **D8** — the selection is anchored to the container id, so a background refresh can no longer move the highlight (and the next action) to a different container.
- **D24** — `p` on a container in `created` state reports it is already stopped instead of surfacing Docker's raw error, and the key is no longer offered when there is nothing to stop.
- **D25** — `/` was advertised in the help and did nothing; it now opens the search.
- **D10** — removed the per-row stats pollers (one per container every 1.5 s); a single poller now refreshes the visible running rows.

## [4.10.0] - 2026-10-05

CDD stops showing you state and starts explaining it.

Every other tool in this space — lazydocker, ctop, Docker Desktop — shows you
that a container is `EXITED (1)` and hands you the log. None of them tell you
why. The person who installed a TUI to avoid typing `docker ps` is exactly the
person who does not want to read 200 lines of Postgres startup to find out a
variable was missing.

### Added
- **CDD now explains why a container died**, on its own, in a sentence, with
  the last lines of its log underneath:
  > *It keeps dying after 2s and Docker restarts it.*
  > *Likely cause: Postgres refuses to start without a password. The image needs
  > POSTGRES_PASSWORD defined.*
  > *Last lines: `Error: Database is uninitialized and superuser password is not specified.`*
- **A new `F` key recreates the container with the fix applied.** It opens the
  wizard already filled in and already on the review step, with every value CDD
  changed marked `↑ changed by CDD`. Nothing is applied behind your back, and
  the container that failed keeps its name — the new one becomes `name-2`.
- **After creating the replacement, CDD asks what to do with the old one.**
  Answering "no" leaves it exactly where it was. It is never deleted unasked,
  because it may hold something you have not looked at yet.
- **Eleven diagnostic rules, shippable now:** missing Postgres/MySQL/SQL Server
  credentials, busy host port, image with no command, out of memory, volume
  permission denied, executable not found, a job that finished instead of
  serving, and a refused connection to another host.
- **Press `?` and the help panel finally lists the screen you are on.** It used
  to show a single row — its own close key — which made every binding in the app
  undiscoverable, including `F`.
- **Keys are shown the way you write them.** `[Esc]`, `[PgUp]`, `[Enter]`,
  and one `[F]` instead of a `[F]` and a `[shift+F]` for the same key.
- **Secrets in a prefilled review always start masked.** Reveal is per session:
  having pressed `Ctrl+R` in an earlier wizard used to leave the next one's
  passwords in plain text.
- **An empty value reads `(empty)`, not six dots.** Masking nothing claimed a
  six-character secret existed.

### Changed
- **Failure messages no longer repeat their own prefix.** "Error creating
  container: Error creating container: (HTTP code 409)…" now reads once. Same
  for the erase path.
- **The cleanup question after creating a replacement cannot expire while still
  armed**, so no container is deleted behind a message that has already gone.
- **A recreated container's review says which ports are new.** A recreation used
  to read as a copy of the original, because ports carried over verbatim were
  labelled "assigned by CDD".
- A prefilled field starts with its cursor at the end, so `Backspace` works and
  typing does not insert at the beginning.

### Fixed
- **CDD no longer invents causes.** Two cases produced confident, wrong
  explanations and both are gone: a container that had just started was
  reported as "it finished its work and exited on purpose", and any container
  killed with SIGKILL was reported as "out of memory" even when a `docker kill`
  or a stop that timed out was the cause.
- **When CDD cannot recognise the failure it says so** — and shows the last
  lines — rather than guessing. This is not a fallback; it is the rule.
- **Two diagnostic rules could never fire.** They read the environment from the
  container list, which does not carry it. A MySQL container that died for a
  missing password, whose log did not spell it out, got "I don't recognise it".
- **An explanation feature that broke down no longer disables its own key:** a
  fix that fails says why, and `F` keeps working.
- Reading a failing container's log no longer leaves a stream behind, and the
  8-byte headers of a `Tty: false` container are stripped instead of reaching
  the screen as garbage.

### Notes
- Recreating a container does not carry over its `Cmd`, `Entrypoint`, volumes,
  networks or restart policy — the wizard has no fields for them. The review
  shows exactly what *will* be created.
- An environment value containing a comma is split by the wizard's
  comma-separated env field. The `kafka` profile already ships one; recreating
  such a container reproduces the existing behaviour rather than causing it.
- CDD cannot invent a password. `F` on a missing-credential container adds the
  variable, the review says it is set but empty, and the key reads "Recreate and
  set POSTGRES_PASSWORD". You type the value.

## [4.9.2] - 2026-10-05

### Fixed
- Review step now warns when the container name or a host port is already in use.
- Auto-assigned host ports no longer collide with ports already published.
- Port validation rejects decimal, hexadecimal and exponent values (e.g. `80.5`, `0x50`).
- Help panel reads its context titles from `STRINGS` instead of a private copy. (It still listed only its own close key — that was 4.10.0.)
- Auto port mapping never proposes a port above 65535.
- Failed start/stop/restart/erase messages read correctly ("Failed to stop container").

## [4.9.1] - 2026-10-05

### Changed
- Release pipeline now publishes to npm from GitHub Actions via npm Trusted Publishing (OIDC) on `v*` tags — no long-lived tokens, automatic provenance.

## [4.9.0] - 2026-10-05

### Added
- **Health verdicts per container** — CDD now reads Docker's own `inspect` data to tell "I stopped it" apart from "it crashed"
  - Verdicts: running, starting, stopped, crashed, crash-loop, restarting, unhealthy, paused
  - Each verdict carries the raw facts (exit code, uptime, restart count, OOM) that the upcoming diagnostics view will explain
- Inspection is lazy and cached: a container is only inspected when its summary changes, and at most 5 run at once
- `labels` and `createdAt` are now exposed from the container list (prep for grouping by project)

### Changed
- **Stopped containers are now grey, not red** — red is reserved for real failures. This is the first thing you will notice.
- The container row shows a short health headline (e.g. `died 2s`, `exit 1`, `restart ×4`) instead of the raw Docker state

### Fixed
- **D12**: `stateText` no longer calls `state.toUpperCase()` on a missing or non-string state — the row degrades to `UNKNOWN` instead of throwing

## [4.8.0] - 2026-10-01

### Added
- **Start Docker from the connection screen** — new `S` key launches Docker when CDD detects a known way to start it
  - **Windows (primary)** — Docker Desktop detected in standard install locations and started directly, no password
  - **macOS** — opens Docker Desktop (`open -a Docker`)
  - **Linux rootless** — starts the user service (`systemctl --user start docker`), no password
  - **Linux system service** — hands the terminal over for `sudo systemctl start docker` (you type your password)
  - Waits for the daemon to respond, with a "keep waiting" path for slow starts (WSL2 hint on Windows)
- `S` only appears when CDD knows how to start Docker — it never offers to stop Docker

### Changed
- Launcher flow wired into the connection screen: `S` starts the flow, `Enter`/`Esc` confirm/cancel, and a ready daemon re-probes the container list

## [4.7.1] - 2026-09-24

### Security
- Close **GHSA-w5hq-g745-h8pq** (`uuid` buffer bounds) by upgrading `dockerode` to `^5`
- Close **GHSA-j3f2-48v5-ccww** (`protobufjs` DoS) with workspace override `protobufjs: ^7.6.5`
- Raise CI security gate to `pnpm audit --prod --audit-level=moderate`

### Changed
- Apply Socket registry overrides for orphaned prod packages: `indent-string`, `object-assign`, `safe-buffer`, `safer-buffer`

## [4.7.0] - 2026-09-23

### Added
- **Live retry countdown** — connection screen shows seconds until the next automatic Docker reconnect attempt
- `R` immediately retries fetching containers (no need to wait for the auto-retry interval)
- `Q` quits CDD directly from the connection screen (no confirmation prompt — the app is already in a degraded state)

### Changed
- Connection screen keys (`R` retry, `Q` quit) are fully wired through `useControls` (`connection.retry` / `connection.quit`)
- `useContainers` re-fetches when `retryToken` changes, so a manual `R` restarts both the fetch and the countdown
- `ConnectionNotice` props reduced to `{ error, nextRetryIn }` — removed dead `onRetry` / `onExit`

### Fixed
- **D7 (part 2)**: disconnected keymap context now activates when Docker is unreachable, so `R`/`Q` reach their handlers

## [4.6.1] - 2026-09-21

### Added
- **Docker connection error handling (D7)** — actionable empty states instead of unhandled rejections
  - `ConnectionNotice` full-screen error with title, detail, platform-aware hints, and technical detail
  - `EmptyState` invites pressing `C` when Docker is running but has no containers
  - `useDockerConnection` hook with auto-retry (5s) and status routing in `App.jsx`
  - `dockerErrors.js` classifier: `not-running` / `permission` / `timeout` / `unknown` with platform-specific suggestions (e.g. `docker` group on Linux)
  - Stale-data banner + attenuated `ContainerRow` when Docker drops after a successful load
  - UI strings centralized in `src/helpers/strings.js` (prep for i18n)

### Changed
- `IMAGE_PROFILES` default tags refreshed against Docker Hub (Sept 2026)

### Security
- Validate `containerId`, `containerName`, `imageName` inputs; protect secrets in memory
- Improve `redactForLog` regex; DOCKER_HOST warning; shell command whitelist; Hub search debounce; port-range checks
- Expand CI matrix; add Dependabot config

## [4.6.0] - 2026-09-16

### Added
- **Secret management (TASK-5)** — generate, reveal, and mask sensitive env vars
  - `secrets.js` helper module + unit tests
  - `Ctrl+G` generates a value for the focused env var; `Ctrl+R` reveals/masks it
  - Selective masking in `PromptField` via `maskRanges`
  - `CreationSummary` masks secret values and flags weak passwords
  - Debug logs redact secrets (`redactForLog`)
  - Example placeholder values removed from `requiredEnv` image profiles

### Fixed
- Duplicate discard-confirmation message in the wizard
- Unify discard keys and restore cursor correctly after Tab insert

## [4.5.0] - 2026-09-10

### Added
- **Review step** — wizard now shows a summary before creating the container (4 → 5 steps)
- `CreationSummary` component — displays resolved image tag, container name, ports, and env vars
- `creationSummary.js` — pure helpers: `buildCreationSummary`, `buildCreationWarnings`, `detectPortConflicts`
- `previewAutoPorts()` — previews auto-assigned ports before creation
- `findAvailablePort()` — extracted to shared utility (was inline in `containerActions.js`)
- `wizard-review` keymap context — Enter creates, 1-4 edits a field, ↑/↓ scroll, Esc returns to step 3

### Changed
- Wizard now has 5 steps instead of 4
- Step 3 (env) no longer creates immediately — advances to review step
- `Esc` on review returns to step 3 (not cancel)

### Fixed
- **D5**: Container creation now shows summary first (resolved tags, auto-ports, warnings)

## [4.4.0] - 2026-09-07

### Added
- **Wizard navigation** — go back between steps without losing data (`Esc` now goes back one step)
- **Step indicator** — "Step X of Y" shown in the creation wizard header
- **Discard confirmation** — `Esc` on step 0 with data asks "Discard this container? [s/n]" instead of silently destroying progress
- `useConfirmation.js` — generic yes/no confirmation hook (replaces `useEraseConfirmation`)
- `validateStep()` — pure function to validate a wizard step without side effects
- `stepMessageFor()` — pure function to get the help message for a wizard step
- `prevStep()` — go back one step, preserving all field values and cursors
- `goToStep()` — jump to a specific step (for future TASK-4 summary screen)
- `hasAnyInput()` — check if any wizard field has content
- `closeSuggestions()` — close suggestion list without changing step
- `cancelHubSearch()` — cancel in-flight Hub search
- `WIZARD_STEP_COUNT` constant in `constants.js`

### Changed
- **`Esc` in the wizard now goes back one step** instead of canceling the entire wizard
- `useEraseConfirmation` now delegates to `useConfirmation`
- ControlsHUD shows "Back" instead of "Cancel" for `Esc` in wizard steps > 0
- ControlsHUD shows "Exit" instead of "Cancel" for `Esc` on step 0

### Fixed
- **D4**: `Esc` no longer silently destroys all wizard progress — it either goes back or asks for confirmation

## [4.3.0] - 2026-09-02

### Added
- **Central keymap** (`keymap.js`) — single source of truth for all keybindings
- **Contextual HUD** — bottom bar shows only active keys for current context
- **Help panel** (`?` key) — full help for the current context, replaces fixed UsageMenu
- `KeyHUD.jsx` — presentational component for the keyboard shortcut bar
- `HelpPanel.jsx` — context-aware help panel component

### Changed
- All keybindings now defined declaratively in `KEYMAP` constant
- HUD changes dynamically: list, wizard, logs, confirm, help, debug
- `useControls.js` uses declarative keymap dispatch instead of imperative if/else

### Fixed
- **D3**: Arrow keys now navigate Docker Hub search results (was broken since v3.2)
- Backspace in wizard works correctly (Ink v6 key normalization restored)

### Removed
- Fixed shortcut block (`UsageMenu`) from main screen (replaced by contextual HUD)

## [4.2.0] - 2026-09-01

### Added
- **Editable text fields** with visible cursor in the creation wizard
  - Arrow keys (←/→) move the cursor within the field
  - Home/End jump to the start/end of the field
  - Backspace and Delete work at any cursor position
  - Ctrl+A/E/W/U/K keyboard shortcuts for text editing
  - Paste support: multi-character input inserts at cursor position
  - Accented characters and emojis handled correctly via code-point segmentation
- `textEditing.js` — pure text editing logic (no React dependency)
- `TextField.jsx` — presentational component with inverse-rendered block cursor

### Fixed
- **D1**: Could only delete the last character; cursor was fixed at the end
- **D2**: Pasted text was silently discarded (single-char guard)

## [4.1.0] - 2026-07-01

### Added
- **Interactive shell mode** (`S` key): open a full `bash`/`sh` session inside any running container
  - Auto-detects available shell (`bash` preferred, `sh` fallback)
  - Full terminal support: run `psql`, `python3`, `node`, `redis-cli`, or any command
  - Type `exit` or press `Ctrl+D` to return to the dashboard

### Changed
- Optimized npm package: excluded `src/`, `test/`, `coverage/`, `.atl/`, `ROADMAP.md` from published tarball (192 kB → 48 kB)
- Added `files` field to `package.json` for explicit publish control

## [4.0.0] - 2026-04-28

### 🎉 Major release — Guided creation wizard

This release transforms CDD from a monitoring dashboard into a fully guided container creation experience. The wizard now knows what images need, searches Docker Hub live, and automates the tedious parts.

### Added
- **Interactive creation wizard** (`C` to open):
  - 20 curated image profiles with offline autocomplete (↑↓ to navigate, Enter to select)
  - `[Tab]` on image field searches Docker Hub live — race-condition safe (AbortController + requestId)
  - `[searching Docker Hub...]` loading indicator in suggestion panel
  - Hub results replace static suggestions; typing reverts to local list instantly
  - `[Tab]` on env vars field inserts next suggested `KEY=VALUE` from the image profile
  - Context-sensitive controls HUD — shows available keys at every step
- **Smart default tags** — no more `:latest` failures:
  - `postgres:17-alpine`, `redis:7-alpine`, `nginx:1.27-alpine`, `mysql:8.0`, and 16 more
  - `resolveImageTag()` pure helper — preserves explicit user tags, applies profile default otherwise
- **Required env vars included in suggestions** — `MYSQL_ROOT_PASSWORD`, `POSTGRES_PASSWORD`, `SA_PASSWORD`, etc. are now the first entries Tab inserts, so required fields are never missed
- **Bilingual README** — English (`README.md`) and Spanish (`README.es.md`)

### Fixed
- Images like `postgres`, `mysql`, `mariadb` no longer fail with 404 due to missing `:latest` tag
- Required env vars were never suggested by Tab autocomplete — now always appear first

## [3.2.5] - 2026-04-27

### Added
- Context-sensitive controls HUD in the creation wizard: shows available keys per step
- Step 0: `[Tab] Search Hub · [↑↓] Browse · [Enter] Confirm · [Esc] Cancel`
- Step 0 with suggestions: `[↑↓] Navigate · [Enter] Select · [Esc] Cancel`
- Steps 1–3: `[Enter] Continue · [Esc] Cancel`
- `ControlsHUD` component with pure `getHints(step, hasSuggestions, isSearchingHub)` function

## [3.2.4] - 2026-04-27

### Fixed
- Images no longer default to `:latest` — each profile now ships a correct stable tag (e.g. `postgres:17-alpine`, `redis:7-alpine`, `nginx:1.27-alpine`)
- Selecting an image suggestion or confirming step 0 auto-appends the correct tag when none is typed

### Added  
- `resolveImageTag(imageName)` pure helper — preserves explicit user tags, appends profile default otherwise

## [3.2.3] - 2026-04-27

### Added
- Docker Hub live search: pressing Tab on image name field searches Docker Hub in real time
- `searchDockerHub()` helper with AbortSignal.timeout(5000), race-condition guard (AbortController + requestId)
- `formatHubResult()` formatter: `nginx [★ official] [1B+ pulls]`
- `isSearchingHub` loading state with `[searching Docker Hub...]` indicator in SuggestionPanel
- Hub results replace static suggestions; typing reverts immediately to static list

## [3.2.2] - 2026-04-27

### Added

- Interactive suggestion panel in container creation wizard (step 0) — shows filtered image suggestions below the input as the user types, navigable with ↑↓ and selectable with Enter
- `IMAGE_PROFILES` expanded from 6 to 20 curated images (nginx, node, python, postgres, mysql, mongo, redis, kafka, elasticsearch, minio, wordpress, and more) each with `requiredEnv`, `defaultPort`, and `suggestedEnv`
- `SuggestionPanel` component (`src/components/SuggestionPanel.jsx`) — offline, non-overlay panel with scrollable window and focused-row highlight
- Contextual env var hints in step 3 — when a known image is selected, suggested variables (e.g. `POSTGRES_USER`, `POSTGRES_DB`) are shown as guidance
- `updateImageInput()`, `moveSuggestionSelection()`, `applyFocusedSuggestion()` functions in `useContainerCreation` hook for autocomplete state management
- Ink mock infrastructure (`__mocks__/ink.cjs`) with `triggerInput` helper for reliable keyboard routing tests

### Changed

- `useControls.js` keyboard routing — ↑↓ and Enter are conditionally intercepted for suggestion navigation only on step 0 when suggestions are visible; all other steps preserve existing behavior
- `ContainerCreationPrompt.jsx` — renders `SuggestionPanel` below the image input field on step 0

## [3.2.1] - 2026-04-27

### Changed

- Unified `normalizeImageName` into a single `src/helpers/imageNameUtils.js` module; removed duplicate definitions from `validationHelpers.js` and `containerActions.js`.
- Added Prettier and EditorConfig for automatic code formatting enforcement; 37 source files reformatted to consistent style (single quotes, 2-space indent, trailing commas ES5).
- Added `eslint-config-prettier` to disable ESLint rules that conflict with Prettier.
- Added `format` and `format:check` npm scripts.

### Fixed

- Missing `.jsx` extension on `import App from './App'` in `src/index.js` (ESM correctness).

## [3.2.0] - 2026-04-25

### Added

- `IMAGE_PROFILES` map in `src/helpers/constants.js` — defines `requiredEnv` and `defaultPort` per image type (mysql, mariadb, postgres, mongo, mssql, redis).
- `DB_IMAGES` constant exported from `src/helpers/constants.js`.
- Contextual validation in wizard: if image matches a known profile, required env vars are enforced before creation.
- Auto-assigned port feedback: after successful container creation, the success message shows which ports were mapped (e.g. `Ports: 3306→3306/tcp`).
- Image name normalization: tags and registry prefixes are stripped before profile lookup (`mysql:8`, `docker.io/library/postgres:16` → `mysql`, `postgres`).
- New test files: `test/containerOptionsBuilder.test.js`, `test/useControls.dom.test.js`.

### Fixed

- `validateEnvVars()` was never called in the container creation wizard step 3 — now connected and blocks on invalid input.
- Env var parsing split on all `=` characters — fixed to split only on the first `=`, preserving values like `JWT=abc=def`.
- `dbImages` was hardcoded in `useControls.js` — now imports `DB_IMAGES` from constants.

## [3.1.9] - 2026-04-11

### Changed

- CI: added lint step to the test-and-build job; docs deploy now waits for CI to pass successfully via `workflow_run` trigger.

## [3.1.8] - 2026-04-11

### Refactored

- Removed dead code: `actionHelpers`, `useLogsStream`, and esbuild-related artifacts that were no longer in use.
- Consolidated Babel configuration into a single env-aware file, eliminating duplicate/split config files.
- Decomposed `useControls` god hook into focused single-responsibility hooks, each owning one concern.
- Extracted `useContainerStats` hook from `ContainerRow` to separate data-fetching from rendering.
- Set Jest default environment to `node`; `jsdom` is now opt-in per test file, reducing unnecessary DOM overhead.

### Changed

- Removed generated JSDoc output from the repository; added the generated docs directory to `.gitignore`.
- Enabled `react/prop-types` ESLint rule project-wide and resolved all resulting warnings.
- Rewrote `README.md` and `CONTRIBUTING.md`: consolidated overlapping content, removed duplication, and updated both for accuracy.
- Various `docs(style)` and `docs` commits between v3.1.5 and the refactor wave: dark theme, sticky nav, landing page rewrite, CSS consolidation, and English translation for the JSDoc home (GitHub Pages site).

## [3.1.5] - 2025-10-18
_Note: I'm sorry about the issues you've run into; this is a brand-new app and I'm still learning, but I'm moving as quickly as I can to deliver a quality experience._

### Added

- `safeCall` utility to safely invoke optional callbacks and avoid uncaught errors from consumer callbacks.
- PropTypes added to core React components for runtime prop validation (ContainerRow, ContainerList, LogViewer, StatsBar, ContainerCreationPrompt, PromptField, MessageFeedback, Header, ContainerSection).

### Changed

- Container creation now inspects image `EXPOSE` declarations and auto-binds ports when the user leaves the ports step empty, reusing the next free host port to avoid conflicts (e.g. second `nginx` gets `81:80`).
- CLI clears the terminal when starting and again after exiting with `q` for a cleaner shell experience.
- Replaced direct optional callback invocations and stream destruction calls with `safeCall` in several modules (`containerLogs`, `useLogsStream`, `useLogsViewer`, `useContainerCreation`, `useContainerActions`, `LogViewer`).
- ESLint config updated to include `jest` env and allow keeping `import React` for build compatibility.
- Extracted common magic numbers into `src/helpers/constants.js` and replaced hardcoded values across the codebase:
	- `REFRESH_INTERVALS.CONTAINER_LIST` (3000)
	- `REFRESH_INTERVALS.CONTAINER_STATS` (1500)
	- `MESSAGE_TIMEOUTS.SHORT` (2000) and `MESSAGE_TIMEOUTS.DEFAULT` (3000)
	- `EXIT_DELAY` (500)
	- `TIMEOUTS.CONTAINER_OP` (30000) and `TIMEOUTS.PULL_IMAGE` (300000)
- Files updated to use constants: `useContainers`, `ContainerRow`, `actionHelpers`, `useControls`, `exitWithMessage`, `containerActions`.

### Fixed

- Added unit tests for `safeCall` and adjusted several components to silence lint warnings (unused variables).
- Clamp `StatsBar` CPU/memory percentages to avoid negative repeat errors when streaming container stats (also refreshed component JSDoc to note the clamping).

### Testing

- Added additional unit tests for Docker service functions and hooks. All tests pass locally (5 suites, 26 tests).
- Removed generated `dist/` artifacts and deleted obsolete test files that referenced incompatible test helpers.

Incoming fixes and smaller tests / docs updates

## [3.1.4] - 2025-10-17

### Changed

- Documentation cleanup: translate `FIXES_APPLIED.md` to English, remove Spanish duplicate and references to internal audit doc.
- No functional code changes.

## [3.1.3] - 2025-10-17

### Fixed

- Addressed critical security and stability issues identified in internal audit.
- Improved Docker service components robustness (`containerActions`, `containerList`, `containerLogs`, `containerStats`).
- Strengthened validation helpers and extended unit tests.

### Added

- Documentation: `FIXES_APPLIED.md` summarizing analysis and mitigations.

### Changed

- Minor code refactors and clarifications across components and hooks.

## [3.1.2] - 2025-10-16

### Changed

- Docs cleanup: remove Spanish inline comments; add English JSDoc across source files.

## [3.1.0] - 2025-10-16

### Added

- Modularized hooks: `useContainerCreation`, `useContainerActions`, `useLogsViewer`.
- Validation helpers and unit tests for port validation.
- CI workflow (GitHub Actions) and README improvements.

### Changed

- Container creation UX: English feedback messages, mandatory/validated port input, DB image warnings.
- Added erase action (key `E`) with confirmation to delete containers.
- Normalized source imports to include explicit `.js`/`.jsx` extensions for ESM compatibility.

### Fixed

- Various runtime & build issues after modularization (import fixes, exposing container action functions, creation flow wiring).

## [3.1.1] - 2025-10-16

### Fixed

- Minor docs typo fixes and README global install note added.

