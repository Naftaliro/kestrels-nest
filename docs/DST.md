# Don't Starve Together in Kestrel's Nest

Research notes, design decisions and real test results for Don't Starve Together (DST).
Status as of 2026-12-04: dedicated server Steam build 27075230 (game version 765779, from
`version.txt`), checked on Windows 11 with a fresh SteamCMD under `C:\KNTest\dst`.

Code: `games/dst/shared/` (pure TypeScript), `games/dst/main/` (main side), `games/dst/ui/`
(screens), `games/dst/module.ts` (descriptor). Real test: `games/dst/main/__tests__/real.windows.test.ts`.

Legend: **[verified]** = seen on the real server in this session; **[source]** = the server's own
shipped scripts (`data/databundles/scripts.zip`) or program text; **[unverified]** = community
knowledge or reasoning, not checked here.

---

## 0. The short version: what a "stupid easy" app must hide

1. **A DST server is two programs** **[verified]**. The surface ("Master") and the caves
   ("Caves") are separate copies of the dedicated server, linked over a local UDP port. The app
   starts, watches and stops them as one server (core: process groups, section 9).
2. **An online server needs a token from Klei, and without one it hangs** **[verified]**. It logs
   `Account Failed (6): "E_INVALID_TOKEN"`, `!!!! Your Server Will Not Start !!!!`, then never
   exits by itself. The app checks for the token before a start and treats that line as a crash.
3. **A home-network server needs no token** **[verified]**: `offline_cluster = true` plus
   `lan_only_cluster = true` starts without one ("Online: false", "LanOnly: true"). `lan_only_cluster`
   alone still needs a token.
4. **The server's own Workshop download failed here** **[verified]**: `ODPF failed entirely: 16`
   (with and without `-ugc_directory`, online and offline, no token), then a 30-second time-out on
   every start. SteamCMD downloads the same item anonymously, and the server loads a mod from
   `mods/workshop-<id>/`, also when offline. So the app downloads mods itself (section 6).
5. **World settings only count for a new world** **[source]**. `worldgenoverride.lua` is read
   when a shard makes its world; afterwards the game rewrites it with what the world uses.
6. **Console commands on stdin work, also on Windows** **[verified]**. `c_shutdown(true)` saves
   and exits within about 2 seconds per shard; `-console` is deprecated ("Use the [MISC] /
   console_enabled setting instead").

## 1. Getting the server

- SteamCMD app **343050**, anonymous login, Windows and Linux depots **[verified]**. About 4.4 GB
  download, 4.63 GB on disk. A first SteamCMD run may exit with code 7 (it updated itself); the
  core's retry covers it **[verified]**.
- Programs: `bin64/dontstarve_dedicated_server_nullrenderer_x64(.exe)`; a 32-bit one in `bin/`.
  Start it from its own folder (`cwd` = `bin64`) **[verified]**. Linux: the libraries are in
  `bin64/lib64` (LD_LIBRARY_PATH) **[verified Linux]**.
- The install check (`SERVER_REQUIRED_FILES`): the exe, `data/databundles/scripts.zip`,
  `mods/dedicated_server_mods_setup.lua`.
- One install serves every cluster, so the app installs once, next to SteamCMD
  (`servers/dst`), and stops every DST server before an update.
- The server adds its own Windows Firewall allow rule for its exe (program rule, Public profile,
  TCP and UDP) the first time it runs, and logs "Authorized application ... is now enabled in the
  firewall" **[verified]**. It also warns "Could not confirm port 10999 is open in the firewall".

## 2. Folders and command line

`-persistent_storage_root <root> -conf_dir DoNotStarveTogether -cluster <name> -shard Master|Caves`
puts the cluster at `<root>/DoNotStarveTogether/<name>/` **[verified]**. Other flags found in the
program **[source]** and the ones that matter:

| Flag | Use |
|---|---|
| `-monitor_parent_process <pid>` | The shard exits when that process dies **[verified]**. The app passes its own PID, so no shard outlives the app. |
| `-bind_ip <ip>` | Listen on one address only (the app's "this PC only" test mode). |
| `-port`, `-players`, `-tick`, `-steam_master_server_port`, `-steam_authentication_port` | Override server.ini/cluster.ini; the app writes the files instead. |
| `-token <t>` | The token on the command line; the app never uses it (it would show in process lists). |
| `-only_update_server_mods`, `-skip_update_server_mods`, `-ugc_directory <dir>` | Mod download control. `-only_update_server_mods` exits after a good download; after a failed one it went on to load the world. |
| `-backup_logs`, `-backup_log_count`, `-backup_log_period`, `-disabledatacollection`, `-offline` | Not used. |

There is **no `-ulimit` flag** (sometimes mentioned in guides) **[source]**.

Layout of a cluster:

```
cluster.ini                 the whole server
cluster_token.txt           Klei's token (the app writes it only while the server runs)
adminlist.txt, blocklist.txt, whitelist.txt
Master/server.ini           surface ports, is_master = true
Master/worldgenoverride.lua world settings for a new world
Master/modoverrides.lua     which mods are on, and their options
Master/save/                the world (save/session/<id>/..., shardindex, ...)
Master/server_log.txt, server_chat_log.txt, backup/   the game's own logs
Caves/...                   the same for the caves (name = Caves, is_master = false)
```

The app's own files: `<userData>/games/dst/servers/<id>/server.json` (what the app needs),
`.../servers/<id>/game/` (the `-persistent_storage_root`; the cluster folder is the server id),
`.../servers/<id>/logs/<shard>.log`, `<userData>/games/dst/snapshots/<id>/`.

## 3. cluster.ini and server.ini

All keys as the app writes them for a new server (`shared/cluster.ts newClusterIni`):
`[GAMEPLAY] game_mode, max_players (1-64), pvp, pause_when_empty, vote_enabled`;
`[NETWORK] cluster_name, cluster_description, cluster_password, cluster_language,
offline_cluster, lan_only_cluster, tick_rate (15), whitelist_slots, autosaver_enabled`;
`[MISC] console_enabled = true, max_snapshots`; `[SHARD] shard_enabled, bind_ip, master_ip,
master_port, cluster_key`; `[STEAM] steam_group_id, steam_group_only, steam_group_admins` (form
only). Per shard: `[NETWORK] server_port`, `[SHARD] is_master, name`, `[STEAM]
master_server_port, authentication_port`, `[ACCOUNT] encode_user_path`.

- `game_mode` endless/wilderness is old: the game turns it into survival plus the playstyle's
  overrides **[source]**. The form says to use the world style instead.
- The app puts back what it manages before every start (online/home, console, caves on,
  shard link, ports) and keeps everything else a person changed. Those fields are read-only in
  the Configs form; the cluster key is a masked secret field (kept with the app's secrets).

## 4. Ports

| What | Default (first server) | Notes |
|---|---|---|
| Surface game port (UDP) | 10999 | `server_port`. Home-network servers must use 10998-11018 (Klei's LAN range). |
| Caves game port (UDP) | 11000 | |
| Shard link (UDP, 127.0.0.1) | 10888 | `master_port`. Never forwarded. |
| Steam, surface / caves (UDP) | 27018 / 27019 | `master_server_port`. Logged as `SteamGameServer_Init(10999, 27018)`. |
| Steam auth, surface / caves | 8768 / 8769 | `authentication_port`. **Not bound** on build 27075230 (netstat on both shards showed only the five ports above plus ephemeral ones) **[verified]**. |

The k-th server takes master 10999+2k, caves 11000+2k, shard 10888+k, Steam 27018+2k/27019+2k,
auth 8768+2k/8769+2k. 27015/27016 and 8766/8767 are avoided (other apps on this PC use them).

## 5. Running, ready, players, stopping

Lines seen on the real server (fixtures in `games/dst/shared/fixtures/`, hardware details removed):

- Surface ready: `Telling Client our new session identifier: <id>` (and `Sim paused` when empty).
  Caves ready: `[Shard] secondary shard LUA is now ready!`. The surface logs `[Shard] Secondary
  Caves(<id>) ready!`. A new world with caves took 22-25 s here; a reload about 15 s.
- `Begin Session: <id>`, `Loading world: session/<id>/<n>`, `Serializing world: session/<id>/<n>` (a save).
- Players: `Client authenticated: (KU_...) <name>`, `[Join Announcement] <name>`, `[Leave Announcement] <name>`.
- Token problems: `[200] Account Failed (6): "E_INVALID_TOKEN"` (also for no token), `E_EXPIRED_TOKEN`
  (Klei: often an extra character at the end), `No auth token could be found.`, the account page link.
- Console (scripts/consolecommands.lua) **[source]**: `c_shutdown(save)` saves each shard
  (`ShardGameIndex:SaveCurrent`) then quits; `c_save()`; `c_rollback(count)` (surface);
  `c_announce(msg)`; `c_regenerateworld()`; `c_listallplayers()` prints `[n] (KU_..) name <prefab>`.
  Typed lines are echoed as `RemoteCommandInput: "..."` **[verified]**.
- Stop: `c_shutdown(true)` on both shards at once **[verified]**: each serializes and exits 0 in
  about 2 s. The app gives them 90 s before closing them by force.
- When one shard stops by itself, the core saves and stops the other, and the server shows as
  "stopped unexpectedly" with that shard's reason.

## 6. Workshop mods

- `mods/dedicated_server_mods_setup.lua` (one per install) lists `ServerModSetup("<id>")` and
  `ServerModCollectionSetup("<id>")`; Klei ships it with comments only. Each shard's
  `modoverrides.lua` returns `{ ["workshop-<id>"] = { enabled = true, configuration_options = {...} } }`.
- `modinfo.lua` fields used: `name, description, author, version, dst_compatible,
  all_clients_require_mod, client_only_mod, configuration_options` (each `{ name, label, hover,
  options = { { description, data, hover } }, default }`; an entry with an empty name or a single
  empty choice is a heading).
- **The app never runs a mod's Lua.** `shared/luaData.ts` reads Lua as data: literals, tables,
  locals, string joins and arithmetic it can know; calls, functions and the game's globals become
  "unknown" with a reason; `if/for/while` blocks are skipped (a value set before stays). Size,
  token and depth limits. Options built in code are shown as "made in code" and not guessed.
- The keyless Steam Web API gives titles and sides: `POST ISteamRemoteStorage/GetPublishedFileDetails/v1/`
  with `itemcount=N&publishedfileids[i]=id` **[verified]**. Tags carry the side:
  `all_clients_require_mod`, `server_only_mod`, `client_only_mod`. A collection has
  `creator_app_id` 766 and a `steamworkshop/collection/...` filename; `GetCollectionDetails/v1/`
  (`collectioncount`, keyless) lists its children **[verified]**.
- **Downloads** **[verified]**: the server's own download (`-only_update_server_mods`, or at
  start) logged `Staging library folder not found`, `ODPF failed entirely: 16`, `DownloadServerMods
  timed out with no response from Workshop...` on this PC with no token (online and offline,
  with and without `-ugc_directory`). Klei's forums have the same reports without a fix.
  `steamcmd +login anonymous +workshop_download_item 322330 356930882` worked; an old-style mod
  arrives as one `<n>_legacy.bin` zip (modinfo.lua, modmain.lua, ...), a newer one as its files.
  Unpacked into `mods/workshop-356930882/`, the server loaded it (`Loading mod: workshop-356930882
  (Infinite Tent (and Siesta) Uses ) Version:1.8`), offline too.
- So the app downloads the mods that are on with SteamCMD before every start (only missing ones,
  or ones the Workshop says changed) and puts them in `mods/workshop-<id>/` with a small marker
  file. It still lists the mods of online servers that have a token in
  `dedicated_server_mods_setup.lua`, so the game can update them itself as well (keeping lines a
  person added). Mod files are never shared or put in snapshots.
- Players' own mods (client-only) can't run on a server: the app keeps them as "for friends", and
  the share code lists them with Workshop links. Mods marked "all clients" download for friends by
  themselves when they join.

## 7. World settings

From `scripts/map/levels/forest.lua`, `caves.lua` and `map/customize.lua` **[source]**:

- Forest presets: SURVIVAL_TOGETHER, RELAXED, ENDLESS, WILDERNESS, LIGHTS_OUT (alias
  COMPLETE_DARKNESS), TERRARIA, SURVIVAL_TOGETHER_CLASSIC, SURVIVAL_DEFAULT_PLUS. Caves: DST_CAVE,
  DST_CAVE_PLUS, TERRARIA_CAVE. The app offers the five playstyles (Survival, Relaxed, Endless,
  Wilderness, Lights Out); the caves use DST_CAVE plus the playstyle's rules.
- Plain settings with the game's values: world size, first season, day and night, season
  lengths, seasonal events, hounds, wildfires, coming back at the portal, max-health penalty,
  world reset, hunger, freezing/overheating, damage taken, extra starting items, what leaving drops.
- `worldgenoverride.lua` is used only when the shard's world doesn't exist yet
  (`ShardIndex`); the game rewrites the file with the world's real overrides at saves when it
  exists. The app writes it while there's no world, shows the world's real settings after, and
  offers "Make a new world" (a snapshot first, then the shards' `save/` folders go).

## 8. The game on this PC (client)

- Steam app **322330**; `bin64/dontstarve_steam_x64(.exe)`. Native on Windows and Linux; no
  Proton needed. Save data: Windows `Documents/Klei/DoNotStarveTogether`, Linux
  `~/.klei/DoNotStarveTogether` **[source]**. The app only reads Steam's library list to see
  whether the game is installed; it never touches the player's own saves.
- Joining: Browse Games (LAN filter for home-network servers), or the console:
  `c_connect("ip", port, "password")`. `steam://run/322330` starts the game.

## 9. What the core got (generic, additive)

- `SupervisedServer.processes(profile, ctx)` returns `ServerProcessSpec[]` (`id`, `label`, `launch`,
  `readyPattern`, `logFiles`): a server made of several programs. The supervisor's process
  groups (`startGroup`) start them in order, prefix their lines with `[label]`, are "running"
  only when every part is ready, stop all parts in parallel (each with its own stop method), and
  when one part stops by itself the rest are saved and stopped and the server shows as crashed.
  Parts are never detached or adopted.
- `parseLine(line, profile, part)` and `ServerController.command(profileId, line, part)` name the part.
- `ServerHandle.part`. Tests: `core/main/process/processGroup.test.ts` (real node processes).

## 10. Real test results (Windows 11, 2026-12-04)

`GH_REAL_DST=C:\KNTest\dst npx vitest run games/dst/main/__tests__/real.windows.test.ts`
(fresh SteamCMD, test data only under `C:\KNTest\dst`, "this PC only" so everything binds to
127.0.0.1). Passed twice in a row; the second run's log (`C:\KNTest\dst\real-test.log`):

| Step | Result |
|---|---|
| 1. Install/update through `SteamServerTemplate` | build 27075230, up to date in 2.7 s (first install about 4.4 GB) |
| 2. New server, caves, Relaxed, home network | ports 10999/11000, shard 10888, Steam 27018/27019 |
| 3. Add a mod by Workshop link (356930882) | title and side from the keyless Web API: "Infinite Tent Uses", server only |
| 4. Start | SteamCMD downloaded the mod (3 s); both worlds made and linked, running after 39 s (62 s the first time); "Loading mod: workshop-356930882" in both shard logs; "LanOnly: true" |
| 5. Ports in use (netstat for the two PIDs) | 10888, 10999, 11000, 27018, 27019 plus ephemeral ones only; nothing on 8768/8769 |
| 6. `c_save()` typed into the surface | a new "saved" event |
| 7. Save and stop | `c_shutdown(true)` on both, both serialized, exit 0 in 1.9 s, nothing killed |
| 8. Snapshots | one at the stop and a manual one (35 files each, no `cluster_token.txt`); surface `save/` deleted, restore put it back |
| 9. Start again | the same world (`Loading world: session/<same id>/`), running in 22 s; stopped cleanly |
| 10. Internet without a token | refused before the start, with Klei's steps |
| 11. Internet with a wrong token | "Klei didn't accept the server token", crashed in 6.9 s, token file gone, no process left |

Window checks (`npm run dev` with `ELECTRON_ENABLE_LOGGING=1`, throwaway profile under
`C:\KNTest\dst\ui-run`): the setup guide to DST, the create dialog, every tab before, during and
after a start from the window (with the mod), a snapshot while running, the share dialog, the
internet choice with its token card. No renderer errors or warnings, no errors in the logs.
Screenshots: `C:\KNTest\dst\shots\dev` (25). Packaged app (`release\win-unpacked`, own profile
under `C:\KNTest\dst\pkg-run`) opens on the DST page with the server listed:
`C:\KNTest\dst\shots\packaged\01-dst-packaged.png`.

## 11. Linux results (WSL2 Ubuntu 26.04, branch `linux-checks`, 2026-12-05)

`games/dst/main/__tests__/real.linux.test.ts` (`GH_REAL_DST=<folder>`), the app's own modules,
localhost only. Passed in full (75 s), once outside any user unit and once with the test inside a
user scope.
- **Install**: the app's SteamCMD template, 4.4 GB, build 27075230. `ldd` of
  `bin64/dontstarve_dedicated_server_nullrenderer_x64` with `LD_LIBRARY_PATH=bin64/lib64`: nothing
  missing. From `lib64`: SDL2, fmodex/fmodevent, libsteam_api, steamclient; from the system:
  `libcurl-gnutls.so.4` (Ubuntu has it by default; on Arch/CachyOS it is in `libcurl-gnutls`).
- **Create**: `servers:create` with caves, "home network" (offline + LAN only, no token needed),
  `-bind_ip 127.0.0.1`, password; master launch as in section 2 with `-monitor_parent_process`
  = the app's pid.
- **Workshop mod** 356930882 (Infinite Tent Uses) downloaded anonymously by SteamCMD before the
  start (a `_legacy.bin` zip), unpacked into `mods/workshop-356930882`; both shards load it.
- **Start**: both shards as children of the app with piped stdin (never detached), each in its own
  `kestrels-nest-dst-...scope`; ready and linked in 22-34 s. Bound: UDP 10999 and 11000 (game),
  10888 (master <-> caves) on 127.0.0.1; 27018/27019 (Steam) on 0.0.0.0 plus random high ports.
- **Console**: `c_save()` through stdin, saved; graceful stop (`c_shutdown(true)` to both shards)
  saved, not killed, 2.5 s; scopes inactive afterwards; snapshot and restore of the cluster.
- **No user manager**: plain children in the app's cgroup; ready, stop with a save.
- **Token file**: with "internet" access the cluster token file is 0600; a wrong token ends in
  "Klei didn't accept the server token" and a crash state within 6 s, no process left.
- **Found and fixed**: the token file was written with the default mode and chmod-ed to 0600
  afterwards (readable by others for a moment); it is now created 0600 (`writeFileAtomic` takes a
  mode). SteamCMD's colour codes reached the Server tab's notes ("Downloading item ...ESC[0m"), and
  its harmless locale warning showed as a note; both cleaned up (core `cleanSteamLine`, DST
  `steamcmdNote`). Unit tests for each.

Still for the user's Linux PC (CachyOS): the client (`~/.klei/DoNotStarveTogether`, native game
detection), joining from the game, and the keyring for secrets. Steps: install the game in Steam,
open Kestrel's Nest (Library shows it native, no Proton); start a "home network" server and find
it under Browse Games with the LAN filter; check that `pacman -Q libcurl-gnutls` is installed
(the server needs it; the app now checks it before a start, see below).

### Missing libcurl-gnutls: checked before the start (branch `small-fixes`)
Without `libcurl-gnutls.so.4` the server exits at once ("error while loading shared libraries").
The server needs the `CURL_GNUTLS_3` symbol version (`readelf -V` on the real binary), so the
plain `libcurl.so.4` of an OpenSSL build (Fedora's) can't stand in for it. On Linux the
pre-start checks run `ldd` on `bin64/dontstarve_dedicated_server_nullrenderer_x64` with
`LD_LIBRARY_PATH=bin64/lib64` (`main/linuxLibs.ts`) and, when something is "not found", block the
start with "A library the server needs is missing" and the command for the distro
(`shared/linuxLibs.ts`, `/etc/os-release` through the core's `distroFamily`), shown with a Copy
button (`PreStartProblem.command`, new, optional):
- Debian/Ubuntu: `sudo apt install libcurl3-gnutls` (on Ubuntu 24.04+ apt picks
  `libcurl3t64-gnutls` for that name: checked with `apt-get install -s` on 26.04).
- Arch, CachyOS and other Arch-based: `sudo pacman -S libcurl-gnutls`.
- Fedora: no official package; the message says so and points to community builds (COPR) without
  a command, since we haven't checked one.
- Others: the file name and the usual package names.
Other missing libraries get a plain list. When `ldd` can't run, nothing is reported.
Tests: `main/__tests__/linuxLibs.test.ts` (fake ldd output shaped like the real one, each distro).
Dev seam (only with `VITE_DEV_SERVER_URL`, i.e. `npm run dev`): `KN_DST_FAKE_LDD=<file>` and
`KN_DST_FAKE_OS_RELEASE=<file>` run the check on Windows. Screenshots (CachyOS, Windows dev run,
no renderer errors): `C:\KNTest\smallfixes\shots\01-dst-libs-card.png`, `02-dst-start-refused.png`.
Not yet seen on a real Linux PC without the library.

## 12. Decisions for the user

1. **Mods are downloaded by the app with SteamCMD**, not by the server, because the server's own
   download failed here (section 6). With a real token the server's own download may work; the
   app also lists the mods for those servers, so either way they're there.
2. **Who can join** is two plain choices. "Friends over the internet" needs a Klei token (the app
   walks you through getting it); "Only my home network" needs none. There is no "online without
   a token" option because the server can't do it.
3. **The token is kept with the app's secrets** and written to `cluster_token.txt` only while the
   server runs. It is never in snapshots, share codes or diagnostics.
4. **One server install for all DST servers**, next to SteamCMD.
5. The real test could not check an online server with a real token (none available here); it
   checks that a wrong token is caught and the hung server is closed.

## Public listing (branch `listing`)
No question: the game lists every online server in its browser (Klei: "An online server will appear in the server browser as long as it is not configured to be LAN only"). The create dialog and the Server tab say so and suggest a join password. See docs/GAMES.md, "Public listing".
