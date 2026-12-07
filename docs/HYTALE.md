# Hytale: research

Started 2026-12-07 (roadmap "Next", item 3). Only what official pages say is marked confirmed.

## Confirmed (official pages)

- **No client mods, by design.** "You should be able to join any modded Hytale server without
  downloading external mods or juggling client packs"; "we don't intend to support any client
  mods" ([modding strategy, 2025-11-20](https://hytale.com/news/2025/11/hytale-modding-strategy-and-status)).
  Content types: server plugins (Java `.jar`), data assets (JSON), saves (worlds, prefabs).
  Packaging and sharing mods is called unfinished ("expect friction"). So the app manages server
  mods only; players get them by joining.
- **Back up often.** The same post: "we cannot guarantee data integrity" and "Take frequent
  backups of your savegames". The app snapshots worlds before every update and on a schedule.
- **The server isn't obfuscated** and source release was promised; not relied on.
- **License** ([EULA 2.3, 2026-01-13](https://hytale.com/eula)):
  - 2.1: personal, non-commercial use on devices you own or control. The app is free and
    runs servers on the user's own machines, which fits.
  - 3.3: no redistributing game files. The app never ships or mirrors server files: they
    come from Hypixel's own download, on the user's own account.
  - 5.1 / 2.3: the game is installed and authenticated through the Hytale Launcher; online
    features need an authenticated account. The server side is authenticated by its owner
    (device login, below), never by the app on anyone's behalf.
  - 7.3: don't imply official status. The app says "not affiliated" as for every game.
- **Server Operator Policies** ([v1.1](https://hytale.com/server-policies)): public server
  listing "is currently not available" (so "Who can find this server?" is friends-only for
  now); monetization rules (merchant of record, no gambling or NFTs, odds shown) are the
  operator's business, not the app's; 0% revenue share until 2028-01-13.

## The official server manual (read 2026-12-07)

[Hytale Server Manual](https://support.hytale.com/hc/en-us/articles/45326769420827-Hytale-Server-Manual)
(it blocks automated readers; read in a normal browser window).

- **Machine:** any device with 4 GB of memory or more and **Java 25** (Adoptium recommended),
  x64 or arm64. View distance drives RAM; Hypixel recommends a maximum of 12 chunks.
- **Files, three ways:** copy `Server/` and `Assets.zip` from the player's own launcher install
  (Windows `%appdata%/Hytale/install/release/package/game/latest`, Linux
elease\package\game\latest`, Linux
  `$XDG_DATA_HOME/Hytale/...`); the `hytale-downloader` CLI ("best for production", OAuth2,
  `-patchline pre-release`, `-print-version`, `-download-path`); or **bootstrap**:
  `java -jar HytaleServer.jar --bootstrap`, `/auth login device`, `/update setup`, which lays
  out `game/{Assets.zip,start.sh,start.bat,Server/{HytaleServer.jar,auth.enc,auth.key,config.json}}`.
  The app uses the downloader (or bootstrap) so updates work; copying from the launcher is the
  offline fallback when the player already has the game.
- **Start:** from `Server/`: `java [@../jvm.options] -XX:AOTCache=HytaleServer.aot -jar
  HytaleServer.jar --assets ../Assets.zip --backup --backup-dir backups --backup-frequency 30`.
  Flags: `--bind` (default `0.0.0.0:5520`), `--auth-mode authenticated|offline`,
  `--accept-early-plugins`, `--disable-sentry`, `--backup*`.
- **Authentication:** `/auth login device` in the console prints a code for
  accounts.hytale.com/device (expires in 900 s); credentials are kept in `auth.enc`/`auth.key`.
  500 servers per game license. The app shows the code and link in the Server tab and the owner
  approves it on their own account.
- **Network:** **UDP 5520 only** (QUIC); no TCP. NAT traversal is usually fine; symmetric NAT
  may need a VPS. So the "no port forwarding" tunnel must carry UDP.
- **Files in Server/:** `logs/`, `mods/` (plugins `.jar` and packs `.zip`, e.g. from
  CurseForge), `universe/worlds/<world>/config.json` (seed, PvP, fall damage, NPC spawning,
  game time...), `bans.json`, `config.json`, `permissions.json`, `whitelist.json`. Config files
  are read at start and rewritten by in-game actions: **edit only while the server is stopped**.
- **Updates:** built in. The server checks hourly, stages to `updater/staging/`, and exits
  with **code 8** to be restarted by its wrapper, which swaps only binaries and assets. Config
  `Update` block: `Enabled`, `CheckIntervalSeconds`, `Patchline`, `RunBackupBeforeUpdate`,
  `AutoApplyMode` (`Disabled`/`WhenEmpty`/`Scheduled`). The app runs the server itself (not
  start.bat), so it does the wrapper's job: on exit 8, apply the staged files, snapshot,
  restart. `HYTALE_DISABLE_UPDATES` turns it off.
- **Versions:** client and server must be on the exact same protocol, so servers must update
  as soon as Hytale does (a +/-2 tolerance is "coming soon"). The app updates when empty by
  default and says why players can't join when versions differ.
- **Optional plugins** from Hypixel's partners: `Nitrado:Query` (player counts over HTTP, which
  the app could read), `Nitrado:PerformanceSaver`.
- **Coming:** a server discovery catalogue (opt-in, self-rated), parties, integrated payments,
  SRV records (not supported yet), official API endpoints.

## "Recommended by the admin": Histatu Network

The owner plays on it; a hobby server, nothing paid. Shown on the Hytale page as a card labeled
"Recommended by the admin". From histatu.net (2026-12-07):
- Name: Histatu Network. Address: `play.histatu.net` (default port).
- Line: "A legacy Minecraft network reborn for Hytale. Competitive survival, MMO progression,
  and the first custom co-op raid bosses on Hytale." Survival, Skyblock (Hyblock), Landclaim, a
  24/7 dungeon world; "Everything is earnable through gameplay", donations "never a paywall".
- Links: website https://histatu.net, Discord https://discord.gg/A6erMb9eBS.
- Brand colour `#89130b` (white text). Art: Histatu's owner (Dimotai) OK'd using their artwork
  and anything else from the site, via the app's owner, 2026-12-07. The card uses their Open
  Graph picture (1200x630) and logo, copied into the app's own assets (no hotlinking).
- No region shown (EU-hosted, mostly US players; the owner prefers to leave it out).
- Buttons: "Copy address", "Join their Discord", "Website". Self-reported claims ("#1",
  player counts) are not repeated in the app.
