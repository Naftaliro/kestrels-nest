# Roadmap (features approved by the user, 2026-12-03: all ten)

| # | Feature | What it means | Status |
|---|---------|---------------|--------|
| 1 | Join links | `<scheme>://join/<code>` or pasted code: install the friend's mods + configs, launch, connect; always confirm first | in progress (ux agent) |
| 2 | Setup wizard | detect games, ask "play with mods / host for friends / join a friend", land on the right tab | in progress (ux agent) |
| 3 | Mod profiles | per game: Vanilla / Friends' server / Solo modded, one-click switch, "turn off all mods" | built on `profiles`: core service + switcher; Valheim (client profiles + server sets) and PZ (the game's own mod list) |
| 4 | Find the broken mod | read crash logs for known culprits, then guided halving (disable half, relaunch) to find it in a few launches | built on `profiles`: Valheim (BepInEx log), PZ (console.txt) |
| 5 | Game update warnings | detect game updates (Steam buildid), warn that mods may break, keep "last working setup" to roll back to | built on `profiles` (see ARCHITECTURE.md "Mod profiles") |
| 6 | Server alerts | Discord webhook (+ in-app/tray): server up/down/crash, player joined/left, backup done, update available | built on `alerts` (bell, desktop, Discord, tray; see ARCHITECTURE.md "Server alerts") |
| 7 | Steam Deck | controller navigation, 1280x800 layout, Game Mode friendly | 1280x800 in progress; controller nav later |
| 8 | Headless server mode | run the server side on a Linux box without a screen; manage from a browser page or from the app on another PC | later (needs auth design) |
| 9 | Compatibility pages | public pages per game: what works on Windows/Linux, which of our fixes exist | with the website before launch |
| 10 | Performance presets | one-click tuned settings per game, measured KnoxBench-style | later, per game |

Games: see GAMES.md and GAMES_CATALOG.md. After Valheim: Palworld (ready on branch `palworld-app`, with the generic SteamCMD server template, admin-API stops, pre-start fixes and app-managed secrets), then Terraria/tModLoader, Lethal Company + R.E.P.O., 7 Days to Die, Satisfactory, Don't Starve Together, Assetto Corsa, Enshrouded, CS2 community servers, Minecraft Java.

Also queued: import existing Knox Launcher installs (servers, backups, settings), port WorldBox Studio, rename before first release.

Knox import: built on `knox-import` (offer in the setup guide and on PZ's Overview, servers and backups by reference, settings, Discord, undo; see ARCHITECTURE.md).

## Terraria (branch `terraria`)
Done: vanilla and modded (tModLoader) servers, new worlds without the game's menu, Workshop mods
on the server, matching the player's tModLoader, world snapshots, share codes with the exact mod
list. Next: the Linux checks in docs/TERRARIA.md section 6; TCP firewall rules in the core;
tModLoader ModConfigs in the Configs tab (JSON, nested); a Journey/secret-seed preset picker.

## Headless server mode (branch `headless`, roadmap #8)

Built: `kestrels-nest --headless` serves the app's own window to paired browsers (pairing code,
per-device cookie, HTTPS on the LAN, a fail-closed IPC allowlist). Design, threat model, systemd
units and the review: docs/HEADLESS.md. Not built yet: the desktop app as a client ("Remote" in
the sidebar, plan in docs/HEADLESS.md section 6), roles (a "viewer" device), and a graceful stop
for a windowless Windows host.
