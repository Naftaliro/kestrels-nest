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

## From community guides, to check against the official server manual

The manual (support.hytale.com, "Hytale Server Manual") refuses automated reading (HTTP 403);
read it in a browser before building.

- Files: Hypixel's `hytale-downloader` (signs in with the owner's Hytale account on first use),
  or `java -jar HytaleServer.jar --bootstrap` then `/update setup` (the manual's route).
- Java 25; about 4 GB of memory.
- Start: `java -Xmx3G -jar HytaleServer.jar --assets Assets.zip --bind 0.0.0.0:<port>`.
- Port: UDP (QUIC); guides disagree on the default (5520, 3500 in the manual's example, 25565).
- First start: `/auth login device` in the server console, approved on the owner's account.
- Mods: `mods/` for plugins and asset packs; `earlyplugins/` with `--accept-early-plugins`.
- Mods are published on CurseForge (Hypixel's partner for the 2026 modding contest; its role
  beyond that unconfirmed).

## Plan (after the manual is read)

Server create/start/stop with the owner's device login done in the app's console view, a
managed Java 25 runtime (shared with Minecraft later), world snapshots before updates, CurseForge
plugins and asset packs, the UDP port through the core's "no port forwarding" tunnel, and a
"Recommended by the admin" server card for the owner's community server.
