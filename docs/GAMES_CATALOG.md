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

## Per-game notes

### Already decided

#### 1. Project Zomboid (Decided)
- **Server**: SteamCMD 380870, anonymous, W/L. Ports 16261-16262/UDP. `servertest.ini`, `servertest_SandboxVars.lua`, `servertest_spawnregions.lua`. RCON (Source protocol) on 27015 when set.
- **Mods**: Steam Workshop (`WorkshopItems=` + `Mods=` in the ini). Sync: *server pushes* (clients download Workshop items on join).
- **Saves**: `Zomboid/Saves/Multiplayer/<server>`, `Zomboid/db/<server>.db`. Covered by Knox's backups/rollback.
- **Tools we compete with**: Knox Launcher (ours), WindowsGSM, LinuxGSM, AMP.

#### 2. WorldBox (Decided)
- **Server**: none; co-op is host-based. **Mods**: NeoModLoader + our suite mods, Steam Workshop for some. Port from WorldBox Studio.

#### 3. Valheim (Decided, next)
- **Server**: SteamCMD 896660, anonymous, W/L. Ports 2456-2457/UDP (+2458 with crossplay). Configured only by launch args (`-name -port -world -password -public -savedir -crossplay -modifier ...`) plus `adminlist.txt`, `bannedlist.txt`, `permittedlist.txt`. No RCON (BepInEx mods add one).
- **Mods**: Thunderstore (main), Nexus. BepInExPack_Valheim. Public Thunderstore API, no key. Sync: *must match* for most mods; server-side-only mods exist (ServerSync-based mods push config). Crossplay must be off for modded servers.
- **Configs**: BepInEx `.cfg` files per mod (ini-like), world modifiers via args. **Saves**: `worlds_local/<world>.db` + `.fwl`; the server makes its own rolling backups (`-backups` args).
- **Tools**: r2modman, Gale, Thunderstore Mod Manager (Overwolf), Vortex, WindowsGSM, LinuxGSM, AMP.

### Tier 1

#### 4. Palworld (Tier 1)
- **Server**: SteamCMD 2394010, anonymous, W/L. Ports 8211/UDP game, 27015/UDP query, 8212/TCP REST API, 25575/TCP RCON (REST API is the modern admin path). Config `Pal/Saved/Config/<Platform>Server/PalWorldSettings.ini`. Official docs at docs.palworldgame.com (now versioned at 1.0.x). 1.0 (10 July 2026) added server clustering.
- **Mods**: UE4SS (Lua/C++) and pak mods from Nexus and CurseForge; since 1.0 an official Steam Workshop path, but only on the **Windows** dedicated server and labelled experimental (`Mods/Workshop` + `Mods/PalModSettings.ini`). Pocketpair forbids mods on official servers (account suspension risk), so modded play must be on private/dedicated servers. Sync: *must match* for anything content-bearing; some server-side UE4SS mods are *server-only*.
- **Configs**: `PalWorldSettings.ini` stores everything in one `OptionSettings=(...)` line with ~80 keys. Very painful by hand; one of the best showcases for the schema editor. Copy from `DefaultPalWorldSettings.ini`.
- **Saves**: `Pal/Saved/SaveGames/0/<world-guid>/` (`Level.sav`, `Players/*.sav`). Moving a co-op world to a dedicated server needs a GUID fix-up (community tools exist). Back up whole folder while stopped or after REST `save`.
- **Anti-cheat**: none on Steam; risk is only the official-server mod rule.
- **Tools**: PalServer GUI tools on Nexus, Palworld Server Manager, PalGuard (anti-cheat plugin), WindowsGSM, LinuxGSM, AMP, Pterodactyl eggs.
- **Popularity**: very high (still one of the most hosted games). **Effort**: M (REST client + ini schema + Workshop on Windows + UE4SS installer). Named by the user.
- **Tier 1**: huge friend-group game, painful config, server + mods both valuable.

#### 5. 7 Days to Die (Tier 1)
- **Server**: SteamCMD 294420, anonymous, W/L. Ports 26900/TCP+UDP, 26901-26903/UDP; web dashboard 8080, telnet 8081 (admin console). `serverconfig.xml` (passed with `-configfile=`), `serveradmin.xml` for admins/whitelist/bans. Game is on the **V3.x** branch in late 2026 (V3.0 "Dead Hot Summer"); modded servers often pin an older branch with `-beta`.
- **Mods**: Nexus, 7daystodiemods.com, the official forums; overhauls (Darkness Falls, Undead Legacy, Rebirth) are distributed by authors. XML-only "modlets" in `Mods/` are pushed from server to clients; mods with DLLs (Harmony) or custom assets must be installed on every client. Sync: mixed (*server pushes* for XML modlets, *must match* for DLL/asset mods).
- **Anti-cheat**: EAC. `EACEnabled=false` in `serverconfig.xml` is required for DLL mods; turning it off blocks console crossplay. No ban risk for private servers with EAC off.
- **Configs**: big XML with dozens of properties; mods are configured by editing their XML. **Saves**: `%APPDATA%/7DaysToDie/Saves/<World>/<GameName>/` and `GeneratedWorlds/` (configurable via `UserDataFolder`/`SaveGameFolder`). Back up while stopped or after `saveworld`.
- **Tools**: 7D2D Mod Launcher, CSMM / Allocs server fixes (web map), WindowsGSM, LinuxGSM, AMP.
- **Popularity**: high, a classic friend-group game. **Effort**: M (XML schema, telnet client, branch pinning, overhaul installers). Named by the user.

#### 6. Satisfactory (Tier 1)
- **Server**: SteamCMD 1690800, anonymous, W/L. Ports 7777/TCP+UDP (game + HTTPS API) and 8888/TCP (reliable port in 1.x). Server is claimed and configured in-game or through the built-in **HTTPS API** (`/api/v1`, bearer token; documented spec at satisfactory-oas.github.io). Engine/Game ini for advanced tuning.
- **Mods**: ficsit.app (Satisfactory Mod Repository), GraphQL API open for reads (smr-api on GitHub). Loader SML. Dedicated-server mod support exists; SMM can install to a server over SFTP and has a "server compatible" filter. Sync: *must match* (SML refuses mismatched mod sets).
- **Configs**: mostly API-driven; little ini pain, but the API makes a great "server settings" page. **Saves**: `%LOCALAPPDATA%/FactoryGame/Saved/SaveGames/server` (Win) or `~/.config/Epic/FactoryGame/Saved/SaveGames/server` (Linux); API can download/upload saves.
- **Anti-cheat**: none. **Tools**: Satisfactory Mod Manager (SMM), the in-game Server Manager, WindowsGSM, LinuxGSM, AMP.
- **Popularity**: high with co-op builders. **Effort**: M (HTTPS API client, ficsit.app provider). Named by the user.

#### 7. Terraria + tModLoader (Tier 1)
- **Server**: vanilla server ships with the game and as a free zip on terraria.org (Steam 105600 needs login); TShock (open source) for an admin/plugin layer with a REST API. tModLoader is a separate free Steam app (1281930); its server installs via SteamCMD with a Steam login or from GitHub releases using tML's `DedicatedServerUtils` script. W/L/mac. Port 7777/TCP. `serverconfig.txt` (key=value).
- **Mods**: tModLoader mods on Steam Workshop (tML app); the in-game mod browser. Sync: *server pushes* (tML clients download the server's enabled mods on join), which makes share codes easy. TShock plugins are *server-only*.
- **Status note**: Terraria 1.4.5 ("Bigger and Boulder") shipped 27 Jan 2026. As of Nov 2026 tModLoader has **not** been ported to 1.4.5 yet, so modded play stays on tML's 1.4.4 build while vanilla moved on. Plan for two separate installs.
- **Configs**: simple text config, per-mod JSON configs in `ModConfigs/`. **Saves**: `Documents/My Games/Terraria/Worlds` (`.wld`), tML in `.../Terraria/tModLoader/Worlds` (`.wld` + `.twld`). Small, easy to snapshot.
- **Anti-cheat**: none. **Tools**: tModLoader itself, TShock, WindowsGSM, LinuxGSM, AMP.
- **Popularity**: very high and evergreen. **Effort**: S (Workshop and SteamCMD reuse). Named by the user.

#### 8. Minecraft: Java Edition (Tier 1)
- **Server**: not on Steam. Vanilla jar from Mojang's version manifest; Paper/Purpur (plugins), Fabric/NeoForge/Forge/Quilt (mods) via their installers. W/L/mac, needs a Java runtime (26.1 requires Java 25). Port 25565/TCP, RCON 25575, query optional. `server.properties`, `ops.json`, `whitelist.json`, `banned-*.json`; Paper adds `paper-global.yml` etc.
- **Version note**: Mojang moved to year-based versions (26.1, snapshots from Dec 2025) and ships **unobfuscated** builds, which simplifies loaders.
- **Mods**: Modrinth (open REST API, no key, needs a User-Agent; `.mrpack` modpack format is a ready-made share code) and CurseForge (API key by application; must honour authors' `allowModDistribution` opt-out). Sync: *must match* for mods; *server-only* for Paper plugins and server-side Fabric mods.
- **Configs**: many small files; mod configs in TOML/JSON5/YAML. **Saves**: `world/` (+ `world_nether`, `world_the_end` on Paper). Use `save-off`/`save-all` via RCON for live backups.
- **Anti-cheat**: none (server plugins only). **Tools**: Prism Launcher, Modrinth App, CurseForge app, ATLauncher, Crafty Controller, MCSManager, PufferPanel, Pterodactyl, AMP. Heavy competition.
- **Popularity**: the largest friend-group game there is. **Effort**: L (Java runtime manager, several loaders, two mod providers, client instances). Big reach, but we must be clearly better than Prism/Modrinth at "join my setup".

#### 9. Hytale (Tier 1)
- **Server**: Early Access since Jan 2026. Official `HytaleServer.jar` + `Assets.zip`, fetched with Hypixel's `hytale-downloader` (OAuth login, cached credentials). Java 25, x64 or arm64, W/L/mac. Port 5520/**UDP** (QUIC). First boot needs `/auth login device` (code at accounts.hytale.com/device). LinuxGSM already has `hytserver`.
- **Mods**: CurseForge is the official mod platform (hytale.curseforge.com). Plugins (`.jar`) and asset packs (`.zip`) go in `mods/`; "early plugins" in `earlyplugins/` need `--accept-early-plugins`. Update 3 added server-side version checks for plugins/asset packs. Hytale is designed around server-side modding (content is sent to clients), so sync is largely *server pushes* (verify per mod type).
- **Configs**: JSON (`config.json`, permissions, whitelist). **Saves**: universe/world folders under the server directory (verify exact layout per version).
- **Anti-cheat**: none known. **Tools**: CurseForge app, ModSync (community plugin), hosting panels.
- **Popularity**: very high at launch, friend-group focused. **Effort**: M (non-Steam downloader with OAuth, Java runtime shared with Minecraft, CurseForge provider). Good fit because the CurseForge block also serves Minecraft and ARK SA.

#### 10. Don't Starve Together (Tier 1)
- **Server**: SteamCMD 343050, anonymous, W/L/mac. Runs one process per shard (Master + Caves). Ports 10999/11000/UDP per shard plus Steam ports (`master_server_port`, `authentication_port`). Needs `cluster_token.txt` from the player's Klei account. `cluster.ini`, per-shard `server.ini`, `worldgenoverride.lua`, `leveldataoverride.lua`, `modoverrides.lua`, `dedicated_server_mods_setup.lua`, `adminlist.txt`.
- **Mods**: Steam Workshop. Sync: *server pushes* (clients get Workshop mods on join). Server-only mods are flagged in `modinfo.lua`.
- **Configs**: Lua tables for world gen and mod options; mod options live in `modinfo.lua` `configuration_options`, which is a schema we can parse for the editor.
- **Saves**: `Documents/Klei/DoNotStarveTogether/<Cluster>/Master|Caves/save/`; rollback via in-game `c_rollback` or snapshot copies.
- **Anti-cheat**: none. **Tools**: Klei's in-game host, DST Dedicated Server tool, WindowsGSM, LinuxGSM, AMP.
- **Popularity**: high and steady. **Effort**: S (two processes, Lua configs; Workshop reuse from PZ). Strong share-code fit.

#### 11. Rust (Tier 1)
- **Server**: SteamCMD 258550, anonymous, W/L. Ports 28015/UDP game, 28016/TCP WebRCON, 28017 query, 28082 Rust+ app. Configured by `+server.*` launch args and `server/<identity>/cfg/server.cfg`, `users.cfg`. Forced monthly wipes on the first Thursday.
- **Mods**: server-side only. Oxide/uMod (umod.org, has a public plugin search API) or Carbon (carbonmod.gg; Oxide-compatible; documented on Facepunch's wiki; cannot run alongside Oxide). Codefling for paid plugins. Sync: *server-only* (clients stay vanilla), so share codes are just "server address + password".
- **Anti-cheat**: EAC on the client. Client mods mean bans; we only manage server plugins.
- **Configs**: plugin configs are JSON in `oxide/config` or `carbon/configs`; server convars. **Saves**: `server/<identity>/` (`.map`, `.sav`, blueprints db); wipe tooling is a feature (map wipe vs. BP wipe).
- **Tools**: RustAdmin, Rust Server Manager, Carbon panel, WindowsGSM, LinuxGSM, AMP.
- **Popularity**: very high; friend groups run PvE/modded servers. **Effort**: M (WebRCON client, Oxide/Carbon provider, wipe scheduler).

#### 12. Enshrouded (Tier 1)
- **Server**: SteamCMD 2278520, anonymous, Windows only; on Linux use Wine/Proton and `+@sSteamCmdForcePlatformType windows`. Port 15636-15637/UDP (query 15637). `enshrouded_server.json` (name, password roles/groups, slots, game settings presets and custom settings). No RCON.
- **Status**: 1.0 released 15 Oct 2026. No official mod support or Workshop; community loaders (EML v0.2+, ShroudForge) and mods like Creative Mode work on dedicated servers but are unsupported by Keen.
- **Configs**: JSON, moderate size; game-setting presets are a good fit for the editor. **Saves**: `savegame/` next to the server (configurable), with the server's own rolling backups.
- **Anti-cheat**: none. **Tools**: WindowsGSM, AMP, docker images.
- **Popularity**: high with co-op groups. **Effort**: S (SteamCMD + JSON + Wine runner). Tier 1 for server and config, mods stay "advanced".

#### 13. Factorio (Tier 1)
- **Server**: headless build downloaded from factorio.com without login (W/L/mac); the Steam app 427520 needs a login. Port 34197/UDP. `server-settings.json`, `map-gen-settings.json`, `map-settings.json`, `server-adminlist.json`, `server-whitelist.json`; RCON via `--rcon-port/--rcon-password`.
- **Mods**: Factorio Mod Portal (mods.factorio.com) with a public API for search and metadata; downloads need the player's username + token (from their factorio.com account). Sync: *must match*, but the game itself offers "sync mods with server" on join, so share codes are easy.
- **Configs**: clean JSON; mod settings stored in `mod-settings.dat` (binary, editable with known format). **Saves**: `saves/*.zip`; autosaves built in.
- **Anti-cheat**: none. **Tools**: in-game mod manager, Factorio Server Manager (OpenFactorioServerManager), LinuxGSM, AMP.
- **Popularity**: high among builders (2.0/Space Age). **Effort**: S.

#### 14. Lethal Company (Tier 1)
- **Server**: none; one player hosts. **Mods**: Thunderstore (largest community there), BepInEx. Sync: *must match* for almost everything. r2modman/Gale profile **share codes already exist** (Thunderstore's legacy profile endpoint), which proves the model and gives us a compatible import format.
- **Configs**: BepInEx `.cfg` per mod. **Saves**: `LocalLow/ZeekerssRBLX/Lethal Company/` (small).
- **Anti-cheat**: none. **Tools**: r2modman, Gale, Thunderstore App (Overwolf).
- **Popularity**: very high in the friend-group "chaos co-op" genre. **Effort**: S once the Valheim Thunderstore/BepInEx provider exists. Tier 1 because it is nearly free.

#### 15. R.E.P.O. (Tier 1)
- Same model as Lethal Company: host-based, Thunderstore + BepInEx, *must match*. Very popular since 2025 with friend groups; ships on the same provider. **Effort**: S after Valheim.

#### 16. Assetto Corsa (Tier 1)
- **Server**: official `acServer` from SteamCMD 302550 (needs a Steam login that owns AC 244210; the Windows depot also contains a Linux binary). Ports 9600/TCP+UDP and 8081/TCP (HTTP). `cfg/server_cfg.ini`, `cfg/entry_list.ini`. Popular replacement: **AssettoServer** (open source, .NET, W/L) with AI traffic, weather, Lua plugins and extra security, configured via `extra_cfg.yml`; best for free-roam/cruising, while the Kunos server suits race weekends.
- **Mods**: cars and tracks from RaceDepartment/Overtake.gg, author Patreons, and many paid/closed mods. No central API. Content Manager (CM) + Custom Shaders Patch (CSP) are the de facto client stack; CM can download missing server content when the server publishes download links. Sync: *must match* (server checks car/track checksums).
- **Configs**: ini files, entry lists per car/skin; CM builds presets. **Saves**: none (results JSON only).
- **Anti-cheat**: none. **Tools**: Content Manager (Full version for server presets), Assetto Server Manager (JustaPenguin), AssettoServer, emperorservers, LinuxGSM.
- **Popularity**: very high in sim-racing friend groups. **Effort**: M (two server flavours, content packaging without an API). Named by the user.

#### 17. Abiotic Factor (Tier 1)
- **Server**: SteamCMD 2857200, anonymous, Windows only (Wine on Linux). Ports 7777/UDP, 27015/UDP. Launch args + `Admin.ini` + `SandboxSettings.ini` (world-specific). 1.0 is out; friend groups of up to six.
- **Mods**: a hosting guide reports official mod.io support since Community Update #5 with `-Mods=<ids>` and `-ModioToken=<token>` launch args; not confirmed in developer docs, verify. Otherwise pak mods from Nexus. Sync: *must match*.
- **Configs**: ini, moderate. **Saves**: `AbioticFactor/Saved/SaveGames/Server/Worlds/<World>/`.
- **Anti-cheat**: none. **Tools**: WindowsGSM, AMP, docker images.
- **Popularity**: high ("sleeper hit" co-op). **Effort**: S.

### Tier 2

#### 18. Minecraft: Bedrock Edition (Tier 2)
- **Server**: Bedrock Dedicated Server zip from minecraft.net (W/L, no Steam). Ports 19132/19133/UDP. `server.properties`, `allowlist.json`, `permissions.json`. No RCON; admin through stdin.
- **Mods**: add-ons (behavior/resource packs) from CurseForge (Bedrock section) and MCPEDL; Marketplace content is DRM'd and cannot be redistributed. Sync: *server pushes* resource/behavior packs.
- **Saves**: `worlds/<name>/` (LevelDB). Use `save hold`/`save query`/`save resume` for live backups.
- **Tools**: hosting panels, MCSManager, Crafty, AMP. **Effort**: M. Popular with console/mobile friends; Tier 2 because Java is the bigger PC scene.

#### 19. ARK: Survival Ascended (Tier 2)
- **Server**: SteamCMD 2430930, anonymous, Windows only; no native Linux build (Wine/Proton works, community installers exist). Port 7777/UDP, RCON 27020/TCP. `GameUserSettings.ini` + `Game.ini` (very large; Game.ini overrides are a pain by hand). Crossplay with consoles.
- **Mods**: CurseForge (in-game browser; ASA is not in the CurseForge desktop app). Server lists mod ids with `-mods=`, downloads them itself; clients download in-game. Mixed console servers need console-flagged mods. Server plugins via AsaApi (community). Sync: *server pushes*.
- **Saves**: `ShooterGame/Saved/SavedArks/<Map>/`; cluster data for transfers.
- **Anti-cheat**: BattlEye (servers can run `-NoBattlEye`); modding is official, so no ban risk using CurseForge mods.
- **Tools**: ASA Server Manager (community), Ark Server Manager, AMP, WindowsGSM.
- **Popularity**: high. **Effort**: L (huge ini schema, multi-map clusters, Wine on Linux, heavy RAM). Strong value but expensive.

#### 20. ARK: Survival Evolved (Tier 2)
- **Server**: SteamCMD 376030, anonymous, W/L. Ports 7777-7778/UDP, 27015 query, RCON 27020. Same ini files as ASA. Steam Workshop mods (`ActiveMods=`, `-automanagedmods`). Sync: *must match* via Workshop subscriptions. BattlEye. **Effort**: M once ASA's ini schema exists. Still played by older friend groups.

#### 21. Conan Exiles (Tier 2)
- **Server**: SteamCMD 443030, anonymous. Since **Conan Exiles Enhanced (May 2026)** the server ships a native Linux build alongside Windows (the `conan-exiles-legacy` branch stays UE4/Windows only). Ports 7777/UDP game, 7778/UDP, 27015 query, 25575 RCON. `ServerSettings.ini`, `Engine.ini`, `Game.ini`.
- **Mods**: Steam Workshop; `Mods/modlist.txt` order matters. Sync: *must match* (clients must subscribe; mismatch kicks). BattlEye optional on server.
- **Saves**: `ConanSandbox/Saved/game.db` (SQLite) + backups. **Tools**: WindowsGSM, AMP, Conan Exiles Server Manager (community). **Effort**: M.

#### 22. V Rising (Tier 2)
- **Server**: SteamCMD 1829350, anonymous, Windows only (Wine on Linux). Ports 9876-9877/UDP. `ServerHostSettings.json`, `ServerGameSettings.json` (clean JSON, nice for the editor). RCON optional (enable in host settings).
- **Mods**: Thunderstore, BepInExPack V Rising (IL2CPP); VampireCommandFramework for admin commands. Most mods are *server-only*; client mods need EAC off and break on every patch.
- **Saves**: `.../VRisingServer/Saves/v4/<name>/` (or `-persistentDataPath`). Autosaves rolling.
- **Anti-cheat**: EAC on the client. **Tools**: r2modman/Gale, WindowsGSM, AMP. **Effort**: M (Wine + BepInEx on Wine). Good second Thunderstore server game after Valheim.

#### 23. Core Keeper (Tier 2)
- **Server**: SteamCMD 1963720, anonymous, W/L. Joins by Game ID over Steam relay, or direct IP with `-port` (LinuxGSM uses 1234). `ServerConfig.json` (world name, seed, mode, max players).
- **Mods**: mod.io (official) and Steam Workshop since 1.3 (Sept 2026). The dedicated server has **no** mod.io/Workshop integration: mod files must be copied into `CoreKeeperServer_Data/StreamingAssets/Mods`. Sync: *must match*. The hub can fix the manual copy step.
- **Saves**: `AppData/LocalLow/Pugstorm/Core Keeper/DedicatedServer/worlds/`. **Effort**: S.

#### 24. Sons of the Forest (Tier 2)
- **Server**: SteamCMD 2465200, anonymous, Windows only (Wine). Ports 8766/UDP game, 27016/UDP query, 9700/UDP blob sync. `dedicatedserver.cfg` (JSON) + `ownerswhitelist.txt`, `-userdatapath`.
- **Mods**: RedLoader (sotf-mods.com, Nexus). Few server-side mods; RedLoader ≥0.8 reportedly freezes under Wine. Sync: *must match*.
- **Saves**: `<userdata>/Saves/`. **Effort**: M. Popular, but the mod side is weak.

#### 25. Icarus (Tier 2)
- **Server**: SteamCMD 2089300, anonymous, Windows only (Wine). Ports 17777/UDP game, 27015 query. `ServerSettings.ini`; prospects are JSON. Weekly patches.
- **Mods**: unofficial pak mods (Icarus Mod Manager, Nexus) in `Icarus/Content/Paks/mods`. Sync: *must match*. **Saves**: `Icarus/Saved/PlayerData/DedicatedServer/Prospects/`. **Effort**: M.

#### 26. Soulmask (Tier 2)
- **Server**: SteamCMD 3017300 (Linux) / 3017310 (Windows), anonymous. Ports 8777/UDP game, 27015 query, 18888 echo/telnet admin port. Launch args (`-PSW`, `-adminpsw`, `-MaxPlayers`, `-backup` options) + game settings. 1.0 shipped 10 Apr 2026.
- **Mods**: Steam Workshop (Modkits); `-mod="id1,id2"`; server prompts clients to download. Sync: *server pushes* (Workshop only). **Saves**: `WS/Saved/Worlds/Dedicated/<level>/world.db`. **Effort**: M.

#### 27. Necesse (Tier 2)
- **Server**: SteamCMD 1169370, anonymous, W/L (Java bundled). Port 14159/UDP. Launch args + `cfg/server.cfg`. 1.0 since Oct 2025.
- **Mods**: Steam Workshop. Server refuses clients with a different mod list. Sync: *must match*. **Saves**: `%APPDATA%/Necesse/saves` (or `-localdir`). **Effort**: S.

#### 28. Vintage Story (Tier 2)
- **Server**: own download (public CDN, W/L/mac, .NET). Port 42420/TCP+UDP. `serverconfig.json`; RCON-like console; whitelist/roles in config.
- **Mods**: VS ModDB (mods.vintagestory.at) with an open v1 API (list, search, by mod id). Clients download missing mods from the server on join. Sync: *server pushes*.
- **Saves**: `Saves/*.vcdbs` (SQLite). **Tools**: VS Launcher, in-game mod manager, LinuxGSM. **Effort**: S. Niche but very friend-group oriented.

#### 29. Unturned (Tier 2)
- **Server**: SteamCMD 1110390, anonymous, W/L. Ports 27015-27017. `Servers/<name>/Server/Commands.dat`, `Config.json`, `WorkshopDownloadConfig.json`. GSLT for internet listing.
- **Mods**: Steam Workshop (maps, items) with *server pushes*; RocketMod/OpenMod plugins are *server-only*. BattlEye on clients. **Saves**: `Servers/<name>/Level`, `Players`. **Effort**: M.

#### 30. DayZ (Tier 2)
- **Server**: SteamCMD 223350, **login required** (account owning DayZ), W/L (Linux server is experimental). Ports 2302-2305/UDP. `serverDZ.cfg`; mission files in `mpmissions/`; BattlEye RCON in `battleye/beserver_x64.cfg`.
- **Mods**: Steam Workshop; `-mod=@A;@B`, keys copied to `keys/`. Sync: *must match* (DZSA Launcher automates this on the client). BattlEye: mods are official and allowed.
- **Saves**: `mpmissions/<mission>/storage_1/`. **Effort**: M (keys, load order, mission files).

#### 31. Barotrauma (Tier 2)
- **Server**: SteamCMD 1026340, anonymous, W/L. Ports 27015-27016/UDP. `serversettings.xml`, `clientpermissions.xml`. Mods from Steam Workshop; clients download required mods on join (*server pushes*). LuaCsForBarotrauma for scripted mods. **Saves**: campaign saves in `Multiplayer/`. **Effort**: S.

#### 32. Space Engineers (Tier 2)
- **Server**: SteamCMD 298740, anonymous, Windows only (Wine). Port 27016/UDP; remote API 8080. `SpaceEngineers-Dedicated.cfg` (XML), world `Sandbox_config.sbc`.
- **Mods**: Steam Workshop and mod.io (mod.io needs crossplay on). Torch server wrapper adds plugins. Sync: *server pushes*. **Saves**: world folders (`Sandbox.sbc`, `.sbs`). **Effort**: M. Space Engineers 2 has no dedicated server yet (Early Access since Jan 2025; mod.io-first).

#### 33. PEAK (Tier 2)
- Host-based, Thunderstore + BepInEx, *must match*. Popular in 2025-26 friend groups. **Effort**: S after Valheim.

#### 34. Risk of Rain 2 (Tier 2)
- Dedicated server exists (SteamCMD 1180760, anonymous, Windows) but most groups host in-game. Thunderstore (one of its largest communities) + BepInEx; *must match*. **Effort**: S after Valheim.

#### 35. Schedule I (Tier 2)
- Host-based co-op, no dedicated server. MelonLoader; Thunderstore and Nexus. Two game branches (IL2CPP main vs. Mono alternate) need different mod builds; avoid MelonLoader 0.7.1. Sync: *must match*. **Effort**: M (MelonLoader installer + branch detection; Thunderstore reuse).

#### 36. RimWorld (Tier 2)
- No server; the community Multiplayer mod (rwmt) does host-based co-op. Steam Workshop + GitHub mods; Harmony. Load order in `ModsConfig.xml` is the main pain. Sync: *must match* (Multiplayer checks). **Tools**: RimSort, RimPy. **Effort**: M (load-order sorter). Good share-code fit for modlists even without multiplayer.

#### 37. Stardew Valley (Tier 2)
- No official server (hosted "servers" run the full game as host with SMAPI mods). SMAPI; Nexus (main), ModDrop, CurseForge. Content Patcher packs. Sync: *must match* for content mods. 1.7 expected 2027 and will break SMAPI mods until updated. **Tools**: Stardrop, Vortex. **Effort**: M (Nexus provider).

#### 38. Farming Simulator 25 (Tier 2)
- **Server**: GIANTS dedicated server, installed with a dedicated-server licence key from the game purchase, Windows (Wine on Linux unsupported). Game port 10823; web admin 8080/HTTP, 8443/HTTPS. `dedicatedServer.xml`, `dedicatedServerConfig.xml`.
- **Mods**: official ModHub (activate from the web UI) or uploaded zips. Clients download mods from the server in the join dialog (*server pushes*). **Saves**: `savegame1..20` in the profile. **Effort**: M (web admin wrapper or own UI).

#### 39. BeamNG.drive via BeamMP (Tier 2)
- **Server**: BeamMP server (open source, GitHub releases, W/L), port 30814/TCP+UDP, `ServerConfig.toml`, AuthKey from BeamMP Keymaster for public listing. Free for non-commercial use.
- **Mods**: BeamNG repository (no public API known) and BeamMP resources. Client mods in `Resources/Client` are pushed to players on join (*server pushes*); Lua server plugins in `Resources/Server`. **Effort**: M.

#### 40. Euro Truck Simulator 2 / American Truck Simulator (Tier 2)
- **Server**: SteamCMD 1948160 (ETS2) / 2239530 (ATS), anonymous, W/L. Convoy servers; `server_config.sii` plus `server_packages.sii/.dat` exported from a client (`export_server_packages`) so DLC/mod set match. Ports 27015/27016.
- **Mods**: Steam Workshop + SCS forum + sites. Sync: *must match*. TruckersMP is a separate, unrelated multiplayer. **Effort**: M.

#### 41. Counter-Strike 2, community server only (Tier 2)
- **Server**: SteamCMD 730 (same id as the game), anonymous, W/L. Port 27015, GSLT required. `cfg/server.cfg`, gamemode cfgs, `+host_workshop_map`/collections.
- **Mods**: server-side only: Metamod:Source + CounterStrikeSharp (C#) or SwiftlyS2. SourceMod does not support CS2. Sync: *server-only* (Workshop maps are pushed).
- **Anti-cheat / policy**: VAC. **No client mods** (excluded). Valve GSLT-bans operators whose plugins hand out unowned skins/knives/ranks ("fake inventories"); those operators also get a matchmaking cooldown. We must not ship or suggest such plugins.
- **Tools**: LinuxGSM, WindowsGSM, AMP, DatHost-style hosts. **Effort**: S with a generic Source/SteamCMD template. Named by the user.

#### 42. Garry's Mod (Tier 2)
- **Server**: SteamCMD 4020, anonymous, W/L. Port 27015. `server.cfg`, `+host_workshop_collection`, `+gamemode`. Lua addons; ULX/ULib admin. Workshop content pushed to clients (*server pushes*), FastDL for non-Workshop. VAC (server Lua is fine). Successor s&box launched Apr 2026 to mixed reviews (reportedly going free-to-play). **Effort**: M.

#### 43. Left 4 Dead 2 (Tier 2)
- **Server**: SteamCMD 222860, anonymous, W/L. Port 27015. `server.cfg`; SourceMod/Metamod plugins (*server-only*); Workshop VPKs must be copied to the server `addons/` and clients subscribe (*must match* for maps). VAC. **Effort**: S with the Source template.

#### 44. Killing Floor 2 (Tier 2)
- **Server**: SteamCMD 232130, anonymous, W/L. Ports 7777/UDP, 27015 query, 8080 web admin. `KFGame.ini`, `KFEngine.ini` (Workshop subscriptions under `[OnlineSubsystemSteamworks.KFWorkshopSteamworks]`); clients get Workshop maps on join. VAC. Killing Floor 3 has no dedicated servers yet. **Effort**: S.

#### 45. Arma 3 (Tier 2)
- **Server**: SteamCMD 233780, **login required**, W/L. Ports 2302-2306/UDP. `server.cfg`, `basic.cfg`, `-mod=`/`-servermod=`, keys in `keys/`. BattlEye RCON.
- **Mods**: Steam Workshop (ACE, CBA, RHS, Antistasi...). Sync: *must match*; modpack HTML presets from the launcher are an existing share format. BattlEye; mods are official. **Tools**: Arma 3 Launcher, FAST2, Swifty, A3Sync. **Effort**: M.

#### 46. Arma Reforger (Tier 2)
- **Server**: SteamCMD 1874900, anonymous, W/L. Ports 2001/UDP game, 17777 A2S, RCON configurable. Single JSON config (`-config`), `mods` array with id/name/version.
- **Mods**: Bohemia's own Workshop (reforger.armaplatform.com), downloaded automatically by server and clients (*server pushes*). BattlEye. Arma 4 is not out (fan listings say ~2027). **Effort**: S.

#### 47. Baldur's Gate 3 (Tier 2)
- Host-based co-op, no server. In-game mod manager (mod.io, since Patch 7) plus Nexus mods and the BG3 Script Extender; `modsettings.lsx` load order. Sync: *must match* (co-op checks mod list). **Tools**: BG3 Mod Manager, Vortex. **Effort**: M. Good share-code fit for co-op campaigns.

### Tier 3

Short notes; each is cheap only once the matching shared block exists, or is niche, early, or lacks a server.

#### 48. The Forest
SteamCMD 556450, anonymous, Windows (Wine). Ports 8766, 27015-27016/UDP. `config.cfg`. ModAPI mods (*must match*). Superseded by Sons of the Forest. Effort S.

#### 49. Empyrion: Galactic Survival
SteamCMD 530870, anonymous, Windows (Wine). Ports 30000-30004. `dedicated.yaml`. Workshop scenarios (Reforged Eden) pushed to clients. EAC can be disabled per server. Effort M.

#### 50. Eco
SteamCMD 739590, anonymous, W/L. Ports 3000/UDP game, 3001/TCP web admin. JSON-ish `Configs/*.eco`; needs a Strange Loop user token. Mods via mod.io/C# server mods. Effort M.

#### 51. Astroneer
SteamCMD 728470, anonymous, Windows (Wine). Port 7777/UDP. `AstroServerSettings.ini`, `Engine.ini`; AstroLauncher wrapper. Mods via AstroModLoader / astroneermods.space (*must match*). Effort M.

#### 52. Stationeers
SteamCMD 600760, anonymous, W/L. Ports 27015-27016. `setting.xml`. Workshop + BepInEx. Effort S.

#### 53. Avorion
SteamCMD 565060, anonymous, W/L. Ports 27000/TCP+UDP, 27003, 27020-27021. `server.ini` per galaxy. Workshop Lua mods pushed to clients. Effort S.

#### 54. Starbound
SteamCMD 211820, login required. Port 21025/TCP. `starbound_server.config` (JSON). Workshop mods (*must match*); OpenStarbound community fork. Effort S.

#### 55. Luanti (formerly Minetest)
Open source server (W/L/mac). Port 30000/UDP. `minetest.conf`. ContentDB has an open API; server pushes media, mods are server-side Lua (*server pushes*). Effort S. Niche.

#### 56. ASKA
SteamCMD 3246670, anonymous, Windows (Wine). GSLT made for the game id 1898300. `server properties.txt`. Few mods. Effort S.

#### 57. Sunkenland
SteamCMD 2667530 (one egg says 2512750; verify), anonymous, Windows. Few BepInEx mods. Effort S.

#### 58. StarRupture
SteamCMD 3809400, anonymous, Windows (Proton on Linux), labelled experimental since the Jan 2026 Early Access launch. Port 7777/UDP. Nexus pak mods. Effort S. Watch: could move up if it stays popular.

#### 59. HumanitZ
SteamCMD 2728330, anonymous, W/L. Ports 7777, 27015. `GameServerSettings.ini`. Few mods. Effort S.

#### 60. The Front
SteamCMD 2334200, anonymous, W/L. Many launch args (see LinuxGSM), `-UseEAC` server toggle. No official mods. Effort S.

#### 61. RuneScape: Dragonwilds
SteamCMD 4019830, anonymous, W/L (LinuxGSM has it). Port 7777. No mods. Effort S.

#### 62. Dune: Awakening
Funcom announced self-hosting in its April 2026 developer update; the first version is **experimental**, Windows Pro with Hyper-V only (Linux "possible but unsupported"), needs a token from the Dune account page, 20 GB RAM minimum, ports 7777-7810/UDP + 31982/TCP. Characters can move official → self-hosted, not back. No mods. Watch for a stable release; skip for now. Effort L.

#### 63. Grounded 2
Early Access since July 2025; **no official dedicated server**. Hosts use the community "Lantern" framework. Nexus/UE4SS mods. Skip until Obsidian ships servers.

#### 64. Subnautica 2
Early Access since 14 May 2026, 4-player host-based co-op (PC/Xbox crossplay), no server. Community mods on Nexus (e.g. raise co-op cap). Effort M (mods only). Watch.

#### 65. Killing Floor 3
Launched with official servers only; dedicated server files not released as of the latest info. EAC. Revisit when Tripwire ships servers.

#### 66. Dyson Sphere Program
Single-player game; co-op via the Nebula Multiplayer mod (host-based). Thunderstore + BepInEx (*must match*). Effort S after Valheim.

#### 67. Content Warning
Host-based, Thunderstore + BepInEx and a Workshop. Effort S after Valheim.

#### 68. Deep Rock Galactic
Host-based, official mod.io integration in-game (Verified/Approved/Sandbox tiers; sandbox mods disable progression). The game already syncs Verified mods. Little to add beyond share codes. Effort S.

#### 69. Cities: Skylines I / II
No multiplayer (CSM mod for I). CS1: Steam Workshop + Harmony; CS2: Paradox Mods (Paradox account, in-game). Value is modlist/playset management and save backups. Tools: Skyve, Loading Order Tool. Effort M.

#### 70. Stormworks: Build and Rescue
SteamCMD 1247090, anonymous, Windows (Wine). Ports 25564-25566/UDP. `server_config.xml`. Workshop vehicles/missions. Effort S.

#### 71. Kerbal Space Program
Luna Multiplayer server (community, .NET, W/L). Mods from SpaceDock, CurseForge, GitHub; CKAN's open metadata index already describes them. Effort M.

#### 72. Assetto Corsa Competizione
SteamCMD 1430110, login required, Windows. Ports 9231-9232 (tcp/udp). JSON configs (`configuration.json`, `settings.json`, `event.json`, `eventRules.json`, `entrylist.json`). No mods (liveries only). Effort S, but low demand compared with AC.

#### 73. Assetto Corsa EVO
Self-hosted servers since v0.6 (server tool app 4564210, requires owning the game), Windows. Official modding is arriving in stages (vetted content, not AC1-style free-for-all). Watch for 1.0; could join the AC module later. Effort M.

#### 74. Team Fortress 2
SteamCMD 232250, anonymous, W/L. SourceMod plugins (*server-only*), Workshop maps. VAC: no client mods. Effort S with the Source template.

#### 75. Insurgency: Sandstorm
SteamCMD 581330, anonymous, W/L. Ports 27102 game, 27131 query, RCON 27015. `Game.ini`, `Engine.ini`, `MapCycle.txt`. mod.io mods need a mod.io token on the server and only work on unranked servers. EAC. Effort M.

#### 76. Squad
SteamCMD 403240, anonymous, W/L. Ports 7787, 27165, RCON 21114. Many `ServerConfig/*.cfg`. Workshop mods. EAC; public listing requires OWI server licensing rules. Effort M; low friend-group fit.

#### 77. SCP: Secret Laboratory
SteamCMD 996560, anonymous, W/L, via LocalAdmin. Port 7777/UDP. Plugins via LabAPI (official) or EXILED; *server-only*. Effort S.

#### 78. Mordhau
SteamCMD 629800, anonymous, W/L. Ports 7777, 15000 beacon, 27015. `Game.ini`. mod.io maps/mods. EAC. Effort S.

#### 79. s&box
Facepunch's Garry's Mod successor, released 28 Apr 2026; servers and games are hosted through the platform (sbox.game). Not a fit for a separate server/mod manager. Watch only.

#### 80. Mount & Blade II: Bannerlord
Dedicated server SteamCMD 1863440, anonymous, W/L, port 7210, **multiplayer modes only** (no campaign). Campaign co-op is a community mod (BannerlordCoop) still in development. Mods: Nexus + Workshop; BLSE/Harmony; load order matters. Effort M (mods/load order only).

#### 81. Skyrim SE/AE (+ Skyrim Together Reborn)
Single player with the biggest mod scene; Skyrim Together Reborn adds co-op with its own server. Nexus (needs a registered app; free users download via `nxm://` links, premium users get direct links). SKSE, load order, plugins.txt. Strong competition (Mod Organizer 2, Vortex, Wabbajack). Effort L. Only worth it with a Nexus provider already in place.

#### 82. Fallout 4 / Fallout: New Vegas
Single player; Nexus; F4SE/NVSE. Same story as Skyrim. Effort L.

#### 83. Cyberpunk 2077
Single player; Nexus; REDmod, Cyber Engine Tweaks, RED4ext. Effort L. Out of the "with friends" scope.

#### 84. Paradox grand strategy (Stellaris, Hearts of Iron IV, Europa Universalis)
Host-based multiplayer needs identical checksums (*must match*). Steam Workshop + Paradox Mods; launcher playsets in a SQLite db. A share code = playset. Effort M.

#### 85. Civilization VI / VII
Host-based multiplayer; Workshop/CivFanatics mods (*must match*). Effort M.

#### 86. Total War: Warhammer III
Host-based multiplayer campaigns; Workshop packs, load order (*must match*). Effort M.

#### 87. FiveM / RedM
Community GTA V / RDR2 multiplayer by Cfx.re (owned by Rockstar). Server is `FXServer` (W/L) with a Cfx license key, port 30120, `server.cfg`, resources pushed to clients. Big friend/roleplay scene, but its own ecosystem (txAdmin is the standard tool). Effort L. Do not touch GTA Online.

### Excluded

Online-competitive or anti-cheat games where mods or custom servers risk bans. No mod support; community hosting noted only where officially allowed.

- **88. Elden Ring (Seamless Co-op)**: needs EAC disabled and offline mode; running modded files online risks soft bans. Out under the ground rules.
- **89. Helldivers 2**: nProtect GameGuard (kernel). No servers, no mods.
- **90. Escape from Tarkov / SPT**: BattlEye in the live game; SPT is an offline emulator in a grey area with BSG. Do not touch.
- **91. Battlefield 6**: Javelin kernel anti-cheat; Portal servers are run by EA only.
- **92. Call of Duty, Valorant, THE FINALS, Arena Breakout, AION 2, Apex, Fortnite, Marvel Rivals, PUBG, Rainbow Six Siege, Deadlock**: kernel or online anti-cheat, no community servers. (Several are already named in VISION.md.)
- **93. Dead by Daylight**: EAC; any file change is bannable.
- **94. Chivalry 2**: EAC; private/modded servers exist only through the community "Unchained" launcher.
- **95. Hell Let Loose**: EAC; servers only through licensed providers.
- **96. GTA Online, Sea of Thieves, Once Human**: online-only with BattlEye/EAC (GTA Online added BattlEye in 2024).

## Recommended next 10 after Valheim

The order puts the user's own candidates first (friends play them). The other slots go to games that reuse blocks we will already have after PZ and Valheim (SteamCMD, Workshop, Thunderstore/BepInEx).

1. **Palworld**: named; huge; its single-line `OptionSettings` ini is the best showcase for the config editor; REST API for admin. Mods are messy (UE4SS + Workshop on Windows only), so ship server + config first.
2. **Terraria + tModLoader**: named; S effort with SteamCMD/Workshop; tML pushes mods to clients, so share codes work right away. Keep vanilla 1.4.5 and tML 1.4.4 as separate installs until tML is ported.
3. **Lethal Company + R.E.P.O.** (one item): nearly free after Valheim's Thunderstore/BepInEx provider; very popular friend games; r2modman profile codes show the share-code demand and give us an import format.
4. **7 Days to Die**: named; big XML config, EAC toggle, V3 branch pinning; mods split between server-pushed XML modlets and client DLL mods. High value for the editor and the share code.
5. **Satisfactory**: named; built-in HTTPS API makes server management clean; ficsit.app has an open API, so a mod provider is easy.
6. **Don't Starve Together**: S effort with Workshop reuse from PZ; `modinfo.lua` has typed config options the schema editor can read; *server pushes* mods.
7. **Assetto Corsa**: named; sim-racing groups are a distinct audience; support Kunos server + AssettoServer, and content packs with download links that Content Manager understands. M effort, no central mod API.
8. **Enshrouded**: 1.0 in Oct 2026, very popular with co-op groups; S effort (SteamCMD + JSON + Wine runner). Proves the Windows-only-server-on-Linux path for V Rising, ASA, Icarus and others.
9. **Counter-Strike 2 (community server)**: named; S effort; ships the generic Source-engine block (GSLT, `server.cfg`, Metamod/CSSharp), which also covers Garry's Mod, L4D2, TF2 later. Strictly server-side; block skin/inventory plugins.
10. **Minecraft: Java**: the biggest friend-group game, but L effort and heavy competition (Prism, Modrinth App, CurseForge). Do it once the Java runtime and Modrinth/CurseForge providers exist; `.mrpack` gives a share format.

Close runners-up: **Factorio** (S, would be in the 10 if Minecraft slips), **Rust** (M, server-only plugins), **Hytale** (M, shares Java + CurseForge with Minecraft), **Abiotic Factor** (S), **Core Keeper** (S, fixes a real manual-copy pain), **V Rising** (Thunderstore server mods).

## Shared building blocks

Each block unlocks many games at once. Ordered roughly by how many games it unlocks per unit of work.

1. **Generic SteamCMD server template** (have SteamCMD + supervision): app id, anon/login, branch/beta pin, launch-arg schema, port list, config-file schema (ini, json, xml, yaml, Lua tables, single-line UE structs). Unreal, Unity and Source variants cover most of the catalog: Palworld, Conan, ARK, Icarus, Abiotic Factor, Soulmask, HumanitZ, The Front, Squad, Sandstorm, Mordhau, Satisfactory (UE); Valheim, 7DTD, Core Keeper, Rust, Unturned, Sons of the Forest, Stationeers (Unity); CS2, GMod, L4D2, TF2 (Source).
2. **Wine/Proton runner for Windows-only servers on Linux**: Enshrouded, V Rising, ARK SA, Icarus, Abiotic Factor, Sons of the Forest, The Forest, Space Engineers, Astroneer, Empyrion, StarRupture, ASKA, Sunkenland, Stormworks. Includes `+@sSteamCmdForcePlatformType windows` and DLL overrides for loaders (`version=n,b`, `winhttp=n,b`).
3. **Thunderstore + BepInEx/MelonLoader provider** (built for Valheim): Lethal Company, R.E.P.O., PEAK, Risk of Rain 2, Content Warning, V Rising, Dyson Sphere Program, Schedule I, Sunkenland, and 270+ other communities. Public API with no key (`/c/<community>/api/v1/package/`, `/api/experimental/package/...`, download URLs). Import r2modman/Gale profile codes.
4. **Steam Workshop provider** (built for PZ): DST, Conan, ARK SE, Soulmask, Necesse, Barotrauma, Unturned, Space Engineers, Garry's Mod, L4D2, KF2, Arma 3, DayZ, tModLoader, Palworld 1.0, Core Keeper 1.3, Stationeers, Avorion, Starbound, Stormworks, ETS2/ATS, RimWorld, Cities I, Paradox, Civ, TW:WH3. Note: `workshop_download_item` anonymously only works for some apps; others need a login that owns the game.
5. **Admin protocol adapters**: Source RCON (Minecraft, ARK, Conan, Palworld legacy, Factorio, CS2, GMod, Squad, Sandstorm, V Rising), Rust WebRCON (websocket), BattlEye RCon (DayZ, Arma 3, Reforger), telnet (7DTD, Soulmask echo port), HTTP APIs (Palworld REST, Satisfactory HTTPS, TShock REST, FS25 web, Space Engineers remote API). One "console + player list + kick/ban/save/broadcast" UI over all of them.
6. **Server-to-client sync model in the share code**: classify every mod as *server pushes*, *must match* or *server-only* (see per-game notes). The share code installs only what the client needs. This is the main hook in VISION.md.
7. **CurseForge provider**: Minecraft (Java + Bedrock add-ons), Hytale (official platform), ARK SA (server ids), plus Palworld, Stardew, BG3 sections. Needs an approved API key under the 3rd-party API terms (key is non-transferable and must not be disclosed, so it cannot ship in plain text in an open-source client without care); respect `allowModDistribution`.
8. **mod.io provider**: Core Keeper, Abiotic Factor (verify), Insurgency Sandstorm, Space Engineers (and SE2 later), Mordhau, Eco, BG3, Deep Rock Galactic. API key gives read-only access; subscriptions/downloads on behalf of users need OAuth. Usage must "benefit games and end users".
9. **Modrinth provider + Java runtime manager**: Minecraft Java (Fabric/NeoForge/Quilt/Paper), Hytale (Java 25), Necesse/Starbound do not need it. Modrinth API is open (User-Agent required); `.mrpack` is a ready share-code payload.
10. **Nexus provider**: Palworld, 7DTD, Stardew, Icarus, Sons of the Forest, Schedule I, Subnautica 2, Bannerlord, BG3, Skyrim/Fallout/Cyberpunk. Public apps must be registered with Nexus (send a test build to support; open source helps). Personal API keys are for personal use only. No scraping or rehosting; send `Application-Name`/`Application-Version` headers. Free users download through `nxm://` links from the website, so we need an nxm handler.
11. **Direct-download (non-Steam) installers**: Mojang manifest, Paper/Fabric/NeoForge installers, Bedrock BDS, hytale-downloader (OAuth), Factorio headless, Vintage Story CDN, BeamMP and AssettoServer GitHub releases, Luanti, Terraria zip, tModLoader GitHub. One "release feed" abstraction with checksum checks.
12. **Oxide/uMod + Carbon provider**: Rust (and uMod's other games such as 7DTD/Hurtworld). Server-only plugins with JSON configs; umod.org has a search API.
13. **Small dedicated APIs**: Factorio Mod Portal (needs the player's username + token for downloads), ficsit.app GraphQL (Satisfactory), VS ModDB (Vintage Story), ContentDB (Luanti), CKAN metadata (KSP). Each is cheap and open.
14. **Loader installers**: BepInEx (Mono and IL2CPP), MelonLoader, UE4SS, SMAPI, SKSE/F4SE, SML, RedLoader. Detect, install, version-pin, and uninstall cleanly.

## Notable changes found during research (late 2026)

- **Palworld 1.0 (10 Jul 2026)** added an official Steam Workshop mod path, but only for the Windows dedicated server and still labelled experimental. Mods remain forbidden on official servers.
- **Conan Exiles Enhanced (May 2026)** brought a native Linux dedicated server; the legacy branch stays Windows/UE4.
- **Dune: Awakening** reversed course and is testing experimental self-hosted servers (Windows Pro + Hyper-V), announced April 2026.
- **Terraria 1.4.5 shipped 27 Jan 2026, but tModLoader is still on 1.4.4** as of Nov 2026, so vanilla and modded Terraria are on different versions.
- **7 Days to Die is on V3.x**; overhaul mods lag behind, and modded servers pin older branches.
- **Enshrouded 1.0 (15 Oct 2026)** still has no official mod support; Core Keeper added Steam Workshop in 1.3 (Sept 2026) but its server still cannot fetch mods itself.
- **Hytale** launched in Early Access (Jan 2026) with CurseForge as the official mod platform and a QUIC/UDP server that needs device-code auth.
- **Minecraft Java** switched to year-based versions (26.1) with unobfuscated builds and a Java 25 minimum.
- **s&box** launched Apr 2026 to mixed reception (reportedly going free-to-play); Garry's Mod remains the active scene.
- **Assetto Corsa EVO** gained self-hosted servers (v0.6) and early official modding; **Killing Floor 3** and **Grounded 2** still have no official dedicated servers; **Space Engineers 2** still has no dedicated server and is going mod.io-first.
- **CS2**: Valve GSLT-bans operators whose plugins give out unowned skins/knives/ranks, so our CS2 module must stay away from inventory plugins.
