# Satisfactory in Kestrel's Nest

Research and design for the Satisfactory module (branch `satisfactory`, 2026-12-04). Marks:
**[verified]** = seen on a real server on this PC (Windows, build 27064768 = game 1.2.5.2,
Changelist 523335, Unreal Engine 5.6.1); **[source]** = official wiki, the community API spec,
or ficsit.app's own source and API, checked today; **[unverified]** = not seen yet.

Sources: the Satisfactory wiki "Dedicated servers" pages (satisfactory.wiki.gg, the official
wiki), the community HTTPS API spec (satisfactory-oas.github.io, generated from the game's own
API docs), ficsit.app's GraphQL schema (api.ficsit.app/v2/query, introspected) and the source of
its tools (github.com/satisfactorymodding: ficsit-cli, ficsit-resolver), and a real server run
under C:\KNTest\satisfactory.

## 0. The short version: what a "stupid easy" app must hide

- The server must be **claimed** before it does anything: the game's Server Manager asks the
  first person who connects for a name and an admin password. The app does this through the
  server's HTTPS API on the first start, with a password it keeps (or the one the user typed).
- A new server has **no world**: someone has to "create game" in Server Manager. The app makes
  the world through the API (starting area and tutorial picked when the server is made).
- Saves are **not in the server's folder** on Windows: every server on the PC shares
  `%LOCALAPPDATA%\FactoryGame\Saved\SaveGames`. The app works per world (session) and tells the
  user where the saves are (section 6).
- **Mods**: the server and every player need the same mods (same versions). The app installs
  server mods with their dependencies and puts the list in the share code; each player's Play
  tab shows what they're missing.
- The API uses a **self-signed certificate**. The app pins it (section 4.3) instead of turning
  certificate checks off.

## 1. Identifiers

| What | Value |
|---|---|
| Game (Steam) | app 526870, folder `steamapps/common/Satisfactory` **[source]** |
| Dedicated server | app 1690800, anonymous SteamCMD login, Windows and Linux depots **[verified Windows]** |
| Epic Games version | **out of scope**: the app detects and starts the Steam version only. Epic players can still join the same servers (crossplay between the two stores) **[source]** |
| Server version file | `Engine/Binaries/Win64/FactoryServer-Win64-Shipping.version` (Linux: `.../Linux/FactoryServer-Linux-Shipping.version`), JSON with `Changelist` 523335 and `GameVersion` "1.2.5.2" **[verified Windows]** |

## 2. Install (SteamCMD)

`steamcmd +force_install_dir <dir> +login anonymous +app_update 1690800 validate +quit`
**[verified]**: a fresh SteamCMD's first run updates itself and exits with code 7, the log still
says `Success! App '1690800' fully installed.`; the core's template already reads it that way.
Size on disk **15.6 GB** (SizeOnDisk 15596901634), so the template says 16 GB on Windows. The
Linux depot is 2.8 GB (section "Linux results"), so it says 3 GB there: `downloadGb` is per OS
(`{ win32: 16, linux: 3 }`), and the Server tab and the install line show the one for the OS.
appmanifest buildid 27064768. No API docs ship in this build (`CommunityResources` missing).

## 3. Launch **[verified Windows]**

- `FactoryServer.exe` (Windows) and `FactoryServer.sh` (Linux) only start the real program
  `Engine/Binaries/Win64/FactoryServer-Win64-Shipping-Cmd.exe` (Linux:
  `Engine/Binaries/Linux/FactoryServer-Linux-Shipping`) and stay in between. The app starts the
  real program itself with `FactoryGame` as the first argument, so the PID the core follows is
  the server's own and a stop by PID can't leave it behind.
- Arguments (launch.ts): `-Port=<n>` (UDP game and TCP API), `-ReliablePort=<n>` (TCP),
  `-multihome=<ipv4>` (listen on one address; the real test uses 127.0.0.1), `-log` (log to
  stdout; the -Cmd build does), `-unattended` (no dialogs), `-DisableSeasonalEvents` when the
  user turned them off. The user's extra arguments can't override these.
- Ports: 7777 UDP + TCP (the TCP side is the HTTPS API, which the game's Server Manager uses to
  query and join, so it's public), 8888 TCP (reliable messaging; without it players get stuck
  loading) **[source]**. A second server needs its own port and reliable port (the app picks
  +10). Per port the server keeps `ServerSettings.<port>.sav` (claim, passwords, certificate):
  a port change means a new claim, which the app redoes by itself.
- Log lines (stdout, Display and Warning; the full log is `FactoryGame/Saved/Logs/FactoryGame.log`
  with timestamps):
  - `LogServer: Display: Server API listening on 127.0.0.1:7777` - the API is up: the app's
    "running" (readyPattern)
  - `LogServer: Warning: SHA256:hJ2CVWxk...=` - the certificate's fingerprint (after
    "Generated a new Self-Signed certificate" on the first start)
  - `LogGlobalStatus: UEngine::LoadMap Load map complete /Game/FactoryGame/Map/GameLevel01/Persistent_Level`
    (log file only) - the world is up: the app's "joinable". Before a world exists the server
    sits on `/Game/FactoryGame/Map/DedicatedserverEntry`, which logs the same line for that map.
  - `LogServer: Display: Server startup time elapsed and saving/level loading is done...`
    (stdout too) - not a reliable world signal: printed for the entry map, and not printed at
    all after a world made through the API; used only after the world map was seen
  - `LogServer: Display: Shutting down the server as per Remote Request from Admin at (127.0.0.1)`
    then `LogInit: Display: PreExit Game.`
  - Players: `LogNet: Join succeeded: <name>` (Unreal's line, log file only) **[unverified]**:
    no game client on this PC. The player count comes from the API (`numConnectedPlayers`), which
    is the authority; names are best effort.
- Startup: the API is up 1 s after the start once the files are in the disk cache (about 30 s
  the very first time); a new world is loaded about 8 s after CreateNewGame.

## 4. HTTPS API **[verified Windows unless marked]**

`POST https://<host>:<port>/api/v1` with `{"function": "<Name>", "data": {...}}`,
`Authorization: Bearer <token>`. Answers: `200 {"data": ...}`, `201/202/204` with no body, or
`{"errorCode", "errorMessage", "errorData"}`, sometimes with status 200 (a wrong password is
`200 {"errorCode":"wrong_password"}`). Without a token: `403` with `www-authenticate`
(`insufficient_scope`).

### 4.1 Signing in and claiming
- `PasswordlessLogin {minimumPrivilegeLevel: "InitialAdmin"}` on an unclaimed server gives a
  token; claimed: `passwordless_login_not_possible`. `"Client"` works only while there's no join
  password.
- `ClaimServer {serverName, adminPassword}` (with the InitialAdmin token) gives an Administrator
  token. `PasswordLogin {minimumPrivilegeLevel: "Administrator", password}` afterwards.
- Tokens: base64 `{"pl":"Administrator"}` plus a signature, no expiry; a password change makes
  them invalid. `VerifyAuthenticationToken` should check one, but 1.2.5 answers it with
  `missing_params` (with or without an empty `data`), so the app checks a stored token with an
  admin-only read (`GetServerOptions`) instead.
- Deleting `ServerSettings.<port>.sav` makes the server unclaimed again and it logs
  "Generated a new Self-Signed certificate ... (old certificate invalid or expired)" with a new
  fingerprint.
- `SetClientPassword {password}` (join password; empty removes it), `SetAdminPassword`,
  `RenameServer {serverName}`.
- The app's order (api.ts ensureAdmin): stored token that still works, else
  PasswordlessLogin(InitialAdmin) + ClaimServer + SetClientPassword (first start), else
  PasswordLogin(Administrator). The token is kept in the secret store.

### 4.2 The functions the app uses
| Function | What | Notes |
|---|---|---|
| HealthCheck `{clientCustomData}` | is it up | no token needed |
| QueryServerState | `serverGameState {activeSessionName, numConnectedPlayers, playerLimit, techTier, activeSchematic, gamePhase, isGameRunning, totalGameDuration, isGamePaused, averageTickRate, autoLoadSessionName}` | before a world: activeSessionName "SERVER-SESSION15922", isGameRunning false |
| GetServerOptions / ApplyServerOptions `{updatedServerOptions}` | FG.DSAutoPause, FG.DSAutoSaveOnDisconnect, FG.AutosaveInterval ("300.0" seconds), FG.NetworkQuality, FG.EnableSeasonalEvents, FG.SendGameplayData, FG.ServerRestartTimeSlot, FG.AgreeToCrashUpload | all values are strings |
| GetAdvancedGameSettings / ApplyAdvancedGameSettings `{appliedAdvancedGameSettings}` | FG.GameRules.* and FG.PlayerRules.* (no power, no build cost, god mode, flight, unlocks...) | the answer says `advancedGameSettings` (the spec says `appliedAdvancedGameSettings`); applying any turns `creativeModeEnabled` on for good, so the app snapshots first and warns |
| CreateNewGame `{newGameData: {sessionName, mapName, startingLocation, bSkipOnboarding, advancedGameSettings, gameModeSettings, customOptionsOnlyForModding}}` | new world | **`gameModeSettings` is required** on 1.2.5 (`missing_params` without it, not in the spec) |
| SaveGame `{saveName}` | writes `<saveName>.sav` | 204 |
| EnumerateSessions | `{sessions: [{sessionName, saveHeaders: [{saveVersion, buildVersion, saveName, saveLocationInfo, mapName, mapOptions, sessionName, playDurationSeconds, saveDateTime "2026.12.04-15.00.05", isModdedSave, isEditedSave, isCreativeModeEnabled}]}], currentSessionIndex}` | autosaves are `<session>_autosave_<n>` |
| LoadGame `{saveName, enableAdvancedGameSettings}` | load a save | |
| UploadSaveGame | multipart: part `data` (JSON `{"function":"UploadSaveGame","data":{saveName, loadSaveGame, enableAdvancedGameSettings}}`), part `saveGameFile` (the file) | 201 |
| DownloadSaveGame `{saveName}` | the file, `application/octet-stream` | |
| Shutdown | the server exits (4 s after a save on a new world) | 204 |
| RunCommand `{command}` | console command | `{commandResult, returnValue}`; not used by the app |

### 4.3 The certificate: pinned, not ignored
RSA 2048, TLS 1.3, `CN=FactoryGame`, valid one year, kept in `ServerSettings.<port>.sav`. The
fingerprint the server logs is the base64 SHA-256 of the **public key as PEM text** (checked:
it matches neither the certificate's DER hash nor the SPKI DER hash, only the PEM). The core's
`pinnedHttps.ts` connects, works out all three hashes and asks the game whether this is the
certificate it expects **before** writing the request, so a token or password never goes to an
unknown certificate. The app expects the fingerprint printed in this run's log (the app started
the process and reads its output), else the one it stored the last time (trust on first use);
anything else is refused and the Server tab offers "Trust the server's new certificate".
Local addresses only (this PC, the home network).

## 5. Config files **[verified Windows]**

`FactoryGame/Saved/Config/WindowsServer/` (Linux: `LinuxServer`): `Engine.ini` (written by the
server, first line `;METADATA=(Diff=true, UseCommands=true)`), `GameUserSettings.ini` (the
server's options as `mIntValues`/`mFloatValues`; the app changes those through the API instead),
`Game.ini` (not there until someone writes it). Section names have dots
(`[/Script/Engine.GameSession]`), so the module has its own ini codec (ueIni.ts, keys
`<section>::<key>`, every other line kept as it was). Exposed:
- Game.ini `[/Script/Engine.GameSession] MaxPlayers` (default 4): the server reads it at start
  (`playerLimit` follows it) but **deletes Game.ini when it stops** (seen on 1.2.5). So the
  player limit is the app's own setting (Server tab, new-server dialog), written into Game.ini
  before every start; Game.ini is not in the config editor.
- Engine.ini (config editor; the real test checks a value survives the server writing the file
  back): `[/Script/FactoryGame.FGSaveSession] mNumRotatingAutosaves`,
  `[/Script/OnlineSubsystemUtils.IpNetDriver] NetServerMaxTickRate`, `ConnectionTimeout`,
  `InitialConnectTimeout` **[source]**
The server writes its ini files back when it stops, so they're saved only while it's stopped
(`writeWhen: 'stopped'`).

## 6. Saves: one folder for every server **[verified Windows]**

- Windows: always `%LOCALAPPDATA%\FactoryGame\Saved\SaveGames`. The "User Shell Folders" entry
  for Local AppData is a literal path here, and no server option moves it.
- Linux: `~/.config/Epic/FactoryGame/Saved/SaveGames`, following `$HOME` (not
  `XDG_CONFIG_HOME`) **[verified Linux]**.
- Inside: `server/<save name>.sav` (every world's saves side by side), `ServerSettings.<port>.sav`
  (per game port), `blueprints/<session>/`, `TelemetrySettings.sav`.
- Next to it, `Saved/SaveGames_backup/<save name>-<date>.sav`: the server keeps the old file
  there when a save is written over (seen when the same save name was written twice). The app
  leaves that folder alone.
- A `.sav` starts with an uncompressed header (saveHeader.ts): header version 14, save version
  60, build 523335, save name, map, options, **session name**, play time, save time (.NET
  ticks), then mod data; the body is zlib chunks.

What the app does with that:
- A world (session) belongs to one server. Two servers of ours can't play worlds with the same
  name (checked when making, editing and uploading).
- Snapshots hold that world's saves only (picked by the session in each header), never other
  worlds or the per-port `ServerSettings` file. Going back puts them back and removes the
  world's newer saves (the server loads a world's newest save); the world as it was is kept as
  an undo snapshot first.
- The Server and Saves tabs say plainly where the saves are, and list the other worlds in the
  folder (left alone).
- Upload: a `.sav` from the PC goes to the running server through the API and is loaded; the
  server's world name follows the save's session. Download: through the API to a file the user
  picks.

## 7. Mods (ficsit.app) **[source; server side verified with the real test]**

- ficsit.app (the Satisfactory Mod Repository) has a GraphQL API at
  `https://api.ficsit.app/v2/query`, no account needed:
  `getMods(filter: {search, limit, offset, order_by, order, hidden})` (search must not be empty;
  the app shows `popularity` order without one) and `getModByReference(modReference)
  { versions { version game_version required_on_remote stability targets { targetName link hash
  size } dependencies { mod_reference condition optional } } }`. Asking for `sml_version` fails on
  SML's own entry. The site can't filter by "works on a server"; the app shows a "No server
  version" badge from the latest version's targets.
- Targets: `Windows` (the game), `WindowsServer`, `LinuxServer`. Files download from
  `https://api.ficsit.app/v1/version/<id>/<target>/download`, a redirect to
  `storage.ficsit.app`; `hash` is the sha256 of the file (a zip, `.smod`). The app checks it.
- SML (Satisfactory Mod Loader) is a mod (`SML`, 3.12.1 today, `game_version ">=520140"`); every
  mod depends on it. `game_version` is a semver range on the game's Changelist.
- Install layout (as ficsit-cli does it): the zip unpacked as it is into
  `FactoryGame/Mods/<mod reference>/` (or `Mods/GameFeatures/<reference>/` when its `.uplugin` has
  `"GameFeature": true`), plus a `.smm` file with the hash. The version installed is the
  `.uplugin`'s `SemVersion`.
- Version choice (resolver.ts, the rules of ficsit-resolver): every non-optional dependency must
  be there and match; optional ones only constrain; a version must fit the game build and have
  the targets asked for (a mod both sides need must have all of them; a one-side mod the client
  or the server ones); newest release first, installed versions kept when they still fit.
- **Clients and the server must have the same mods** (the game refuses to join otherwise)
  **[source]**. The share code carries `{reference, version, side}`; the Play tab compares it with
  the player's own `Mods` folder (read only) and lists what to add, update or turn off.
  Installing on players' PCs is **planned** (they use the Satisfactory Mod Manager meanwhile).
- User-Agent: ficsit.app documents no rule; the app sends its own (`userAgentFor`).
- Proton: the game's mods live in the game folder as on Windows (`FactoryGame/Mods`), so the
  same check works there **[unverified]**.

## 8. Clients **[source]**

- Detection: Steam app 526870, folder `Satisfactory`, markers `FactoryGameSteam.exe` or
  `FactoryGame.exe`. Read only. On Linux the game runs through Proton (Steam's "Play" does it).
- Joining: Server Manager, Add Server, address and port; the game asks to trust the server's
  certificate the first time.
- Epic: out of scope (see section 1).

## 9. What the app does, in order (main/server.ts)
1. Before a start: installed? port, folder or world-name clash with another server? Game.ini's
   MaxPlayers set to the app's value.
2. Start the real program; "running" on the API line; the fingerprint is taken from the log.
3. Sign in (claim on the first start), then: no world running -> load this world's newest save,
   or make it (CreateNewGame); then apply what was changed while it was stopped (rename, join
   password, options, advanced settings).
4. Players every 15 s from QueryServerState; snapshots every N minutes while people play.
5. Stop: SaveGame `<session>_stop`, then Shutdown; the core kills it only after 90 s. A snapshot
   of the world is taken after it stops.

## 10. Real check (Windows, 2026-12-04)

See section 13 for the run. Everything under C:\KNTest\satisfactory (fresh SteamCMD, server,
app data); the server listened on 127.0.0.1 only, ports 7777 and 8888. The saves went to
`%LOCALAPPDATA%\FactoryGame` (no way around it, section 6); manifests of that folder are in
C:\KNTest\satisfactory\manifest-*.txt.

## 11. Linux results (WSL2 Ubuntu 26.04, branch `linux-checks`, 2026-12-05)
`games/satisfactory/main/__tests__/real.linux.test.ts` (`KN_REAL_SATISFACTORY=<folder>`), the
app's own modules, a throwaway `$HOME`, everything on 127.0.0.1. Passed in full (56 s), with the
test inside a user scope.
- **Install**: the Linux depot is only **2.8 GB** (build 27064768, 92 s); the template's "about
  16 GB" was the Windows size (fixed since: the size is per OS, Linux says about 3 GB). Same game version as Windows (Changelist 523335, 1.2.5.2).
  `FactoryServer.sh` only chmods and runs `Engine/Binaries/Linux/FactoryServer-Linux-Shipping
  FactoryGame`; the app runs that program directly (mode 755), `-log -unattended
  -multihome=127.0.0.1`, ports 7777/8888.
- **Create**: `servers:create` + `servers:update` (bind to 127.0.0.1); the secrets file is 0600.
- **Start**: detached, own session, in a `kestrels-nest-satisfactory-...scope` (`Before=` the app's
  unit). The HTTPS API answers in 2.6 s; claimed, named, password set, ready in 20 s.
- **Certificate**: the pinned SHA-256 equals the fingerprint the server logs; a wrong pin and a
  passwordless client are refused. TCP 7777, UDP 7777 and TCP 8888 only on 127.0.0.1.
- **Saves**: under `$HOME/.config/Epic/FactoryGame/Saved/SaveGames/server/` (`<session>_stop.sav`,
  autosaves) plus `ServerSettings.7777.sav`; nothing under `XDG_CONFIG_HOME`.
- **Adopt, stop**: adopted by a new supervisor; stop saves through the API and exits in 4 s, not
  killed; the scope is gone afterwards; stop snapshot taken. The server deletes `Game.ini` on exit
  (as on Windows).
- **Mods**: Easy_Recipes 1.4.4 + SML 3.12.1 from ficsit.app with the `LinuxServer` target: SML's
  `Binaries/Linux/libFactoryServer-SML-Linux-Shipping.so`, no `.dll`. On the next start the log
  mounts the mod (`Mounting Mod plugin Easy_Recipes`, `Paks/LinuxServer/...utoc`).
- **No user manager**: plain detached child in the app's cgroup; ready, stop with a save.

Still for the user's Linux PC (CachyOS), with the game: the client through Proton and its mods
folder (the game folder's `FactoryGame/Mods`, the same as Windows). Steps: install the game in
Steam (Proton is picked automatically), open Kestrel's Nest: Library shows it "Through Proton";
install the same mods on the client from the Mods tab; join the local server (127.0.0.1:7777).

## 12. Code map
| File | What |
|---|---|
| shared/constants.ts | ids, paths, ports, starting areas |
| shared/launch.ts | the command line |
| shared/logParser.ts | ready, fingerprint, world loaded, joins, problems |
| shared/api.ts | the HTTPS API client (transport injected), claim flow, graceful stop |
| shared/storedServer.ts | the app's record of a server, port and world-name clashes |
| shared/saveHeader.ts, shared/saves.ts | .sav headers, worlds in the shared folder, what a snapshot holds |
| shared/semver.ts, shared/resolver.ts, shared/ficsit.ts, shared/modFiles.ts | ficsit.app, versions, file layout |
| shared/ueIni.ts, shared/settings.ts | UE ini codec, the API options and ini schemas |
| shared/share.ts | share codes with the mod list, the player's mod check |
| main/api.ts | pinned HTTPS transport, secrets, signing in |
| main/server.ts | SupervisedServer: start, ready, claim, world, stop, players |
| main/saves.ts | per-world snapshots and restore |
| main/mods.ts | ficsit.app search, download, install through the plan executor |
| main/index.ts | GameMain and the game:satisfactory:* IPC |
| ui/* | Play, Server, Mods, Configs, Saves tabs, the new-server dialog, overview cards |
| core/main/net/pinnedHttps.ts | (core) HTTPS with a pinned self-signed certificate, checked before sending |

## 13. Real run (Windows, 2026-12-04, `games/satisfactory/main/__tests__/real.windows.test.ts`)

`set KN_REAL_SATISFACTORY=C:\KNTest\satisfactory` and `KN_REAL_SATISFACTORY_MOD=Easy_Recipes`.
Passed in 57 s (server already installed by a fresh SteamCMD under that folder; 127.0.0.1,
ports 7777 and 8888). What it showed:
1. SteamCMD update check through the core template: up to date, build 27064768.
2. Start (the real -Cmd program, our PID): API up after 1 s; claimed, world made through the
   API and ready after 14 s; `playerLimit` 6 from the Game.ini the app wrote; joinable from
   the world map line.
3. The certificate pin equals the log's fingerprint; the stored token works (checked with
   GetServerOptions); a wrong admin password is refused; a passwordless client is refused
   (join password set); a client with a different certificate check is refused before sending.
4. ApplyServerOptions (autosave 10 min) read back.
5. SaveGame, EnumerateSessions, DownloadSaveGame (header read: session, build 523335),
   UploadSaveGame under another name, seen by the server.
6. Engine.ini can't be saved while running.
7. Graceful stop through the API: saved, not killed, 4.4 s; the process is gone.
8. Engine.ini saved while stopped; the server deleted Game.ini on stop (section 5).
9. The stop snapshot (3 files of this world); a newer autosave added and the stop save damaged;
   restore put the save back byte for byte and removed the newer one; an undo snapshot exists.
10. Easy_Recipes 1.4.4 with SML 3.12.1 from ficsit.app (WindowsServer target, sha256 checked),
    3.4 s.
11. Second start: the stored token and pin (no new claim), the same world loaded (not a new
    one), SML 3.12.1 and the mod mounted; stop saved, not killed; Engine.ini kept our value.
12. Mods removed, undo of that brought both back, removed again.
Logs: C:\KNTest\satisfactory\real-test.log (earlier failing runs real-test-run1..3.log found
the three issues fixed above: joinable, VerifyAuthenticationToken, Game.ini).
`%LOCALAPPDATA%\FactoryGame` did not exist before this branch's first run; it held only the
test's files afterwards (manifest-after-real-test.txt) and was deleted.

App checks (same day, after merging main): `npm run dev` with ELECTRON_ENABLE_LOGGING and a
throwaway HOME/APPDATA/LOCALAPPDATA seeded with the real test's server, plus an Electron with its
own --user-data-dir on the same dev server walking every Satisfactory page: no renderer errors.
Packaged app (`vite build` + `scripts/build.mjs --win --dir`) with a throwaway --user-data-dir
opened on the Satisfactory overview; no error lines. No server was started by either.
Screenshots: C:\KNTest\satisfactory\shots.

## Public listing (branch `listing`)
Satisfactory has no public server list (players add a server by address in the Server Manager), so the create dialog only says that in one line. See docs/GAMES.md, "Public listing".
