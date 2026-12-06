# Terraria: vanilla and tModLoader servers

Research checked on 2026-12-03 against the official downloads, tModLoader's GitHub releases and
source, and real runs of both servers on Windows 11 (under C:\GHTest\terraria). Sections marked
**(seen)** were seen on this PC. **(source)** means it comes from the program's own files or code.
**(docs)** means official pages or the wiki. **[verified]** marks the Linux points run for real on
2026-12-05 (WSL2, Ubuntu 26.04.1, both servers through the app's own modules; section 6).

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
- **Linux [verified].** The app starts `TerrariaServer.bin.x86_64` directly, with `MONO_IOMAP=all` and the program folder as the working folder.
  - The script `TerrariaServer` does `cd` to its folder, sets `MONO_IOMAP=all` and runs `./TerrariaServer.bin.x86_64 $@`. It doesn't `exec` (the PID would be bash's), and the unquoted `$@` splits arguments with spaces (`-worldname KN Vanilla`). So starting the binary directly is right.
  - Both files are 755 after the install. `ldd` finds nothing missing: Mono is bundled, and the zip's `lib64/` has FNA3D, FAudio, SDL3, libGNS_Wrapper.so, protobuf and OpenSSL 1.1.
  - `MONO_IOMAP`: the bundled Mono still has the name in it. Started without it, the server got ready in 2 s and `exit` saved and quit with code 0, the same as with it, and no IOMAP line is printed either way. The app keeps setting it, like the official script. It's harmless.
  - The portable server (Our fix above) is for Windows only, and that is right. On Linux there's no XNA check, no `portable/` folder and no `-nogns`. The Linux build loads its own GNS library, so it keeps Steam/crossplay networking.
  - `-ip 127.0.0.1` binds only TCP (`127.0.0.1:7777`). The GNS side still binds UDP `*:7777` on every address.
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
  - **Linux [verified].** Plain UTF-8 lines work there too: `say` and `playing` answer, the save before a snapshot works, and `exit` saves and quits in 0.3 s.
  - **Signals on Linux [verified].** SIGTERM and SIGINT end it at once with **no save**: the world file isn't rewritten and there's no save line. The app never sends them and always stops with `exit`.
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
  - **Linux [verified].** The system `tar` unpacked it, and `dotnet` is 755. `dotnet --list-runtimes` shows `Microsoft.NETCore.App 8.0.0` in `server/dotnet/shared`, and the scratch tar.gz is removed. Install with both downloads took 8 s.
  - The zip's own `.sh` scripts come out 644, because the zip has no Unix modes. The app never runs them.
  - **ICU (found on Linux) [verified].** .NET needs the system's ICU library (libicu). Without it, tModLoader stops before anything else: `Process terminated. Couldn't find a valid ICU package installed on the system.`
    - This happened on this Ubuntu 26.04 WSL install, which has no libicu. Desktop distros usually have it, but minimal and server installs often don't.
    - On Linux, the pre-start check `needs-icu` now looks for `libicuuc.so.*` in the system library folders and LD_LIBRARY_PATH. It only reports it missing when it can see libc there, so an unusual layout like NixOS never blocks a start.
    - The check gives the install command for the distro (`sudo apt install libicu-dev`, `sudo dnf install libicu`, `sudo pacman -S icu`) and offers **Our fix "Run without ICU"** (`StoredServer.noIcu`, CompatFix `no-icu`).
    - The fix starts tModLoader with `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1` **and** `DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY=0`. Invariant mode alone isn't enough: Terraria creates `CultureInfo("en-US")` and the other game languages, and that throws `CultureNotFoundException: Only the invariant culture is supported`. With both variables, the server, the mod, the console and `exit` all worked.
    - The crash line itself is also read as a problem, in case the check missed it.
    - With Ubuntu's libicu78 put on LD_LIBRARY_PATH instead (no fix), tModLoader started normally as well.
- **Start (seen).** `server/dotnet/dotnet(.exe) tModLoader.dll -server -config … -tmlsavedirectory <data> -world <file> [-autocreate …] -port … -players … -noupnp -nosteam -steamworkshopfolder <workshop>`, with cwd set to the program folder. Seed codes work as in vanilla.
  - The log is `<program>/tModLoader-Logs/server.log`, with lines like `[hh:mm:ss.fff] [Thread/LEVEL] [source]: text`.
  - stdout prints the same text without that prefix.
- **Console encoding (seen, important).** On Windows, tModLoader sets `Console.InputEncoding`
  to UTF-16. A UTF-8 line written to its stdin is **never** processed. UTF-16LE + CRLF works
  (help, playing, save → `Saving modded world data`, exit → `Saving before exit...`, code 0).
  - On EOF it logs `Console input not connected, ignoring...`.
  - The core now writes UTF-16 for such servers (`LaunchSpec.stdinEncoding`).
  - **Linux reads UTF-8 [verified].** On Linux it's the other way round.
    - In a plain spawn of the app's command line, `playing` in UTF-8 answered `No players connected.`, and the same line in UTF-16LE + CRLF gave only `Invalid command.`
    - The same happened with real ICU instead of our fix: a UTF-8 `exit` quit in 1 s, and a UTF-16 `exit` was `Invalid command.` (twice). That server had to be killed.
    - So the old default (UTF-16 everywhere) would have made every Linux stop wait 120 s and then kill the server **without a save**. Fixed: `stdinEncodingOf` now gives UTF-16 on Windows and UTF-8 on Linux, and `StoredServer.stdinEncoding` can still override Linux.
    - Through the app: `say` and `playing` answered, the save before a snapshot worked, and `exit` saved and stopped in 0.6 s with no kill.
  - **Signals on Linux [verified].** SIGTERM and SIGINT each make tModLoader print `Saving before exit...`, rewrite the world and quit within 1 s. Unlike vanilla, it saves. The app still stops with `exit`.
  - **Stdin closed on Linux (seen).** When its stdin ends (EOF), tModLoader saves (`Saving before exit...`) but then doesn't quit. Its input thread stays blocked, and it was still running 40 s later; SIGTERM ended it. This only matters if the app vanished without stopping the server.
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
- **Pre-start checks.** Not installed; no world; a world too new for tModLoader; a port clash; XNA missing (Windows vanilla), whose one-click fix is the portable build (undoable); ICU missing (Linux tModLoader), with the install command for the distro and the one-click fix "Run without ICU" (undoable).
- **Configs.** serverconfig.txt in the form editor: password, motd, secure, UPnP, Journey powers, npcstream, priority, and the vanilla-only rollbacks, slow liquids and secret seeds. "Mod settings" next to it shows a modded server's mod settings (see "Mod settings" below).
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

### Mod settings

The Configs tab's "Mod settings" shows a tModLoader server's `<installDir>/data/ModConfigs/*.json`
(`games/terraria/main/configs.ts`, `shared/modConfigs.ts`, `ui/ModSettings.tsx`).

**The format (from tModLoader's source, checked 2026-12-06).** These are from
`patches/tModLoader/Terraria/ModLoader/Config/ConfigManager.cs` on the `1.4.4` and `stable`
branches, `UI/Interface.cs`, `Config/EntityDefinition.cs` and ExampleMod's
`Common/Configs/ModConfigShowcases/*.cs`:

- **File names.** One file per ModConfig class: `Mod.Name + "_" + config.Name + ".json"` in
  `Main.SavePath/ModConfigs` (`ServerModConfigPath`, a `Server` subfolder, is declared but unused).
- **Save.** `JsonConvert.SerializeObject` with `Formatting.Indented`, then `File.WriteAllText`.
  That gives two-space indent, the OS's line endings (CRLF on Windows) and no newline at the end.
- **Missing keys.** `DefaultValueHandling.IgnoreAndPopulate`: a member at its `[DefaultValue]`
  (or its type's default when it has none) is left out of the file, and a missing key gets the
  default on load. Reference types (lists, classes) are left out when they equal a fresh
  instance (`ReferenceDefaultsPreservingResolver`). So a file usually lists only what was
  changed, and the form can only show what's in it. `NullValueHandling.Ignore`: nulls aren't
  written.
- **Load.** `JsonConvert.PopulateObject`: unknown keys are skipped (and dropped at tModLoader's
  next save of that config), and `ObjectCreationHandling.Replace` means a list or class in the
  file replaces the default whole. A file that doesn't parse
  (`JsonReaderException`/`JsonSerializationException`) is **deleted**, with a warning in the log,
  and the mod runs on its defaults.
- **Value types.**
  - Nested classes are nested objects.
  - `Color` is `"R, G, B, A"` and `Vector2` is `"X, Y"` (their `TypeConverter`s). An example in a
    real file: Colored Damage Types' `"MeleeDamage": "15, 0, 0, 0"` inside nested objects.
  - `ItemDefinition`, `NPCDefinition` and the like are objects `{"Mod": "...", "Name": "..."}`. Their
    `ToFromStringConverter` refuses to convert *to* a string, so they are only strings as
    dictionary keys (`"Terraria/GoldBar"`). `"Mod"` is left out for Terraria's own things (its
    `[DefaultValue("Terraria")]`).
  - Enums are numbers, unless the member has `[JsonConverter(typeof(StringEnumConverter))]`. Then
    they are names.
  - Json.NET also reads `//` and `/* */` comments and trailing commas.
- **Scope.** `ConfigScope` is in the mod's code, not in the file. ServerSide configs are the
  server's and are sent to players. ClientSide ones change only each player's own game, so they
  do nothing on a server. The dedicated server's own mod menu lists only ServerSide configs.
- **When files appear.** `ConfigManager.Load` reads the file, or `{}` when there is none, and never
  writes. `Save` is called only when settings are saved:
  - from the game's Mod Configuration menu (the player's own folder);
  - by the server when an admin's in-game change to a ServerSide config is accepted
    (`HandleInGameChangeConfigPacket`);
  - from the dedicated server console's mod menu (`Interface.cs`).
  So a fresh server's folder is often empty even after a start. Hosting guides say mods write
  their file on first load; the source doesn't (not checked on a running server, which this
  branch didn't start).

**What the tab does.**

- **The list.** The picked server's files, grouped by mod. The mod is the longest internal name
  on the server (enabled.json and the `.tmod` headers) that the file name starts with, so a mod
  with `_` in its name splits right. For a mod the server doesn't have, the name is split at the
  last `_` (config classes are C# names, which by convention have none). Names are spaced out ("Calamity Mod · Calamity Server
  Config"), and the Workshop title is used when known.
- **Tags.**
  - "Client-side" when the config's name says client and not server. It's a guess from the name,
    and the reason is shown.
  - "Mod off" when the mod is installed but not enabled.
  - "Not installed" when the mod isn't on the server.
  - "Damaged file" when the file doesn't parse.

  Files that don't count on a server are listed last in their mod and dimmed.
- **No files.** A vanilla server gets "Vanilla servers have no mod settings". A modded server
  with no files gets "A mod saves its settings file only once someone changes a setting", with
  the two ways to get one (change it in the game while on the server, or copy it from your own
  game's ModConfigs), the mod settings folder and "Look again". (Starting the server doesn't
  write them, see the format notes below.)
- **The form.** It is the core's form editor. The schema is worked out from the file by
  `shared/config/formats/jsonTree.ts`, which is generic and works for any JSON config without
  a schema:
  - true/false is a switch;
  - a number is int or float as written (`5` vs `5.0`);
  - text is a text field, and enums are shown as written (a name or a number);
  - nested objects become sections ("Spawns › Bosses");
  - lists, tables (objects whose keys aren't names), null, multi-line text and tModLoader's
    special values (Color, Vector2, `{Mod, Name}` definitions) are `json` fields. They are shown
    read only (a colour with a swatch) and can be changed as JSON text with **Advanced** on.
  - Labels come from the key ("EnemySpawnRate" → "Enemy spawn rate"). Advanced shows the key
    path (`Spawns.Bosses.MinPlayers`).
- **Saving.** The codec changes only the characters of the values that changed: no change is
  byte for byte the same file, and one change is one line. Indent, line endings, key order,
  comments, keys the form doesn't show, and the missing default keys all stay as they were (a
  key isn't added unless tModLoader dropped it between reading and saving). A JSON value is
  written in the file's indent and line endings. The core writes atomically (temp file and
  rename) and keeps the version before in the game's config history ("Undo last save"), as it
  does for every config file.
- **Broken files.** A file that doesn't parse is shown read only with the line and column, and
  it is never written, from the form or the raw editor (the core refuses a raw save the codec's
  `check` rejects). The message says tModLoader will delete it at the next start.
- **When changes count.** The top line says changes count from the next start, and says so
  plainly when the server is running.
- **Copy from my game.** The button under the list (and in the "no files" message) opens a
  picker of the files in the player's own tModLoader ModConfigs folder
  (`clientFolders(...).tmlModConfigs`: `Documents/My Games/Terraria/tModLoader/ModConfigs` on
  Windows, `~/.local/share/Terraria/tModLoader/ModConfigs` on Linux). Setting a mod up in the
  game's Mod Configuration menu and copying it is the easiest way to set a server-side config.
  - Each file says whether it's new to the server, different, or already the same (same ones
    can't be picked). Server-side configs of mods the server has, that aren't the same already,
    are ticked when it opens; client-side ones and mods the server doesn't have are shown but
    not ticked, with the reason.
  - Files that aren't mod config names or don't parse aren't offered. The copy only takes names
    from that list (`copyFromClient` in `main/configs.ts`), so nothing outside the folder.
  - A file the server already has is kept in the config history first, so "Undo last save" on
    that file puts it back. Each write is atomic (temp file and rename).
  - The player's folder is only read. When Windows can't say where Documents is (a broken
    folder redirect makes Electron throw), `<home>/Documents` is used.
  - Remote: `modconfigs:fromClient` is a read and `modconfigs:copyFromClient` an action
    (`core/main/remote/channels.ts`).

## 5. Real-test evidence (Windows 11, 2026-12-03)

`set GH_REAL_TERRARIA=C:\GHTest\terraria && npx vitest run games/terraria/main/__tests__/real.windows.test.ts`

The test passes in about 50 s. It uses the app's own code throughout. The servers listen on 127.0.0.1 only (`-ip`), on ports 17777 and 17778. The log is at C:\GHTest\terraria\real-test.log.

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

## 6. Real-test evidence on Linux (WSL2, Ubuntu 26.04.1, 2026-12-05)

`GH_REAL_TERRARIA=~/kn-terraria-linux HOME=~/kn-terraria-linux/home npx vitest run games/terraria/main/__tests__/real.linux.test.ts`

This is the Linux twin of the Windows test, run with the app's own modules and `ctx.os` 'linux'. It passes in 103 s.

**Setup.**
- Each server runs in a systemd user scope of its own (`kestrels-nest-terraria-<id>-….scope`), started as a piped child of the app, as the app does it.
- The servers listen on 127.0.0.1 (`-ip`), on ports 7777 and 7778. Two hand probes used 7779.
- HOME was the test folder, so SteamCMD's `~/Steam` went there too.
- The log is at ~/kn-terraria-linux/real-test.log.

**Vanilla 1.4.6.2.**
- **Install.** It took 1-2 s from terraria.org, using the zip's `1462/Linux/` folder. The binary and the script are 755, `ldd` is clean, and there's no `portable/` folder.
- **Pre-start checks.** None came up: there's no XNA question on Linux.
- **Launch.** It runs `TerrariaServer.bin.x86_64 …` with `MONO_IOMAP=all` and no `-nogns`.
- **First start.** It made the world unattended and was ready in 15-17 s.
  - The PID's exe is the binary itself, in its scope, and its parent is the app.
  - It bound TCP `127.0.0.1:7777` and UDP `*:7777`.
  - The world is small, Expert, "KN Vanilla", version 329, with seed "555".
- **Join without a client.** A real ConnectRequest packet (`Terraria329`) got a packet 163 back (server info: the world name and the host PC's name), then packet 3 (a player slot). The log showed `127.0.0.1:… is connecting...`. An old version (`Terraria1`) got packet 2 (kick, `LegacyMultiplayer.4`).
- **Console.** `say` and `playing` were answered. A snapshot while it ran saved first.
- **Stop.** `exit` saved (`Saving before exit...`) and stopped it in 0.3 s with no kill, and the world file was rewritten. Its scope was inactive afterwards.
- **Second start and restore.** The second start loaded the world (no `Creating world`) and was ready in 2.3 s. Restoring the stop snapshot gave back the exact bytes and kept an undo point.
- **Without `MONO_IOMAP`.** A plain spawn was ready in 2 s, and `exit` gave code 0 with a save.
- **Signals.** SIGTERM and SIGINT killed it at once with no save.

**tModLoader v2026.10.3.1.**
- **Install.** GitHub zip (sha256) plus .NET 8.0.0 linux-x64 (sha512, system `tar`), in 8-9 s. `dotnet` is 755.
- **Workshop.** Auto Trash came through the app's SteamCMD in 9 s; the first run, which also bootstrapped SteamCMD, took 42 s.
- **ICU.** This system has no libicu.
  - The `needs-icu` check came up with `sudo apt install libicu-dev`, and the start was refused.
  - Started anyway, .NET stopped with `Couldn't find a valid ICU package`, and the app reads that line as a fatal problem.
  - Our fix made both .NET variables part of the launch.
- **Console encoding.** The probe answered as `{"utf8":true,"utf16le":false}`, and the app's default for Linux is UTF-8 now.
- **Start through the app.** It was ready in 4 s, with the `dotnet` PID in its scope on TCP `127.0.0.1:7778`.
  - The world is version 279, with its `.twld`, and `Adding Content: Auto Trash v0.8.1.1` shows in the log.
  - A vanilla client's packet (`Terraria279`) got a kick: "You are not using the same version as this server… (You cannot connect to a tModLoader server…)".
- **Console and stop.** `say` and `playing` were answered, and a snapshot saved first. `exit` saved and stopped it in 0.6 s with no kill.
- **Signals.** SIGTERM and SIGINT both saved and quit within 1 s.
- **Afterwards.** There were no stray processes. The scopes were inactive, and ports 7777-7779 were free.

**Side effects.** Nothing appeared under `~/.local/share/Terraria` or `~/.config` (both servers were given their save folder). SteamCMD made `~/Steam` (3.7 MB). tModLoader writes `tModLoader-Logs/` in its program folder.

**Disk.** The test folder holds 650 MB of downloads:
- the two server installs with their worlds and the Workshop item: 386 MB;
- SteamCMD: 213 MB;
- an unpacked Ubuntu libicu78, used only for the hand check with ICU: 49 MB.

**Still needs a real Linux desktop** (the user's CachyOS, with Steam and the games):
- the client folders under XDG_DATA_HOME, and Flatpak Steam's Workshop folder, for "Match my tModLoader" and "use a world from my game". No Steam client is allowed in WSL, so these weren't run.
- a real client joining the Linux servers.
- whether Steam/crossplay joins to a Linux vanilla server need UDP 7777 open. The firewall entry lists the TCP port only; IP joins use TCP.

## Public listing (branch `listing`)
Terraria has no public server list (vanilla, and tModLoader started with `-nosteam`), so the create dialog only says that in one line. See docs/GAMES.md, "Public listing".
