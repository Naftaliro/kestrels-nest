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

