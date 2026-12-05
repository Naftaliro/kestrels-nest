# Games backlog

Goal: support every game we reasonably can. A full researched catalog lives in `GAMES_CATALOG.md` (being written). This file is the short, decided list.

## Order
| # | Game | Server | Mods | Configs | Saves | Source of code / status |
|---|------|--------|------|---------|-------|--------------------------|
| 1 | Project Zomboid | yes | Steam Workshop | yes | backups + rollback | port from Knox Launcher |
| 2 | WorldBox | no (co-op host) | NeoModLoader + suite mods | yes | slots, map editor | port from WorldBox Studio |
| 3 | **Valheim** (next: friends play it) | yes (SteamCMD 896660) | Thunderstore / BepInEx | yes | worlds (.db/.fwl) | new |
| 4 | **Palworld** | yes (SteamCMD 2394010) | Steam Workshop (Windows server only) | yes | worlds (Level.sav + Players) | ready (branch palworld-app) |
| 5 | **Lethal Company** | no (hosted in the game) | Thunderstore / BepInEx | mod .cfg | save copies | ready (branch thunderstore-games) |
| 6 | **R.E.P.O.** | no (hosted in the game) | Thunderstore / BepInEx | mod .cfg | save copies | ready (branch thunderstore-games) |
| 8 | **7 Days to Die** | yes (SteamCMD 294420) | modlets (zip/folder; server-only vs. everyone) | serverconfig.xml | world snapshots | ready (branch 7dtd) |
| 9 | **Satisfactory** | yes (SteamCMD 1690800, claimed and run through its HTTPS API) | ficsit.app (server mods; players get the list in the share code) | API options + Engine.ini | per-world snapshots (shared saves folder) | ready (branch satisfactory) |
| 7 | **Terraria** (vanilla + tModLoader) | yes (terraria.org zip / tModLoader GitHub release) | Steam Workshop (tModLoader) | serverconfig.txt | worlds (.wld + .twld) | ready (branch terraria) |
| | Assetto Corsa | yes | | | | candidate |
| | CS2 (community server only) | yes | | | | candidate |

Order after Valheim is decided later from the catalog (friends' games first, then effort vs. reach).

## Long term
- Our own mods for supported games, installed and configured through the app.

## Project Zomboid: client mod profiles (branch `profiles`)
Knox only managed servers: each server keeps its own Mods=/WorkshopItems= list and players get
those from Steam when they join. That stays as it was. New: profiles for the player's own game,
over `Zomboid/mods/default.txt` (the main menu's list, used for single-player and before
joining). The first time, the list already in the game becomes "My mods" (so nothing is lost);
changes made in the game's own Mods screen are taken into the profile that's on; a list made
while Vanilla was on becomes its own profile; the original file is kept once as
`default.txt.kestrels-nest-backup`. Workshop mods have no versions (Steam always gives the newest),
so a "last working setup" is which mods were on and their order. Rolling the game back: Steam
betas (Properties > Game Versions & Betas); servers: the Server tab's version card (Knox).
Culprits: `Zomboid/console.txt` (Lua errors tagged with `| MOD:`, missing requirements, Java
crashes). Not verified: the B42 client writing `mod = \Id,` (the codec keeps whatever style
the file already has).

## Project Zomboid: bringing Knox Launcher over (branch `knox-import`)
A Knox Launcher install on the same PC is offered once ("We found Knox Launcher. Bring your
servers, backups and settings over?"). Servers keep their worlds and backups where Knox had them
(nothing is copied), Knox keeps working, and it can be undone. Client mod profiles
(mod-profiles.json) are the app's own; Knox had none, so nothing comes over for them.

## WorldBox: WorldBox Studio ported in (branch `worldbox`)
Library card, Play (Windows, Linux native and Proton), NeoModLoader, the suite mods and other NML
mods (on/off through NML's compile records), mod profiles and share codes, slots with snapshots,
restore and repair, suite mod settings, Performance mode and presets. Studio keeps working next to
it: only one app updates the suite mods, with an explicit hand-over and a one-time, undoable
import. Co-op, map and world editors, chronicles and slot copy/import are phase 2. Details and the
phase-2 plan: [WORLDBOX.md](WORLDBOX.md).

## 7 Days to Die (branch `7dtd`)
Ready: dedicated server (SteamCMD 294420, one install per Steam branch shared by the servers on
it, each server with its own data folder), stop through the admin console with a confirmed
`saveworld`, the six V3 difficulties plus pasted game-rules codes, serverconfig.xml in plain
words, world snapshots, XML/DLL modlets from a zip or folder with "Server only / Everyone needs
it" and the anti-cheat said plainly, share codes listing the mods friends need. Real Windows test
passed (docs/SEVENDAYS.md section 14). Linux server/client paths still to check on a real box.
The table row above still says "candidate": update it when merging (left alone here to avoid a
conflict with the Satisfactory row next to it).
## Satisfactory (branch `satisfactory`)
- Dedicated server (SteamCMD 1690800, anonymous, Windows and Linux): created, claimed, given a
  world and stopped (save, then shutdown) through the server's HTTPS API, with the certificate
  pinned. Players from the API, options and advanced game settings through the API, the player
  limit written before every start, a few Engine.ini lines in the config editor.
- Saves: every server on a PC shares one saves folder, so snapshots and restore work per world
  (session); upload and download through the API.
- Mods: ficsit.app server mods with dependencies (SML included); the share code carries the list
  and the Play tab shows each player what to get. Installing player mods from the app: planned.
- Epic version out of scope. Details: docs/SATISFACTORY.md.

## Don't Starve Together: two-world servers (branch `dst`)
- Ready: dedicated server (SteamCMD 343050, one install for all clusters), surface + caves run
  as one server (core process groups), cluster/world settings in plain words, Workshop mods
  (downloaded by the app with SteamCMD, options from modinfo.lua read without running Lua),
  snapshots, share codes listing the mods friends must get. Research and real test: docs/DST.md.
- Linux needs a real run (docs/DST.md section 11).

## Public listing: "Who can find this server?" (branch `listing`)
Every new server asks it. **Just friends** is picked by default: the server stays out of the
game's public server list, and friends still get in with the share code or link (which carry the
address, or Valheim's join code) and the password. **Everyone** puts it in the public list (a
password is suggested). Existing servers show the current answer on their Server tab (Project
Zomboid: the server's Settings) and change it there; nothing changes without a click. How it
works: docs/ARCHITECTURE.md, "Who can find this server?".

| Game | What the app sets | Just friends: how friends get in | Notes |
|---|---|---|---|
| Valheim | `-public 0` / `-public 1` | join code (crossplay) or the address, and the password | The game wants a password of 5+ characters for a listed server, so "Everyone" asks for one. Real run 2026-12-04: a server made with no answer started with `-public 0` (read from the running process) and still got its join code in 42 s. The server log has no line about being listed or not. |
| Palworld | `-publiclobby` (a "community server") or not | Join Multiplayer Game with the address and port (a share code fills it in) | Xbox and PlayStation players can't type an address: they only find listed (community) servers, so "Just friends" is friends on PC. The old "Let console friends join" switch is this same setting. |
| 7 Days to Die | `ServerVisibility` 0 or 2 in serverconfig.xml | Join a Game, Connect to IP, with the address (a share code fills it in) | The shipped serverconfig.xml says 2 (public); before this branch a new server kept that (how a smoke test server once showed up in the public list). New servers now get 0. A server someone set to 1 (Steam friends of players on it) shows as "Just friends" and stays 1 until they pick again. |
| Project Zomboid | `Public=false` / `true` in the server's .ini | Join, Add server, with the address and port (a share code fills it in) | Hosting guides say Steam's own server list (in the Steam app, not the game) can still show a Steam server; the app says so under "Just friends". A copy of a friend's server (server pack) follows the question, never their Public value. Unit tests only. |
| Don't Starve Together | nothing to set | Browse Games, find it by name (the share code says the name), or `c_connect` with the address | The game lists every online server in its browser and has no way to hide one (Klei's dedicated server guide), so there's no question: the dialog and the Server tab say so and suggest a password. "Only my home network" servers aren't listed, but can't be joined from outside. |
| Satisfactory | nothing to set | Server Manager, Add Server, with the address | No public server list: the dialog says so in one line. |
| Terraria (vanilla and tModLoader) | nothing to set | Multiplayer, Join via IP, with the address | No public server list (the app starts tModLoader with `-nosteam`): one line in the dialog. |
| Lethal Company, R.E.P.O., WorldBox | | | No dedicated server, so no question. |

Share codes don't depend on the listing: for every game they hold the address the host typed
(Valheim: also the join code). For a "Just friends" server that address is how friends find it,
so put it in when making the code (Valheim with crossplay works without one).

Checked in the dev app (throwaway profile, no renderer errors): the create flow of all seven server
games, "Everyone" picked in Valheim, 7 Days to Die and Project Zomboid, and an existing server's
card on Valheim, 7 Days to Die and Palworld. Screenshots: C:\KNTest\listing\shots.

## Known limits and server badges (branch `known-limits`)
Every game's descriptor now lists its **known limits** (`knownLimits`, docs/ARCHITECTURE.md
"Known limits"): what doesn't work or needs care, per OS, in plain words, with "Our fix" where the
app works around it. Shown on the game's Overview next to "On Windows" / "On Linux" (this OS and
"everywhere" in view, the other OS behind a disclosure) and on the website's game pages, from the
same field. Only what the game's doc says or what was seen on a real setup:

| Game | Limits | From | Our fix on |
|---|---|---|---|
| Project Zomboid | 3: Workshop mods have no versions; "Just friends" can still show in Steam's server list; Linux hosting not tried on a real Linux PC yet | this file (profiles, listing), LINUX_TEST.txt 5 | |
| Valheim | 5: crossplay and home-network addresses; no rollback on Steam; libpulse for crossplay on Linux; Proton mods; Flatpak profile folders | VALHEIM.md 2.3, 11, 14 | Proton mods (opt-in fix) |
| Palworld | 6: consoles need a listed server; hairpin NAT; WorldOption.sav; settings lost while running; co-op host character; mods and updates | PALWORLD.md 0, 9, 10, 15 | WorldOption.sav, settings while running |
| Lethal Company, R.E.P.O. | 4 each: Proton mods; same mods in the lobby; no rollback on Steam; restore needs the game closed | module, updateAdvice, the Proton fix | Proton mods (opt-in fix) |
| Terraria | 5: vanilla vs tModLoader; tModLoader and 1.4.5+ worlds; Steam Cloud worlds; XNA on Windows; ICU on Linux | TERRARIA.md 1-3 | XNA, ICU (opt-in fixes) |
| WorldBox | 3: settings and mods need the game closed; Steam Cloud slots; co-op needs the host's game | WORLDBOX.md | |
| 7 Days to Die | 4: code mods need EAC off (no console/crossplay); crossplay rules; same version; who needs which mods | SEVENDAYS.md 0, 2, 5, 8 | |
| Satisfactory | 5: Steam version only; claim and world; Game.ini deleted at stop; one saves folder; certificate on first join | SATISFACTORY.md 0, 1, 5, 6, 8 | claim and world, player limit |
| Don't Starve Together | 5: Klei token; the server's own Workshop download; world settings only for new worlds; client-only mods; always listed | DST.md 0, 6; this file (listing) | mod downloads |

No doc has Steam Deck-specific notes yet, so there are none (the Deck gets the Linux list); the
OS notes (`platforms.<os>.note`) and support levels stay as they were and aren't repeated.

**Server badges.** The library, the sidebar, the game page and the setup guide tell the game and
its dedicated server apart: "Installed", "Installed" + "Server", "Server only" (only the server is
on this PC: a headless box, or hosting without the game), and "Server running" / "Running" while
one of its servers runs. Installed comes from detection at start (`GameInstall.serverDir`,
`serverOnly`), running from the servers list every 10 s; nothing new scans the disk at start and
nothing runs SteamCMD. A server-only game's Overview says so and offers "Open the server" and "Get
the game on Steam"; the setup guide counts it as ready to host, not to play.

Checked: unit tests (descriptor rules and grouping, every game's limits, the badge logic, the
servers list as presence, detection's `serverOnly`, the guide's choices); the built app from the
worktree with the throwaway profile (`C:\KNTest\polish-profile`, fake home, PZ's server path on a
folder that doesn't exist), driven over CDP (`C:\KNTest\polish\limits\scripts`, `lim.mjs` +
`shots.js`). This PC has no dedicated servers and none were installed or started: the "Server",
"Server only" and running states in the shots were put into the window's store by the script
(`inject.js`), not detected. Shots at 1280x800 and 1920x1080: the library, the setup guide (games,
host pick, play pick), every game's Overview (top and Known limits), Terraria's Linux limits
opened, and the website's limits sections (`site-*.png`), all in `C:\KNTest\polish\limits`.
No renderer errors; SteamCMD didn't run (nothing about it in the app log).
