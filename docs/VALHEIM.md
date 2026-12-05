# Valheim in Kestrel's Nest

Research notes, design decisions and real test results for the Valheim game module.
Status as of 2026-12-03: Valheim 1.0.32 (network version 42), server build 27032955,
BepInExPack_Valheim 5.4.2360 (BepInEx 5.4.23.6, Doorstop 4).

Code: `games/valheim/shared/` (pure TypeScript, Node built-ins only), `games/valheim/main/`
(the main side: GameMain), `games/valheim/ui/` (the screens), `games/valheim/preload.ts`.
Section 13 describes the app side and its real-machine test.

Legend: **[verified]** = seen on a real server or real file in this session;
**[source]** = read in shipped files / upstream source code; **[unverified]** = from docs,
community knowledge or reasoning, not checked here. Linux items that still need a real
Linux machine are collected in section 11.

---

## 1. Identifiers

| What | Value |
|---|---|
| Client Steam app id | 892970 |
| Dedicated server app id | 896660 (SteamCMD anonymous login works) **[verified]** |
| Server env | `SteamAppId=892970` (both OSes; set by start scripts) **[source]** |
| Server exe | Windows `valheim_server.exe`, Linux `valheim_server.x86_64` **[verified]** |
| Client exe | Windows `valheim.exe`, Linux `valheim.x86_64` |
| Steam install folder | client `Valheim`, server `Valheim dedicated server` **[verified]** |
| Thunderstore community | `valheim` |
| Mod loader package | `denikson-BepInExPack_Valheim` (zip root folder `BepInExPack_Valheim/`) |
| Default port | 2456/udp, the server also uses 2457/udp (port+1) **[source]** |

---

## 2. Dedicated server

### 2.1 Install (SteamCMD)

    steamcmd +force_install_dir <dir> +login anonymous +app_update 896660 validate +quit

Same arguments for `steamcmd.exe` and `steamcmd.sh` (`steamCmdServerArgs()` in `platform.ts`).
`+@sSteamCmdForcePlatformType linux` before `+login` downloads the Linux depot on Windows;
used here to check the Linux file layout.

- Windows depot: installed into `C:\GHTest\valheim\server` in **34 s** (12:01:03 -> 12:01:37) **[verified]**.
  The first SteamCMD run self-updated and exited with code 7; running it again worked.
  Core should retry once on exit 7.
- Linux depot: 2.19 GB (`SizeOnDisk 2187879577`), "Success! App '896660' fully installed." **[verified]**.
  Windows depot: 2.11 GB (`SizeOnDisk 2112876241`, same build). The template said "about 1 GB"
  until 2026-12-04; it says about 2 GB on both now.
  Files: `valheim_server.x86_64`, `UnityPlayer.so`, `steamclient.so`, `linux64/steamclient.so`,
  `linux64/libsteamwebrtc.so`, `libdecor-0.so.0`, `libdecor-cairo.so`, `start_server.sh`,
  `start_server_xterm.sh`, `docker_start_server.sh`, `docker/Dockerfile`, `valheim_server_Data/`.
- Required files for an install check (`SERVER_REQUIRED_FILES`), checked against both real depots:
  Windows `valheim_server.exe, UnityPlayer.dll, steamclient64.dll, valheim_server_Data`;
  Linux `valheim_server.x86_64, UnityPlayer.so, linux64/steamclient.so, valheim_server_Data`.
- Linux packages: Iron Gate's own Dockerfile (ubuntu:22.04) installs `libatomic1 libpulse-dev libpulse0`
  and copies `steamclient.so` to `/usr/lib` **[source]**. Needs glibc >= 2.29 / GLIBCXX_3.4.26 (Ubuntu 20.04+,
  Debian 11+) **[unverified]**.
- `appmanifest_896660.acf` in `<dir>/steamapps` holds `buildid` (27032955) and `StateFlags` 4 = installed.
  This is a cheap way to show "server version" and detect pending updates.

### 2.2 Launch arguments

Source: `Valheim Dedicated Server Manual.pdf` (shipped with the server), `start_headless_server.bat`,
`start_server.sh`, and the string table of `assembly_valheim.dll`.

| Arg | Notes |
|---|---|
| `-nographics -batchmode` | always (the shipped scripts use them) |
| `-name <s>` | shown in the server browser |
| `-port <n>` | uses n and n+1 (udp) |
| `-world <s>` | loads or creates `worlds_local/<s>` |
| `-password <s>` | see rules below |
| `-public 0/1` | 1 = list in the server browser |
| `-savedir <path>` | worlds_local + the 3 lists go here. **Always set by the app** so nothing lands in the user profile |
| `-logFile <path>` | Unity log file; the app always sets it and tails it |
| `-crossplay` | PlayFab relay: Xbox/Game Pass players can join, no port forwarding, joined by join code or public IP. LAN/loopback IPs do **not** work with crossplay |
| `-instanceid <s>` | needed to run several crossplay servers on one machine/port |
| `-saveinterval <s>` | default 1800 |
| `-backups <n>` | automatic backups kept, default 4 |
| `-backupshort <s>` / `-backuplong <s>` | first backup / later backups, default 7200 / 43200 |
| `-preset <p>` | normal, casual, easy, hard, hardcore, immersive, hammer |
| `-modifier <key> <value>` | combat, deathpenalty, resources, raids, portals (values in `worldModifiers.ts`) |
| `-setkey <key>` | nobuildcost, playerevents, passivemobs, nomap |
| `-resetmodifiers` | clears the world's stored modifiers before applying ours |
| others in the string table | `-console`, `-joincode`, `-simulationdistance` (not exposed; reachable via "Extra arguments") |

World modifiers are stored inside the world (`.fwl2`). The schema therefore has a
"Keep what the world has / Set them here" switch. In "Set" mode the builder emits
`-resetmodifiers -preset ... -modifier ... -setkey ...` every start **[verified]**:

    Resetting world modifiers
    Setting world modifier preset: hard
    Setting world modifier: raids->none

**Password rules.** The shipped scripts say "Minimum password length is 5 characters & Password cant
be in the server name". Empirically the server accepted `abc` with `-public 0` **[verified]**, so the
game only enforces this for public servers. The app enforces it always (an error), because a
3-character password protects nothing and the rule is what players expect. An empty password is an
error for public servers and a warning for private ones (`validatePassword`).

The builder also validates world names: Windows-invalid characters, reserved names, and
`_backup_` (that would look like a backup).

### 2.3 Ports and crossplay

- Without crossplay: forward **2456-2457/udp** (the scripts say 2456-2458; 2458 was the old
  query port and is harmless to forward). `serverPorts()` returns `forwardNeeded = !crossplay`.
- With crossplay the server logs in to PlayFab and gets a 6-digit join code **[verified]**:

      Sending PlayFab login request (attempt 1)
      Opened PlayFab server
      Logged in PlayFab user via custom ID
      New session server "GHTest Valheim" that has join code , now 0 player(s)
      Register PlayFab server "GHTest Valheim" with IP <public-ip>:2456
      Session "GHTest Valheim" registered with join code 340930
      Session "GHTest Valheim" with join code 340930 and IP <public-ip>:2456 is active with 0 player(s)

  The join code changes on every start. The public IP appears in the log; the UI should
  not show it next to the join code by default (privacy when streaming).

### 2.4 Stopping gracefully

**Windows: Ctrl+C is the only graceful stop. Closing the console window or killing the process skips the save.**

What actually works **[verified]**:

1. The server needs **its own console**. A Node `spawn(..., {detached: true})` creates the process
   with no console at all (`DETACHED_PROCESS`); then `AttachConsole(pid)` fails with error 6 and
   no Ctrl+C can be delivered.
2. The parent must **clear the inherited "ignore Ctrl+C" flag** before spawning
   (`SetConsoleCtrlHandler(NULL, FALSE)`). Processes started from a background job inherit
   `CREATE_NEW_PROCESS_GROUP` semantics with Ctrl+C disabled; in the first background test the
   Ctrl+C was "sent" but ignored, and the server had to be killed after 60 s.
3. To stop: a helper process runs `FreeConsole(); AttachConsole(pid); SetConsoleCtrlHandler(NULL, TRUE); GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0);`
   (the helper ignores the event itself). Used here via a small PowerShell script with P/Invoke.
   Core can do the same from a tiny helper exe or PowerShell; Node cannot do it directly.
4. Result, in every run: `Shutting down` within 0.3 s, world saved in 28-52 ms,
   **process exit 3.1 s after Ctrl+C**.

The launch spec says this explicitly: `needsOwnConsole: true, stop: { method: 'ctrl-c' }` on
Windows. The window can be hidden (`Start-Process -WindowStyle Hidden` worked).

**Linux:** `stop: { method: 'sigint' }`. Send SIGINT to `valheim_server.x86_64` itself, not to a
wrapper script (the shipped `start_server.sh` does not `exec`, so a signal to the script would not
reach the server). The app launches the binary directly with the env from the scripts, so the PID
is the server's. **[unverified on Linux]**; it is what every Linux hosting guide and Docker image does.

Both: SIGKILL / TerminateProcess only after a timeout (suggest 30 s; a big world save is still
well under that).

### 2.5 Log lines (format `MM/dd/yyyy HH:mm:ss: message`)

Parsed by `logParser.ts` (`parseLogLine`, `ServerStateTracker`). BepInEx also copies Unity log
lines into `BepInEx/LogOutput.log` with a `[Info   : Unity Log] ` prefix; the parser strips it.

**Startup [verified]**

    Setting -savedir to: C:\GHTest\valheim\save-run
    Setting -logfile to: C:\GHTest\valheim\logs\modded.log
    Valheim version: 1.0.32 (network version 42)
    isModded: True                       (False without BepInEx)
    ZNet.LoadWorld: GHTestWorld (GHTestWorld), save number 4
    Load world: ExploreWorld (ExploreWorld)                 (new world)
    Loading: Generating locations                           (new world only, ~16 s)

**Ready / joinable [verified]**

    Opened Steam server            (or "Opened PlayFab server" with -crossplay)
    Game server connected
    Loading: Done. Total seconds sinze ZNet start: 20.25...   (sic; new worlds)

Do **not** use `Loading: Done, Total time: -4.58` (comma, negative): that is the earlier scene
load. On an existing world "Opened Steam server" came *before* "Game server connected"; on a new
world location generation came after it. The app treats `Game server connected` as `ready`
(`READY_PATTERN`) and any of `Opened Steam|PlayFab server`, the join-code line or
`Loading: Done. Total seconds` as `joinable` (`JOINABLE_PATTERN`).

**Saving [verified]**

    World save (1/5) ... => Save number 5
    World save (5/5) done. Total time [44ms]
    Considering autobackup for World. World time: ..., short time: 7200, long time: 43200, backup count: 4
    Skipping backup. World session not long enough.

**Shutdown [verified]**

    Game - OnApplicationQuit
    Shutting down
    ZNet Shutdown
    Net scene destroyed

**Players [source: assembly string table; no client available to verify]**

    Got connection SteamID 76561198000000000
    Got handshake from client 76561198000000000
    Got character ZDOID from Bob : -123:1          (ZDOID 0:0 = died)
    Closing socket 76561198000000000
    Peer 76561198000000000 has wrong password
    Peer ... has incompatible version, mine:...
    Player joined server "X" that has join code 123456, now 1 player(s)       (crossplay)
    Player connection lost server "X" that has join code 123456, now 0 player(s)
     Connections 1 ZDOS:...                                                     (periodic)
    Kicking player not in permitted list / ... is blacklisted or not in whitelist

Name <-> SteamID matching is heuristic (handshake then the next character line). The parser keeps
both and lets the UI show "Bob (Steam_7656...)". This needs a real join to confirm the order.

**BepInEx [verified]** (from `BepInEx/LogOutput.log`, also echoed into the Unity log):

    [Message:   BepInEx] BepInEx 5.4.23.6 - valheim_server (12/3/2026 12:01:07 PM)
    [Message:   BepInEx] User is running BepInExPack Valheim version 5.4.2360
    [Info   :   BepInEx] 2 plugins to load
    [Info   :   BepInEx] Loading [YamlDotNet Detector 1.0.0] (com.ValheimModding.YamlDotNetDetector)
    [Info   :   BepInEx] Loading [Cron Job 1.14] (cron_job)
    [Message:   BepInEx] Chainloader startup complete (2 loaded, 0 skipped, 0 failed)

`ServerStateTracker` records `bepinexVersion`, `bepinexPackVersion`, `plugins` (name, version, guid)
and `pluginLoadResult`; a non-zero `failed` becomes an error.

### 2.6 Worlds, saves and backups

Save root = `-savedir` (the app always sets it). Default without it:
Windows `%USERPROFILE%\AppData\LocalLow\IronGate\Valheim`,
Linux `~/.config/unity3d/IronGate/Valheim` (`$XDG_CONFIG_HOME` if set).

**1.0 world format [verified]**: one folder per world.

    worlds_local/GHTestWorld/
      _main.11.fwl2      243 B     metadata (name, seed, modifiers)
      _main.11.db2       144869 B  world data
      _main.11.chunks    21 B      chunk index
      _main.11.ok        4 B       written last: save 11 is complete
      00_00__0_5.chunk   1504 B    terrain chunk

- The number increments on every save and the previous set is deleted (seen 1 -> 11 over the runs).
- A brand-new world has only `_main.0.fwl2` until the first save.
- `discoverWorlds()` picks the highest number that has `.ok` + `.fwl2` + `.db2`, and notes leftovers
  (a crash mid-save leaves a newer incomplete set).
- **Always copy the whole folder.**

**Legacy format** (pre-1.0, still found in old saves/backups): `World.fwl` + `World.db`, `.old`
copies, auto backups `World_backup_auto-yyyyMMddHHmmss.{fwl,db}`. On first load in 1.0 the game logs
"Moved old World save into backup!" and keeps the original as `World_backup_<timestamp>.{db,fwl}`
**[source]**. `discoverWorlds()` handles both formats and attaches backups to their world.

**Game auto-backups:** never triggered in this session, not even with `-backupshort 60` and a
4-minute run ("Skipping backup. World session not long enough." every time). The check seems to use
in-game world time with players, so an empty server may never back up. The folder naming of 1.0
auto-backups is therefore **unverified**; the parser expects `<World>_backup_auto-<timestamp>` like
the legacy files. **Conclusion: the app's own snapshots (zip of `serverDataPaths()`) are the real
backup**, and they must be taken on a schedule, not left to the game.

**Snapshot contents** (`serverDataPaths`): `worlds_local/` + `adminlist.txt`, `bannedlist.txt`,
`permittedlist.txt`. A snapshot taken while running is safe if it copies the files of the latest
`.ok` set (the game writes `.ok` last). Stopping first is simpler and is what restore requires.

**Uploading a world to the server** (`planWorldUpload`): server stopped; copy the client's
`worlds_local/<World>` folder (or legacy `.fwl` + `.db`) into the server's `worlds_local`; set
`-world` to the folder name. The plan reports what it replaces (core snapshots it first) and warns
when a legacy pair and a 1.0 folder of the same name would both exist. Client world sources:

- Local: `<client save dir>/worlds_local/`.
- Steam Cloud: `<Steam>/userdata/<accountId>/892970/remote/worlds/` (`steamCloudDirs`).
  (Cloud worlds are a client setting per world; the in-game "Move to local" also works.)

### 2.7 Admin, banned and permitted lists

Files in the save root, created by the server on first start with exactly one comment line + CRLF
**[verified]**:

    adminlist.txt      // List admin players ID  ONE per line       (40 bytes)
    bannedlist.txt     // List banned players ID  ONE per line      (41 bytes)
    permittedlist.txt  // List permitted players ID ONE per line    (43 bytes)

- IDs are `Platform_UserID` since crossplay: `Steam_7656119...`, `Xbox_...`, `PlayFab_...`.
  A bare 17-digit SteamID64 still works for Steam players; `normalizePlatformId` converts it to
  `Steam_...`.
- **Adding anyone to permittedlist.txt locks out everyone else.** `checkLists()` warns, and also
  flags admins who are not permitted, banned admins and invalid IDs.
- The server re-reads the files while running **[unverified]**. The app edits them losslessly
  (comments, order and line endings kept).

---

## 3. Client

- **Install detection** (`platform.ts`): Steam roots -> `steamapps/libraryfolders.vdf` (both the
  current and the pre-2021 format) -> `appmanifest_892970.acf` -> `steamapps/common/<installdir>`.
  The VDF parser was checked against this PC's real `libraryfolders.vdf` and all 11 real
  app manifests (read-only; nothing copied) **[verified]**. Valheim is not installed here, so the
  client paths are tested with fake directory trees only.
- Steam roots tried, in order:
  - Windows: registry `HKCU\Software\Valve\Steam\SteamPath` (core reads it), then
    `%ProgramFiles(x86)%\Steam` and `%ProgramFiles%\Steam`.
  - Linux native: `$XDG_DATA_HOME/Steam` (`~/.local/share/Steam`), `~/.steam/steam`,
    `~/.steam/root`, `~/.steam/debian-installation`. The `~/.steam/*` entries are usually symlinks to
    the same folder; detection de-duplicates by library path.
  - Linux Flatpak: `~/.var/app/com.valvesoftware.Steam/.local/share/Steam`, and the older
    `.../data/Steam`.
  - Linux Snap: `~/snap/steam/common/.local/share/Steam`.
- **Runtime** per install: Windows -> `windows`; Linux with `valheim.x86_64` -> `linux-native`;
  Linux with `valheim.exe` -> `proton` (the player forced Proton).
- **Client save folders** (`clientSaveDirCandidates`, keep the ones that exist):

  | Kind | Path |
  |---|---|
  | Windows | `%USERPROFILE%\AppData\LocalLow\IronGate\Valheim` |
  | Linux native | `$XDG_CONFIG_HOME/unity3d/IronGate/Valheim`, else `~/.config/unity3d/IronGate/Valheim` |
  | Flatpak | `~/.var/app/com.valvesoftware.Steam/.config/unity3d/IronGate/Valheim` (and `.../config/unity3d/...` in case `XDG_CONFIG_HOME` is the Flatpak one) |
  | Snap | `~/snap/steam/common/.config/unity3d/IronGate/Valheim` |
  | Proton | `<library>/steamapps/compatdata/892970/pfx/drive_c/users/steamuser/AppData/LocalLow/IronGate/Valheim` |

  Each holds `characters_local/` (`.fch`) and `worlds_local/`.

---

## 4. Mods

### 4.1 BepInExPack_Valheim layout

`denikson-BepInExPack_Valheim-5.4.2360.zip` (726,409 bytes, sha256 `6bca77b1...`) **[verified]**:

    BepInExPack_Valheim/
      winhttp.dll, doorstop_config.ini           Windows proxy (Doorstop 4.6.0)
      doorstop_libs/libdoorstop_x64.so|.dylib     Linux / macOS preload
      start_game_bepinex.sh, start_server_bepinex.sh
      BepInEx/core/*.dll                          BepInEx 5.4.23.6
      BepInEx/config/BepInEx.cfg                  (mixed CRLF/LF line endings!)
      .doorstop_version, changelog.txt
    manifest.json, README.md, icon.png, CHANGELOG.md   (Thunderstore metadata, not installed)

`planLoaderInstall()`:
- Windows: skips `doorstop_libs/` and `.sh`.
- Linux: skips `winhttp.dll`, `doorstop_config.ini` and the `.dylib`, and adds chmod 755 for the `.sh`.
- Servers skip `start_game_bepinex.sh`; clients skip `start_server_bepinex.sh`.
- `BepInEx/config/*` is copied only if missing, so the user's settings are kept.
- Modes:
  - **inPlace** (servers, manual installs): everything goes into the game folder.
  - **profile** (clients, r2modman style): `BepInEx/` goes to a profile folder. Only the proxy
    (`winhttp.dll` + ini, or `doorstop_libs/` + `start_game_bepinex.sh`) goes to the game folder.

**Server, modded, Windows:** BepInEx in place; `winhttp.dll` loads it automatically.
`buildLaunch({modded:false})` adds `--doorstop-enabled false`, which gives a clean vanilla run
without removing files **[verified: `isModded: False`, no BepInEx lines, LogOutput.log not touched]**.

**Server, modded, Linux:** launch `valheim_server.x86_64` with the env from the real
`start_server_bepinex.sh` **[source]**. `buildLaunch` produces exactly this:

    DOORSTOP_ENABLED=1
    DOORSTOP_TARGET_ASSEMBLY=./BepInEx/core/BepInEx.Preloader.dll
    LD_LIBRARY_PATH=./doorstop_libs:./linux64:$LD_LIBRARY_PATH
    LD_PRELOAD=libdoorstop_x64.so:$LD_PRELOAD
    SteamAppId=892970

Vanilla Linux: only `LD_LIBRARY_PATH=./linux64:...` and `SteamAppId` (as `start_server.sh`).

**Client launch** (`clientLaunch`): always through Steam (`-applaunch 892970 <args>`), for Steam
auth and the overlay:

| Runtime | Command | Args | One-time Steam launch option |
|---|---|---|---|
| Windows | `<Steam>\steam.exe` | `--doorstop-enabled true --doorstop-target-assembly <profile>\BepInEx\core\BepInEx.Preloader.dll` | none |
| Linux native | `steam` (Flatpak: `flatpak run com.valvesoftware.Steam`; Snap: `snap run steam`) | same with a POSIX path | `./start_game_bepinex.sh %command%` (the script parses `--doorstop-*` and handles Steam's `SteamLaunch` wrapper) |
| Proton | same | target as `Z:\home\...` | `WINEDLLOVERRIDES="winhttp=n,b" %command%` |

Vanilla is `--doorstop-enabled false` everywhere. **Flatpak** Steam cannot see most of `$HOME`. Profiles
must live under `~/.var/app/com.valvesoftware.Steam/` (`suggestedProfilesRoot`), or the user must run
`flatpak override --user --filesystem=<dir> com.valvesoftware.Steam`; `clientLaunch` warns about this.
Setting launch options cannot be automated safely (it means editing Steam's `localconfig.vdf` while
Steam runs), so the UI shows the line to paste.

### 4.2 Mod install rules (r2modman compatible)

From r2modman's Valheim install rules **[source]** (`VALHEIM_ROUTES`, `planModInstall`):

| Route | Extensions routed here | Keeps subfolders |
|---|---|---|
| `BepInEx/plugins` (default) | `.dll` | yes, into `plugins/Owner-Name/` |
| `BepInEx/core` | | yes |
| `BepInEx/patchers` | | yes |
| `BepInEx/monomod` | `.mm.dll` | yes |
| `BepInEx/config` | | no (shared, never overwritten) |
| `BepInEx/SlimVML` | | yes |

- Folders named like a route keep their structure; other folders are walked and their files
  routed by extension.
- Disabling renames files to `.old`, like r2modman (`toggleOps`).
- Installed mods are read back from `BepInEx/plugins/Owner-Name/manifest.json`
  (`installedFromPluginFolders`).
- Hand-installed DLLs show as "unknown version, unmanaged".

### 4.3 Thunderstore API

All on `https://thunderstore.io`; downloads redirect to `https://ccdn.thunderstore.io` (the client only
follows redirects to `*.thunderstore.io`).

| Use | Endpoint |
|---|---|
| Full package list | `GET /c/valheim/api/v1/package-listing-index/` -> 302 to a gzip JSON array of chunk URLs. Supports `If-Modified-Since` (304); `s-maxage=300` |
| Chunks | content-addressed by sha256 in the CDN path, so cache by URL forever |
| One package | `GET /api/experimental/package/{ns}/{name}/` and `/{ns}/{name}/{version}/` (no categories there; use `community_listings`) |
| Download | `GET /package/download/{ns}/{name}/{version}/` -> `ccdn.thunderstore.io/live/repository/packages/<Owner>-<Name>-<ver>.zip` |
| Avoid | `/c/valheim/api/v1/package/`: 186 MB raw JSON in one response |

**Size [verified]:**
- Index: 14 chunks, 15 MB gzipped, 192 MB raw.
- Contents: 15,170 packages, 114,995 versions, 6,023 deprecated.

`thunderstore.ts` slims each package and keeps:
- all versions with deps and size;
- only 3 versions for modpacks, and drops modpack dependency lists (hydrated on demand from the
  per-version endpoint).

The slim chunks are stored gzipped through an injected `ByteCache`, 3.4 MB total.

**Timings [verified]:**
- Cold load: 2.7 s.
- Warm load: 109 ms.
- Resolve: 1 ms.
- Search: 6 ms.
- Heap while loaded: about 200 MB.

**Hashes:** Thunderstore publishes no file hash. The download size matched `file_size` exactly for
all 3 packages. Core should check the size and record our own sha256 at install time.

**Categories** give the side: `Client-side` (6,051), `Server-side` (3,405), `Modpacks` (5,682),
`Libraries` (173), and `AI Generated` exists. Owner names can contain `-` (e.g. `sinai-dev`), so
`Owner-Name-1.2.3` is parsed from the right.

### 4.4 Client / server / both

`inferSide()` returns side + reason + confidence:
- Category `Server-side` only -> server.
- `Client-side` only -> client.
- Both or neither -> unknown, unless it depends on a config-sync library
  (`ValheimModding-Jotunn`, `shudnal-ConditionalConfigSync`) -> both.

Real example: `JereKuusela-Cron_Job` -> server, `BepInExPack` -> both, `ValheimModding-YamlDotNet` ->
unknown. "Unknown" is installed on both sides when joining a friend; that is the safe default.

Version enforcement: Jotunn mods declare `NetworkCompatibility` and the server kicks clients with
mismatched versions. Most ServerSync-based mods sync config only. Many mods do nothing and just
misbehave when sides differ. So "exact same versions as the host" is the right default.

### 4.5 Configs (.cfg) and syncing

- `bepinexCfg.ts` parses/writes BepInEx `.cfg` **byte-exact** (comments, blank lines, BOM, mixed
  CRLF/LF per line: the real `BepInEx.cfg` mixes them). It also exposes entries with description,
  type, default, acceptable values and range for the schema editor.
- `applyValues(local, host)` copies the host's values into a local file without destroying local
  comments.
- **Syncing:** most server-authoritative mods (ServerSync, Jotunn config sync,
  ConditionalConfigSync) push config from the server at login. Local values are overwritten while
  connected, so they need no file sync. Purely client-side settings are personal and should **not**
  be overwritten. The share flow therefore copies `.cfg` files from the host profile but lets the
  guest keep local values for client-side mods (UI choice, default "use host's").

### 4.6 r2modman profile codes (and .r2z files)

Format confirmed from r2modman and Thunderstore source **[source]**:

- Export zip: `export.r2x` (YAML: `profileName`, `mods: [{name: Owner-Name, version: {major, minor, patch}, enabled}]`)
  + `config/...` (= `BepInEx/config`) + other `.cfg .txt .json .yml .yaml .ini` files from the profile.
- Code: `POST https://thunderstore.io/api/experimental/legacyprofile/create/` with
  `Content-Type: application/octet-stream` and body `"#r2modman\n" + base64(zip)` -> `{"key": "<uuid>"}`.
- Import: `GET /api/experimental/legacyprofile/get/<key>/` -> 302 to CDN -> that text.
- Limits: create is throttled to 6/minute; uploads are deduplicated by sha256; r2modman refuses zips
  over 20 MB. No expiry was found in the code.
- On import r2modman skips `export.r2x`/`mods.yml`, maps `config/` to `BepInEx/config` and blocks
  executable extensions. `readProfileZip` does the same and is stricter: it requires a config
  extension and safe relative paths.
- Gale and Thunderstore Mod Manager use the same codes.

`r2modmanProfile.ts`: `importProfileCode` (GET only) and `exportProfileCode` (POST; **only on an explicit
user action**, never in tests or automatically). No profile was uploaded during this work.

### 4.7 Terms, user agent, rate limits

- No public Terms of Service page was found (`/terms-of-service/` 404). Privacy policy:
  `pages.thunderstore.io/p/privacy-policy`. `robots.txt` disallows `/api/` for crawlers; we are a
  user-driven client like r2modman/Gale, not a crawler, but should behave like one that is welcome:
  - Identify ourselves: `User-Agent: KestrelsNest/<version> (+<project url>)` (needs the final name/URL).
  - Fetch the index at most every 5 minutes (`s-maxage=300`), normally once per app start or manual
    refresh, always with `If-Modified-Since`. Reuse chunks by URL (content-addressed).
  - Limit parallel downloads (2-4).
  - Never mirror or re-host packages; download each one for the user's own install, as the mod
    managers do. Each mod has its own license.
  - Profile code creation is user-initiated only (6/min server throttle).
- No documented rate limits besides the profile throttle **[source]**.

---

## 5. "Join my friend's exact mod setup"

The core product flow for Valheim.

1. **Host shares.** The app builds the list of enabled mods with exact versions from the
   server (or host client profile), plus config files.
   - **Kestrel's Nest share code** (core/share): mods with `side`, client-safe configs, optional
     address/join code/password. Our own format, no third-party upload.
   - **r2modman profile code** (optional export): interoperable with r2modman/Gale/TMM users;
     uploads to Thunderstore, so it needs an explicit click and must never include the server password
     (it cannot: only config files go in).
2. **Guest imports** a Kestrel's Nest code, an r2modman code (`importProfileCode`) or an `.r2z` file.
3. **Resolve exactly:** `resolveDependencies(index, {roots: profileToRoots(p), mode: 'exact'})`.
   - Topological install order.
   - Version conflicts are reported (two mods pinning different versions of a dependency).
   - Missing versions fall back to the nearest one, with a warning.
   - Deprecated packages are reported.
4. **Filter by side:** the guest installs `client` + `both` + `unknown`; the server gets `server` +
   `both` + `unknown`.
5. **Install into a new profile** (never the vanilla game folder):
   - `planLoaderInstall` puts the proxy in the game folder once.
   - `planModInstall` handles each mod.
   - Configs are written with `applyValues`.
6. **Check before joining:** `compareModSets(host, guest)` lists missing and mismatched versions.
   This avoids the classic "kicked with incompatible version" loop.
7. **Launch** with `clientLaunch(install, {modded: true, profileDir})`.
   - On Linux, the UI first checks for the launch option it needs.
   - Join by IP:port, or by join code with crossplay. Community reports say the client accepts
     `+connect <ip:port>` (and `+password`) as launch arguments **[unverified]**; until checked,
     the UI shows the address/code/password to paste.

---

## 6. Settings friends actually change

`SERVER_SCHEMA` in `configSchema.ts` (maps 1:1 to `ValheimServerProfile`):
- **Basics:** name, world, password, crossplay, public, port.
- **World modifiers:** keep/set, preset, combat, death penalty, resources, raids, portals, extra rules
  (no build cost, player events, passive mobs, no map).
- **Saves:** autosave interval, number of game backups; advanced: backup timing.
- **Advanced:** crossplay instance id, save folder, extra args.

The most common in practice:
- Portals "casual" (metals through portals), raids off/less, resources x1.5-x2, death penalty casual.
- `nomap` for "hardcore" groups.
- Crossplay for mixed Xbox/PC groups.

`shareableServerInfo()` gives the subset safe to share (no password, no paths).

---

## 7. Real-server test log (Windows 11, `C:\GHTest\valheim`)

All server runs used `-public 0`, a local test world, password `ghtest-pass-1` (or `abc` for the
password probe), `-savedir` under `C:\GHTest\valheim`. Processes were started and stopped by PID
from the test runner only; none left running.

| Run | Ready (`Game server connected`) | Joinable | Stop |
|---|---|---|---|
| New world, exploration (manual args) | +13 s | +29 s (location generation ~16 s; "Total seconds since ZNet start: 20.25") | Ctrl+C -> exit 4 s, save 52 ms |
| Builder args, existing world, preset hard + raids none + nomap, autosave 60 s | +12.8 s | +29.4 s | Ctrl+C -> exit 3.1 s |
| Same world rerun | +12.4 s ("Opened Steam server" came first) | same time | Ctrl+C -> exit 3.1 s, save 41 ms |
| **Modded** (BepInExPack + YamlDotNet + Cron_Job, installed by the planner from live Thunderstore) | chainloader done +4.4 s, ready +15.3 s | +15.0 s | ran 4 min, 3 autosaves (27-44 ms), Ctrl+C -> exit 3.1 s |
| Same install, `--doorstop-enabled false` | +12.8 s, `isModded: False`, no BepInEx output | | Ctrl+C -> exit 3.1 s |
| **Crossplay** | +13.0 s | join code at +15.5 s | Ctrl+C -> exit 3.1 s, PlayFab unregistered cleanly |
| Linux depot | downloaded and file layout checked; not run (no Linux machine) | | |

Live install via the Thunderstore client + planner:
- Index of 15,170 packages loaded in 2.7 s.
- Resolved `BepInExPack 5.4.2360 [both]`, `YamlDotNet 16.3.1 [unknown]`, `Cron_Job 1.14.0 [server]`.
- Downloads of 726,409 / 130,222 / 129,348 bytes took 208-231 ms each; all sizes matched the index.
- 23 loader files written, plus `BepInEx/plugins/ValheimModding-YamlDotNet/*` and
  `BepInEx/plugins/JereKuusela-Cron_Job/*`.

Not testable here: player join/leave/death lines (no client), game auto-backup naming
(never triggered), firewall prompt behaviour (any prompt was left to the user).

---

## 8. Code map (`games/valheim/shared/`)

| File | What | Tests |
|---|---|---|
| `constants.ts`, `types.ts`, `worldModifiers.ts` | ids, contract types mirror, modifier tables | |
| `serverArgs.ts` | profile validation, args, Windows/Linux launch spec with stop method | 24 |
| `logParser.ts` | line parser + `ServerStateTracker` (ready, joinable, players, saves, BepInEx, crossplay) | 15 |
| `permissionLists.ts` | lossless admin/banned/permitted lists + checks | 6 |
| `worlds.ts` | world discovery (1.0 + legacy), backups, paths, upload plan | 10 |
| `platform.ts` | Steam roots (Windows/native/Flatpak/Snap), VDF, client detection incl. Proton, save dirs, client launch, server install check | 19 |
| `bepinexCfg.ts` | byte-exact .cfg parser/writer, schema entries, merge | 12 |
| `zip.ts` | small zip reader/writer (store/deflate, CRC, limits, safe paths) | 6 |
| `thunderstore.ts` | index client with injected fetch/cache, slim index, search, deps with pins, conflicts, side inference, mod-set compare | 18 |
| `bepinexPlanner.ts` | loader and mod install plans (r2modman rules), toggle, detection | 12 |
| `r2modmanProfile.ts` | profile codes and .r2z import/export | 10 |
| `configSchema.ts` | `SERVER_SCHEMA` and profile mapping | 5 |
| **Total** | | **137** |

Run: `npx -y vitest@3 run games/valheim`. Strict `tsc --noEmit` passes (checked with a throwaway
tsconfig outside the repo).

---

## 9. Proposed GameModule contract changes

1. **`buildLaunch` returns a stop spec and console needs:**
   `{ exe, args, cwd, env, needsOwnConsole?: boolean, stop: { method: 'ctrl-c' | 'sigint' | 'stdin' | 'rcon', ... } }`.
   - Core needs a Windows Ctrl+C helper (section 2.4); Valheim has no RCON or stdin commands.
   - Core must clear the inherited Ctrl+C-ignore flag and must not use `DETACHED_PROCESS`.
2. **Two log milestones, not one `readyPattern`:** `ready` (process up, world loaded) and
   `joinable` (registered with Steam/PlayFab), plus a richer `parseLine(line) -> event` hook so
   modules can report players, join codes, saves and mod-load errors. A regex alone loses the
   join code and player count.
3. **`players()` from logs:** Valheim has no query API we can rely on. Let the module own a log-fed
   state tracker that core feeds lines into (`ServerStateTracker`).
4. **Injected I/O for pure modules:** `HttpFetch` (status, lowercase headers, body, final URL,
   maxBytes, redirect host allow-list), `ByteCache` (`get/set/prune`), `FsProbe`
   (`exists/readText`) and a `DirEntry` lister. Shared helpers in core (Steam root/VDF detection
   is generic; `platform.ts` can move to core).
5. **ModProvider profiles:** `install` should accept a target `{ kind: 'game' | 'profile', dir }`
   and return a plan of ops (copy/mkdir/chmod/rename) that core executes through its allowed-paths
   check. Add `importShare(codeOrFile)` / `exportShare()` hooks so Thunderstore games can offer
   r2modman codes next to Kestrel's Nest codes.
6. **Side needs index context:** `side(mod)` should get the package metadata (categories, deps),
   and return `{ side, reason, confidence }` so the UI can explain "unknown".
7. **Index lifecycle:** big mod indexes (Thunderstore: about 200 MB heap while loaded) should load
   lazily, ideally in a worker/utility process, with progress events.
8. **ConfigProvider for arg-only servers:** Valheim has no server config file. `files()` should allow
   `format: 'args'` backed by the profile, plus dynamic per-mod files (BepInEx `.cfg`), each with an
   optional schema derived from the file itself.
9. **SaveProvider:** add `upload(source, plan)` / world import, and a "requires server stopped" flag
   per operation.
10. **Permission lists** as a generic capability (`playerLists: admin/ban/allow`), with an ID format
    hint (`Steam_<id64>`), because several games have them.
11. **Client launch spec:** `{ via: 'steam', exe, args, launchOptionsRequired?, warnings }`. On Linux
    some setups need a one-time manual Steam launch option, which the UI must show.

---

## 10. Open questions for the user

(Answered on the profiles branch, 2026-12-03; since the rename the User-Agent is `KestrelsNest/<version> (+<projectUrl>)` from
`shared/brand.ts` with a placeholder URL; r2modman export only behind a button that says it
uploads to Thunderstore; crossplay on by default with a plain explanation; client mods always
in profile mode; Linux launch options shown, never written; snapshots every 30 min while
players are on + every stop, keep 24 + one a day for 7 days, configurable per server; the
firewall rule is offered with one admin prompt. The rest below is kept for the record.)

1. **Product name and URL for the Thunderstore User-Agent** (`KestrelsNest/<ver> (+url)`)?
2. **r2modman profile codes:** importing is clearly useful. Should the app also offer *export* (it
   uploads the profile to Thunderstore's servers), or only the app's own share codes?
3. **Crossplay default:** on (no port forwarding, works for Xbox friends, but no LAN IP join) or off?
4. **Password rule:** keep enforcing 5+ characters and "not in the name" even for private servers?
5. **Client mod installs:** profile mode (r2modman style, game folder stays vanilla except the
   proxy) is the recommendation; OK to make it the only mode for clients?
6. **Linux launch options:** OK to only *show* the required Steam launch option, rather than edit
   Steam's `localconfig.vdf`?
7. **Snapshots:** how often to snapshot a running server's worlds (suggest every 30 min + on stop),
   and how many to keep, given the game's own backups barely run on quiet servers?
8. **Firewall:** a Windows Firewall prompt may appear for `valheim_server.exe` on first start.
   Should the app explain it beforehand, or offer to add a rule (needs admin)?

---

## 11. Linux: what still needs a real Linux machine

Checked on real Linux (Ubuntu 26.04, WSL2) on branch `linux`: see docs/LINUX_TEST.txt, sections 5 and 7
(1-3, 7-11, 14 verified; crossplay needs libpulse0 + libpulse-mainloop-glib0, which the app now
reports; with both a join code came).

All Linux logic is implemented and unit-tested with fake directory trees. The server file
layout and scripts were checked against the real Linux depot. Still unverified on real Linux:

1. Running `valheim_server.x86_64` with `buildLaunch` env (vanilla and modded): ready/joinable lines,
   `-logFile`, `-savedir`.
2. **SIGINT** triggers the same save + clean exit as Ctrl+C on Windows (and timing).
3. BepInEx on the Linux server via env vars only (no script): `LD_PRELOAD` resolution with
   `LD_LIBRARY_PATH=./doorstop_libs`, cwd = server folder.
4. Required packages / glibc on Debian/Ubuntu/Fedora/Arch/SteamOS; whether `steamclient.so` must be
   copied to `~/.steam/sdk64/` when SteamCMD is not installed in the usual place.
5. Client save folders under Flatpak (`.config` vs `config`) and Snap.
6. Client launch:
   - Native: `./start_game_bepinex.sh %command%` with the profile path passed via `-applaunch`.
   - Flatpak: `flatpak run com.valvesoftware.Steam -applaunch ...`, and profile visibility in the
     sandbox.
   - Proton: `WINEDLLOVERRIDES` + `Z:\` target path.
7. `~/.steam/steam` symlink handling with real `realpath` (we de-duplicate by library path only).
8. chmod of `.sh` files after extraction (the planner emits the op; the core's plan executor
   applies it, unit-tested on a fake tree only).

Added by the app branch (all unit-tested with fake trees and a fake `os`, none run on Linux):

9. The server started **detached** (own session, `setsid`-like) with stdout/stderr to
   `<data>/games/valheim/run/<id>.out.log`, `-logFile` tailed, stop by **SIGINT** to the PID,
   kill after 90 s. Check: save line before exit, exit code, nothing left running.
10. "Keep running in background" on quit, then reopening the app: the run record is adopted
    (`readlink /proc/<pid>/exe` must equal the server path), the log re-read, state "running".
11. A **modded** server from the server's own mod set: `DOORSTOP_TARGET_ASSEMBLY` pointing into
    `<data>/games/valheim/servers/<id>/mods/BepInEx/core/BepInEx.Preloader.dll` (absolute,
    outside the server folder), `LD_PRELOAD=libdoorstop_x64.so` with
    `LD_LIBRARY_PATH=./doorstop_libs:./linux64`; BepInEx writes its log into the mod set folder.
12. Client profiles: `./start_game_bepinex.sh %command%` as the launch option with
    `--doorstop-target-assembly <profile>/BepInEx/core/BepInEx.Preloader.dll` from
    `steam -applaunch 892970`; Flatpak Steam needs the profile folder visible (the Play tab warns
    when it isn't under the Flatpak home).
13. The firewall card on Linux only lists the UDP ports (ufw / firewall-cmd examples behind
    Details) when crossplay is off; check the wording on a desktop with and without a firewall.
14. The Thunderstore index worker (`dist-electron/modIndex.js`, a worker thread shared by every Thunderstore game) under the
    AppImage and the .deb (path next to main.js inside app.asar).

---

## 12. Sources

- Server depot files: `Valheim Dedicated Server Manual.pdf`, `start_headless_server.bat`,
  `start_server.sh`, `start_server_xterm.sh`, `docker/Dockerfile`, `docker_start_server.sh`.
  Also the string table of `valheim_server_Data/Managed/assembly_valheim.dll` (log formats,
  args, list file headers).
- BepInExPack_Valheim 5.4.2360 zip: `start_server_bepinex.sh`, `start_game_bepinex.sh`,
  `doorstop_config.ini`, `BepInEx.cfg`.
- r2modman source (github.com/ebkr/r2modmanPlus): profile export/import, install rules, blocked
  extensions, max code size.
- Thunderstore source (github.com/thunderstore-io/Thunderstore): legacyprofile endpoints, throttle,
  dedup. Live API responses from thunderstore.io / ccdn.thunderstore.io (index, chunks, headers,
  downloads).
- Real runs and files under `C:\GHTest\valheim` (logs, saves, depots) from this session.

---

## 13. The app side (branch `valheim-app`)

- `games/valheim/main/`: servers (`store.ts`, `server.ts` on the core SupervisedServer; Ctrl+C
  through the core helper on Windows, SIGINT on Linux), mod sets (`mods.ts`, every file change
  through the core plan executor), the Thunderstore index in a worker thread
  (`indexWorker.ts`, `indexService.ts`; lazy, stopped after 10 idle minutes), snapshots and
  restore (`saves.ts`), share codes and r2modman (`share.ts`, `mods.ts`), configs (`configs.ts`:
  `server.json` + every `.cfg` in the set, comment-keeping), client launch (`client.ts`).
- `games/valheim/ui/`: Play, Server, Mods, Configs, Saves, Overview cards, built on `core/ui/ds`.
- Server data: `<userData>/games/valheim/servers/<id>/` (`server.json`, `save/` = `-savedir`,
  `logs/server.log`, `mods/` = the server's mod set). Profiles: `profiles/<id>/`. Snapshots:
  `snapshots/<id>/`.

### Real test (Windows 11, `C:\GHTest\valheim-app`, 2026-12-03)

`games/valheim/main/__tests__/real.windows.test.ts` (opt-in: `GH_REAL_VALHEIM=<folder>`), the
app's own code end to end, `-public 0`, only its own PIDs stopped. Passed in 78 s:

| Step | Result |
|---|---|
| SteamCMD + server 896660 into a fresh folder | fresh install 41 s; update check 7 s ("fully installed") |
| Start (crossplay) | ready +14 s, joinable +28 s, join code at +29 s |
| Stop (Ctrl+C via helper) | stopped in 4 s; `World save (5/5) done. Total time [41ms]`, "Net scene destroyed", no kill |
| Stop snapshot | 8 files, 148 KB |
| Restore after breaking `_main.1.db2` | identical hash; undo snapshot `..._before-restore` made first |
| Thunderstore index (in process) | 15,170 packages in 2 s, heap 119 MB |
| Modded server (server's own set: BepInExPack 5.4.2360 + Jotunn 2.30.3) | joinable +15 s, Jotunn in BepInEx's log, clean stop |
| Share code host -> guest (fake game folder) | 501-character code; new profile with identical versions and loader; compare empty |

The built app (throwaway `--user-data-dir`, HOME/USERPROFILE redirected) started and stopped
the same server from the window (Ready to join, join code shown on the Server tab and the
Overview, stop snapshot listed on Saves). Screenshots: `C:\GHTest\valheim-app\shots`.
The built worker (`dist-electron/modIndex.js`, then `valheimIndex.js`) was run separately: index + search in 2.2 s.

Not tested for real: the firewall rule (needs an admin prompt), launching the game client
(Steam), a player joining (no second machine), the r2modman upload (no uploads during tests).


## 14. Mod profiles on the core (branch `profiles`)

Valheim's profiles now run on the core's profile service (`games/valheim/main/profiles.ts`, the
adapter): nothing moved on disk (`profiles/<id>/kestrels-nest-mods.json` + `BepInEx/`, `valheim.json`
`activeProfile`), and the existing `mods:*` IPC calls go through the service, so the old rules
hold and the core's are added (unique names, Vanilla, "turn off all mods" with a way back).

- Server mod sets are profiles too (`server:<id>`) for update warnings and last working setups;
  each server's `steamapps/appmanifest_896660.acf` is watched. They aren't in the switcher (a
  server's set belongs to the server) and "find the broken mod" is for client profiles.
- A snapshot is the set's mods at exact versions plus `BepInEx/config` (up to 16 MB); a rollback
  reinstalls those versions from Thunderstore and puts the configs back, undoable.
- Valheim can't be rolled back on Steam (no older branches besides the public test), and the
  advice says so: roll back the mods or play without them until mod authors catch up.
- Culprits (`games/valheim/shared/crashLog.ts`): BepInEx's `LogOutput.log` in the profile: mods
  that failed to load, were skipped for a missing dependency, targeted another BepInEx, threw
  in their own namespace or show up in stack traces; ranked with the lines as evidence.
- Play tab: the profile switcher instead of the select. Mods tab: the switcher above the sets.

## Since: the core Thunderstore provider (branch `thunderstore-games`)
The generic half of the mod code moved to the core so Lethal Company and R.E.P.O. use it too;
Valheim keeps its file names as thin re-exports, and nothing it does changed:
- `shared/mods/thunderstore/`: `packages.ts` (was `games/valheim/shared/thunderstore.ts`),
  `planner.ts` (`bepinexPlanner.ts`), `profileCode.ts` (`r2modmanProfile.ts`), `bepinexCfg.ts`,
  `cfgSchema.ts` (the .cfg half of `coreSchemas.ts`), `crashLog.ts`, `zip.ts`, `launch.ts`
  (client detection and launch from `platform.ts`), `community.ts` (what differs per community:
  loader pack name and zip folder, install routes, sync libraries). Valheim's community is
  `VALHEIM_COMMUNITY` in `games/valheim/shared/constants.ts`.
- `core/main/mods/thunderstore/`: `indexHost.ts` (was `main/modIndex.ts`), `indexService.ts`,
  `indexWorker.ts`, `download.ts`, `modSets.ts` (`main/mods.ts`), `profilesAdapter.ts` (the
  generic half of `main/profiles.ts`), `cfgShare.ts` (the .cfg part of share codes).
- The index worker is `dist-electron/modIndex.js` (entry `core/main/mods/indexWorker.ts`).
- The server installs through the core SteamServerTemplate (`shared/serverTemplate.ts`).

## Public listing (branch `listing`)
New servers ask "Who can find this server?": Just friends (`-public 0`, the default) or Everyone (`-public 1`, needs a password of 5+ characters). Changed on the Server tab. Real run 2026-12-04 (`main/__tests__/real.listing.windows.test.ts`, KN_REAL_LISTING + KN_VALHEIM_SERVER): a server made through IPC with no answer ran with `-public 0` (from the running process's command line), got its crossplay join code in 42 s and stopped cleanly; the log has no line about listing. See docs/GAMES.md, "Public listing".
