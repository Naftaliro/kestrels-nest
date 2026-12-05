# 7 Days to Die in Kestrel's Nest

Research notes, design decisions and real test results for 7 Days to Die (game id `sevendays`).
Status as of 2026-12-04: dedicated server **V3.4.0 (b10)**, Steam build 26310339 (branch `public`).

Code: `games/sevendays/shared/` (pure), `games/sevendays/main/` (Electron main side),
`games/sevendays/ui/` (screens), `games/sevendays/module.ts` (descriptor).

Legend: **[verified]** = seen on the real V3.4.0 server or in its shipped files in this session
(C:\KNTest\7dtd); **[source]** = documentation or community pages listed in section 13;
**[unverified]** = community knowledge or reasoning, not checked here.

---

## 0. The short version: what a "stupid easy" app must hide

1. **Difficulty is one code since V3.0** **[verified]**. `GameDifficulty`, `DayNightLength`,
   `LootAbundance` and friends are gone from serverconfig.xml; everything is `SandboxCode`, made by
   the game's Sandbox Options screen ("Copy code"). The app offers the six named difficulties
   (codes checked on the real server) plus "paste your own code", and asks a running server what
   it actually uses (`getsandboxoptions`). A changed code applies to an **existing** world at the
   next start **[verified]**.
2. **The admin console (telnet) is how the app saves and stops** **[verified]**. With an empty
   `TelnetPassword` the server listens on **127.0.0.1 only** and lets anyone on this PC straight in.
   That is the default the app keeps. "Admin from other PCs" is an opt-in: the app makes a password
   (secret store) and the server then listens on every interface.
3. **The web dashboard leaks without a login** **[verified]**. `/api/serverstats` and `/api/player`
   answer anyone who reaches the port. It stays off unless the user turns it on, and its port is
   marked local-only (never opened or forwarded by the app).
4. **XML modlets go to players by themselves; anything else doesn't** **[source]**. The server sends
   its patched game rules to every player on join ("Receiving and loading configs..."). Pictures,
   sounds, models, prefabs and program code are never sent: every player must install those mods.
   Mods with program code (`.dll`, Harmony) **only load with EasyAntiCheat off** on the server,
   players then start the game with "Launch game without EAC", and console players/crossplay can't
   join. The app says all of that in those words.
5. **Each server gets its own data folder** **[verified]**. `UserDataFolder` moves Saves,
   GeneratedWorlds, serveradmin.xml and the user Mods folder out of the install. That way several
   servers share one 18 GB program install per Steam branch, and the program folder can be updated
   or validated without touching a world.

---

## 1. Identifiers **[verified]**

| | |
|---|---|
| Game (client) | Steam app **251570**, installdir `7 Days To Die`, Windows/macOS/Linux depots |
| Dedicated server | Steam app **294420**, anonymous login, installdir `7 Days to Die Dedicated Server`, Windows + Linux in one app |
| Server program | Windows `7DaysToDieServer.exe`; Linux `7DaysToDieServer.x86_64` (+ `startserver.sh`) |
| Required files we check | the program, `serverconfig.xml`, `7DaysToDieServer_Data/Managed/Assembly-CSharp.dll` |
| Client launch entries (app_info_print 251570) | `7dLauncher.exe -from-steam` (Windows), `7DaysToDie.sh -from-steam` (Linux), plus **"Launch game without EAC"** = `-from-steam -forceeac off` and "Show game launcher" `-show-launcher` |

## 2. Install (SteamCMD) **[verified]**

- `steamcmd +force_install_dir <dir> +login anonymous +app_update 294420 [validate] +quit` (the
  core's `installSteamServer`). Windows install: **17.9 GB on disk**. Download ~18 GB. Linux: about
  17 GB (section 11), so the template keeps "about 18 GB" on both.
- Branches (`app_info_print 294420`, 2026-12-04): `public` = V3.4.0 (build 26310339),
  `latest_experimental` (27073400), `v3.3.0`, `v3.2.0`, `v2.6`, `v1.4`, `alpha21.2`, `alpha20.7` and
  older alphas. Players need the same version as the server. The app passes a branch as
  `-beta <name>` (new core option `branchArgs`, section 12) and keeps one install per branch:
  `<root>/servers/sevendays/game` (public) or `game-<branch>`.
- SteamCMD's first run updates itself and exits with code 7 once; the next run works (seen here,
  the core already retries).
- Shipped content: `serverconfig.xml` (CRLF, tabs, comments; the last few lines have LF only),
  `startdedicated.bat`, `steam_appid.txt` (251570), `platform.cfg`, `Mods/` with the makers' own
  `0_TFP_Harmony`, `TFP_CommandExtensions`, `Xample_MarkersMod` (always loaded), and worlds in
  `Data/Worlds`: Empty, **Navezgane**, Playtesting, **Pregen06k01**, **Pregen06k02**,
  **Pregen08k01**, **Pregen08k02** (no 10k pregens in V3.4).

## 3. Launch

### 3.1 What the start scripts do **[verified]**
`startdedicated.bat` sets `SteamAppId=251570` and `SteamGameId=251570`, then
`start 7DaysToDieServer -logfile "<file>" -quit -batchmode -nographics -configfile=serverconfig.xml %* -dedicated`.
`startserver.sh` (Linux) runs `./7DaysToDieServer.x86_64 -logfile ... -quit -batchmode -nographics -dedicated -configfile=serverconfig.xml`
with the install folder on `LD_LIBRARY_PATH` **[source]**.

### 3.2 What the app runs
The program directly (so the supervisor has the server's own PID), cwd = install folder:
`-logfile <app data>/servers/<id>/logs/server.log -quit -batchmode -nographics -configfile=<data folder>/serverconfig.xml -dedicated`,
env `SteamAppId`/`SteamGameId` = 251570 (+ `LD_LIBRARY_PATH` on Linux). Unattended: no window
(`TerminalWindowEnabled=false`), detached (the app can quit; it re-attaches by PID). The previous
log is kept as `server.prev.log`.

### 3.3 Ready, joinable, stop **[verified]**
- `INF StartGame done` = world loaded (**ready**, ~27 s for Navezgane on this PC).
- `GameServer.LogOn successful, SteamID=..., public IP=...` = on Steam (**joinable**), ~1 s later.
- `INF [EOS] Server registered`, `[Discord] Global lobby: ...` follow.
- Stop: telnet `say "..."` (warning), wait `shutdownWaitS` (default 10), `saveworld` (answers
  `World saved`; the app reports **saved** only when it sees that line), then `shutdown`
  ("Shutting server down...", `SaveAndCleanupWorld`, `World.Unload`, ..., `Persistent GamePrefs saved`).
  The process exits ~5 s after `shutdown` on a small world. The core kills the tree only after
  `stopTimeoutMs` (120 s). A stop while the world still loads first waits for `StartGame done`:
  the console is up after ~3 s but answers no commands before that (seen on Linux).
- Benign noise in every log: `ERR [EOS] ... DeviceId access credentials already exist`,
  `ERR ... E_XBL_NOT_INITIALIZED`, Unity `ERROR: Shader ...`, a WRN when the LAN announcer finds
  UDP 11000 in use. The log reader ignores these.

## 4. serverconfig.xml

### 4.1 Location and format
The app keeps each server's own copy in its data folder (`-configfile=` absolute path). It is made
from the program's shipped file (comments kept) the first time and never from scratch unless the
program isn't installed yet (then rebuilt from the shipped one once it is). The program's own file
is never changed. `<property name="X" value="Y"/>` lines in `<ServerSettings>`; properties inside
`<!-- -->` are ignored (the shipped `UserDataFolder` is commented out). The codec
(`shared/serverConfigXml.ts`) changes only value attributes and adds missing properties before
`</ServerSettings>` with the file's own indent and line ending.

### 4.2 Values the app manages (put back before every start)
`ServerPort`, `TelnetEnabled=true`, `TelnetPort`, `TelnetPassword` (empty, or the app's secret with
remote admin on), `WebDashboardEnabled`, `WebDashboardPort`, `UserDataFolder` (the server's data
folder), `AdminFileName=serveradmin.xml`, `TerminalWindowEnabled=false`. The Configs form shows them
read-only (TelnetPassword masked).

### 4.3 Every V3.4.0 property **[verified]** (defaults from the shipped file)
- **Server**: ServerName (My Game Host), ServerDescription, ServerWebsiteURL, ServerLoginConfirmationText, Region (NorthAmericaEast; 10 regions), Language (English).
- **Joining**: ServerPassword, ServerVisibility (2 public / 1 friends / 0 not listed), ServerMaxPlayerCount (8), ServerAllowCrossplay (false; needs EAC, no mods, max 8), ServerReservedSlots (0) + Permission (100), ServerAdminSlots (0) + Permission (0), IgnoreEOSSanctions (false).
- **Network**: ServerPort (26900), ServerDisabledNetworkProtocols (SteamNetworking), ServerMaxWorldTransferSpeedKiBs (512).
- **Admin interfaces**: WebDashboardEnabled (false), WebDashboardPort (8080), WebDashboardUrl, EnableMapRendering (false), TelnetEnabled (true), TelnetPort (8081), TelnetPassword (""), TelnetFailedLoginLimit (10), TelnetFailedLoginsBlocktime (10), TerminalWindowEnabled (true).
- **Files**: AdminFileName (serveradmin.xml, relative to UserDataFolder/Saves), UserDataFolder (commented out).
- **Technical**: EACEnabled (true), HideCommandExecutionLog (0-3), MaxUncoveredMapChunksPerPlayer (131072), PersistentPlayerProfiles (false), MaxChunkAge (-1), SaveDataLimit (-1).
- **World**: GameWorld (Navezgane; or RWG), WorldGenSeed, WorldGenSize (6144), GameName (MyGame), GameMode (GameModeSurvival).
- **Game rules**: SandboxCode (AAAJABJACJADJARFBNC = Adventurer), BuildCreate, PlayerKillingMode (0-3, default 3), PlayerSafeZoneLevel (5), PlayerSafeZoneHours (5), BedrollDeadZoneSize (15), BedrollExpiryTime (45), AllowSpawnNearFriend (2), CameraRestrictionMode (0), PartySharedKillRange (100).
- **Performance**: MaxSpawnedZombies (64), MaxSpawnedAnimals (50), ServerMaxAllowedViewDistance (12), MaxQueuedMeshLayers (1000), DynamicMeshEnabled/LandClaimOnly/LandClaimBuffer/MaxItemCache.
- **Land claims**: LandClaimCount (5), LandClaimSize (41), LandClaimDeadZone (30), LandClaimExpiryTime (7), LandClaimDecayMode (0), LandClaimOnline/OfflineDurabilityModifier (4), LandClaimOfflineDelay (0).
- **Twitch**: TwitchServerPermission (90), TwitchBloodMoonAllowed (false).

All are in `shared/configSchema.ts` with plain-language labels in nine groups; the test checks the
list against this one. Rules between fields (`configProblems`): save name usable as a folder name,
a seed for RWG, a code of capital letters, crossplay needs EAC, no `<`/`>` in names.

### 4.4 The SandboxCode **[verified]**
Letters are base-26 digits. One version letter (`A`), then a triple per option that differs from
the game's default: two letters = option index, one letter = chosen step. Decoded with the
server's own `getsandboxoptions` (`gso`) answers:

| Preset | Code | What the server reports |
|---|---|---|
| Scavenger | AAAKABKACKADKARDBNB | your damage 200%, damage taken 50%, smell Walk |
| Adventurer (default) | AAAJABJACJADJARFBNC | 150% / 75%, smell Jog |
| Nomad | A | everything default |
| Warrior | AAAGABGACGADGARJ | 85% / 150% (posted also with `BND`, the default smell: same rules) |
| Survivalist | AAAEABEACEADEARKBNE | 65% / 200%, smell Sprint |
| Insane | AAADABDACDADDARLBNF | 50% / 250%, smell Nightmare |

Option indexes: 0 RangedDamage, 1 MeleeDamage, 2 BlockDamage, 3 TerrainDamage, 17 IncomingDamage,
39 AISmellMode. The rest the app reads from a running server (`gso`; output kept as "what differs
from the normal rules"). The legacy `GamePref.GameDifficulty` stays 1 and is ignored.

## 5. Telnet and the web dashboard **[verified]**
- Telnet without a password: bound to `127.0.0.1:8081` only (netstat). Banner:
  `*** Connected with 7DTD server.`, `*** Server version: ...`, `*** Server IP: <public ip>`, ...,
  `Press 'help' to get a list of all commands. Press 'exit' to end session.`; then every log line
  streams into the session. With a password: `Please enter password:` first **[source]**.
- Commands the app uses: `lp` (`N. id=171, Name, pos=(...), ..., level=, pltfmid=Steam_..., crossid=EOS_..., ip=, ping=` + `Total of N in the game`),
  `saveworld`, `say "..."`, `shutdown`, `version` (game version + loaded mods), `getsandboxoptions`,
  `kick <id> "reason"`, `ban add <id> 10 years "reason"`. Typed text never reaches the console raw
  (quotes and line breaks stripped, player ids checked).
- One short connection per command (the session also streams the log).
- Web dashboard (opt-in): `[Web] Started Webserver on port 8080`, listens on 0.0.0.0/::.
  `/api/serverstats` and `/api/player` return JSON without auth; `/` redirects to the login.
- Game ports: TCP 26900 and UDP 26900 + 26902 seen; the docs say the next three UDP ports, the app
  opens/forwards 26900-26903. The LAN announcer uses UDP 11000 + multicast 239.192.0.1 (the game's
  own, not configurable).

## 6. Players
`lp` every 10 s through the core's admin-API poller (joins/leaves become events). Log lines
`INF GMSG: Player 'Name' joined the game` / `left the game` **[unverified]** (no client connected
in this session) are read too.

## 7. Saves **[verified]**
Under the server's data folder:
```
Saves/<GameWorld>/<GameName>/   main.ttw (+ .bak), players.xml, Region/, decoration.7dt, power.dat,
                                ConfigsDump/, vehicles.dat, drones.dat, turrets.dat, *.nim
Saves/serveradmin.xml           admins, bans, whitelist
Saves/sdcs_profiles.sdf, RfsCache/, titlestorage/
GeneratedWorlds/<name>/         a random world the server made
```
A fresh Navezgane world is ~18 MB. Snapshots (core snapshot store, hard links for unchanged files)
hold the save the server loads, its generated world (RWG), serveradmin.xml and serverconfig.xml.
Made every 30 min while someone played, at every stop/crash, and on demand; a running server is
asked to `saveworld` first. Restore needs the server stopped and keeps an undo snapshot.

## 8. Mods
- **Layout** **[source]**: one folder per mod with `ModInfo.xml`, straight under `Mods/`. V2 layout
  `<xml><Name value=""/><DisplayName/><Version/><Description/><Author/><Website/></xml>`; the A19/A20
  `<ModInfo>` layout no longer loads. Name must be `[A-Za-z0-9_-]`. `<SkipWithAntiCheat value="true"/>`
  skips a mod while EAC is on.
- **Where** **[verified]**: the server loads `<UserDataFolder>/Mods` first, then the program's
  `Mods`. The app installs a server's mods into its data folder. Turned-off mods move to
  `<data folder>/Mods.disabled-by-kestrels-nest/` (the game loads every folder in `Mods`).
  Player's own game: `%APPDATA%\7DaysToDie\Mods` (Windows), `~/.local/share/7DaysToDie/Mods`
  (Linux) **[source]**; under Proton the prefix's `AppData/Roaming/7DaysToDie`.
- **Who needs it** (`modVerdict`): only `Config/*.xml` (and Localization) = server only (sent to
  players on join); pictures/sounds/models/bundles/prefabs/`XUi_Menu` = everyone; `.dll` = needs
  EAC off and most likely everyone ("likely", because some server-side tools don't need client
  copies, the mod page says). Shown as "Server only" / "Everyone needs it" / "Not sure".
- **EAC**: a mod with a .dll and `EACEnabled=true` is a pre-start warning plus a card on the Mods
  tab with an "Anti-cheat on" switch. Turning EAC off also turns crossplay off.
- **Install**: from a zip or a folder the user downloaded. Every ModInfo.xml marks one mod (any
  wrapper folders, case-insensitive name; mods nested in mods are ignored), each lands in a folder
  named after the mod, replacing an older copy. Through the core's plan executor (allowed roots
  only, journal, rollback, undo). The window gets a token for the picked file, never a path.
- **Sources (decision)**: manual zip/folder now.
  - Nexus Mods (nexusmods.com/7daystodie) has an API, but it needs each user's personal API key,
    and direct download links need Premium (others go through the site's "Download with manager"
    `nxm://` flow). Worth doing later as "Sign in to Nexus" with nxm:// handling; not now.
  - 7daystodiemods.com has no API (a WordPress site linking to Nexus, GitHub, Mega, Google Drive).
  - Many modlets are GitHub repos; a "from GitHub release" source could come later.
- **Share codes** list every server mod with its side (`custom` source, the ModInfo name as id) and
  an `extra` with author/website per mod and whether EAC is off. Friends see "You need these N mods
  to join" with links, and the Play tab ticks off the ones their own game already has.

## 9. Clients
- Detection: Steam library scan for app 251570 (read-only), markers `7DaysToDie.exe`/`7dLauncher.exe`
  (Windows) and `7DaysToDie.x86_64`/`7DaysToDie.sh` (Linux). The client has a native Linux depot, so
  Proton is only used if the user forces it.
- Start: `steam://run/251570`. Without EAC: Steam's launch picker "Launch game without EAC"
  (`-forceeac off`) or the 7 Days launcher's "Use EAC" box.
- Joining: Join a Game > Connect to IP (address + port), or the server list.

## 10. Network and security
- Opened/forwarded: TCP 26900 and UDP 26900-26903 (firewall rule per install's server program).
- Never opened: telnet (8081) and the web dashboard (8080); both `localOnly`.
- Secrets: the telnet password (only with remote admin) is in the core's secret store
  (`server/<id>/telnet`), copied by the main side only, scrubbed from diagnostics with the join password.
- Share codes never hold telnet/admin data; the join password only when the host ticks the box.

## 11. Linux results (WSL2 Ubuntu 26.04, branch `linux-checks`, 2026-12-05)
`games/sevendays/main/__tests__/real.linux.test.ts` (`KN_REAL_7DTD=<folder>`), the app's own
modules (IPC handlers, supervisor, systemd scopes), localhost only. Server build 26310339
(V 3.4.0 b10), 17 GB from SteamCMD's Linux depot, 225 s. Passed in full twice: once with the test
inside a user scope (an app started from a desktop menu), once outside any user unit.
- **Install**: the app's SteamCMD template on Linux; the update check after it says up to date in
  9 s. `startserver.sh` does `export LD_LIBRARY_PATH=.` and runs `./7DaysToDieServer.x86_64 -logfile
  ... -quit -batchmode -nographics -dedicated`: the app's launch is the same (program run directly,
  `LD_LIBRARY_PATH` = the server folder, `-configfile=` the server's own file), mode 755.
- **Create**: `servers:create` with "Just friends": `ServerVisibility 0`, telnet 8081 with an empty
  password, web dashboard off, `UserDataFolder` = the app's data folder, Navezgane, a SandboxCode.
  One modlet (KN_WoodStacks) installed into the data folder's `Mods`; the server lists it.
- **Start**: detached, its own session (sid = pid), in a `kestrels-nest-sevendays-...scope`
  (systemd-run hands over to the server in ~50 ms; the scope has `Before=` the app's own unit when
  the app runs in one). Ready (`StartGame done`) in 31-42 s, joinable 1 s later.
- **Ports**: TCP 26900 and UDP 26900/26902 on 0.0.0.0 (26901 unused by V3.4), telnet only on
  `127.0.0.1:8081`, nothing on 8080. `getgamepref`/`getsandboxoptions` read back the code we wrote.
- **Adopt**: a new supervisor finds the running server through its run record and
  `/proc/<pid>/exe`.
- **Stop**: telnet saveworld ("World saved") + shutdown, saved, not killed, 2 s; the scope is gone
  afterwards; snapshot (64 files, 17.8 MB) and restore of the world.
- **No user manager** (`XDG_RUNTIME_DIR` unset): the fallback starts a plain detached child in
  the app's own cgroup; start, ready, stop with a save all the same.
- **Nothing in the home folder**: the server wrote nothing under `~/.local/share` or
  `~/.config/unity3d` (everything goes to the data folder).
- **Found and fixed**: Stop pressed while the world still loads. The console is up after 3 s but
  answers no commands until `StartGame done`; the stop's `saveworld` went unanswered (or the
  console wasn't up yet in the first 3 s), and the server was closed by force after the 120 s stop
  timeout. Now the stop waits for the world (up to 100 s), then saves and shuts down: saved, not
  killed, 38 s from start. Not Linux-only (Windows behaves the same). Unit tests in main.test.ts.

Still for the user's Linux PC (CachyOS), with the game: the client (`7DaysToDie.sh`,
`~/.local/share/7DaysToDie/Mods` for client mods) and a Proton client's prefix path. Steps: install
the game in Steam, open Kestrel's Nest, Library should show it (native); install a modlet the
Mods tab says everyone needs, check it lands in `~/.local/share/7DaysToDie/Mods`; join the local
server from the game (connect to 127.0.0.1:26900).

## 12. Core changes (additive, with tests)
- `installSteamServer(..., { branchArgs })` passes a Steam beta branch through to `app_update`
  (`core/main/steam/steamServer.ts`, test in `steamServer.test.ts`).
- `ConfigFileDescriptor.gameCodec`: a config file whose reader/writer comes from the game's main side
  (`ConfigProvider.codec`) opens in the form editor even though the core has no codec for its format
  (`formEditable()` in `shared/config/formats/index.ts`, used by `ConfigsPanel`; test in
  `formats.test.ts`; the registry test accepts it).

## 13. Sources
- Real server: SteamCMD `app_info_print 294420` / `251570`, the installed V3.4.0 files
  (serverconfig.xml, startdedicated.bat, Data/Config/Localization.csv for preset descriptions),
  logs and telnet sessions (C:\KNTest\7dtd).
- https://7daystodie.wiki.gg/wiki/Server and https://7daystodie.wiki.gg/wiki/Server:_serverconfig.xml
- https://wiki.7d2d.net/guides/v3-0-serverconfig-sandboxcode.html, https://wiki.7d2d.net/mods/installation/
- https://7d2d.net/7d2dgamepedia/Hosting_Modlets (server-pushed XML, what's not sent)
- https://nodecraft.com/support/games/sevendaystodie/7-days-2-die-sandbox-code-presets-guide and
  https://shockbyte.com/help/knowledgebase/articles/how-to-use-sandbox-codes-and-difficulty-presets-on-your-7-days-to-die-server (preset codes, checked on the server)
- https://r-pufky.github.io/docs/game/seven_days_to_die/serverconfig/, https://help.freakhosting.com/games/7-days-to-die/enabling-telnet-for-remote-admin.md
- Nexus Mods public API documentation (personal API key; premium-only direct links), https://7daystodiemods.com (no API)

## 14. Real-server check (Windows, 2026-12-04)
`games/sevendays/main/__tests__/real.windows.test.ts` with `KN_REAL_7DTD=C:\KNTest\7dtd` (fresh SteamCMD and
server under that folder only; ports 26900-26903 and 127.0.0.1:8081; not listed; web dashboard off).
Passed in 67 s:

1. Update check through the core template: `{"success":true,"buildId":"26310339"}` in 2.5 s.
2. Server made like the window does (own data folder, Warrior code, ServerVisibility 0, join
   password); config shows the managed values (telnet password empty, dashboard off,
   UserDataFolder = data folder). An XML modlet installed from a folder: "server only".
3. Core supervisor start: `StartGame done` after 28 s (ready); version `V 3.4.0 (b10)`; the
   modlet loaded from the data folder's Mods (first); joinable (`LogOn successful`) 0.5 s later.
4. netstat: 8081 only on `127.0.0.1:8081` (the server's PID), nothing of it on 8080. `lp` = no
   players. `getsandboxoptions` = `AAAGABGACGADGARJ`, recognized as Warrior (85% / 150%).
   `version` lists the modlet.
5. Graceful stop: `{"success":true,"killed":false,"saved":true}` in 1.5 s (nobody online, so no
   warning wait); save at `Saves/Navezgane/KNReal`.
6. Snapshots: "stop" and "manual", 64 files, 18.1 MB each. Broke main.ttw and deleted players.xml,
   restored: both back, undo snapshot kept.
7. The restored world started again (26 s) and stopped with `saved:true, killed:false`.

Only the test's own server process was started and stopped (the core's supervisor, by its PID).
The game also opens UDP 11000 for its LAN announcer by itself.

## Public listing (branch `listing`)
New servers ask "Who can find this server?": Just friends writes `ServerVisibility` 0, Everyone 2. Before, a new server kept the shipped file's 2 (public). A server on 1 shows as Just friends and stays 1 until changed on the Server tab. See docs/GAMES.md, "Public listing".
