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
  share/shareCode.ts    "join my exact setup" codes (GH1.<deflate+base64url>.<sha256 check>)
  steam/                appmanifest/libraryfolders parsing, the VDF parser, Steam root candidates per OS
  platform.ts           OS facts and texts (from Knox)
core/main/              Electron main, shared by every game
  main.ts, preload.ts   window, CSP/navigation guards, Workshop webview session, window.hub
  games.ts              the games at run time: CoreContext per game, namespaced IPC, generic services
  configs.ts            the config editor's main side (read, write changed keys, history + undo)
  fixes.ts              which compatibility fixes are on (opt-in, per game)
  diagnostics.ts        "Copy diagnostics": app section + each game's section, scrubbed
  paths.ts, settings.ts userData layout, the app-wide settings
  steam/                SteamCMD (install/update/Workshop, one at a time), detection from descriptors,
                        Linux/Flatpak/Snap roots, libraries, Proton prefixes, library art
  process/              process supervisor + supervised controller, busy jobs, log tailing
  net/                  playit.gg, UPnP check, firewall runner (rule per game), Discord webhooks
  updater/              self-update (off while BRAND.releases is null)
  platform/             Windows/Linux differences (from Knox linux-support)
  security/             allowed paths, https-only, Workshop session lock-down
core/ui/                the shell: library, game page + tabs, schema config editor, share dialog,
                        settings page, "coming soon" / "not on your OS" panels, our-fix badge
games/index.ts          descriptors (pure)         games/main.ts  GameMain registry
games/ui.ts             GameUi registry            games/preload.ts  per-game preload APIs
games/<id>/
  module.ts             the descriptor
  shared/               pure logic, unit tested
  main/                 GameMain (index.ts) and the game's own IPC
  preload.ts            the game's window API (scoped ipcRenderer)
  ui/                   GameUi (index.ts) and the game's screens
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
- `ShareProvider`: `exportBundle`, `previewImport`, `importBundle`.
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
`<userData>` = `%APPDATA%\gamehub` / `~/.config/gamehub` (from the brand; `--user-data-dir` wins).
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
