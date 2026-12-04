# Terraria: vanilla and tModLoader servers

Research checked on 2026-12-03 against the official downloads, tModLoader's GitHub releases and
source, and real runs of both servers on Windows 11 (under C:\GHTest\terraria). Sections marked
**(seen)** were seen on this PC. **(source)** means it comes from the program's own files or code.
**(docs)** means official pages or the wiki. **(Linux: to check)** has not been run on Linux.

## 1. Two separate games

| | Vanilla Terraria | tModLoader |
|---|---|---|
| Steam app | 105600 (Terraria) | 1281930 (tModLoader, free, needs Terraria owned) |
| Terraria version | 1.4.5 / 1.4.6 (1.4.6.2 on 2026-12-03) | still 1.4.4.9 |
| Server program | `TerrariaServer.exe` (Windows, .NET Framework 4 + XNA 4.0), `TerrariaServer.bin.x86_64` (Linux, Mono bundled) | `tModLoader.dll -server` on .NET 8 |
| Where the server comes from | terraria.org zip (no login) | GitHub release zip (no login) |
| Worlds | `.wld` version 329 (1.4.6.2) | `.wld` version 279 + `.twld` (modded data) |
| Save folder (Windows) | Documents\My Games\Terraria\Worlds | Documents\My Games\Terraria\tModLoader\Worlds |
| Save folder (Linux) | ~/.local/share/Terraria/Worlds (XDG_DATA_HOME) | ~/.local/share/Terraria/tModLoader/Worlds |

The two are separate Steam apps with separate save folders. A player needs the client that
matches the server. tModLoader can't load worlds made by 1.4.5 or newer (version > 279), so the
app refuses them for modded servers (pre-start check and world picker). A vanilla server reads
1.4.4 worlds and ignores a `.twld` file.

Both games are native on Windows and Linux, so Proton isn't needed. Steam Cloud worlds live in
Steam's userdata/<account>/105600/remote and are copied down by the game. The app doesn't read
them.

## 2. Vanilla dedicated server

- **Download (seen).**
  - The list is at `https://terraria.org/api/get/dedicated-servers-names` (JSON, e.g. `["terraria-server-1462.zip", ...]`).
  - The file is `https://terraria.org/api/download/pc-dedicated-server/terraria-server-1462.zip`: 57,392,259 bytes, no published checksum.
  - The zip holds `1462/Windows`, `1462/Linux` and `1462/Mac`.
  - The Steam "Terraria Dedicated Server" tool (app 105610) needs a login that owns Terraria, so the app doesn't use it.
- **Windows (seen).** `TerrariaServer.exe` needs Microsoft XNA Framework 4.0. Without it, it
  fails with `Could not load file or assembly 'Microsoft.Xna.Framework'`. Steam installs XNA
  with the game. This PC didn't have it.
- **Our fix, the "portable server" (seen).** The Linux folder's `TerrariaServer.exe` (the FNA build), `FNA.dll`, `FNA.dll.config`, `OpenNAT.dll` and `System.Windows.Forms.dll.config` run on Windows .NET Framework 4 when started with `-nogns`.
  - Without `-nogns`: `DllNotFoundException: GNS_Wrapper`.
  - With the Windows GNS dll copied in: `BadImageFormatException`.
  - `-nogns` turns off the 1.4.6 Steam-networking transport. Joining by IP works as before; Steam/crossplay joining doesn't.
  - The app installs these files into `server/portable/` on Windows and offers them as a pre-start fix and a CompatFix ('portable-server', experimental).
- **Linux.** Start `TerrariaServer.bin.x86_64` (the script `TerrariaServer` only sets `MONO_IOMAP=all` and execs it). **(Linux: to check)**
- **Command line (source: strings in the exe).** `-config -port -players/-maxplayers -pass/-password -motd -world -worldname -autocreate -seed -banlist -secure -noupnp -ip -forcepriority -lang/-language -logfile -savedirectory -worldrollbackstokeep -steam -lobby -friendsoffriends -cloudworld -nogns -announcementboxrange -disableannouncementbox -autoshutdown`.
- **serverconfig.txt keys (source).**
  - world, port, maxplayers, password, motd, worldpath, worldname, autocreate, seed, difficulty (0 classic … 3 journey), banlist, secure, upnp, gns, npcstream, priority, lang/language, worldrollbackstokeep, slowliquids;
  - the 15 `journeypermission_*` keys (0 locked to host, 1 per player, 2 everyone);
  - the secret-seed switches `seed_celebration`, `seed_theconstant`, `seed_notthebees`, `seed_notraps`, `seed_fortheworthy`, `seed_remix`, `seed_drunk`, `seed_zenith`.
  - There is no "evil" key.
- **Unattended world creation (seen).**
  - The interactive menu (`Choose World:`, size, difficulty, `Choose world evil:` 1 random / 2 corrupt / 3 crimson, name, seed) crashes on Windows when the console is piped (`Console.Clear` IOException).
  - So the app always answers on the command line: `-world <file> -autocreate <1|2|3> -worldname <name> -seed <seed>`.
  - A **seed code** `size.difficulty.evil.number` sets size (1-3), difficulty (1 classic … 4 journey) and evil (1 corruption, 2 crimson) together. The code's size wins over `-autocreate`.
  - Examples: `1.2.2.555` gave a small Expert Crimson world, and `2.1.1.555` gave a medium Classic Corruption one.
  - `1.2.3.555` isn't a code and became a text seed. The world file keeps only the number ("555").
  - A word seed picks its own evil. The app then writes the difficulty to serverconfig.txt.
- **Console (seen).** help, playing, clear, exit, exit-nosave, save, kick, ban, password, version,
  time, port, maxplayers, say, motd, dawn/noon/dusk/midnight, settle, seed.
  - `exit` saves (`Saving before exit...`) and quits with code 0.
  - `save` prints `Backing up world file`, and the game keeps `.wld.bak` and `.bak2`.
- **Output lines (seen and source).**
  - Startup: `Terraria Server v1.4.6.2`, then `Creating world - Seed: …, Width, Height, Evil, Difficulty`, then `Listening on port N`, then `Type 'help'…`, then `Server started` (ready).
  - Players: `X has joined.`, `X has left.`, `IP:port is connecting...`, `X was booted: …`.
  - The `playing` command answers `No players connected.` / `N players connected.`
  - Chat looks like `<Name> text`.
  - The `: ` prompt is glued to the front of answers.
- **Changelog notes (docs).** 1.4.5.0: "Servers save the world when the last player leaves". 1.4.6: crossplay networking (GNS).

## 3. tModLoader server

- **Install.** Anonymous SteamCMD `app_update 1281930` reports
  "Success! App '1281930' fully installed." but writes no files (seen). The app uses the stable
  GitHub release instead, from `https://api.github.com/repos/tModLoader/tModLoader/releases`.
  - The newest stable release was v2026.10.3.1, with `tModLoader.zip` 61,168,136 bytes and sha256 `dea9c28d…0fd7d4` (GitHub's `digest`).
  - Releases are named `1.4.4-refs/heads/stable Version Update: v…`. Previews are marked prerelease.
  - The app checks the sha256 and can pin a release (`pinnedVersion`).
- **The release zip (source).**
  - `start-tModLoaderServer.bat/.sh`: they ask "use steam? y/n" and need a terminal.
  - `LaunchUtils/ScriptCaller.sh`: exec dotnet with `DOTNET_ROLL_FORWARD=Disable`.
  - `LaunchUtils/InstallDotNet.sh`.
  - `DedicatedServerUtils/manage-tModLoaderServer.sh`: GitHub install, anonymous `workshop_download_item`, starts with `-server -config … -steamworkshopfolder <dir>/steamapps/workshop -tmlsavedirectory <dir>`.
  - `serverconfig.txt`: adds `modpath` and `modpack`.
  - The app doesn't run any of these scripts.
- **.NET.** `tModLoader.runtimeconfig.json` asks for Microsoft.NETCore.App **8.0.0** exactly, and
  roll-forward is off. The app downloads that runtime from Microsoft's own list
  (`builds.dotnet.microsoft.com/dotnet/release-metadata/8.0/releases.json`) and checks its sha512.
  The archives are `dotnet-runtime-8.0.0-win-x64.zip` and `-linux-x64.tar.gz` (the Linux one is unpacked with the system `tar`). The runtime goes into `server/dotnet/`, as tModLoader's own script would do.
- **Start (seen).** `server/dotnet/dotnet(.exe) tModLoader.dll -server -config … -tmlsavedirectory <data> -world <file> [-autocreate …] -port … -players … -noupnp -nosteam -steamworkshopfolder <workshop>`, with cwd set to the program folder. Seed codes work as in vanilla.
  - The log is `<program>/tModLoader-Logs/server.log`, with lines like `[hh:mm:ss.fff] [Thread/LEVEL] [source]: text`.
  - stdout prints the same text without that prefix.
- **Console encoding (seen, important).** On Windows, tModLoader sets `Console.InputEncoding`
  to UTF-16. A UTF-8 line written to its stdin is **never** processed. UTF-16LE + CRLF works
  (help, playing, save → `Saving modded world data`, exit → `Saving before exit...`, code 0).
  - On EOF it logs `Console input not connected, ignoring...`.
  - The core now writes UTF-16 for such servers (`LaunchSpec.stdinEncoding`).
  - **(Linux: to check)** whether Linux does the same. The app defaults to UTF-16 for tModLoader everywhere, and `StoredServer.stdinEncoding` can override it.
- **Worlds.** `<data>/Worlds/X.wld` plus `X.twld`. **Mods:** `<data>/Mods/enabled.json` (a JSON
  list of internal names), local `.tmod` files, and `install.txt` (Workshop ids, one per line).
  ModConfigs are in `<data>/ModConfigs/<Mod>_<Config>.json`.
- **Workshop (seen).**
  - Anonymous `+workshop_download_item 1281930 <id>` works.
  - Files land in `steamapps/workshop/content/1281930/<id>/<YYYY.M>/<Mod>.tmod`, plus `workshop.json` (tags include `Both`/`Client`/`Server`). There is one folder per tModLoader version the author built for.
  - tModLoader loads the newest folder that isn't newer than itself. Old items have the .tmod at the top.
  - The `.tmod` header is `TMOD`, the tModLoader version (.NET string), a 20-byte hash, a 256-byte signature, a uint32, then the name and version strings. This was checked on Auto Trash 0.8.1.1 (2565540604) and Census 0.5.2.8 (2687866031).
- **Client and server must match.** A tModLoader client joining a server is told its mod list
  and gets what's missing (from the server or the Workshop) before it can play. The tModLoader
  versions must agree (the "network compatibility version" in the log, e.g. 2026.10.3).
  Mod packs (Workshop → Mod Packs) export an `install.txt` plus `enabled.json`. The app's share
  code carries the exact list instead.

## 4. What the app does

- **Create.** "Vanilla" or "Modded (tModLoader)", picked once. Then a name, the world (a new one, or one from the player's own Terraria/tModLoader folders or another server), the join password and max players.
  - Every server has its own folder: `servers/terraria/<id>/{server, data, workshop, serverconfig.txt, banlist.txt}`.
  - It is next to SteamCMD's folder by default.
- **Install and update.**
  - Vanilla: terraria.org.
  - tModLoader: GitHub (sha256) plus .NET 8.0.0 from Microsoft (sha512).
  - Everything is unpacked to `server.new` and swapped in, so a failed update keeps the old program.
- **Start.**
  - The process is supervised with its console piped, and it is never detached (the console is the only control).
  - The world, port, players, banlist, `-noupnp` (unless UPnP is on in Configs) and `-language en-US` (so the lines the app reads stay English) are all passed on the command line. Those keys are stripped from serverconfig.txt.
  - The first start makes the planned world. After that it is loaded.
- **Ready / players / saves.**
  - `Server started` means ready.
  - Join and leave lines become player events. Chat lines are excluded.
  - `Backing up world file` / `Saving modded world data` / `Saving before exit...` become `saved` events.
  - Any interactive question is treated as a fatal problem.
- **Stop.** `exit` (saves first). The core kills the process only after 120 s.
- **Console actions.** Message to everyone (`say`), kick, ban, save now. Only a fixed list of commands is accepted.
- **Pre-start checks.** Not installed; no world; a world too new for tModLoader; a port clash; XNA missing (Windows vanilla), whose one-click fix is the portable build (undoable).
- **Configs.** serverconfig.txt in the form editor: password, motd, secure, UPnP, Journey powers, npcstream, priority, and the vanilla-only rollbacks, slow liquids and secret seeds.
- **Saves.**
  - Snapshots of the world (`.wld`, `.twld`, `.bak`, `.bak2`) plus serverconfig.txt and banlist.txt. They are made when the server stops, every N minutes while people play, and by hand.
  - A running server is asked to `save` first.
  - Restoring keeps an undo point.
  - Worlds can be brought in from the player's folders.
- **Mods (modded servers).**
  - Paste Workshop links or ids and SteamCMD downloads them anonymously into `workshop/`. They are added to install.txt and turned on in enabled.json.
  - The tab can turn mods on and off, remove them and update all.
  - "Match my tModLoader" writes the player's own enabled.json to the server's list, after backing it up, with a "Put my list back" button.
- **Share code.**
  - The address, an optional password and the motd.
  - Vanilla or modded and the versions.
  - The exact mod list (Workshop ids, versions and internal names).
  - Using a code adds the server to the Play tab and, for a modded server, turns on the same list in the player's tModLoader (backed up first).
- **Firewall.** The core's per-game rule opens TCP as well as UDP (`firewallEntries` with
  `tcpPorts`, branch `fixes`). Terraria lists each installed server's program with its TCP port
  (7777 by default; servers sharing a program share one entry, `games/terraria/main/firewall.ts`),
  and the Server tab offers "Allow through the firewall" (one admin prompt) on Windows.

## 5. Real-test evidence (Windows 11, 2026-12-03)

`set GH_REAL_TERRARIA=C:\GHTest\terraria && npx vitest run games/terraria/main/__tests__/real.windows.test.ts`

The test passes in about 50 s. It uses the app's own code throughout. The servers listen on 127.0.0.1 only (`-ip`), on ports 17777 and 17778. The log is at C:\GHTest\terraria
eal-test.log.

- **Vanilla install.** 1.4.6.2 from terraria.org, including the portable build, in 1.1 s.
- **XNA check.** XNA isn't on this PC, so the start was refused. The one-click fix switched to the portable build.
- **First start.** The world was made unattended and the server was ready in 12.2 s.
  - `say` and `playing` reached the server: `<Server> hello from the app` and `No players connected.` show in the app's log.
  - A snapshot taken while it ran made the server save first.
  - `exit` saved and stopped it in 0.1 s, without a kill.
  - The world is small, Expert, named "GH Vanilla", version 329. The game stored only the number part of the seed ("555").
- **Second start.** It loaded the world and was ready in 2.6 s, then stopped. Restoring the stop snapshot brought back the exact bytes (sha256 matched) and kept an undo point.
- **tModLoader install.** v2026.10.3.1 from GitHub (sha256 checked) plus .NET 8.0.0 from Microsoft (sha512 checked), in 9.2 s.
- **Workshop mod.** Auto Trash (2565540604) came through anonymous SteamCMD in 4.9 s and was turned on in enabled.json.
- **First modded start.** It was ready in 17 s.
  - The mod was loaded: `Adding Content: Auto Trash v0.8.1.1`, and in tModLoader's log `Selected AutoTrash 0.8.1.1 for tML 2026.7.3.0`.
  - Stop took 0.6 s.
  - The world is version 279 and has its `.twld`. tModLoader keeps the whole seed code ("1.1.1.n").
- **Second modded start and restore.** It was ready in 3.4 s. Restore brought back the exact bytes.
- **`-language en-US`.**
  - tModLoader logs `Language: en-US`.
  - The vanilla server accepts it, and the lines the app reads are all English.
- **Log size.** World generation prints a progress line for every 0.1%, which came to about 20,000 lines for one small world. The app keeps only one line per step and per 10%.

**App checks (same day).**
- Nothing that the window loads (from core/ui/main.tsx) imports Node or Electron. 17 Terraria files are in that set.
- `npm run dev` opened without renderer errors. It ran with a throwaway APPDATA/HOME and ELECTRON_ENABLE_LOGGING, and was stopped by its own process tree.
- I built the packaged app (`npx electron-builder --win --dir`) and launched release/win-unpacked/kestrels-nest.exe with a throwaway user-data dir and HOME. Its data folder was seeded with the two servers from the real test, and no server was started.
  - Every Terraria tab rendered: Overview, Play, Server, the create dialog (vanilla, modded, existing world), Mods, Configs and Saves.
  - There were no page errors and no error lines in its log.
  - Screenshots: C:\GHTest\terraria\shots.

## 6. Linux checks still needed

- How tModLoader reads its console on Linux (UTF-16 or UTF-8). If it's UTF-8, set the server's `stdinEncoding`.
- The vanilla `TerrariaServer.bin.x86_64` started directly with `MONO_IOMAP=all`, and its output lines.
- Unpacking the dotnet tar.gz with the system tar, and the executable bit on `dotnet`.
- The client folders under XDG_DATA_HOME and Flatpak Steam's Workshop folder for "Match my tModLoader".

## Public listing (branch `listing`)
Terraria has no public server list (vanilla, and tModLoader started with `-nosteam`), so the create dialog only says that in one line. See docs/GAMES.md, "Public listing".
