# Architecture (v1, owned by the core branch)

Stack: same as Knox Launcher and WorldBox Studio. Electron 44, React 18, TypeScript, Vite 8,
Tailwind 3 (Catppuccin Mocha tokens, dark only), Zustand, Vitest, electron-builder. Windows and
Linux are both first-class (macOS: code stays portable, no builds or mac-specific work).

`shared/games/types.ts` (main + preload) and `shared/games/ui.ts` (window) are the source of
truth for the contract; this file explains it and why it changed from the draft.

## Layout
```
shared/                 pure TS used everywhere (no Node, Electron or DOM)
  brand.ts              product name, appId, data folder, protocol, release repo: the ONLY place the name lives
  games/types.ts        the GameModule contract (descriptor + main side)
  games/ui.ts           the window side of the contract (GameUi)
  games/ipc.ts          game:<id>:<channel> naming
  config/               config schema engine (schema -> form, validation, changed keys) + ini/kv/json codecs
  share/shareCode.ts    "join my exact setup" codes (KN1.<deflate+base64url>.<sha256 check>)
  steam/                appmanifest/libraryfolders parsing, the VDF parser, Steam root candidates per OS
  platform.ts           OS facts and texts (from Knox)
core/main/              Electron main, shared by every game
  main.ts, preload.ts   window, CSP/navigation guards, Workshop webview session, window.hub
  games.ts              the games at run time: CoreContext per game, namespaced IPC, generic services
  configs.ts            the config editor's main side (read, write changed keys, history + undo)
  fixes.ts              which compatibility fixes are on (opt-in, per game)
  diagnostics.ts        "Copy diagnostics": app section + each game's section, scrubbed
  report/               "Report a problem": recent log lines, system facts, the scrub context, build/copy/save
  paths.ts, settings.ts userData layout, the app-wide settings
  steam/                SteamCMD (install/update/Workshop, one at a time), detection from descriptors,
                        Linux/Flatpak/Snap roots, libraries, Proton prefixes, library art
  process/              process supervisor + supervised controller, busy jobs, log tailing
  net/                  playit.gg, UPnP check and opt-in TCP port mapping, firewall runner (rule per game), Discord webhooks
  updater/              self-update (off while BRAND.releases is null)
  platform/             Windows/Linux differences (from Knox linux-support); gameMode.ts: Steam Deck /
                        Game Mode detection and Steam's on-screen keyboard (docs/CONTROLLER.md)
  security/             allowed paths, https-only, Workshop session lock-down
core/ui/                the shell: library, game page + tabs, schema config editor, share dialog,
                        settings page, "coming soon" / "not on your OS" panels, our-fix badge
  gamepad.ts, pad/      the controller: spatial d-pad, buttons, hints bar, the pad's drop-down list
                        (pure parts unit tested; docs/CONTROLLER.md)
games/index.ts          descriptors (pure)         games/main.ts  GameMain registry
games/ui.ts             GameUi registry            games/preload.ts  per-game preload APIs
games/<id>/
  module.ts             the descriptor
  shared/               pure logic, unit tested
  main/                 GameMain (index.ts) and the game's own IPC
  preload.ts            the game's window API (scoped ipcRenderer)
  ui/                   GameUi (index.ts) and the game's screens (screens.ts: loaded on demand)
```
Games never import from other games. Core reaches games only through the four registries
(`games/registry.test.ts` checks both rules).

## The contract: three faces
Electron runs code in three places, so a game has three faces instead of one `GameModule` object:

| Face | File | What |
|---|---|---|
| `GameDescriptor` | `games/<id>/module.ts` | pure data: name, art, Steam app ids, per-OS support, capabilities, detection hints, default ports, mod sources, config files + schemas, roadmap, compatibility fixes |
| `GameMain` | `games/<id>/main/index.ts` | `detect`, providers (`server`, `mods`, `configs`, `saves`, `share`, `playerLists`), `launch`, `registerIpc`, `allowedFolders`, `firewallEntries`, `diagnostics`, `onReady`, `compatFixes` |
| `GameUi` | `games/<id>/ui/index.ts` | `Root` (mounted around all tabs), a panel per tab, a `SettingsPanel` |

A game's screens are a chunk of their own, loaded the first time one shows (or when the game is
pointed at in the sidebar, `GameUi.preload`): `ui/index.ts` stays small (ids, onboarding, the
actions) and takes its components from `ui/screens.ts` through `core/ui/lazyScreens.tsx`. So the
library starts without parsing any game's pages (docs/PERFORMANCE.md). Whatever shows a game's
component needs a `<Suspense>` above it (the game page, Settings and the setup guide have one).

A game with only a descriptor still shows up: the core detects it from its Steam app ids and
markers, shows its tabs as "coming soon" with its roadmap lines (Valheim today).

### Descriptor highlights
- `platforms: Partial<Record<'win32'|'linux'|'darwin', OsSupport>>`, where
  `OsSupport = { client, server, mods: SupportLevel; note? }` and
  `SupportLevel = 'native' | 'proton' | 'via-wine' | 'planned' | 'unsupported'`.
  Client and server are separate because they often differ (a Windows-only dedicated server
  next to a game that runs fine under Proton). `games/index.ts` maps tabs to areas
  (Play = client, Server = server, Mods = mods, Configs/Saves/Share = whichever side works) and
  `capabilitySupport()` says what a tab can do on this OS. Only `native` and `proton` are usable
  today; `via-wine` is the plan for Windows-only servers on Linux and shows as planned.
- When a tab isn't usable here, the page shows the **"not on your OS" screen**: a playful
  headline from a small table (`core/ui/game/unsupportedLines.ts`, tune freely), then plainly
  what doesn't work, the workaround or plan (`note`), and any fix we offer.
- `compatFixes?: CompatFix[]`: see below.
- `knownLimits?: KnownLimit[]`: what doesn't work or needs care, per OS. See "Known limits" below.
- `server.listing: ServerListing`: whether a server can stay out of the game's public server
  list. Required for a ready game with a server (registry test). See "Who can find this server?".
- `configs.files[]`: `{ id, label, format, scope: 'client'|'server', schema? }`. With a schema and a
  form codec (ini, kv, json) the core's editor shows a form; otherwise the raw editor.

### Compatibility fixes (`CompatFix`)
A workaround we provide for something that normally doesn't work on an OS or setup. Rules: it
is always labeled as **our fix** (one badge style, peach, "Our fix · experimental"), always
opt-in, honest about how tested it is, and undoable.
```ts
interface CompatFix {
  id; capability; platforms: HostPlatform[]; title
  explanation            // plain words: what's broken, what we do about it
  status: 'experimental' | 'tested'
  changes: string[]      // shown before it's turned on
  undo: string           // how it's undone
  gives?: SupportLevel   // the tab's level while it's on
}
```
The descriptor lists fixes (pure data, so the screens can offer them); `GameMain.compatFixes`
applies/undoes them; the core keeps which are on in `<game data>/fixes.json` and only calls the
game when the user clicks. The "not on your OS" screen offers the matching fixes ("This doesn't
normally work on Linux, but we made a fix you can try"); a tab that works only because a fix is
on carries the badge. Example: Valheim `proton-mod-loader` (the winhttp override BepInEx needs
under Proton); the app never edits Steam's files, so the Play tab shows the launch option to paste.

### Known limits (`KnownLimit`, branch `known-limits`)
Things about a game that don't work, or need care, said plainly: anti-cheat and mods, crossplay
rules, a version that has to match, a step the game makes you do, a library a Linux box may lack.
One list per game in its descriptor; the app and the website both show it, so they never differ.
```ts
interface KnownLimit {
  id                      // [a-z0-9-], unique in the game
  platforms: HostPlatform[] // where it's true; every OS the game is on = "everywhere"
  text                    // one or two plain sentences
  ourFix?: string         // the app works around it by itself: what it does ("Our fix" badge)
  fixId?: string          // or one of the game's opt-in CompatFixes does (its id)
}
```
Rules (`descriptorProblems`, so the registry test checks every game): unique ids, some text, only
OSes the game is on, `fixId` names a fix that exists and covers every OS of the limit, never both
`ourFix` and `fixId`. Only what the game's doc (docs/<GAME>.md) says or what was seen on a real
setup goes in; what the support levels already say (no Linux build, "planned") isn't repeated.
`limitGroups(game, os)` groups them: "everywhere" first, then this OS, then the others (empty
groups left out); `fixOfLimit()` finds the fix a limit points at.

Where it shows: the game's Overview, in the "On Windows" / "On Linux" card, which now spans the
full width after the other cards: what works here on the left, "Known limits" on the right
(everywhere and this OS's in view, another OS's behind "On Linux (n)"). A limit with `ourFix`
gets the peach "Our fix" badge and the line; one with `fixId` gets that fix's badge and title and
a link to the tab where it's turned on. The website (kestrel-site `tools/compat.mjs`) reads the
same field through `limitGroups` and adds what the support levels say.

### "Installed", "Server", "Server only"
Detection (`GameMain.detect` / `detectFromDescriptor`, once at start and on "look again") finds
the game and its dedicated server. `GameInstall.serverDir` is the server's folder;
`GameInstall.serverOnly` is set when only the server was found (a headless box, or a PC that
hosts for friends without the game on it; `dir` is the server's folder then). Whether a server
runs comes from the servers list (`hub:servers:list`, the game's profiles and the supervisor's
in-memory state): `core/ui/library/serverPresence.ts` asks it for each server game at start and
every 10 s while the window is visible (no disk scans, nothing that runs SteamCMD) and keeps
`{ servers, running }` per game in the shell store. `cardInfo(game, summary, os, presence)`
(`core/ui/library/libraryState.ts`, pure) turns both into the badges: "Installed" (the game),
"Server only" (only its server, blue), plus a second badge for a server game: "Server" (its
server is here too) or "Server running" ("Running" next to "Server only"). A running server
counts as a server here even before the next detection. The library cards, the sidebar
("Installed · Server running"), the game header and Overview and the setup guide use it; the
guide counts a server-only PC as ready to host, not to play. An older host that doesn't send
`serverOnly` is read from the folders (`dir === serverDir`).

### Servers: two kinds behind one controller
- `SupervisedServer` (most games): the game builds a `LaunchSpec` (`exe, args, cwd, env, stop?,
  needsOwnConsole?`) and reads its log (`readyPattern`, `crashPatterns`, `parseLine(line) ->
  ServerEvent`: ready, joinable + join code, player joined/left, saved, problem). The core's
  process supervisor runs it without a shell, tails stdout and log files, stops it with the spec's
  stop method (stdin command, SIGINT, Ctrl+C on Windows, or the game's `stop()` for RCON), then
  kills the tree by PID after `stopTimeoutMs`. `supervisedController()` turns this into a
  `ServerController` and tracks players from the log events.
- Windows Ctrl+C (`core/main/process/winConsole.ts`): a server with `needsOwnConsole` is started
  by a small PowerShell helper (Add-Type C#, no native npm module) in a hidden console of its own,
  with the inherited "ignore Ctrl+C" flag cleared; stopping attaches to that console and sends
  CTRL_C_EVENT, after checking the PID still runs the expected program. Such a server is not
  in the app's job object, so it can outlive the app. Linux: `detachable` servers are spawned
  detached (own session) with output to a file and stopped with SIGINT.
- Run records (`<game data>/run/<profile>.json`) let the next start of the app follow servers
  left running ("Keep running in background" in the quit question, `core/main/quitGuard.ts`):
  adopted when the PID is alive and runs the same program, log re-read from the start.
- Desktop Linux, systemd scopes (branch `desktop-scopes`; HEADLESS.md review O3): under a
  systemd user manager each server starts through `systemd-run --user --scope` (it execs the
  server: same PID, pipes, run record, adoption), in `kestrels-nest-<game>-<server>-<time>.scope`,
  ordered `Before=` the unit the app is in (read from `/proc/self/cgroup` at start and at each
  server start: GNOME's `app-gnome-kestrels\x2dnest-<pid>.scope`, KDE's
  `app-kestrels\x2dnest@<id>.service`, Chromium's `app-kestrels\x2dnest-<pid>.scope`; nothing
  from a login session's `session-<n>.scope`) and `After=` the user's D-Bus. At logout or
  shutdown systemd stops the app's unit first; the app gets SIGTERM (or SIGHUP), and since
  nobody can answer the quit question then, it does what its default does without asking
  (`stopOnSignals` in quitGuard.ts, `signalStop` in quitPlan.ts): the window goes, every
  supervised server saves and stops its own way (80 s at most; Project Zomboid's, which the
  quit question doesn't cover either, is left alone as before), the app quits (it first turns
  on `--disable-gpu-process-crash-limit`: systemd signals Chromium's helpers too, and without
  that Chromium quit 10 ms in, unable to restart its GPU process; HEADLESS.md has the details); only then does
  systemd get to the server scopes, by then empty. The quit question itself is unchanged (Stop /
  Keep running / Cancel); servers kept running live on in their own scopes (before, in a KDE
  app service, they were killed with it when the app quit) and the next start adopts them as
  before. Falls back to a plain child (as before) with no systemd-run, no user manager, inside a
  Flatpak or Snap, in Steam's Game Mode, when a test start fails, or with `KN_NO_SERVER_SCOPE=1`;
  the reason goes to stdout once (`[servers] ...`). Windows: unchanged. Limit: if the desktop
  takes the display away before the app's unit is stopped, Electron quits at once (like the bus
  in H12); the servers then keep running in their scopes until systemd stops them, or until the
  next start adopts them.
- `CustomServer`: the game drives its own lifecycle and hands over a `ServerController`
  (Project Zomboid: its console window survives the app closing on Windows, stopped over RCON).
- The window uses `hub.servers.list/start/stop(gameId, profileId)` for both kinds.

### Other providers
- Mod install plans run through `core/main/mods/planExecutor.ts`: every path inside the allowed
  roots (links resolved), writes to a temp file then renamed, replaced files moved to an undo
  folder with a journal, rollback on failure, recovery of an interrupted plan, `undoPlan(id)`.
- Snapshots (`core/main/backups/snapshots.ts`, `retention.ts`): a full copy per snapshot where
  unchanged files are hard links to the snapshot before; restore stages next to the live files
  and swaps; retention keeps the last N plus one a day for D days, manual ones always.
- `ModProvider`: targets are `{ side: 'client', profileId? } | { side: 'server', profileId }`
  (PZ keeps a mod list per server). `install` may return a `ModInstallPlan` (target game folder or
  mod profile, file ops) for the core to run through its allowed-path checks. `side()` returns
  `{ side, reason, confidence }`. `loader` covers BepInEx-style loaders.
- `ConfigProvider`: `resolve(fileId, scopeId)` gives the path (the window never sends one),
  `scopes()` lists server profiles, `files()` adds dynamic files (one `.cfg` per mod),
  `codec()` gives a game's own reader/writer for a file (BepInEx `.cfg` keeping comments),
  `check()` adds rules between fields, `afterWrite()` lets a game keep its own copy in step
  (PZ's profile `iniSettings`).
- `SaveProvider`: `list`, `snapshots`, `snapshot`, `restore` (always makes an undo snapshot
  first), optional `import`, and `requiresStopped` per operation.
- `ShareProvider`: `exportBundle`, `previewImport`, `importBundle`, optional `importLabel` and
  `importDescription` (the Join dialog's button text and the line under its title for a code that
  isn't a setup to add, e.g. a WorldBox co-op invite; `importBundle` may return a `title` for the
  toast).
- `PlayerListsProvider`: admin/ban/allow lists with an id format hint.
- `launch()`: a `ClientLaunch` (`via: 'steam' | 'exe'`, url/exe/args, `launchOptionsRequired`
  for the one-time manual Steam launch option some Linux setups need, warnings).

### IPC and preload
- Core channels: `hub:*` (new ones) plus the Knox-era names the core owns (`window:*`,
  `shell:*`, `dialog:*`, `fs:*`, `playit:*`, `updater:*`, `diagnostics:*`, `discord:*`).
- Game channels: `game:<id>:<channel>`. A game registers handlers through the `GameIpcMain` the
  core passes to `registerIpc` (with `GameCoreHooks.server()`, the controller the core made for
  its SupervisedServer); its preload gets a scoped `ipcRenderer`, so a game's API can't
  reach core channels or another game's. The window sees `window.hub` (core) and
  `window.hub.games.<id>` (each game).
- PZ kept Knox's code nearly unchanged: `games/pz/main/ipc.ts` is a drop-in `ipcMain` bound to the
  namespaced one, and `games/pz/ui/api.ts` rebuilds Knox's `window.electronAPI` from the core and
  PZ APIs.

### Data layout
`<userData>` = `%APPDATA%\kestrels-nest` / `~/.config/kestrels-nest` (from the brand; `--user-data-dir` wins).
`settings.json` holds app-wide settings (download tool folder, Steam Web API key, playit,
hide public IP). Each game gets `games/<id>/`: its own settings, profiles, fixes.json and
config-history (the last 10 versions of each edited file).

### Steam and Linux (core, for every game)
- Steam roots: Windows registry + Program Files; Linux native (`~/.local/share/Steam`,
  `~/.steam/steam|root`, `~/.steam/debian-installation`), Flatpak
  (`~/.var/app/com.valvesoftware.Steam/...`), Snap. De-duplicated through links.
  One list (`shared/steam/roots.ts`) and one VDF parser (`shared/steam/vdf.ts`), shared with games.
- Libraries from `libraryfolders.vdf`; installs from `appmanifest_<id>.acf` + the descriptor's
  marker files; SteamCMD is `steamcmd.sh` on Linux (its 32-bit libraries are checked first).
- Proton: a Windows build played on Linux keeps its files in `steamapps/common/<game>` and its
  Windows home in `steamapps/compatdata/<appid>/pfx/drive_c/users/steamuser`.
  `GameInstall.proton` carries it; `windowsUserPath()` maps a game's Windows paths into it.
- Library art: Steam's own header/capsule images from `appcache/librarycache` (old flat and new
  per-app layouts), sent to the window as data URLs; a Mocha placeholder otherwise.

### Shared helpers every game uses
- `shared/errorText.ts` `errorText(e)`: the one way an error becomes text people see. A file in
  use, a full drive, no internet, a port taken or a missing program reads as what happened and
  what to do, naming the file, with the system's code in brackets at the end; Electron's
  "Error invoking remote method" prefix is dropped. Anything it doesn't know keeps its message.
- `core/main/fsAtomic.ts` `writeFileAtomic` / `writeJsonAtomic`: write next to the file, then
  swap it in; when the swap fails the copy next to it is removed, so a game's folder never gets
  a stray `.tmp`. Takes a file mode (0600 for the saved passwords and alert settings).
- `core/main/mods/modWork.ts` `trackWork(kind, label, job)`: work that closing the app would cut
  off (`mods`, `install`, `restore`, `world`). While any runs, closing asks first, saying what
  "Close now" does to each kind (`core/main/quitPlan.ts`); PZ's own busy jobs are merged in.
- `core/ui/ds`: a card's `CardHeader` / `EmptyState` heading level follows how deep the card
  sits (one h1 per screen, no skipped levels); `LogBox` is a named, keyboard-scrollable region,
  not a live log, so a busy server isn't read out line by line.

## Changes from the draft, and why
| Draft | Now | Why |
|---|---|---|
| one `GameModule` object | three faces (descriptor, main, ui) | Electron's processes: the window can't import main code; descriptors must load everywhere |
| `platforms: string[]` | per-OS `OsSupport` with client/server/mods levels + note | Linux first-class; client and server support differ |
| (none) | `CompatFix` + our-fix badge | user requirement: labeled, opt-in, honest workarounds |
| `ServerProvider` with `buildLaunch` only | `SupervisedServer` or `CustomServer`, both behind `ServerController` | PZ's server can't be a child of the app; most games can |
| `readyPattern` only | `parseLine` events (ready, joinable, players, saves) | Valheim: join codes, player counts and the ready/joinable gap |
| `stop(handle)` | `LaunchSpec.stop` method + `needsOwnConsole` | Valheim saves on Ctrl+C, not stdin; Linux uses SIGINT |
| `list(target: 'client'\|'server')` | `ModTarget` with `profileId` | PZ keeps a mod list per server profile |
| `install(): void` | may return a `ModInstallPlan` | core runs file ops through its allowed-path checks; mod profiles |
| `side(): ModSide` | `{ side, reason, confidence }` | the window can explain "unknown" |
| `ConfigProvider.files/schema` | schema in the descriptor, `resolve()` + `scopes()` + `files()` main-side | the window needs the schema without main code; paths stay in main |
| `snapshot(id)/restore(id)` | `snapshots()` list, `requiresStopped`, `import()` | the Saves tab lists snapshots; world uploads |
| (none) | `ShareProvider`, `PlayerListsProvider`, `launch()`, `allowedFolders`, `firewallEntries`, `diagnostics`, `onReady` | what the core needs from a game to do share codes, allowed paths, one firewall rule per game and one diagnostics report |
| (none) | `status`, `art`, `roadmap` | the library shows games before they're built |

## Rules
- All network: https only, size limits, sha256 where a hash exists. Paths the app writes go
  through the allowed-paths check (from Knox); the window names files by id, never by path.
- Every destructive action (restore, uninstall, world delete) makes an undo snapshot first;
  every config save keeps the version before.
- Plain language first: no tool names (SteamCMD, BepInEx) in primary text; details go behind a
  "Details" disclosure. One obvious primary action per screen, empty states that say what to do
  next, errors that say what happened and what to click. Keyboard navigable (focus rings, arrow
  keys in tab bars, Ctrl+1..9 for games, Ctrl+, for Settings).
- Every game's pure logic has unit tests; real-game checks happen in disposable test folders
  (`C:\GHTest\...`), never in the user's real saves.

## Server alerts (branch `alerts`, roadmap #6)
`shared/notify/` (pure, tested) + `core/main/notify/` (main) + `core/ui/notify/` (window).

- **Events** (`shared/notify/events.ts`): `AlertEvent = { gameId, profileId?, serverName? } &` one of
  `server-started | server-ready (address?, joinCode?, back?) | server-stopped |
  server-crashed (how: crashed/restarting/gave-up/start-failed, detail?) |
  server-restarting (minutes, reason?) | server-saved | player-joined/left (player, online?) |
  backup-done/failed (detail?) | update-available (what: game/server/mods, names?, version?) |
  mod-problem (detail, mod?)`. `cleanAlert()` checks anything published (unknown kinds and
  fields are dropped, lengths capped).
- **Bus** (`core/main/notify/bus.ts`): `alerts.publish(e)` / `alerts.subscribe(fn, kinds?)`.
  Synchronous; a listener that throws never reaches the publisher.
- **Publishing**: supervised servers need nothing: `core/main/games.ts` taps the controller's
  `onState`/`onEvent` (`serverAlertTap`): starting -> started, starting->running -> ready (an
  adopted server isn't), a new join code -> ready with the code, stopped (not after a crash),
  crashed (start-failed while starting), player joined/left with a count (a join seen twice is
  one alert, so log + polling sources can both feed it), saved, problems mentioning a mod.
  Anything else (custom servers, backups, update checks, mod checks) calls
  `ctx.notify?.({ kind, ... })` (new optional `CoreContext.notify`, the core fills in gameId).
  **Hook for the update watcher (profiles branch)**: publish
  `ctx.notify({ kind: 'update-available', what: 'game' | 'server' | 'mods', names?, version? })`
  once per new build; there's nothing to subscribe to.
- **Routing** (`shared/notify/settings.ts` `routeAlert`): the bell lists what's turned on in
  `events`; pop-ups and desktop notifications follow too, except in quiet hours (crashes can
  still show) and desktop only when the window isn't in front. Discord: each enabled webhook
  target for that game (whole game, or that `profileId`) with its own event list.
- **Destinations** (`service.ts`): history (`notification-history.json`, last 200, unread
  count) and `hub:notify:new` to the window (toast via `core/ui/ds` toast); Electron
  `Notification` (Windows toasts under `BRAND.appId`, libnotify on Linux), a click brings the
  window up and sends `hub:notify:open` -> the game's `actions.openServer(profileId)` + Server
  tab; Discord through `DiscordQueue` (`discordQueue.ts`: per-webhook queue, joins/leaves of
  one server batched for 8 s into one embed, >= 1.2 s between posts and <= 25 a minute, up
  to 10 embeds a post, 429 `retry_after` obeyed, network/5xx retried 5 times with doubling
  backoff (2 s .. 60 s, +-20% jitter), 401/403/404 = link gone, nothing more until replaced,
  last error shown in Settings). Quitting waits up to 3 s for the queue.
- **Webhook links are secrets** (`shared/notify/webhook.ts`): only
  `https://{discord,discordapp,canary.discord,ptb.discord,...}.com/api[/vN]/webhooks/<id>/<token>`
  (no port, query, userinfo); kept in the core secret store (`<userData>/secrets.json`,
  `notify/webhook/<id>`; moved once from the old `notification-secrets.json`) encrypted with
  `safeStorage` (plain, owner-only file when there's no keyring), never in
  `notifications.json`, profiles, share codes, logs or IPC answers: the window gets
  `masked` (`discord.com/api/webhooks/1234…/••••abcd`). Diagnostics list them masked and
  scrub the real ones. When `palworld-app`'s core secrets module lands, the store's
  `SecretBox` is the one place to switch over.
- **Knox's PZ Discord settings**: `games/pz/main/discordAlerts.ts` moves each profile's
  `discordWebhook`/`discordPlayerEvents` to a webhook target for that server (events: ready,
  crashed, stopped, restarting; joins/leaves if they were on; Knox's wording kept in the
  embeds), then clears the old fields. PZ's `serverManager`/`backups` publish alerts instead
  of posting. `discord:test` stays for older callers.
- **Tray** (`tray.ts`, `trayMenu.ts`): optional; running servers of every game (from each
  controller) with Open/Stop, Open app, Quit (shows the window, then the usual quit question).
  "Keep servers running when the window closes" (needs the tray) is the one addition to
  `quitGuard.ts`: `guardQuit(win, running, { hideInstead })` hides the window instead of
  asking when servers run; quitting still asks.
- IPC `hub:notify:*` (get/set/history/read/clear/example, webhook add/update/replace/remove/test),
  `window.hub.notify` in the preload.

## Steam server template, admin APIs, pre-start checks, secrets (branch palworld-app)

Generic pieces made for Palworld, usable by any SteamCMD game.

- **SteamServerTemplate** (`shared/steam/serverTemplate.ts`): `{appId, anonymous, label,
  platforms, requiredFiles, downloadGb, ports, stop, readyPattern, firstRunCreates?}` plus pure
  helpers (`checkServerInstall`, `installOutcome`, `spaceProblem`). The main side
  (`core/main/steam/steamServer.ts`) installs/updates on top of the core SteamCMD retry:
  `installSteamServer(template, os, dir, deps, {validate?, onLine?})` -> `{success, message?,
  buildId?, previousBuildId?}` with plain progress lines ("Palworld server: downloading 42%"),
  a free-space check, and validate only for a first install. `serverInstallState` for the
  window. Valheim still has its own install code (moving it is trivial but its main file is
  shared with the profiles branch).
- **Admin APIs** (`shared/net/adminApi.ts`): `createJsonAdminClient` (Basic or bearer auth,
  JSON, timeouts, localhost check, plain error messages) and `waitForAdminApi`. A
  `SupervisedServer` may give `adminApi(profile, ctx)` -> `AdminApiProvider` (`gracefulStop`,
  `save`, `announce`, `players`, `kick`, `ban`, `unban`, `waitUntilUp`). With no custom
  `stop`, the supervised controller stops through `gracefulStop` (LaunchSpec stop method
  `'admin-api'`) and reports `{saved, killed}`; the supervisor kills the tree only after
  `stopTimeoutMs`.
- **Players by polling** (`core/main/process/playerPoller.ts`, `shared/games/players.ts`):
  with `adminApi().players` the controller polls every `playerPollMs` while running and turns
  list changes into `player-joined` / `player-left` events (a failed poll keeps the list; stop
  emits a leave for everyone). Alerts get them like log-parsed events.
- **Pre-start checks** (`SupervisedServer.preStart: {check, fix, undo}`): `start` refuses on
  `error` problems and returns them; `hub:servers:checks|fix|undoFix` and the controller's
  `preStartChecks / fixPreStart / undoPreStartFix / preStartUndos`. Fixes are refused while the
  server runs; each fix records an undo point (`<game data>/prestart/<profile>.json`, last 20,
  `core/main/process/preStartUndo.ts`).
- **writeWhen 'stopped'** (`ConfigFileDescriptor.writeWhen`): the core config editor sets
  `ConfigDocument.lockedReason` while the scope's server runs and refuses values/raw saves
  and undo with that message. The core editor shows it as a banner next to "File details",
  with a "Stop the server" button when `lockedAction` says so (Palworld's Configs tab also
  shows its own).
- **App-managed secrets** (`core/main/security/secrets.ts`, `CoreContext.secrets`): per game
  `<game data>/secrets.json`, each value encrypted with Electron `safeStorage` (Linux
  `basic_text` counts as unprotected: then a plain owner-only file). `getOrCreate(key)` makes a
  random 20-character secret without look-alike characters. Values never go to the window:
  `hub:secrets:copy(gameId, key)` copies in main and clears the clipboard after 2 minutes if
  it still holds the secret; `hub:secrets:status`. Diagnostics scrub every value; a share code
  that contains one is refused (`leaksSecret`). Webhook links live in this store
  too (core-level `<userData>/secrets.json`, see "Importing a Knox Launcher install").
- **Local-only ports** (`PortSpec.localOnly`, `shared/net/ports.ts`): `portsToOpen` and
  `withoutLocalOnly`; the per-game firewall runner (`core/main/net/gameFirewall.ts`) drops any
  local-only port from descriptor and profile ports before making rules (and logs it), so an
  admin API port (Palworld REST 8212) is never opened. UPnP helpers must use `portsToOpen`.
  `openTcpPort` / `closeTcpPort` (`core/main/net/upnp.ts`) map one TCP port on the router with a
  lease, only when the person asks (WorldBox co-op); the router's URLs must be on a private
  network (`isRouterUrl`), answers are capped at 512 KB.
- **PlayerInfo.info**: optional extra columns (level, ping).

## Mod profiles, update warnings, find the broken mod (branch `profiles`, roadmap #3 #4 #5)
`shared/mods/` (pure, tested) + `core/main/mods/` and `core/main/updates/` (main) +
`core/ui/mods/` (window). A game takes part by giving `GameMain.profiles`, a
`ModProfilesAdapter` (`shared/mods/types.ts`); the core does everything else.

- **Adapter** (per game): list / active / activate(id or null = Vanilla) / create / rename /
  duplicate (`{ temporary }` for the wizard's copy) / remove / mods / setEnabled / exportSpec /
  importSpec / snapshot / restoreSnapshot. Optional: `watchTargets` (servers the app manages,
  each with its `appmanifest_<id>.acf`), `clientProcessNames(os)`, `cleanMinutes`,
  `readCrash(target, since)` (log heuristics -> `CrashReport { crashed, summary, suspects }`),
  `updateAdvice(target)` (what can and can't be rolled back, in plain words).
- **ProfileService** (`core/main/mods/profileService.ts`): the rules every game shares. Vanilla
  is always first and can't be renamed or deleted; names are cleaned and made unique ("X copy");
  "Turn off all mods" = switch to Vanilla and remember the previous profile ("Turn mods back
  on"); share codes are the core's `KN1.` codes with `extra.kind = 'profile'` (the Share
  dialog's paste box takes them too); last working setups (`last-good/<id>.json`) and rollback
  with undo (`<id>.before-rollback.json`). State: `<game data>/mod-profiles-state.json`.
- **UpdateWatcher** (`core/main/updates/updateWatch.ts`): reads the Steam `buildid` of the game
  (`<library>/steamapps/appmanifest_<appId>.acf`) and of each adapter watch target, at app start,
  every 15 minutes and when a session ends. Sessions: the game's process (tasklist on Windows,
  /proc on Linux, polled every 20 s, or Play from the app) and the core's supervised servers
  (`serverStateListeners` in `core/main/games.ts`). A session is clean when it ran long enough
  (client 10 min, server 20 min, per game overridable), didn't crash and the game's log shows no
  failed mod; then the profile's snapshot becomes its last working setup for that target and
  build. Warning rule (`shared/mods/watch.ts`): the target's build changed, the profile has mods
  and its last working setup is on another build (or none yet), until "Play anyway" or a clean
  session on the new build. State: `<game data>/update-watch.json`.
- **Events** for other modules (`core/main/updates/events.ts`, `modEvents.on(fn)`): typed
  `game-updated`, `session-ended`, `last-good-saved`. The watcher also publishes alerts through
  `ctx.notify`: `update-available` (what: game/server, once per new build) and `mod-problem`
  (a session whose log points at a mod).
- **Find the broken mod** (`shared/mods/halving.ts` + `core/main/mods/diagnose.ts`): the log's
  likely culprits first, then halving on a hidden temporary copy of the profile (the real one is
  never touched). Step 1 is Vanilla (if it breaks without mods it's not a mod); each step turns
  on half (plus everything it needs: dependencies are always on together), the user answers
  "Still broken" / "Works now" (the game's log suggests an answer after a test run); both halves
  fine -> it looks for a clashing pair. Ends with one mod (and what it needs), a pair, "several
  together" or "not a mod". "Restore my mods" at every step; "Turn it off in my profile" is the
  only change to the real profile, and only on that click. State: `<game data>/diagnose.json`
  (survives a restart). Profile changes are refused while it runs.
- **IPC**: `hub:profiles:*` (games, list, create, rename, duplicate, delete, switch, turnOff,
  turnOn, export, preview, import), `hub:updates:*` (status, check, ack, rollback, undoRollback),
  `hub:diagnose:*` (view, suspects, start, answer, back, launch, restore); window event
  `hub:mods:changed` (gameId). Preload: `window.hub.profiles / updates / diagnose`.
- **UI** (`core/ui/mods/`): `ProfileSwitcher` (any game's Play or Mods tab), `UpdateWarning`
  (top of the game page, added in `GamePage.tsx`), `DiagnoseWizard` (opened from the switcher).
- **Contract change**: one optional member, `GameMain.profiles?: ModProfilesAdapter`.

## Core Thunderstore provider and client-hosted games (branch `thunderstore-games`)
Valheim's Thunderstore client became core code, parameterized by community, so any BepInEx
game on Thunderstore is mostly data:
- **`shared/mods/thunderstore/community.ts`**: `ThunderstoreCommunity` = community id, the loader
  pack (`fullName` + the zip folder it ships in: `BepInExPack_Valheim` for Valheim, `BepInExPack`
  for the generic `BepInEx-BepInExPack`), `loaderAliases` (old loader names mods still depend on:
  `bbepis-BepInExPack` -> the community's loader, applied in resolve and checks), install
  `routes`, `syncLibs` (side hints), `sideCategories`.
- **Pure** (`shared/mods/thunderstore/`): `packages.ts` (index client, slim index, resolver,
  checks, side inference), `planner.ts` (loader + mod plans; `platform` is what the GAME runs as:
  a Windows game through Proton plans as `win32`), `profileCode.ts` (r2modman codes and .r2z),
  `bepinexCfg.ts` + `cfgSchema.ts` (.cfg codec and form; `BEPINEX_CFG_SCHEMA` for BepInEx.cfg),
  `crashLog.ts`, `launch.ts` (find a Steam client install, start it through Steam with Doorstop 4
  switches; Proton gets a `Z:\` profile path), `protonFix.ts` (the user.reg text edit and the
  `protonFixFor(name, appId)` CompatFix). Node-only bits (zlib, zip) are used from main/worker only.
- **Main** (`core/main/mods/thunderstore/`): `indexHost.ts` + `indexWorker.ts` (one worker,
  `dist-electron/modIndex.js`, per community index; chunks cached per game under
  `<game data>/cache/thunderstore`, at most 128 MB, least recently used out first),
  `download.ts` (package zips, 2 GB cache per game), `modSets.ts` (install/update/remove/toggle,
  loader, r2modman import/export), `profilesAdapter.ts` (`bepinexProfiles(options)`: the
  ModProfilesAdapter for any BepInEx game; `activateOnImport` for client-hosted games),
  `cfgShare.ts`, `protonFix.ts` (apply/undo on the prefix) and **`clientGame.ts`**.
- **`makeThunderstoreClientGame(spec)`** is a whole GameMain for a game that is hosted from
  inside the game (no dedicated server): detect (Steam roots from the registry/home, Windows or
  Proton), profiles, `game:<id>:mods:*` / `play:*` / `saves:*` IPC, configs (each mod's .cfg per
  profile + the descriptor's `bepinex` file), saves (copies of the game's own save folder:
  manual, before every modded run, and an undo copy before a restore), share (a profile code),
  compatFixes (the Proton fix) and diagnostics. A game gives `ClientGameSpec`: descriptor,
  community, Steam facts, process names, save folder (under the Windows user folder; Proton: the
  prefix's steamuser) and the fix id. Its screens: `core/ui/thunderstore` (`thunderstoreClientUi`).
- **Share** for a game without servers: the core's Share dialog lists mod profiles and asks
  `share.exportBundle({ profileId })`; the code is a profile bundle, so the Join flow makes it a
  new profile, which becomes the one Play uses.
- Preload for simple games: `shared/games/simplePreload.ts`.
- Valheim: same behaviour, its files are thin re-exports; its server installs through the
  SteamServerTemplate (`games/valheim/shared/serverTemplate.ts`).
- **Contract**: no change to the game contract types. Additive: `ShareDialog` profile branch,
  ProfileSwitcher text uses the descriptor's loader instead of a Valheim check.
## Importing a Knox Launcher install (branch `knox-import`)
`games/pz/shared/knoxImport.ts` (pure, tested) + `games/pz/main/knoxImport.ts` (main) +
`games/pz/ui/components/KnoxImport.tsx` (window). Contract change: one optional member,
`GameUi.ImportOffer({ where: 'guide' | 'overview', onDone?, onChanged? })`, rendered on the setup
guide's first page and at the top of a game's Overview (renders nothing when there's nothing to offer).

- **Where Knox is**: Electron's userData from Knox's package name (no top-level productName, so
  `%APPDATA%\pz-server-manager`, `~/.config/pz-server-manager`; `Knox Launcher` checked too).
  Found from the environment (APPDATA / XDG_CONFIG_HOME / HOME), never Electron's own lookup,
  so a test run with those redirected can't see the real one. Its SteamCMD folder comes from its
  settings (default `C:\PZServerManager\steamcmd`, `~/.local/share/knox-launcher/steamcmd`).
- **Reference, not copy**: a PZ server keeps its world, ini/sandbox files, player db and the
  backups (`pzm-backups/<server>`, Knox's manifest format, same code here) in its data folder.
  The imported profile keeps Knox's `id`, `serverName` (locked, as Knox does on save) and
  `worldSavePath`, so it points at the same folder: nothing is duplicated and every backup shows
  up as is. The server install, the mod backups folder and (only when Kestrel's Nest has none of its
  own) SteamCMD are referenced the same way. Copied: profiles, friends' servers
  (play-servers.json, with saved logins), learned builds (game-builds.json), settings.
  Why referencing is safe: the import never writes there, and these folders were always the
  game's data, not Knox's private files. The risk is both apps running the same server at once;
  the report says to use one app at a time, and "start with the app" is turned off on the copy
  (reported) so a reboot never starts it twice.
- **Formats**: Knox's load-time migrations run on the copy only (`withValidWorkshopIds`,
  `dropOldSandboxDefaults` below `SANDBOX_SETTINGS_VERSION`). A profile with a newer
  `sandboxSettingsVersion`, a backup manifest newer than `MANIFEST_VERSION`, a pack newer than
  `PACK_VERSION` or a damaged file is left with Knox and listed under "Didn't come over".
- **Settings**: Knox's PZ keys go to `games/pz/settings.json`, the shared ones (Steam API key,
  playit, hide IP, SteamCMD) to the core settings, only where Kestrel's Nest has nothing of its own
  (a value equal to the app's built-in default counts as nothing). Discord links go through the
  alerts migration (`importLegacyDiscord`), so they end up encrypted in the secret store.
  Knox's firewall rule stays (Kestrel's Nest keeps its own per game); both noted in the report.
- **Idempotent**: same id, or same server name in the same data folder = already here; same name
  in another folder = skipped (two servers with one name share a console and a world). A second
  run only adds what's new. "Not now" remembers which items were offered; something new in Knox
  brings the offer back.
- **Undo**: `<game data>/knox-import.json` lists the ids and setting changes (earliest "before"
  wins across runs; written after every step). Undo removes exactly those servers, friends'
  servers, builds and webhook targets, and puts a setting back only if it still has the value
  the import gave it. Refused while an imported server runs. Knox's files and the data folders
  are never touched (tests hash the whole fake tree before and after).
- **IPC**: `game:pz:knox:scan|import|undo|dismiss`, progress events `knox:progress (step, state)`;
  preload `window.hub.games.pz.knox`. Diagnostics: one line ("imported from Knox Launcher ...").
- **Tests**: `games/pz/main/knoxFixture.ts` seeds a fake install from
  `games/pz/shared/fixtures/knox/*.json` (Knox 1.6.2 formats: an old profile without serverName
  in the shared folder, version-1 sandbox values, a Discord link, an invalid Workshop id, a
  profile from a "newer" Knox, a broken friends' entry) with backups made by the backup store.

Also on this branch:
- Webhook links moved from `notification-secrets.json` to the core secret store
  (`<userData>/secrets.json`, keys `notify/webhook/<target id>`, `createSecretStore`), once, the
  first time links are read; the old file is deleted after. Masking and scrubbing unchanged.
- `ConfigDocument.lockedAction` (`{ kind: 'stop-server', label }`): the core editor shows
  `lockedReason` as a banner next to "File details" with that button; Save is off while locked.
- "Play anyway" (`hub:updates:ack(gameId, key, { launch: true })`) also starts the game with the
  active profile for client warnings; server warnings just dismiss ("Use it anyway").
- Halving: `startHalving(mods, 'quick')` (wizard choice, thorough stays the default): one start
  a round, then a final start with only the mod found; if that works the result is
  `{ kind: 'many', quickMiss: true }` ("try Thorough"), never a wrong single culprit.
- `problemsTone(levels)` (ds): "Before you start" cards are danger with an error, warn with
  warnings only (Palworld ServerTab, PZ OverviewPanel).

## Terraria: two kinds of server, console-driven (branch `terraria`)
- `games/terraria`: shared (pure: seed-code world plans, world/.tmod headers, the console line
  parser, command lines, release feeds, serverconfig form, mod lists, share codes, a zip reader),
  main (install from terraria.org / GitHub + .NET, the SupervisedServer, saves, mods, configs,
  share, IPC), ui (Server, Mods, Configs, Saves, Play, Overview). Research: docs/TERRARIA.md.
- Not the SteamCMD server template: neither server installs anonymously through SteamCMD (the
  vanilla tool needs a login; tModLoader's app installs nothing). Release feeds with checksums
  instead (sha256 from GitHub, sha512 from Microsoft for the .NET runtime).
- Core change (additive): `LaunchSpec.stdinEncoding` ('utf8' default, 'utf16le' for tModLoader,
  whose console reads UTF-16 on Windows) and `ServerController.command(profileId, line)` for a
  game's own console actions (say, kick, ban, save). Servers that are only controlled through
  stdin are never `detachable`.

## Review fixes (branch `fixes`)
What changed in the core contract and behaviour (details per finding: docs/REVIEW.txt, "Fixes").
- **Server starts**: one start at a time per server (a second Start while the first is in its
  checks or spawning is refused); starts and `state()` wait for the adoption of servers left
  running and for the startup mod recovery (`SupervisedControllerDeps.waitBeforeStart`).
- **Secrets** (`GameSecrets`): `get()` throws `SecretUnreadableError` for a stored value that can't
  be decrypted right now (locked keyring, another PC); `status?(key)` says missing / ok /
  unreadable; `getOrCreate` never replaces an unreadable value. Only a missing secrets file is
  empty; one that can't be read refuses writes, a damaged one is kept aside.
- **App-managed secrets in configs**: schema fields marked `secret` + `readOnly` are masked
  (`SECRET_MASK`) in what `hub:configs:read` returns; raw saves put the real value back, config
  history only holds the mask. `fs:readFile` refuses a file holding a stored secret.
- **Mod plans**: the core calls `recoverInterrupted` for every game's `<game data>/undo` at
  startup (every game keeps its plans there); plans wait for it. `ExecuteOptions.keep` saves
  extra files with a plan (a set's `kestrels-nest-mods.json`), `undoLatestPlan` only undoes the newest.
  `core/main/mods/modWork.ts` tracks mod work for the quit question.
- **Share previews**: `hub:share:preview` / `hub:profiles:preview` also return `preview`
  (`shared/share/preview.ts`: every mod and config change); the window lists it before "Add it".
- **Firewall**: `firewallEntries` entries take `tcpPorts` next to the UDP `ports`;
  `entryFromPorts(program, PortSpec[])` builds one (public UDP/TCP, never local-only).
- **Packaged app**: refuses to start with remote-debugging / inspector switches
  (`core/main/security/debugSwitches.ts`); unpackaged runs keep them.
- **Window bundle**: `core/ui/windowBundle.test.ts` fails if anything reachable from
  `core/ui/main.tsx` imports Node or Electron main modules.

## Headless server mode (branch `headless`, roadmap #8)

Full design: docs/HEADLESS.md. What it adds to the core, all behind `--headless`:

- `shared/hubApi.ts`: the preload's `window.hub` is built by `makeHub(ipcRenderer, os, remote)`,
  used by the preload and by the browser shim `core/ui/remote/install.ts`, so both hubs are the
  same. `hub.platform.remote` is null in the app; in a browser it is `{ device, host, role }`.
- Roles: a paired device is `full` or `view` (only looks). The shared `Button`, `IconButton`
  and `Switch` grey out what acts on a view-only browser (`core/ui/remote/viewOnly.ts`; a
  button can say `act` / `act={false}` itself, otherwise danger buttons and labels that start
  with a doing word count). The host refuses anyway; the refusal is one friendly toast.
- `GameMain.secretValues?(ctx)`: every secret value the game keeps: its servers' join, admin,
  RCON and telnet passwords wherever they live (server.json, the game's own config files), tokens
  (DST cluster token and key), friends' saved passwords, and its secret store's values
  (`shared/games/secrets.ts`: storeValues, secretFieldValues, secretSet). Every game with servers
  has one (and WorldBox: co-op invite keys and the game link's token, not the invite codes the
  host's screen shows); `games/secretValues.test.ts` makes a server through each game's own
  `servers:create` with known passwords and checks they all come back. The headless server cuts
  every one of them out of what it sends; "Report a problem" scrubs them.
- `core/main/remote/`: options, device store (pairing codes, hashed tokens), certificate,
  HTTP server with Host/Origin guards and rate limits, IPC tap + dispatcher (`bridge.ts`), the
  channel allowlist (`channels.ts`), and the startup/stop glue (`headless.ts`).
- Main-process broadcasts call `forwardToRemote(channel, ...args)` next to
  `webContents.send` (core, games' scoped send, updater, notify, links). It is a no-op unless
  the headless server set a sink.
- `SupervisorDeps.wrapLaunch` (`core/main/process/systemdScope.ts`): headless on Linux under a
  systemd user manager, each server starts through `systemd-run --user --scope` (it execs the
  server: same PID and pipes), so it is never in the scope Chromium may move the app into.
  The desktop app on Linux does the same (branch `desktop-scopes`, "Servers: two kinds" above).
  Off wherever systemd-run can't be used.
- **Rule for every branch: a new `ipcMain.handle/on` channel needs a line in
  `core/main/remote/channels.ts`** (allow, deny or guard, with the reason, and whether it only
  looks or acts: `look(...)` / `act(...)` / `guard('read' | 'act', ...)`).
  `channels.test.ts` fails until it has one, and browsers can't call it until then.
- **The desktop app as a client** (branch `remote-client`, HEADLESS.md section 6): Settings >
  Remote hosts and the sidebar's "Remote" list. `shared/remote/client.ts` (addresses, pinning
  decision, partition names, navigation rule; pure), `core/main/remote/hostStore.ts` (hosts.json
  + keys in the secrets store), `client.ts` (pair/probe/remove over a `ClientTransport`),
  `clientElectron.ts` (Electron `net` in a pinned in-memory session per host, the host windows,
  the `remote:hosts:*` channels; desktop only, denied for browsers). UI in `core/ui/remote/`.
  The channel scan skips `core/main/remote/` except `clientElectron.ts`.

## WorldBox (branch `worldbox`)
Two small core additions. `ConfigProvider.locked?(fileId, scopeId, ctx)` lets a game refuse config
saves with its own reason (WorldBox: while the game runs); `core/main/configs.ts` asks it before
`writeWhen`. A second main-side vite entry, `worldboxSlots` -> `dist-electron/worldboxSlots.js`,
is the slot reader worker (started with `new Worker(source, { eval: true })`, in-process when the
file is missing, as in tests). The game's own design, Studio coexistence and the test hook
(`KESTRELS_NEST_WORLDBOX_TEST_ROOT`): [WORLDBOX.md](WORLDBOX.md).

## 7 Days to Die (branch `7dtd`)
- **`ConfigFileDescriptor.gameCodec`**: the file's reader/writer comes from the game's main side
  (`ConfigProvider.codec`), so the form editor opens it even when the core has no codec for its
  format (7 Days to Die's serverconfig.xml). `formEditable(file)` in `shared/config/formats` decides
  form vs. raw; `ConfigsPanel` uses it.
- **`installSteamServer(..., { branchArgs })`**: a Steam beta branch (`['-beta', 'v2.6']`) passed
  through to `app_update` (the core's `installAppWith` already took it).
- `games/sevendays`: a `SupervisedServer` with an `adminApi` over the game's telnet console (no
  HTTP), log file followed with `logFiles`, a data folder per server outside the program install.
## JSON configs without a schema (Terraria's tModLoader mod settings)
- **`shared/config/formats/jsonTree.ts`**: the form for a JSON config is worked out from the file
  (`inferJsonSchema`), and `jsonTreeCodec()` reads and writes it by replacing only the changed
  values' characters, so the rest of the file stays byte for byte. Keys are paths
  (`Spawns.Bosses.MinPlayers`), nested objects become sections, and anything without an input
  (lists, tables, a game's special values via `JsonTreeOptions.special`) is a field of the new
  type `'json'`. It is read only in the form and can be changed as JSON text under Advanced.
- **`ConfigCodec.check?(text)`**: `writeConfigRaw` refuses a raw save the codec says the game
  can't read (JSON that doesn't parse), with the codec's message. A file already on disk that
  fails the check is read with `ConfigDocument.readOnly` and a lock (the game's own words from
  `ConfigProvider.locked` when it has some), so it's shown as text and never written.
- **`ConfigFileDescriptor.group` / `tags`**: the heading a per-mod file goes under in a picker,
  and a word or two about it ("Client-side", "Mod off").
- **Locks.** A game's own lock (`ConfigProvider.locked`) no longer gets the "Stop the server"
  button, which only clears the `writeWhen: 'stopped'` lock.
- **Switches.** The form editor's booleans are switches (`role="switch"`) for every game.

## Satisfactory: a server run through its HTTPS API (branch `satisfactory`)

- **Pinned HTTPS** (`core/main/net/pinnedHttps.ts`): `pinnedRequest(url, {method, headers, body,
  timeoutMs, maxBytes, checkCert})` for game servers with a self-signed certificate. Local and LAN
  addresses only; the TLS check is replaced by `checkCert(cert)`, called with the certificate's
  sha256 fingerprints (DER, SPKI DER, SPKI PEM) **before** the request is written, so nothing
  reaches a certificate the game didn't accept. Errors are `PinnedHttpsError` with a kind
  (not-allowed, offline, timeout, certificate, too-big). Tested with a throwaway certificate.
- The rest is in the game: the SupervisedServer's `adminApi` claims the server, makes or loads
  the world after "running", and stops it with SaveGame + Shutdown. No other core change.

## Servers made of several programs (branch `dst`)
- **Process groups**: `SupervisedServer.processes(profile, ctx)` returns `ServerProcessSpec[]`
  (`id` [a-z0-9-], `label`, `launch`, `readyPattern`, `logFiles`). The supervisor's
  `startGroup` starts the parts in order under one profile id: lines are prefixed `[label]`,
  the server is running when every part is ready, `stop` stops all parts in parallel (each with
  its own stop method), and when a part stops by itself the others are saved and stopped and
  the server is crashed with that part's reason. Parts are never detached or adopted.
- `parseLine(line, profile, part)`, `ServerController.command(profileId, line, part)` and
  `ServerHandle.part` name the part. Used by Don't Starve Together (surface + caves).

## Who can find this server? (branch `listing`)
Every new server asks it, the same way for every game, and existing servers show and change it.
- Descriptor `server.listing: ServerListing` (shared/games/types.ts):
  `{ kind: 'choice' | 'always' | 'none'; setting?; friendsJoin; everyone?; caveat?; why? }`.
  `choice`: the game has a public list and a way to stay off it, so the app asks; `always`: the
  game lists every online server and can't hide one (said plainly, no question); `none`: no
  public list (one line says so). `descriptorProblems` checks it (shared/games/listing.ts
  `listingProblems`).
- The answer is `ServerVisibility = 'friends' | 'everyone'`, default `'friends'`
  (`DEFAULT_VISIBILITY`); anything that isn't exactly `'everyone'` reads as friends
  (`asVisibility`), so a remote or old caller never makes a server public by accident.
- UI: `core/ui/game/ServerListing.tsx`: `ServerListingChoice` (two big choices on `Segmented`,
  "Just friends" first, then how friends get in or what "Everyone" means, the caveat, a problem
  line), `ServerListingNote` (the always/none line), `ServerListingCard` (the question in a card
  for a server that exists: shows the current value, saves only on a click).
- Each game maps the answer to its own setting in `games/<id>/shared/listing.ts` and takes
  `visibility` in its `servers:create` (no new IPC channels):

| Game | Kind | Setting | Default before | Now |
|---|---|---|---|---|
| Valheim | choice | `-public 0/1` | 0 | 0 unless Everyone |
| Palworld | choice | `-publiclobby` (stored as `consoleFriends`) | off | off unless Everyone |
| 7 Days to Die | choice | `ServerVisibility` 0 / 2 in serverconfig.xml | **2 (the shipped file)** | 0 unless Everyone |
| Project Zomboid | choice | `Public=` in the .ini | false | false unless Everyone (also for a copy of a friend's server) |
| Don't Starve Together | always | none (online servers are always listed) | | note only |
| Satisfactory, Terraria | none | no public list | | note only |
| Lethal Company, R.E.P.O., WorldBox | (no dedicated server) | | | nothing shown |

## Report a problem (branch `report-problem`, roadmap phase 1 item 5)
One way to tell us (or whoever helps) what went wrong, with everything personal taken out.
Nothing is ever sent anywhere by the app: the person copies, saves or opens a prefilled issue.

- **Way in**: `ReportProblemButton` (core/ui/report) in Settings > Help, the error screens
  (`ErrorBoundary`, which opens the form itself in case the shell is what broke; `ErrorPanel`
  with `diagnostics`) and a crash toast's second button (`server-crashed`, prefilled with the game
  and server). The form (`ReportDialog`, mounted by the shell through `useShell().report`): what
  happened, which game (prefilled), which server (when the game has some), "Include diagnostics"
  (on), and "See what's included" with the exact text, rebuilt a moment after typing stops.
- **The report** (`shared/report/report.ts`, markdown): what happened; app version and Electron,
  desktop or headless; Windows version, or Linux distro, desktop (session type, Game Mode) and how
  the app was installed (AppImage, Flatpak, Snap, .deb, pacman); Steam found and its libraries;
  a line per game from detection; the chosen game's `GameMain.diagnostics`; the chosen server's
  last 60 output lines; the app's last 80 log lines; the last app errors. Without diagnostics:
  only what was written, the version and the system.
- **Log lines** (`core/main/report/recentLines.ts`): `captureConsole()` (first thing in main.ts)
  copies the main process's console output into a 400-line ring; `games.ts` keeps each supervised
  server's last 200 lines. Memory only. Project Zomboid's server (custom, not supervised) is
  covered by its own diagnostics section.
- **One scrubber** (`shared/report/scrub.ts`, `scrubText(text, ctx)`, pure, idempotent): every
  known secret value (and its JSON and URL forms) -> `<secret>`; whatever looks secret without
  being known: Discord webhook links, share codes and join links (also the join page's
  `#fragment`), `password=` / `"token": "..."` / `-password x` / `+login name pw` / XML
  `name="ServerPassword" value=` / `Bearer ...` / the device cookie / a pairing code / Valheim's
  join code; e-mail addresses; the home folder -> `~` (every slash spelling, JSON-escaped too),
  `\Users\<name>` and `/home/<name>` -> `<user>`, the bare user and computer names (unless a
  common word like "deck"); Steam IDs (64-bit, `[U:1:n]`, `STEAM_x:y:z`) and the Steam account
  and profile names from `loginusers.vdf`; IPv4/IPv6 addresses except loopback and 0.0.0.0 / ::
  (four numbers labelled as a version stay). "Copy diagnostics" uses it too.
- **What it knows** (`core/main/report/index.ts`, `scrubContext`, kept 20 s): every game's secret
  store and `secretValues`, the secrets every game's `diagnostics` lists (some only know a
  password by reading their own config file, so all games are asked, not just the chosen one),
  webhook links, the core and remote-hosts secret stores (remote host keys), the Steam Web API
  key, a waiting headless pairing code, and WorldBox's co-op secrets (invite keys in base64url,
  base64 and hex, invite codes, the game link's token: `coopSecrets()` in its diagnostics).
- **Where it goes** (`core/ui/report/destinations.ts`): "Copy report" (main writes the clipboard,
  scrubbing the text once more), "Save as file" (save dialog, .md or .txt), "Open a GitHub issue"
  (`newIssueLink`: `BRAND.projectUrl/issues/new?title=&body=`; a report that would make the link
  longer than 7000 characters goes on the clipboard and the body asks to paste it). The GitHub
  option is hidden while `projectIsPublic()` says no (the `OWNER` placeholder): the one helper
  that decides it.
- **Headless**: `hub:report:build` is `act` (it quotes logs: a view-only device never gets it,
  and the button is greyed out there); `hub:report:copy` and `hub:report:save` are denied (the
  host's clipboard and dialogs), and so is the older `diagnostics:copy`. In a browser the form copies with the browser's clipboard
  (`navigator.clipboard`, or the old way on plain http), downloads the file, and opens the issue
  in a new tab.
- **Tests**: `shared/report/scrub.test.ts` (realistic lines from Valheim, WorldBox, Project
  Zomboid, Palworld, 7 Days to Die, Satisfactory, Terraria, DST, Lethal Company and headless),
  `shared/report/report.test.ts` (text, title, issue links, the placeholder check),
  `core/main/report/report.test.ts` (log rings, console capture, system facts, headless rules,
  a whole report scrubbed). Checked in the running app (`npm run dev`, a throwaway profile, a
  fake Valheim server and the WorldBox test tree): screenshots in C:\KNTest\report\shots.
