# Performance pass (2026-12-06)

Measured first, then fixed what the numbers pointed at. Behaviour is the same; the visuals are
untouched.

## How it was measured

- **Builds.** Each variant was packaged like a release, without the installer:
  `npx tsc --noEmit && npx vite build && node scripts/build.mjs --win --dir -c.directories.output=C:/KNTest/perf/pack-<label>`.
  `before` is main (c655244) plus the startup timing line below and nothing else; `after` is the
  branch.
- **Throwaway profile and fake home.** Every start used a fresh copy of
  `C:\KNTest\perf\template` (core settings with the setup guide done and no last game, so the app
  opens on the library; PZ's `serverInstallPath` on a folder that doesn't exist, so SteamCMD never
  runs) through `--user-data-dir` (which `core/main/paths.ts` honours). HOME, USERPROFILE,
  APPDATA and LOCALAPPDATA pointed at `C:\KNTest\perf\home`, and WorldBox at a test tree
  (`KESTRELS_NEST_WORLDBOX_TEST_ROOT`), so no game folder, save or Knox Launcher install was
  read. No game, server, SteamCMD or java was started; the scripts check the app's process tree
  for anything else it starts. The packaged app sets itself as the `kestrelsnest://` handler on
  start: the registry key was exported before and put back after.
- **Startup timing.** The app now logs one line when the library is ready (all ms since the main
  process started; `shared/startupTiming.ts`):
  `[startup] main code 57 ms, ready 84 ms, window 126 ms, handlers 142 ms, page loaded 207 ms, shell 283 ms, library ready 283 ms, first paint 357 ms`.
  *main code*: every main-process module loaded; *ready*: Electron's `ready`; *window*: the
  BrowserWindow made; *handlers*: every IPC handler registered; *page loaded*: the page's load
  event; *shell*: the shell's first render on screen; *library ready*: the first detection
  answered and painted; *first paint*: Chromium's first-contentful-paint. The line is in the app
  log, so it also shows up in "Report a problem". `startup.mjs` reads it from stdout, plus
  *spawn*: from starting the exe to the line arriving.
- **Runs.** 5 runs per variant, interleaved (before, after, before, after ...). Each run is a
  cold start on a fresh profile, then a warm start on the same profile (the usual start).
  Medians are reported.
- **Idle.** `idle.mjs`: start, leave it on the library, read every process of the build (CPU
  time, working set, private bytes) at 120 s and at 180 s. CPU % = CPU time used between the two
  readings / 60 s (100 % = one core). 2 rounds per variant, interleaved.
- **CPU profiles and page switches** need the DevTools protocol, which the packaged app refuses
  (`core/main/security/debugSwitches.ts`). Those ran the stock `electron.exe` on the build's own
  `app.asar` (the same files, file:// page and content policy): `cdp.mjs` (main-process CPU profile
  from its first line, renderer navigation timing and reload profiles, child processes started,
  idle profiles, page switches) and `trace.mjs` (Chromium startup trace).
- **Page switch.** Click a game in the sidebar, wait until its page has content, then one frame;
  then the Library entry, same. *first*: the first visit; *again*: median of 5 later visits.
- Scripts: `C:\KNTest\perf\scripts` (`startup.mjs`, `idle.mjs`, `idletype.mjs`, `cpuseries.mjs`,
  `cdp.mjs`, `analyze.mjs`, `trace.mjs`, `chunkmap.mjs`, `sizes.mjs`). Raw results next to them in
  `C:\KNTest\perf` (`startup-*.jsonl`, `idle.jsonl`, `cdp\<label>\*.json` and `.cpuprofile`).
- Machine: Intel Core Ultra 7 265K, 64 GB, Windows 11. Another session was
  using the PC at the same time, so single runs vary by a few ms; the medians held across rounds.

## What the numbers showed (before)

- **Startup is mostly Electron and Chromium.** On a warm start the window exists 126 ms after the
  main process starts and the library is on screen at about 310 ms. The app's own JavaScript
  is a small part of that: main.js compiles in about 25 ms, the whenReady handler takes about
  60 ms (40 of them building the BrowserWindow), the renderer evaluates its script in about
  20 ms and lays out the library in about 22 ms. The critical path to the first paint is the GPU
  process starting up (ANGLE/D3D11 init, about 175 ms, in parallel with the rest) and the first
  frame's raster (about 45 ms). Nothing the app does blocks the window from showing: it's made
  right after `ready`, before any game is set up.
- **The main process started 19 child processes in its first 4 seconds**: 17 `reg.exe` (one per
  look for Steam's folder: every game's detection, the library's pictures, the mod watcher),
  1 `tasklist` (every process on the PC) and 1 PowerShell (Project Zomboid's look for servers
  left running, 3 s after start, with no PZ server ever made). Detection sometimes answered a
  frame or two after the shell was on screen because of them.
- **The one idle cost in the app's code** was the update watcher's `tasklist` every 20 s, to
  notice a watched game start and quit. Each one cost about 160 ms of CPU in tasklist and 100 to
  140 ms in the app's main process (reading and splitting the full process list), so about
  1.5 % of a core all the time. The renderer and the main process's JavaScript were otherwise
  idle (15 ms and about 50 ms of JS per 30 s); the library's server-presence poll
  (`hub:servers:list` for each game every 10 s, 42 calls a minute) didn't register (well under
  1 ms a call), so it was left alone. The rest of the idle CPU is native (see Idle below).
- **The renderer was one 1.2 MB script**, about 60 % of it game pages the library never shows
  (PZ's alone 290 KB).
- **app.asar was 10.6 MB, of which 5.7 MB were the main process's source maps.** Nothing reads
  them at run time: Node only uses them with `--enable-source-maps` or
  `process.setSourceMapsEnabled`, which the app doesn't use, the stack traces in "Report a problem"
  and the diagnostics are the plain `err.stack`, the renderer build has none, and the headless
  server serves `dist/` only.
- **Page switches were already quick** (a game page is on screen within the next frame, 6 to
  20 ms after the click; back to the library 5 to 9 ms), so there was no hot render to memoize.

## Before / after

Startup, packaged app, median of 5 (ms since the main process started; *spawn*: since starting
the exe):

| | before warm | after warm | before cold | after cold |
|---|---|---|---|---|
| main code | 57 | 57 | 57 | 56 |
| window made | 126 | 126 | 126 | 128 |
| page loaded | 217 | 207 | 243 | 217 |
| shell on screen | 299 | 283 | 312 | 304 |
| **library ready** | **312** | **283** | **323** | **304** |
| first paint | 385 | 357 | 450 | 471 |
| spawn to library ready line | 409 | 377 | 491 | 511 |

Warm starts (the normal start) were faster in every one of the 5 pairs: library ready 307 to
338 ms before, 277 to 291 ms after. Cold starts (first start of a new profile: empty GPU shader
and HTTP caches) are dominated by Chromium creating the profile and vary more; the difference
there is within the noise (first paint 435 to 487 before, 450 to 643 after with one slow run).

Renderer (stock electron on the build's app.asar, page reloads, median of 5):

| | before | after |
|---|---|---|
| entry script | 1 file, 1,207 KB | 496 KB (+ a chunk per game: PZ 299 KB, the others 26 to 79 KB, loaded on first use) |
| script evaluated (domInteractive to DOMContentLoaded) | 20 ms | 13 ms |
| first contentful paint after reload | 60 ms | 48 ms |
| JS heap on the library | 10.6 MB | 10.0 MB |

Child processes the main process starts in its first 8 s:

| before | after |
|---|---|
| 17 `reg.exe`, 1 `tasklist` (all processes), 1 PowerShell | 1 `reg.exe`, 6 `tasklist` filtered by name (one per watched program, one after the other) |

Idle, 120 to 180 s on the library, all processes of the build:

| | before | after |
|---|---|---|
| processes | 4 | 4 |
| CPU, % of one core (2 rounds) | 4.6, 6.3 | 6.4, 5.2 |
| working set, all processes | 378 to 380 MB | 372 to 377 MB |
| private bytes, all processes | 255 to 264 MB | 251 to 291 MB |
| child processes per 20 s | 1 `tasklist` (all processes) | 6 `tasklist`, filtered by name |
| CPU per process check (tasklist + app) | about 160 + 100 to 140 ms | about 15 ms per filtered run, next to nothing in the app |

Idle CPU didn't change measurably. The check every 20 s is cheaper (about 0.2 s of CPU less a
time, about 1 % of a core), but almost all of the main process's idle CPU is native threads
(not JavaScript: its JS ran about 50 ms per 30 s, and while idle it handles one IPC call,
`hub:servers:list`, plus the checks). Those threads take 0.9 to 2.7 s per 30 to 40 s, from run
to run, in both builds. A bare Electron window of the same version (`C:\KNTest\perf\mini`)
uses none, so it's something the app sets up and not Electron itself. It wasn't tracked down in
this pass: see "Not done".

Page switch (stock electron on the build's app.asar, ms from the click to the page on screen):

Before vs the lazy screens alone (no pointing at the game first, so the chunk loads on the
click), median of 5:

| game | first visit before | first visit after | again before | again after |
|---|---|---|---|---|
| Project Zomboid | 19.9 | 25.9 | 10.9 | 11.2 |
| Valheim | 11.3 | 14.3 | 6.1 | 4.8 |
| Palworld | 6.5 | 12.4 | 9.4 | 5.7 |
| WorldBox | 5.8 | 10.3 | 6.3 | 8.0 |
| Don't Starve Together | 9.7 | 12.1 | 6.1 | 9.2 |

Back to the library: 7 ms in both. The first visit to a game costs about 3 to 6 ms more (the
chunk is read from app.asar and evaluated); pointing at the game in the sidebar or library
loads it ahead, which hides that on a normal click. Later visits are the same within the noise.
JS heap after visiting 5 games: 11.2 MB before, 11.9 MB after.

Size:

| | before | after |
|---|---|---|
| app.asar | 10.63 MB | 4.98 MB |
| dist-electron in the package | 7.08 MB (5.67 MB of it source maps) | 1.42 MB |
| renderer JS | 1 file, 1,207 KB | 26 files, 1,224 KB (496 KB at start) |

The installer wasn't built for this (`--dir` builds only). It's a compressed copy of the same
files, so it shrinks with app.asar, by somewhat less than the 5.6 MB the source maps took.

## What changed

1. **Startup timing line** (`shared/startupTiming.ts`, `core/main/startupTiming.ts`,
   `core/ui/startupTiming.ts`). One `[startup]` line in the app log per start. The window sends its
   times on a new `diagnostics:startup` channel (denied to headless browsers: their clock isn't the
   host's; listed in docs/HEADLESS.md).
2. **Each game's screens are a chunk of their own, loaded on first use**
   (`core/ui/lazyScreens.tsx`, `games/<id>/ui/screens.ts`, `core/ui/thunderstore/screens.ts`).
   `games/<id>/ui/index.ts` keeps its `GameUi` object (ids, onboarding, actions), with stand-in
   components that suspend until the game's chunk is in and render the real one directly after
   (no fallback frame once loaded, so tabs switch exactly as before). Actions (`createServer`,
   `openServer`) run straight away when the chunk is in, which it is whenever the game's page is
   open; from an alert they run as soon as it loads, before the page renders. Pointing at a game in
   the sidebar or on the library (hover or focus) loads its chunk ahead (`GameUi.preload`). The
   game page, Settings and the setup guide have `<Suspense>` boundaries; a chunk that fails to
   load shows the usual error panel with Reload. The chunks are `script-src 'self'` files next to
   the entry script, so the content policy is unchanged; checked from file:// inside app.asar.
3. **Steam's folder is looked up once a minute, not once per caller** (`core/main/platform/reuse.ts`,
   `core/main/platform/windows.ts`). Callers at the same time share one `reg.exe`; the answer
   stands for 60 s; a failed look isn't kept.
4. **PZ's look for servers left running is skipped when there are no PZ servers**
   (`games/pz/main/serverManager.ts`): with no profile there's nothing to pick back up, so no
   PowerShell process 3 s after every start.
5. **The update watcher asks tasklist only for the programs it watches**
   (`core/main/updates/processes.ts`, `updateWatch.ts`, `mods/hub.ts`, `thunderstore/clientGame.ts`).
   One `tasklist /FI "IMAGENAME eq <name>"` per watched program (PZ 64- and 32-bit, Valheim, WorldBox, Lethal
   Company, R.E.P.O.), one after the other: about 15 ms of CPU each in tasklist and next to nothing
   in the app, against 160 + 100 to 140 ms for the full list. Same answers: tasklist's filter is
   case-insensitive and exact, like the comparison it replaces. Still every 20 s.
6. **The main process's source maps stay out of the package** (`package.json` build.files
   `!dist-electron/**/*.map`). They're still built, for `npm run dev`.

## Tried, didn't help

- `"type": "commonjs"` in package.json, to skip Node's module-format detection of main.js
  (`detectModuleFormat`, 25 ms in the profile): the time moved to the CommonJS compile of main.js
  instead (same 25 ms). It's the compile, not the detection. Reverted.
- Moving work out of the whenReady handler: nothing in it is on the path to the first paint (the
  window is made first; the rest is about 15 ms while the renderer process is still starting).

## Not done

- **GPU process start-up** (about 175 ms of ANGLE/D3D11 init) is the longest single step before
  the first paint. It's Chromium's; turning off hardware acceleration would change rendering.
- **The rest of main.js** (1.3 MB, about 25 ms to compile): splitting rarely used parts (headless
  server, remote client, updater) into lazy chunks could save a few ms. Not worth the risk here.
- **The main process's idle native threads** (above): found and fixed 2026-12-06. They were
  Chromium's gamepad polling: the "Gamepad polling thread" and a Windows.Gaming.Input.dll worker
  (named with GetThreadDescription and their start module, `scripts/threadstart.ps1`). They run
  from the page's first `gamepadconnected` listener or `getGamepads()` call while the page is
  visible, even with no pad, so the controller hook now listens only while the window has focus
  or in Game Mode (docs/CONTROLLER.md). `idle.mjs`, same machine, one run each: 1.59 % of a core
  before, 0.08 % after (whether that window had the focus wasn't checked). `padidle.mjs` (CDP,
  the same app focused, then blurred in the page): the two threads took about 0.2 s per 20 s
  focused and about 16 ms per 20 s blurred. While focused the polling still runs: that's what
  lets a pad pressed at any time take over.
  Measured again later that day with a game controller plugged in and Steam running (the usual
  setup for someone who plays with a pad): the polling thread took 1.1 to 1.25 s per 20 s
  focused (about 6 % of a core) and nothing measurable blurred. Chromium polls at a fixed
  60 per second; `--disable-features=EnableWindowsGamingInputDataFetcher` (the XInput reader
  instead) made no difference (1.08 s). Cutting it further would mean not noticing a pad
  pressed while the window has the focus, so it stays: the cost is only paid while you're in
  the window.
- **GPU process memory** (about 180 MB private of the build's 255 MB) is Chromium's own.
- **Lucide icons used only by game screens** end up in 14 tiny shared chunks (0.1 to 0.8 KB).
  They load with the game's chunk, in parallel; merging them wasn't measurable.
- **@fontsource in app.asar**: done 2026-12-06. The package is a devDependency now (Vite copies
  the fonts into `dist/assets`), and the OFL text is in THIRD_PARTY_NOTICES.md under "Shipped".
