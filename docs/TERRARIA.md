# Terraria (vanilla and tModLoader)

Work in progress. The full research write-up is still to come. The facts below were checked by
hand on 2026-12-03 under C:\GHTest\terraria. Many of them are also written down in the comments
in games/terraria/shared.

## Key findings so far

- **Vanilla server.** It comes from terraria.org, not SteamCMD.
  - The list of zips is at https://terraria.org/api/get/dedicated-servers-names.
  - The download is https://terraria.org/api/download/pc-dedicated-server/terraria-server-1462.zip (version 1.4.6.2). Inside the zip are the folders 1462/{Windows,Linux,Mac}.
  - The Windows server needs Microsoft XNA 4.0. Our fix for PCs without XNA: the Linux folder's TerrariaServer.exe, FNA.dll, FNA.dll.config, OpenNAT.dll and System.Windows.Forms.dll.config run on Windows when started with `-nogns`.
- **tModLoader.** Anonymous SteamCMD for app 1281930 says "fully installed" but downloads no files. So the app uses the GitHub release instead.
  - The release zip is checked against the sha256 that GitHub publishes.
  - tModLoader asks for .NET 8.0.0. The app downloads it from builds.dotnet.microsoft.com and checks it against Microsoft's sha512.
  - Start command: `dotnet tModLoader.dll -server -tmlsavedirectory … -steamworkshopfolder …`.
  - On Windows, the console reads **UTF-16LE + CRLF**. UTF-8 lines are ignored. The core now supports this through `LaunchSpec.stdinEncoding`.
- **Unattended start.** The server starts with `-world <file> -autocreate N -worldname … -seed <code>`. The seed code is "size.difficulty.evil.number", for example `2.2.2.555`, and sets size, difficulty and evil without the interactive menu. The interactive menu crashes when the console is piped.
- **Stopping.** Typing `exit` saves the world and quits with code 0.
- **Ready and player lines.** "Server started" means ready. Players show up as "X has joined." and "X has left.". A save prints "Backing up world file" (vanilla) or "Saving modded world data" (tModLoader).
- **Workshop mods.** Anonymous `+workshop_download_item 1281930 <id>` works. Files land in content/1281930/<id>/<YYYY.M>/<Mod>.tmod.

## Where I stopped (WIP, paused for a PC restart)

Done and committed:
- **Core:** stdin UTF-16 support and `ServerController.command`.
- **games/terraria/shared:** all pure logic, plus 45 tests with real fixtures. These pass.
- **games/terraria/main:** paths, store, log, install (terraria.org, GitHub with sha256, dotnet with sha512), server (SupervisedServer, preStart with the XNA/portable fix), saves (snapshots and world import), configs, mods (Workshop through SteamCMD, enabled.json, the player's list with a backup), share, and index (IPC). module.ts is written. `npx tsc --noEmit` is clean, but none of this is run or tested yet.

Next steps:
1. Register the game in games/index.ts, main.ts, preload.ts and ui.ts (additive only). Add preload.ts (copy of Palworld's).
2. Write the UI in games/terraria/ui, copying the Palworld pattern: Server tab with the create dialog (Vanilla vs "Modded (tModLoader)", new world or existing), Saves tab, Mods tab, Play tab, overview cards and onboarding.
3. Write the main-side unit tests. Then write the opt-in real test games/terraria/main/__tests__/real.windows.test.ts, which drives install, start, ready, save, stop, snapshot and restore under C:\GHTest\terraria. Check that `-language en-US` works on both servers.
4. Smoke-launch the app with screenshots saved to C:\GHTest\terraria\shots.
5. Finish this document with the full research, and append short sections under my own heading to ARCHITECTURE, CORE_NOTES, GAMES and ROADMAP.
6. Open decisions:
   - The core's firewall rules are UDP-only and Terraria needs TCP 7777, so Terraria has no firewallEntries yet.
   - The descriptor says status 'ready'. It should only stay that way once the real test passes.

Linux checks still needed:
- the tModLoader console encoding;
- the vanilla Linux binary;
- unpacking the dotnet tar.gz.
