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
