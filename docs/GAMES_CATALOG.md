# Games catalog

Researched list of games the hub could support: servers, mods, configs, saves. Researched on 2026-12-03.
The short, decided order lives in `GAMES.md`; this file is the long list it is picked from.

**How to read this**
- **Server**: `yes <appid> anon` means the dedicated server installs with `steamcmd +login anonymous +app_update <appid>`. `login` means it needs a Steam account that owns the game. `W` = Windows build, `L` = native Linux build. "W (Wine)" means Linux hosting only works through Wine/Proton.
- **Sync** (in the sections): how mods have to line up for a "join my exact setup" share code.
  - *server pushes*: the client downloads what the server runs (best case for share codes).
  - *must match*: every player installs the same mods; the share code has to install them on the client.
  - *server-only*: plugins live on the server, clients stay vanilla.
- **Effort** assumes what the hub already has: SteamCMD, Steam Workshop, backups, process supervision and the schema-driven config editor. S = days, M = a week or two, L = several weeks or a new provider.
- **Popularity** is a rough reputation with friend groups (based on known Steam concurrents, how many hosts sell servers, and mod-site activity). It was not re-measured on SteamDB for this pass; recheck before committing to an order.
- Server app ids and ports were checked against LinuxGSM's current configs, hosting guides and developer docs. Anything that could not be confirmed says "verify".

## Summary table

| # | Game | Server | Mods source | Loader | Anti-cheat | Effort | Tier |
|---|------|--------|-------------|--------|------------|--------|------|
| 1 | Project Zomboid | yes 380870 anon, W/L | Steam Workshop | built-in Lua | none | (porting) | Decided |
| 2 | WorldBox | no (co-op host) | own + GitHub, Workshop | NeoModLoader | none | (porting) | Decided |
| 3 | Valheim | yes 896660 anon, W/L | Thunderstore, Nexus | BepInEx | none | M (in progress) | Decided |
| 4 | Palworld | yes 2394010 anon, W/L | Nexus, CurseForge, Steam Workshop (1.0, Win server only) | UE4SS, pak | none (mods banned on official servers) | M | 1 |
| 5 | 7 Days to Die | yes 294420 anon, W/L | Nexus, 7daystodiemods, forums | XML modlets, Harmony DLLs | EAC (must be off for DLL mods) | M | 1 |
| 6 | Satisfactory | yes 1690800 anon, W/L | ficsit.app (SMR) | SML | none | M | 1 |
| 7 | Terraria (+ tModLoader) | yes (vanilla zip/TShock; tML 1281930 login or GitHub), W/L | Steam Workshop (tML) | tModLoader, TShock | none | S | 1 |
| 8 | Minecraft: Java | yes (Mojang jar, Paper, Fabric...), W/L | Modrinth, CurseForge | Fabric, NeoForge, Forge, Quilt; Paper plugins | none | L | 1 |
| 9 | Hytale | yes (hytale-downloader jar), W/L | CurseForge (official partner) | built-in (Java plugins + asset packs) | none known | M | 1 |
| 10 | Don't Starve Together | yes 343050 anon, W/L | Steam Workshop | built-in Lua | none | S | 1 |
| 11 | Rust | yes 258550 anon, W/L | umod.org, Carbon, Codefling | Oxide/uMod or Carbon (server only) | EAC (client) | M | 1 |
| 12 | Enshrouded | yes 2278520 anon, W (Wine) | Nexus (unofficial) | EML, ShroudForge (unofficial) | none | S | 1 |
| 13 | Factorio | yes (headless from factorio.com; Steam 427520 login), W/L/mac | Factorio Mod Portal | built-in | none | S | 1 |
| 14 | Lethal Company | no (host-based) | Thunderstore | BepInEx | none | S (after Valheim) | 1 |
| 15 | R.E.P.O. | no (host-based) | Thunderstore | BepInEx | none | S (after Valheim) | 1 |
| 16 | Assetto Corsa | yes 302550 login, W (+ Linux binary), AssettoServer | RaceDepartment/Overtake, author sites | Content Manager + CSP | none | M | 1 |
| 17 | Abiotic Factor | yes 2857200 anon, W (Wine) | mod.io (verify), Nexus | UE pak / built-in | none | S | 1 |
| 18 | Minecraft: Bedrock | yes (BDS from minecraft.net), W/L | CurseForge, MCPEDL (add-ons) | behavior/resource packs | none (Marketplace DRM) | M | 2 |
| 19 | ARK: Survival Ascended | yes 2430930 anon, W (Wine) | CurseForge (in-game) | built-in; AsaApi plugins | BattlEye | L | 2 |
| 20 | ARK: Survival Evolved | yes 376030 anon, W/L | Steam Workshop | built-in; ArkApi | BattlEye | M | 2 |
| 21 | Conan Exiles | yes 443030 anon, W/L (native Linux since Enhanced, May 2026) | Steam Workshop | built-in (pak) | BattlEye (optional) | M | 2 |
| 22 | V Rising | yes 1829350 anon, W (Wine) | Thunderstore | BepInEx (IL2CPP) | EAC (client) | M | 2 |
| 23 | Core Keeper | yes 1963720 anon, W/L | mod.io, Steam Workshop (since 1.3) | built-in | none | S | 2 |
| 24 | Sons of the Forest | yes 2465200 anon, W (Wine) | sotf-mods.com, Nexus | RedLoader | none | M | 2 |
| 25 | Icarus | yes 2089300 anon, W (Wine) | Nexus, Icarus Mod Manager | pak | none | M | 2 |
| 26 | Soulmask | yes 3017300 (L) / 3017310 (W) anon | Steam Workshop | built-in (Modkits) | none known | M | 2 |
| 27 | Necesse | yes 1169370 anon, W/L | Steam Workshop | built-in (Java) | none | S | 2 |
| 28 | Vintage Story | yes (cdn.vintagestory.at), W/L/mac | VS ModDB (open API) | built-in (.NET) | none | S | 2 |
| 29 | Unturned | yes 1110390 anon, W/L | Steam Workshop | RocketMod/OpenMod (server) | BattlEye | M | 2 |
| 30 | DayZ | yes 223350 login, W/L | Steam Workshop | built-in (PBO + keys) | BattlEye | M | 2 |
| 31 | Barotrauma | yes 1026340 anon, W/L | Steam Workshop | built-in; LuaCsForBarotrauma | none | S | 2 |
| 32 | Space Engineers | yes 298740 anon, W (Wine) | Steam Workshop, mod.io | built-in; Torch (server) | none | M | 2 |
| 33 | PEAK | no (host-based) | Thunderstore | BepInEx | none | S (after Valheim) | 2 |
| 34 | Risk of Rain 2 | yes 1180760 anon, W (rarely used) | Thunderstore | BepInEx | none | S (after Valheim) | 2 |
| 35 | Schedule I | no (host-based) | Thunderstore, Nexus | MelonLoader (IL2CPP/Mono branches) | none | M | 2 |
| 36 | RimWorld | no (Multiplayer mod, host-based) | Steam Workshop, GitHub | Harmony (built-in loader) | none | M | 2 |
| 37 | Stardew Valley | no official (host-based) | Nexus, ModDrop, CurseForge | SMAPI | none | M | 2 |
| 38 | Farming Simulator 25 | yes (GIANTS dedicated server, licence key), W | ModHub (official) | built-in | none | M | 2 |
| 39 | BeamNG.drive (BeamMP) | yes (BeamMP server, GitHub), W/L | BeamNG repository, BeamMP | built-in; BeamMP Lua | none | M | 2 |
| 40 | Euro Truck Sim 2 / American Truck Sim | yes 1948160 / 2239530 anon, W/L | Steam Workshop, SCS forum | built-in (.scs) | none | M | 2 |
| 41 | Counter-Strike 2 (community server) | yes 730 anon, W/L, GSLT | Workshop maps; server plugins only | Metamod + CounterStrikeSharp | VAC (no client mods) | S | 2 |
| 42 | Garry's Mod | yes 4020 anon, W/L | Steam Workshop | built-in Lua; ULX | VAC | M | 2 |
| 43 | Left 4 Dead 2 | yes 222860 anon, W/L | Steam Workshop (VPK) | SourceMod/Metamod | VAC | S | 2 |
| 44 | Killing Floor 2 | yes 232130 anon, W/L | Steam Workshop | built-in | VAC | S | 2 |
| 45 | Arma 3 | yes 233780 login, W/L | Steam Workshop | built-in (PBO + keys) | BattlEye | M | 2 |
| 46 | Arma Reforger | yes 1874900 anon, W/L | Bohemia Workshop (in-game, auto) | built-in (Enfusion) | BattlEye | S | 2 |
| 47 | Baldur's Gate 3 | no (host-based co-op) | mod.io (in-game), Nexus | BG3 Script Extender | none | M | 2 |
| 48 | The Forest | yes 556450 anon, W (Wine) | ModAPI | ModAPI | none | S | 3 |
| 49 | Empyrion: Galactic Survival | yes 530870 anon, W (Wine) | Steam Workshop (scenarios) | built-in; EPM/Mod API | EAC (can be off) | M | 3 |
| 50 | Eco | yes 739590 anon, W/L | mod.io, eco site | built-in (C#) | none | M | 3 |
| 51 | Astroneer | yes 728470 anon, W (Wine) | astroneermods.space | AstroModLoader | none | M | 3 |
| 52 | Stationeers | yes 600760 anon, W/L | Steam Workshop | built-in; BepInEx | none | S | 3 |
| 53 | Avorion | yes 565060 anon, W/L | Steam Workshop | built-in Lua | none | S | 3 |
| 54 | Starbound | yes 211820 login, W/L | Steam Workshop, Chucklefish forums | built-in; OpenStarbound | none | S | 3 |
| 55 | Luanti (Minetest) | yes (open source), W/L/mac | ContentDB (open API) | built-in Lua | none | S | 3 |
| 56 | ASKA | yes 3246670 anon, W (Wine) | Nexus (few) | BepInEx (few) | none | S | 3 |
| 57 | Sunkenland | yes 2667530 anon, W (Wine) | Thunderstore/Nexus (few) | BepInEx | none | S | 3 |
| 58 | StarRupture | yes 3809400 anon (experimental), W (Wine) | Nexus | UE pak | none | S | 3 |
| 59 | HumanitZ | yes 2728330 anon, W/L | Nexus (few) | UE pak | none | S | 3 |
| 60 | The Front | yes 2334200 anon, W/L | none official | n/a | EAC (server toggle) | S | 3 |
| 61 | RuneScape: Dragonwilds | yes 4019830 anon, W/L | none | n/a | none known | S | 3 |
| 62 | Dune: Awakening | experimental self-host (Windows Pro + Hyper-V, Funcom token) | none | n/a | yes (online service) | L | 3 |
| 63 | Grounded 2 | no official (community "Lantern") | Nexus | UE4SS | none | n/a | 3 |
| 64 | Subnautica 2 | no (host-based, Early Access) | Nexus | BepInEx/UE4SS (community) | none | M | 3 |
| 65 | Killing Floor 3 | not yet (official servers only) | Nexus (client cosmetic) | n/a | EAC | n/a | 3 |
| 66 | Dyson Sphere Program | no (Nebula mod, host-based) | Thunderstore | BepInEx | none | S (after Valheim) | 3 |
| 67 | Content Warning | no (host-based) | Thunderstore, Workshop | BepInEx / built-in | none | S (after Valheim) | 3 |
| 68 | Deep Rock Galactic | no (host-based) | mod.io (in-game, official) | built-in | none | S | 3 |
| 69 | Cities: Skylines I / II | no | Steam Workshop (I), Paradox Mods (II) | Harmony / built-in | none | M | 3 |
| 70 | Stormworks | yes 1247090 anon, W (Wine) | Steam Workshop | built-in Lua | none | S | 3 |
| 71 | Kerbal Space Program | community (Luna Multiplayer) | SpaceDock, CurseForge, GitHub | CKAN metadata | none | M | 3 |
| 72 | Assetto Corsa Competizione | yes 1430110 login, W | liveries only | n/a | none | S | 3 |
| 73 | Assetto Corsa EVO | yes 4564210 login (since v0.6), W | early official modding | built-in | verify | M | 3 |
| 74 | Team Fortress 2 | yes 232250 anon, W/L | Workshop maps | SourceMod | VAC | S | 3 |
| 75 | Insurgency: Sandstorm | yes 581330 anon, W/L | mod.io | built-in (UE) | EAC | M | 3 |
| 76 | Squad | yes 403240 anon, W/L | Steam Workshop | built-in (UE) | EAC; licensed servers | M | 3 |
| 77 | SCP: Secret Laboratory | yes 996560 anon, W/L | GitHub plugin repos | LabAPI, EXILED | own | S | 3 |
| 78 | Mordhau | yes 629800 anon, W/L | mod.io | built-in | EAC | S | 3 |
| 79 | s&box | engine-hosted | sbox.game | built-in (C#) | own | n/a | 3 |
| 80 | Mount & Blade II: Bannerlord | yes 1863440 anon (MP modes only), W/L | Nexus, Steam Workshop | BLSE/Harmony | none | M | 3 |
| 81 | Skyrim SE/AE (+ Skyrim Together) | community (Skyrim Together Reborn) | Nexus | SKSE, MO2/Vortex style | none | L | 3 |
| 82 | Fallout 4 / New Vegas | no (single player) | Nexus | F4SE / NVSE | none | L | 3 |
| 83 | Cyberpunk 2077 | no (single player) | Nexus | REDmod, CET, RED4ext | none | L | 3 |
| 84 | Paradox grand strategy (Stellaris, HOI4, EU) | no (host-based MP) | Steam Workshop, Paradox Mods | built-in (playsets) | none | M | 3 |
| 85 | Civilization VI / VII | no (host-based MP) | Steam Workshop, CivFanatics | built-in | none | M | 3 |
| 86 | Total War: Warhammer III | no (host-based MP) | Steam Workshop | built-in (packs) | none | M | 3 |
| 87 | FiveM / RedM (GTA V / RDR2 community servers) | yes (Cfx.re server, license key), W/L | Cfx forums, Tebex, GitHub | Cfx resources | Cfx client checks | L | 3 |
| 88 | Elden Ring (Seamless Co-op) | no | Nexus | ModEngine2, Seamless Co-op | EAC | n/a | Excluded |
| 89 | Helldivers 2 | no | n/a | n/a | nProtect GameGuard (kernel) | n/a | Excluded |
| 90 | Escape from Tarkov (incl. SPT) | no (SPT is an offline emulator) | SPT Hub | SPT | BattlEye | n/a | Excluded |
| 91 | Battlefield 6 (Portal) | official-only Portal servers | n/a | n/a | Javelin (kernel) | n/a | Excluded |
| 92 | Call of Duty, Valorant, THE FINALS, Arena Breakout, AION 2, Apex, Fortnite, Marvel Rivals, PUBG, R6 Siege, Deadlock | no | n/a | n/a | kernel/online | n/a | Excluded |
| 93 | Dead by Daylight | no | n/a (mods = bans) | n/a | EAC | n/a | Excluded |
| 94 | Chivalry 2 | community "Unchained" only | Unchained | Unchained | EAC | n/a | Excluded |
| 95 | Hell Let Loose | licensed hosts only | none | n/a | EAC | n/a | Excluded |
| 96 | GTA Online / Sea of Thieves / Once Human | no | n/a | n/a | BattlEye / EAC, online-only | n/a | Excluded |

