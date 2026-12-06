# Palworld in Kestrel's Nest

Research notes, design decisions and real test results for Palworld support.
Status as of 2026-12-03: Palworld 1.0 (released 2026-07-10), dedicated server
v1.0.5.102999, Steam build 25247047. Official docs read: docs.palworldgame.com (doc version 1.0.4).

Code: `games/palworld/shared/` (pure TypeScript, Node built-ins only, 101 Vitest tests in 9 files).
There is no `module.ts`, main or UI code yet; wiring into core happens later. Everything that
core could own later is written so it can be lifted (see section 12).

Legend: **[verified]** = seen on the real server or in real files in this session;
**[source]** = official docs, shipped files or real mod files; **[unverified]** = community
knowledge or reasoning, not checked here. Linux items that still need a real Linux machine are in
section 11.

---

## 0. The short version: what a "stupid easy" app must hide

1. **WorldOption.sav silently overrides every setting** **[verified]**. If a world folder holds a
   `WorldOption.sav` (normal for worlds brought over from co-op), the server ignores
   `PalWorldSettings.ini` completely. That includes rates, server name, the join password, the
   admin password, and even the `-players` argument. When the file has no admin password, the REST
   API answers every request with `401 Unauthorized (AdminPassword is empty)`, so the app can't
   save or stop the server cleanly. The server never logs that it used the file. The app must
   detect the file before every start and offer "Use my settings", which renames the file (and can be undone).
2. **The server rewrites PalWorldSettings.ini at startup and again at shutdown** **[verified]**. It
   drops comments and writes back the values it loaded. An edit made while the server runs is lost
   when it stops, so config writes must require the server stopped. Ini changes only apply after a restart.
3. **Without `-stdout -FullStdOutLogOutput`, stdout to a pipe is fully buffered until exit** **[verified]**.
   The app must always pass both flags. Even with them, the game's own `[LOG]` lines (joins, REST
   access, bans) stay buffered until exit, so the player list has to come from REST polling.
4. **Graceful stop = REST `/save` + `/shutdown`** **[verified]**. There is no stdin console. RCON is
   deprecated. `waittime` must be at least 1 (`0` gives `400 Bad Request. waittime is larger than 1.`).
5. **The REST API listens on 0.0.0.0** **[verified]**, uses plain http with Basic auth (user `admin`).
   The app must generate the admin password, keep 8212 out of any firewall/UPnP opening, and never show it as "the password".
6. **A co-op world's host loses their character on a dedicated server** **[source]**. The host
   is saved as `00000000000000000000000000000001`. The app copies the world, skips
   `WorldOption.sav`, and gives the host's new save id (computed, checked against the real server). Moving the
   character needs a community tool. The app doesn't edit 1.0 saves (Oodle-compressed `PlM`).
7. **Server mods are Windows-server only** **[source]**. On a Linux host the Mods tab must say so.
8. **The world selector is `DedicatedServerName` in GameUserSettings.ini** **[verified]**. A new id
   makes a new world, but its folder and `Level.sav` only appear at the first save (about 50 s to
   2+ minutes after start). A brand-new world has nothing to back up yet.
9. **Xbox/PS5 friends need a community server** (`-publiclobby`) **[source]**. Joining your own community
   server from the same LAN needs hairpin NAT on the router **[source]**. Keep the default local/IP-direct.

---

## 1. Identifiers

| What | Value |
|---|---|
| Client Steam app id | 1623730 |
| Dedicated server app id | 2394010, SteamCMD anonymous login works **[verified]** |
| Steam install folders | client `Palworld`, server `PalServer` |
| Server launcher | Windows `PalServer.exe`, Linux `PalServer.sh` **[verified]** |
| Real server binary | Windows `Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe`, Linux `Pal/Binaries/Linux/PalServer-Linux-Shipping` **[verified]** |
| Ports | 8211/udp game, 27015/udp Steam query, 8212/tcp REST (0.0.0.0), 25575/tcp RCON (off by default) **[verified]** |
| Max players | 32 |

---

## 2. Install (SteamCMD)

    steamcmd +force_install_dir <dir> +login anonymous +app_update 2394010 validate +quit

- Windows depot: 5.5 GB on disk. The first run on a fresh SteamCMD failed with
  `ERROR! Failed to install app '2394010' (Missing configuration)` (the core's `worthRetrying`
  already covers this). The second run printed `Success! App '2394010' fully installed.` in about 87 s
  (13:02:50 -> 13:04:17) **[verified]**.
- Linux depot (`+@sSteamCmdForcePlatformType linux`): 4.6 GB (the template says about 6 GB on
  Windows, 5 on Linux: `downloadGb` is per OS). It has `PalServer.sh`,
  `linux64/steamclient.so`, `steamclient.so`, `libsteamwebrtc.so` and `Pal/Binaries/Linux/PalServer-Linux-Shipping`.
  It ships the same `DefaultPalWorldSettings.ini`, with CRLF line endings **[verified]**.
- `steamapps/appmanifest_2394010.acf` has `buildid` 25247047, which the app can show as the server version **[verified]**.
- Install check = `SERVER_REQUIRED_FILES` (checked against both real depots). See `serverTemplate.checkInstall`.
- Docs recommend 16 GB RAM for the host. After start the process used about 181 MB with an empty world
  **[verified]**; memory grows with players and bases **[unverified]**. Docker Desktop is discouraged by the docs **[source]**.

---

## 3. Launch

### 3.1 What the launchers do **[verified]**

- `PalServer.exe` only starts `Pal\Binaries\Win64\PalServer-Win64-Shipping-Cmd.exe Pal <args>`
  as a child. If the app started PalServer.exe, it would hold the wrong PID.
- `PalServer.sh` copies `linux64/steamclient.so` to `Pal/Binaries/Linux/steamclient.so`, runs
  `chmod +x`, then runs `PalServer-Linux-Shipping Pal "$@"` **without `exec`**, so a signal sent to the
  script never reaches the server.

So the app starts the real binary directly with `Pal` as its first argument. On Linux it does the
steamclient.so copy itself as a prepare step (`buildLaunch().prepare`).

### 3.2 Arguments **[source]** (docs 1.0.4) / what we use

| Argument | Meaning | The app |
|---|---|---|
| `-port=8211` | game port | always (from the profile) |
| `-players=N` | max players, **overrides `ServerPlayerMaxNum`** **[verified]** | always |
| `-publiclobby` | community server (Steam server list; needed for Xbox/PS5) | only when "community" is on |
| `-publicip=` / `-publicport=` | the address shown in the community list | with community, optional |
| `-useperfthreads -NoAsyncLoadingThread -UseMultithreadForDS` | old performance trio; docs: "In v1.0 and later, leaving this parameter unset may improve performance" | off by default ("perfThreads") |
| `-NumberOfWorkerThreadsServer=N` | worker threads | with perfThreads |
| `-logformat=text\|json` | log format | not used (ini `LogFormatType` exists too) |
| `-enable-gamedata-api` | enables `GET /v1/api/game-data` | not used yet |
| `-NoMods` | start without mods | "Start without mods" button |
| `-workshopdir=` | Workshop folder | not used (we copy into `Mods/Workshop`) |
| `-stdout -FullStdOutLogOutput` | real-time engine log on stdout | **always** (section 6) |

Built order (`launch.buildArgs`): `Pal -port=8211 -players=8 [-publiclobby -publicip= -publicport=] [perf] [-NoMods] -stdout -FullStdOutLogOutput [extra]`.
Extra arguments may not repeat owned ones (`validateProfile` rejects `-port`, `-players`, etc.).

### 3.3 First start **[verified]**

It creates `Pal/Saved/Config/WindowsServer/` (Linux: `LinuxServer/`) with `PalWorldSettings.ini`
(empty section unless we wrote one), `GameUserSettings.ini` with
`DedicatedServerName=<32-hex world id>`, `Engine.ini`, etc. On Windows it also creates `Mods/PalModSettings.ini`.

---

## 4. PalWorldSettings.ini

### 4.1 Location and format

- `Pal/Saved/Config/WindowsServer/PalWorldSettings.ini` (Linux `LinuxServer`). The defaults live in
  `DefaultPalWorldSettings.ini` in the server root, which must not be edited **[source]**.
- One section `[/Script/Pal.PalGameWorldSettings]` with one line
  `OptionSettings=(Key=Value,Key="quoted",Key=(A,B),...)`. That line has 122 keys in v1.0.5
  **[verified]** (`AllowConnectPlatform` was replaced by `CrossplayPlatforms=(Steam,Xbox,PS5,Mac)`).
- Values: `True`/`False`, floats written `1.000000`, ints, bare enums (`DeathPenalty=Item`),
  quoted strings with `\"` and `\\` escapes, and tuples. A quoted value with `"say \"hi\" \\ ok"`
  round-trips through the server and REST **[verified]**.
- A partial OptionSettings (only some keys) is allowed; missing keys use the defaults **[source]** (official docker example).
- **The server rewrites the file at start and at stop** **[verified]**. At stop it writes back the values it
  loaded (a live edit of `PalCaptureRate` 1.5 -> 1.8 was back at `1.500000` after stop). Comments are lost.
- Changes apply only after a restart (ExpRate 2 -> 3 confirmed after restart) **[verified]**.

### 4.2 The parser/writer (`optionSettings.ts`)

`parseOptionSettings` splits the struct at the top level only (quotes and nested parentheses are
respected). `updateOptionSettings(text, changes)` replaces only the changed values byte-for-byte,
keeps unknown keys, order, BOM, line endings and spacing, appends new keys, and creates the
section/line when missing. It refuses line breaks. `null` removes a key. Round-trip of the real file is exact (tested).

### 4.3 All settings, defaults and app labels

Generated from `settings.ts` against the real v1.0.5 default line. "popular" = on the quick
settings form (what friend groups change: XP, capture rate, day/night speed, hunger, egg time,
work speed, death penalty, raids, decay, base limits, PvP, player count, password).
Ranges are what the form allows (sensible bounds, not engine limits). "set by the app" fields are
never shown as editable: the app writes `AdminPassword`, `RESTAPIEnabled=True` and `RESTAPIPort`.

#### Difficulty & rates

| Key | Default | App label | Range / notes |
|---|---|---|---|
| `ExpRate` | `1.000000` | Experience gain | 0.1..20; popular |
| `DayTimeSpeedRate` | `1.000000` | Day speed | 0.1..5; popular |
| `NightTimeSpeedRate` | `1.000000` | Night speed | 0.1..5; popular |
| `PlayerDamageRateAttack` | `1.000000` | Damage players deal | 0.1..5 |
| `PlayerDamageRateDefense` | `1.000000` | Damage players take | 0.1..5 |
| `PlayerStomachDecreaceRate` | `1.000000` | Player hunger speed | 0.1..5; popular |
| `PlayerStaminaDecreaceRate` | `1.000000` | Player stamina use | 0.1..5 |
| `PlayerAutoHPRegeneRate` | `1.000000` | Player health regeneration | 0.1..5 |
| `PlayerAutoHpRegeneRateInSleep` | `1.000000` | Player health regeneration while sleeping | 0.1..5; advanced |
| `CollectionDropRate` | `1.000000` | Gathering yield | 0.5..3; popular |
| `CollectionObjectHpRate` | `1.000000` | Tree and rock toughness | 0.5..3 |
| `CollectionObjectRespawnSpeedRate` | `1.000000` | Tree and rock regrowth time | 0.5..3 |
| `EnemyDropItemRate` | `1.000000` | Loot from enemies | 0.5..3 |
| `ItemWeightRate` | `1.000000` | Item weight | 0..5; popular |
| `EquipmentDurabilityDamageRate` | `1.000000` | Equipment wear | 0..5 |
| `ItemCorruptionMultiplier` | `1.000000` | Food spoiling speed | 0..10 |
| `FishingDifficultyRate` | `1.000000` | Fishing difficulty | 0.1..1 |
| `bEnableInvaderEnemy` | `True` | Base raids | popular |
| `SupplyDropSpan` | `180` | Supply drop interval (minutes) | 1..1440; advanced |
| `EnablePredatorBossPal` | `True` | Predator Pals | advanced |
| `bAllowEnhanceStat_Health` | `True` | Players can raise Health | advanced |
| `bAllowEnhanceStat_Attack` | `True` | Players can raise Attack | advanced |
| `bAllowEnhanceStat_Stamina` | `True` | Players can raise Stamina | advanced |
| `bAllowEnhanceStat_Weight` | `True` | Players can raise Carry weight | advanced |
| `bAllowEnhanceStat_WorkSpeed` | `True` | Players can raise Work speed | advanced |

#### Pals

| Key | Default | App label | Range / notes |
|---|---|---|---|
| `PalCaptureRate` | `1.000000` | Capture chance | 0.5..2; popular |
| `PalSpawnNumRate` | `1.000000` | Number of wild Pals | 0.5..3; popular |
| `PalDamageRateAttack` | `1.000000` | Damage Pals deal | 0.1..5 |
| `PalDamageRateDefense` | `1.000000` | Damage Pals take | 0.1..5 |
| `PalStomachDecreaceRate` | `1.000000` | Pal hunger speed | 0.1..5 |
| `PalStaminaDecreaceRate` | `1.000000` | Pal stamina use | 0.1..5 |
| `PalAutoHPRegeneRate` | `1.000000` | Pal health regeneration | 0.1..5 |
| `PalAutoHpRegeneRateInSleep` | `1.000000` | Pal health regeneration in the Palbox | 0.1..5; advanced |
| `PalEggDefaultHatchingTime` | `1.000000` | Egg hatching time (hours) | 0..240; popular |
| `WorkSpeedRate` | `1.000000` | Pal work speed | 0.1..10; popular |
| `MonsterFarmActionSpeedRate` | `1.000000` | Ranch production speed | 0.1..10 |
| `RandomizerType` | `None` | Random Pal spawns | None / Region / All |
| `RandomizerSeed` | `""` | Randomizer seed | advanced |
| `bIsRandomizerPalLevelRandom` | `False` | Random wild Pal levels | advanced |
| `bAllowGlobalPalboxExport` | `True` | Allow saving to the Global Palbox | advanced |
| `bAllowGlobalPalboxImport` | `False` | Allow taking from the Global Palbox | advanced |

#### Death & drops

| Key | Default | App label | Range / notes |
|---|---|---|---|
| `DeathPenalty` | `Item` | What you drop when you die | None / Item / ItemAndEquipment / All; popular |
| `bHardcore` | `False` | Hardcore | popular |
| `bCharacterRecreateInHardcore` | `False` | Hardcore: new character after death |  |
| `bPalLost` | `False` | Lose Pals forever |  |
| `BlockRespawnTime` | `5.000000` | Respawn wait (seconds) | 0..600 |
| `RespawnPenaltyDurationThreshold` | `0.000000` | Quick re-death window (seconds) | 0..3600; advanced |
| `RespawnPenaltyTimeScale` | `2.000000` | Quick re-death wait multiplier | 1..10; advanced |
| `bCanPickupOtherGuildDeathPenaltyDrop` | `False` | Pick up other guilds' death drops |  |
| `DropItemMaxNum` | `3000` | Most items on the ground | 500..10000; advanced |
| `DropItemAliveMaxHours` | `1.000000` | Dropped items vanish after (hours) | 0.1..48 |
| `PhysicsActiveDropItemMaxNum` | `-1` | Dropped items with physics | -1..10000; advanced |

#### Building

| Key | Default | App label | Range / notes |
|---|---|---|---|
| `BuildObjectHpRate` | `1.000000` | Building toughness | 0.1..5 |
| `BuildObjectDamageRate` | `1.000000` | Damage to buildings | 0.5..3 |
| `BuildObjectDeteriorationDamageRate` | `1.000000` | Building decay | 0..10; popular |
| `BaseCampMaxNumInGuild` | `4` | Bases per guild | 1..10; popular |
| `BaseCampWorkerMaxNum` | `15` | Pals working per base | 1..50; popular |
| `BaseCampMaxNum` | `128` | Bases on the whole server | 1..1000; advanced |
| `MaxBuildingLimitNum` | `0` | Building pieces per base (0 = no limit) | 0..100000; advanced |
| `MaxBuildingLimitNumPerPlayer` | `0` | Building pieces per player (0 = no limit) | 0..100000; advanced |
| `bBuildAreaLimit` | `False` | No building near landmarks |  |
| `bInvisibleOtherGuildBaseCampAreaFX` | `False` | Hide other guilds' base borders | advanced |
| `bAllowEnemyCampSpawnNearBaseCamp` | `False` | Enemy camps near bases | advanced |
| `GuildPlayerMaxNum` | `20` | Players per guild | 1..100 |
| `GuildRejoinCooldownMinutes` | `0` | Guild rejoin wait (minutes) | 0..10080; advanced |
| `bAutoResetGuildNoOnlinePlayers` | `False` | Clear abandoned guilds |  |
| `AutoResetGuildTimeNoOnlinePlayers` | `72.000000` | Abandoned after (hours) | 1..8760 |
| `DenyTechnologyList` | `` | Blocked technologies | advanced |
| `bEnableBuildingPlayerUIdDisplay` | `False` | Show who built what | advanced |
| `BuildingNameDisplayCacheTTLSeconds` | `60` | Builder name refresh (seconds) | 1..3600; advanced |

#### Server & players

| Key | Default | App label | Range / notes |
|---|---|---|---|
| `ServerName` | `"Default Palworld Server"` | Server name | popular |
| `ServerDescription` | `""` | Description |  |
| `ServerPassword` | `""` | Join password | popular; secret |
| `AdminPassword` | `""` | Admin password | set by the app; secret |
| `ServerPlayerMaxNum` | `32` | Max players | 1..32; popular; overridden by -players |
| `CrossplayPlatforms` | `(Steam,Xbox,PS5,Mac)` | Platforms that can join |  |
| `bIsPvP` | `False` | PvP | popular |
| `bEnablePlayerToPlayerDamage` | `False` | Players can hurt each other |  |
| `bEnableFriendlyFire` | `False` | Friendly fire |  |
| `bEnableDefenseOtherGuildPlayer` | `False` | Base Pals fight other guilds | advanced |
| `bAdditionalDropItemWhenPlayerKillingInPvPMode` | `False` | PvP: drop a bonus item on kill | advanced |
| `AdditionalDropItemWhenPlayerKillingInPvPMode` | `"PlayerDropItem"` | PvP: bonus item id | advanced |
| `AdditionalDropItemNumWhenPlayerKillingInPvPMode` | `1` | PvP: bonus item count | 1..999; advanced |
| `bDisplayPvPItemNumOnWorldMap_BaseCamp` | `False` | PvP: show base loot on the map | advanced |
| `bDisplayPvPItemNumOnWorldMap_Player` | `False` | PvP: show players on the map | advanced |
| `bEnableFastTravel` | `True` | Fast travel | popular |
| `bEnableFastTravelOnlyBaseCamp` | `False` | Fast travel only between bases |  |
| `bIsStartLocationSelectByMap` | `False` | Pick your start location |  |
| `bExistPlayerAfterLogout` | `False` | Players stay in the world after logging out |  |
| `bShowPlayerList` | `False` | Player list in the menu | popular |
| `bIsShowJoinLeftMessage` | `True` | Join and leave messages |  |
| `bEnableVoiceChat` | `False` | Voice chat | popular |
| `VoiceChatMaxVolumeDistance` | `3000.000000` | Voice: full volume up to | 0..100000; advanced |
| `VoiceChatZeroVolumeDistance` | `15000.000000` | Voice: silent beyond | 0..100000; advanced |
| `ChatPostLimitPerMinute` | `30` | Chat messages per minute | 1..600; advanced |
| `bAllowClientMod` | `True` | Allow players with mods |  |
| `bEnableAimAssistPad` | `True` | Aim assist (controller) | advanced |
| `bEnableAimAssistKeyboard` | `False` | Aim assist (mouse and keyboard) | advanced |
| `bIsUseBackupSaveData` | `True` | Game's own world backups |  |
| `AutoSaveSpan` | `30.000000` | Autosave every (seconds) | 10..3600 |
| `bEnableNonLoginPenalty` | `True` | Penalty for long absence | advanced |

#### Advanced

| Key | Default | App label | Range / notes |
|---|---|---|---|
| `PublicPort` | `8211` | Public port (community servers) | 1..65535; advanced |
| `PublicIP` | `""` | Public IP (community servers) | advanced |
| `RESTAPIEnabled` | `False` | Admin API | set by the app; advanced |
| `RESTAPIPort` | `8212` | Admin API port | 1024..65535; set by the app; advanced |
| `RCONEnabled` | `False` | RCON (old admin protocol) | advanced |
| `RCONPort` | `25575` | RCON port | 1024..65535; advanced |
| `LogFormatType` | `Text` | Log format | Text / Json; advanced |
| `bUseAuth` | `True` | Check players with the platform | advanced |
| `BanListURL` | `"https://b.palworldgame.com/api/banlist....` | Shared ban list address | advanced |
| `ServerReplicatePawnCullDistance` | `15000.000000` | Pal sync distance (cm) | 5000..15000; advanced |
| `ItemContainerForceMarkDirtyInterval` | `1.000000` | Chest re-sync interval (seconds) | 0.1..60; advanced |
| `PlayerDataPalStorageUpdateCheckTickInterval` | `1.000000` | Pal storage check interval (seconds) | 0.1..60; advanced |
| `AutoTransferMasterCheckIntervalSeconds` | `3600.000000` | Guild leader check interval (seconds) | 60..86400; advanced |
| `AutoTransferMasterThresholdDays` | `14` | Hand over guild after (days) | 1..365; advanced |
| `MaxGuildsPerFrame` | `10` | Guilds processed per frame | 1..1000; advanced |

#### Unused (hidden)

| Key | Default | App label | Range / notes |
|---|---|---|---|
| `Difficulty` | `None` | Difficulty | None |
| `bIsMultiplay` | `False` | Multiplay |  |
| `CoopPlayerMaxNum` | `4` | Co-op players |  |
| `Region` | `""` | Region |  |
| `bActiveUNKO` | `False` | Pal droppings |  |
| `DropItemMaxNum_UNKO` | `100` | Most droppings |  |
| `AllowConnectPlatform` | `` | Allowed platform (old) |  |

### 4.4 Checks before saving (`configSchema.settingsIssues`)

The following are errors:
- quotes in the name/description/passwords;
- an empty server name;
- a missing admin password or REST turned off (the app needs them);
- the same admin and join password;
- more than 32 players;
- no crossplay platform, or an unknown one;
- the RCON or REST port clashing with the game port.

The following are warnings:
- no join password;
- PvP without player damage;
- wild Pal spawns above 2 or more than 30 workers per base (performance);
- hardcore;
- RCON on (deprecated).

---

## 5. REST API (and RCON)

Basic auth, username `admin`, password `AdminPassword`. Base `http://<host>:8212/v1/api/`.

| Endpoint | Body | Seen on the real server |
|---|---|---|
| `GET info` | | `{"version":"v1.0.5.102999","servername":...,"description":...,"worldguid":"AF7C..."}` **[verified]** |
| `GET players` | | `{"players":[...]}` with `name, accountName, playerId, userId ("steam_..."), ip, ping, location_x/y, level, building_count` **[source]** (empty list verified) |
| `GET settings` | | OptionSettings as JSON, **without passwords**, key `autoSaveSpan` lowercase a; reflects `-players` **[verified]** |
| `GET metrics` | | `currentplayernum, serverfps, serverfpsaverage (undocumented, -1 at start), serverframetime, days, maxplayernum, basecampnum, uptime` **[verified]** |
| `POST announce` | `{"message"}` | 200 **[verified]** |
| `POST kick` | `{"userid","message"?}` | unknown player -> 400 `Bad Request` **[verified]** |
| `POST ban` / `unban` | `{"userid","message"?}` | 200 even for offline/unbanned ids. Writes `Pal/Saved/SaveGames/banlist.txt`. Log: `steam_76561190000000000(8B68F076000000000000000000000000) banned by REST.` **[verified]** |
| `POST save` | | 200 in 70-80 ms **[verified]** |
| `POST shutdown` | `{"waittime">=1,"message"?}` | 0 -> `400 Bad Request. waittime is larger than 1.` **[verified]** |
| `POST stop` | | force stop, no save **[source]** |
| `GET game-data` | | 404 `PalGameDataBridge GameData API is not enabled` unless `-enable-gamedata-api` **[verified]** |

Errors **[verified]**:
- A POST without a body gives 411 `missing_content_length`, so the client always sends `{}`.
- Bad JSON gives 400.
- Wrong password **or wrong username** gives 401 `Unauthorized`.
- An unknown route gives 404 `route_handler_not_found`.
- An empty admin password gives 401 `Unauthorized (AdminPassword is empty)`.

Timing **[verified]**: REST answers about 2.9 s after process start on an existing world, about 0.1 s after the ready line.

RCON: deprecated and scheduled to stop working; multibyte names are broken **[source]**. Not used.

Client (`restApi.ts`): `createJsonAdminClient` is generic and has the following behaviour:
- injected fetch;
- Basic auth;
- an AbortController timeout;
- loopback/private hosts only unless allowed;
- a plain message per endpoint/status, plus messages for matching body text.

`createPalworldApi` is the typed Palworld layer. `waitForApi` fails fast on auth errors. `gracefulStop` does save, then shutdown(wait) and reports
what worked. `diffPlayers` turns two polls into join/leave events.

---

## 6. Logs and readiness

**[verified]** Real capture: `games/palworld/shared/fixtures/server-stdout-v1.0.5.txt`.

- First lines: `Setting breakpad minidump AppID = 1623730`, then `LogMemory` lines. Then comes
  `Game version is v1.0.5.102999` written as **UTF-16 into the UTF-8 stream** (mojibake, no newline before the next
  engine line). `logParser.repairLine` fixes exactly that case, as the server's `cleanLine` (2026-12-06), so the
  console shows the real text too, not only the parser.
- Ready: `REST API started on port 8212` then `Running Palworld dedicated server on :8211`, at
  +2.74..2.85 s on this PC (5 runs). `READY_PATTERN = /Running Palworld dedicated server on :(\d+)/`.
- Game lines look like `[2026-12-03 13:07:18] [LOG] REST accessed endpoint /v1/api/info OK`. They are
  **buffered until exit even with the stdout flags**, so they're only good for after-the-fact history.
- Stop: `REST API stopped` (printed twice), exit code 0.
- Crash patterns (`LowLevelFatalError`, `Fatal error!`, `Unhandled Exception`, `Signal N caught`,
  `CommonUnixCrashHandler`, `Critical error`) are checked only on engine lines, never on chat **[source/unverified]**.
- Join/leave log formats were not seen (no client here) **[unverified]**. Players come from polling `GET players`.

---

## 7. Saves

### 7.1 Layout **[verified]**

    Pal/Saved/SaveGames/0/<world id>/Level.sav, LevelMeta.sav
                                     Players/<player uid>.sav (+ <uid>_dps.sav)
                                     WorldOption.sav            (only if someone put it there)
                                     backup/world/<yyyy.MM.dd-HH.mm.ss>/{Level.sav,LevelMeta.sav,Players/}
    Pal/Saved/SaveGames/banlist.txt
    Pal/Saved/Config/<OS>Server/GameUserSettings.ini   DedicatedServerName=<world id>

- `.sav` = 12-byte header (uncompressed size, compressed size, magic) + compressed GVAS. 1.0 writes
  `PlM1` (Oodle), which Node built-ins can't decompress. Older saves and `WorldOption.sav` files from tools use `PlZ1`/`PlZ2` (zlib).
- Autosave every `AutoSaveSpan` (30 s) and at shutdown. `/save` writes immediately.
- `bIsUseBackupSaveData=True` makes a `backup/world/<timestamp>` folder at saves. After this session's
  many saves, 5 folders were left, so the game prunes them (the exact rule is **[unverified]**).
- Player save names on a dedicated server = CityHash64 of the SteamID64 (UTF-16LE), folded to 32 bits,
  then padded with zeros. Checked against 4 real `banned by REST` lines (`playerUid.steamPlayerUid`).
  A co-op host is `00000000000000000000000000000001`.
- `DedicatedServerName` set to a new id makes the server create a new world with that id
  (`info.worldguid` showed it at once). The folder and `Level.sav` only appear at the first save
  (about 50 s in one run, 2+ minutes in another). The server rewrites GameUserSettings.ini at shutdown too.

### 7.2 WorldOption.sav **[verified]**

I wrote a WorldOption.sav with my own small GVAS/PlZ writer (test tool, outside the repo), with
ExpRate 7, raids off and a server name, but no AdminPassword. The server:

- took **all** settings from it: ExpRate 7, raids off, ServerName from the file, description empty,
  PalCaptureRate back to the default 1 (missing keys = game defaults, not the ini), ServerPlayerMaxNum 32
  (the `-players=4` argument lost too);
- locked REST: `Unauthorized (AdminPassword is empty)` for every request. The server had to be killed by PID;
- neither modified the file nor logged its use;
- went back to the ini values (ExpRate 3) once it was renamed to `WorldOption.sav.disabled-by-kestrels-nest-<ts>`.

The dedicated server never created a WorldOption.sav by itself. They come from co-op worlds
(the game writes one when the host changes world settings) or from "settings generator" sites.
The model is `saves.worldOptionWarning`: title, plain message, what it overrides, and a rename fix with undo. It requires the server stopped.

### 7.3 Backups and "requires stopped"

`serverBackupPlan` copies the world folder, PalWorldSettings.ini, GameUserSettings.ini and banlist.txt,
without the game's own `backup/` (optional). Snapshots can run while the server is up when done right after
REST `/save`. Restore, import, switching worlds, disabling WorldOption and editing settings
require the server stopped (`SAVE_REQUIRES_STOPPED`).

---

## 8. Co-op to dedicated migration

Source: `%LOCALAPPDATA%\Pal\Saved\SaveGames\<SteamID64>\<world id>\` (Proton:
`compatdata/1623730/pfx/drive_c/users/steamuser/AppData/Local/Pal/Saved/SaveGames/...` **[unverified]**).

Steps (`migration.planCoopMigration`):

1. The server must be stopped. Snapshot the target if a world with the same id exists.
2. Copy `Level.sav`, `LevelMeta.sav` and `Players/*.sav` to `SaveGames/0/<world id>/`. Skip `WorldOption.sav`
   (section 7.2), `LocalData.sav` (client-only: map, seen Pals) and `backup/`.
3. Set `DedicatedServerName=<world id>`.
4. The host's character: co-op saves the host as `...0001`. On the server the host gets a new id,
   which the plan computes from the SteamID64 in the folder path. Choices:
   - **New character**: nothing edited.
   - **Community tool (advanced)**: move player `...0001` to the new id. 1.0 (PlM) capable tools as of today:
     - vanloads/palworld-host-save-fixer (GPL);
     - the NFZ-441 tool (MIT);
     - the zlmitchell browser toolkit (GPL);
     - the physgun converter.

     The old xNul palworld-host-save-fix only handles PlZ (2024) **[source]**.
   Known after-effects: guild ownership glitches, and base Pals that stop working until picked up and dropped again **[source]**.
5. Friends who joined the co-op world keep their characters (their ids don't change) **[source]**.

Why no built-in save editing: PlM needs Oodle (a native library, not in Node). The fix rewrites
GUIDs throughout Level.sav, and a bad edit destroys the world. A small, safe edit was not possible
with Node built-ins.

---

## 9. Mods (1.0)

**[source]** docs 1.0.4 "Installing Mods on a Server" + real Info.json files; **[verified]** generated file.

- Server mods: **Windows dedicated server only**, labelled experimental.
- `Mods/PalModSettings.ini`, generated on the first start **[verified]**:
  `[PalModSettings]` / `bGlobalEnableMod=False` / `WorkshopRootDir=` / `ConfigVersion=1.0`. Enable with
  `bGlobalEnableMod=True` + one `ActiveModList=<PackageName>` line per mod.
- Put a Workshop item (a folder with `Info.json`) into `Mods/Workshop/`, or point `WorkshopRootDir` /
  `-workshopdir` at the client's `steamapps/workshop/content/1623730`. On the next start the server deploys
  rules with `"IsServer": true` and records them in `Mods/ManagedMods/<PackageName>/InstallManifest.json`. A
  `Version` change makes it deploy again. Where each rule `Type` goes:

  | Type | Destination |
  |---|---|
  | UE4SS | `Mods/NativeMods/UE4SS` |
  | Lua | `.../UE4SS/Mods/<PackageName>` |
  | PalSchema | `.../PalSchema/mods/<PackageName>` |
  | LogicMods | `Pal/Content/Paks/LogicMods` |
  | Paks | `Pal/Content/Paks/~WorkshopMods/<PackageName>` |
- Info.json: `PackageName` (required), `Version`, `Dependencies` (e.g. `UE4SS`, `UE4SSExperimentalPW`,
  `PalSchema`, or other mods), and `InstallRule[]` with `Type`, `Targets` and `IsServer`. Side model (`mods.modSide`):
  - rules with and without IsServer: both sides, must match;
  - only IsServer: server-only;
  - only client rules: client-only. With Paks/LogicMods/PalSchema this is a "guess"; check the mod page.
- Client side: UE4SS experimental (Okaetsu build) + PalSchema. Classic pak mods go in `Pal/Content/Paks/~mods` and LogicMods
  (paths in `paths.clientModDirs`). Nexus is the other big source (manual downloads).
- Rules:
  - mods are not allowed on official servers;
  - `bAllowClientMod=False` keeps modded players out;
  - game updates often break UE4SS/Lua mods.

---

## 10. Network, crossplay, admin, whitelist

- Crossplay is on by default: `CrossplayPlatforms=(Steam,Xbox,PS5,Mac)`. Xbox/PS5 players can only find a
  **community** server (`-publiclobby`); Steam players can also join by IP **[source]**.
- To be joinable from outside, forward 8211/udp; add 27015/udp for the server list. Never forward 8212 (REST) **[source/reasoning]**.
- In-game admin: `/AdminPassword <pw>` in chat, then `/KickPlayer`, `/BanPlayer`, `/TeleportToPlayer`, `/Save`, `/Shutdown` and so on **[source]**.
  Since the app owns the admin password, it should show a "Copy admin password" button for the
  host's in-game use **[proposal]**.
- **No native whitelist** **[source]**. The options are `ServerPassword`, bans (`banlist.txt`, `BanListURL`), and
  `bUseAuth`. Third-party server mods (PalDefender, ServerTools) add whitelists; they're Windows-only and not built in.
- Anti-cheat / official servers: community/private servers are unrestricted; official servers forbid mods **[source]**.

---

## 11. Unverified on Linux (needs a real Linux box)

Checked on real Linux (Ubuntu 26.04, WSL2) on branch `linux`: see docs/LINUX_TEST.txt, sections 5-7
(SIGINT/SIGTERM don't save, the steamclient.so copy is enough, stdout is unbuffered).

- SIGINT/SIGTERM behaviour of `PalServer-Linux-Shipping` (we stop via REST anyway; does SIGTERM save?).
- Whether our own steamclient.so copy is enough, or `~/.steam/sdk64/steamclient.so` is needed.
- Buffering of stdout with the two flags on Linux (expected the same).
- Proton client save path and UE4SS under Proton (`dwmapi.dll` override).

---

## 12. Proposals for core (no core files touched)

1. **Generic SteamCMD server template** (`serverTemplate.ts`: `SteamServerTemplate`). Core already has
   `appUpdateArgs`/`runSteamCmd`/`worthRetrying`. What's missing is one declarative object per game:
   ```ts
   interface SteamServerTemplate {
     appId: number; anonymous: boolean; platforms: ServerPlatform[]
     requiredFiles: Record<ServerPlatform, string[]>; downloadGb: number
     ports: PortSpec[]; stop: { method: 'admin-api'|'stdin'|'sigint'|'ctrl-c'; stopTimeoutMs: number }
     readyPattern: RegExp; firstRunCreates: Record<ServerPlatform, string[]>
   }
   ```
   With it, core can do install + check (`checkInstall`, buildid) + plain SteamCMD messages
   (`installOutcome`) for any SteamCMD game.
2. **REST admin adapter** (`createJsonAdminClient` in `restApi.ts`, liftable as is): injected fetch,
   Basic/Bearer auth, timeout, local-host guard, status + body-text -> plain message maps. Add to the contract:
   ```ts
   interface AdminApiProvider {
     waitUntilUp(signal): Promise<void>
     gracefulStop(o: { waitSeconds: number; message?: string }): Promise<{ saved: boolean; shutdownAccepted: boolean }>
     save?(): Promise<void>; announce?(msg: string): Promise<void>
     players?(): Promise<Player[]>; kick?(id: string): Promise<void>; ban?(id: string): Promise<void>
   }
   ```
   and `StopMethod` `'admin-api'` (I used `'rcon'` in `LaunchSpec.stop` as the nearest existing value).
   Core calls `gracefulStop`, waits `stopTimeoutMs`, then kills the PID.
3. **Polling player list**: `PlayerListsProvider` fed by `players()` every N seconds with
   `diffPlayers` -> join/leave events, for games whose logs are late (Palworld) or silent.
4. **Config files that the game rewrites**: `ConfigFileDescriptor.writeWhen: 'stopped'` (the server
   rewrites PalWorldSettings.ini and GameUserSettings.ini at stop), and a codec hook for the
   UE struct line (`PALWORLD_SETTINGS_CODEC` already matches `ConfigCodec`).
5. **Preflight checks before start**: a module hook returning issues with fixes (the WorldOption.sav rename,
   a missing admin password, REST off). Core shows them and runs the fix, which has its own undo.
6. **Prepare ops in LaunchSpec**: file ops run before each start (Linux steamclient.so copy).
   `buildLaunch` returns them as `prepare: ModFileOp[]`.
7. **Managed secrets**: config fields marked `managed` + `secret` (AdminPassword) are generated and stored by
   core, never shared in share codes, and copyable from the UI.
8. **Ports with `public: false`** must never be opened by UPnP/firewall helpers (REST 8212).

---

## 13. Real-server check (Windows, 2026-12-03)

Everything ran under `C:\GHTest\palworld` with the args from `buildArgs` (no `-publiclobby`), only on
localhost. Every process was started and stopped by PID. Driver: `C:\GHTest\palworld\tools\realcheck.mts`
(uses this folder's code). Log: `C:\GHTest\palworld\realcheck-log.txt`.

Command: `PalServer-Win64-Shipping-Cmd.exe Pal -port=8211 -players=4 -stdout -FullStdOutLogOutput`

| Step | What | Ready line | REST up | Stop (REST save + shutdown wait 5) |
|---|---|---|---|---|
| A | ini: ExpRate 2, PalCaptureRate 1.5, escaped description; info/players/metrics/settings/save; wrong user -> 401; live edit to 1.8 | 2.77 s | 2.90 s | save 79 ms; Level.sav written 5.15 s, exit 6.22 s after request (code 0); live edit reverted to 1.500000 |
| B | ExpRate 3 after restart | 2.83 s | 2.94 s | exit 6.21 s |
| C | WorldOption.sav (no admin password) | 2.75 s | 401 `AdminPassword is empty`; killed by PID | |
| C2 | WorldOption.sav with AdminPassword | 2.74 s | 2.86 s | ExpRate 7, raids off, name from .sav, players 32; ini rewritten at stop; .sav unchanged |
| D | WorldOption.sav renamed | 2.85 s | 2.96 s | ExpRate 3 again; exit 6.25 s |
| E | `DedicatedServerName` = new id | 2.77 s | 2.87 s | `worldguid` = new id at once; folder only after the first save |
| UID | ban/unban 3 Steam ids | | | `waittime: 0` -> 400; ids matched `steamPlayerUid` |

Exact lines:

    REST API started on port 8212
    Running Palworld dedicated server on :8211
    [2026-12-03 13:07:24] [LOG] REST accessed endpoint /v1/api/save OK
    [2026-12-03 13:07:25] [LOG] steam_76561190000000000(8B68F076000000000000000000000000) banned by REST. t
    [2026-12-03 13:32:05] [LOG] steam_76561197960287930(3E22F785000000000000000000000000) banned by REST.
    [2026-12-03 13:32:06] [LOG] REST accessed endpoint /v1/api/shutdown Bad Request. waittime is larger than 1.
    REST API stopped

Not checked (no client on this PC): real joins, player list contents, kick of a real player,
mod deploy with a real Workshop item, client-side paths (covered by fake-tree tests).

---

## 14. Code map

| File | What | Tests |
|---|---|---|
| `constants.ts` | ids, paths, ports | |
| `optionSettings.ts` | OptionSettings parse/update (exact) | 15 |
| `settings.ts`, `configSchema.ts` | every setting, plain labels, form schema, codec, checks | 17 |
| `launch.ts`, `paths.ts`, `fakeFs.ts` | launch spec + validation, server/client paths (Windows, Linux, Proton) | 17 |
| `restApi.ts` | generic JSON admin client + Palworld API, wait, graceful stop | 12 |
| `logParser.ts` | ready/crash/REST lines, UTF-16 glitch | 9 |
| `saves.ts` | worlds, active world, WorldOption warning, backups, .sav header | 13 (with migration) |
| `playerUid.ts` | Steam id -> player save id (CityHash64) | 4 |
| `migration.ts` | co-op -> dedicated plan | (in saves.test) |
| `mods.ts` | PalModSettings.ini, Info.json side model, set compare | 10 |
| `serverTemplate.ts` | SteamCMD template, install check, SteamCMD outcome | 4 |

Fixtures are real files: DefaultPalWorldSettings.ini, PalModSettings.ini, appmanifest, stdout capture.

---

## 15. The app (branch palworld-app, 2026-12-03)

Palworld is `status: 'ready'`. Code: `games/palworld/{module.ts, preload.ts, shared, main, ui}`.

What a user gets:
- **Server tab**: "New server" (name, join password, max players default 8, the console
  switch off by default), then the ~6 GB download through the core SteamCMD template with
  progress. Start / Save and stop / Restart. Ready = the "Running Palworld dedicated server on
  :<port>" line (about 3-4 s on an installed server). Stop = REST save + shutdown with an
  in-game warning (`shutdownWaitS`, default 10 s), kill only after 75 s. Players polled from
  REST every 10 s (join/leave events for alerts), with kick, ban (the server's own banlist)
  and a message to everyone. "Copy admin password" (the app makes it, keeps it in the core
  secret store, never shows it). Firewall card (UDP game port only; 27015/udp too when console
  friends is on; never the REST port). Log, command line, update check.
- **Before you start**: a WorldOption.sav in the active world is an `error` pre-start problem
  with "Use my settings" (renamed to `WorldOption.sav.disabled-by-kestrels-nest-<stamp>`, never
  deleted) and an Undo that puts it back (refused if a new one appeared). Also "not installed"
  and "another of your servers uses that port/folder".
- **Configs tab**: the core form over PalWorldSettings.ini (six groups), `writeWhen:
  'stopped'`: a banner with "Save and stop" while it runs; the core refuses saves then. The
  app puts back AdminPassword, RESTAPIEnabled=True, RESTAPIPort and ServerPlayerMaxNum before
  every start; everything else is the user's. Name and max players follow saves.
- **Saves tab**: snapshots of Level.sav, LevelMeta.sav, Players/, WorldOption.sav (if any),
  the two ini files and the banlist (never the game's own `backup/`, which stays on), taken at
  stop/crash, every 30 min while players are on, and by hand (a running server saves first).
  Restore needs the server stopped (the tab stops it after asking) and keeps an undo snapshot.
  A new world says "nothing to back up yet" until the server's first save.
- **Bring in a co-op world** (Saves tab): lists worlds under the game's save folder, shows the
  plan (copy, leave WorldOption/LocalData behind, set DedicatedServerName), the host-character
  choices, and the community tool as a clearly labeled third-party link. Snapshot first, files
  through the core plan executor (undoable), never edits the saves.
- **Mods tab** (Windows server only; Linux shows the core "not on your OS" screen, mods
  'planned'): copy a subscribed Workshop item into `Mods/Workshop/<id>`, on/off through
  PalModSettings.ini, remove, "Start once without mods".
- **Play tab**: start through Steam; friends' servers from share codes (address copy, join
  password copied from the secret store when the code had one).
- **Share codes**: address (typed by the host), port, join password only when ticked, the
  client-safe settings and the enabled mods. Never the admin password (and the core refuses any
  code holding an app secret).

Real Windows run (`games/palworld/main/__tests__/real.windows.test.ts`, GH_REAL_PALWORLD=
C:\GHTest\palworld-app, v1.0.5.102999, ports 18211/18212, localhost, not community):
update check 4 s (build 25247047, up to date); running after 4.3 s; REST info/players/
metrics (maxplayernum 8); a settings save refused while running; stop `{saved: true,
killed: false}` in 11 s; save accepted when stopped; WorldOption found, start refused, fixed,
undone (same bytes), fixed again; restart shows the new name and ExpRate 2.5; snapshot,
broken Level.sav, restore (same hash), the world loads again and stops with a save.

Linux, still to check on a real box: safeStorage with and without a keyring (the fallback is
a plain owner-only file and the UI says so), the steamclient.so copy before start, SIGINT/
SIGTERM (we stop through REST anyway), the Proton client save path for co-op import.

## Public listing (branch `listing`)
"Who can find this server?" replaces the "Let console friends join" switch (same setting, `-publiclobby`, stored as `consoleFriends`): Just friends (default, PC friends join by address) or Everyone (a community server; Xbox/PS5 friends can only find those). See docs/GAMES.md, "Public listing".
