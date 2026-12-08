# Roadmap

Updated 2026-12-07: v0.1.0 is out, and the next plan ("Next, agreed 2026-12-07") is below. The
first ten features (approved 2026-12-03) are at the bottom, with where each one ended up.

## The end goal

One app for every game you play with friends: **host it, mod it, set it up, share it**, on
Windows and Linux, without ever opening a config file. Its center is "join my exact setup": one
code or link gives a friend the same mods, versions, settings and server address, for any game.
Later, our own mods, made for playing together and installed through the app. The app never
runs cheats or touches anti-cheat; for single-player it can point to Wand.

## Where we are (v0.1.0, released 2026-12-07)

- **10 games:** Project Zomboid, Valheim, Palworld, Lethal Company, R.E.P.O., Terraria,
  WorldBox, 7 Days to Die, Satisfactory, Don't Starve Together.
- **Every game:** library and setup guide, mods from their official sources, configs as forms,
  save snapshots, share codes and join links, mod profiles, "find the broken mod", game update
  warnings, server alerts (bell, desktop, Discord), "Our fix" labels, per-OS support pages.
- **Servers:** dedicated servers for 7 games, with "Who can find this server?" asked at creation,
  backups, console/admin where the game has one, playit.gg and router help.
- **Headless:** runs on a box with no screen and is managed from a browser or from the app on
  another PC (pairing, pinned certificates, full or view-only devices, systemd units).
- **WorldBox:** the Studio port (mods, NeoModLoader, profiles, saves with repair, configs),
  co-op on Kestrel's Nest codes, old-updater removal. In-game checks 1-7 passed.
- **Moving in:** Knox Launcher and WorldBox Studio imports.
- **Website:** built (kestrel-site), not published on purpose.

## Next, agreed 2026-12-07

Each item is its own branch, with research written up first and a real run before it's merged.

1. **Wand for single-player** (small). A card on the Play tab of games Wand supports, linking to
   the game's Wand page (checked 2026-12-07: Project Zomboid, Valheim, Palworld, Lethal Company,
   R.E.P.O., Terraria, 7 Days to Die, Satisfactory, Don't Starve Together; Enshrouded, V Rising,
   Factorio, Core Keeper and ARK: Survival Ascended once they're in; none for Minecraft,
   Hytale, Rust or WorldBox). Wand's own rules forbid multiplayer use, and the card says so.
2. **Friends join without port forwarding, on every server game.** `core/main/net/playit.ts`
   (playit.gg tunnels through the user's own playit agent) and `core/main/net/upnp.ts` (router
   check, CGNAT) exist, but only Project Zomboid uses playit. Make it core: each server declares
   its ports, the Server tab offers a tunnel, and join addresses and share codes carry it.
   Done: router auto-open for every server game (`net/routerPorts.ts`, Settings > Network,
   each Server tab's "Getting through" card; UDP and TCP, public ports only, per server,
   leases renewed, CGNAT and no-UPnP said with what works instead). Done: the Share dialog
   remembers each server's join address (a tunnel's, port included: `net/joinAddresses.ts`),
   and share codes keep a tunnel's own port (`shared/share/address.ts`). Next: the in-app
   playit tunnel once playit.gg approves the app (email drafted for the owner to send).
3. **Hytale** (GAMES_CATALOG.md #9): official server through `hytale-downloader`, a managed
   Java 25 runtime (shared with Minecraft), CurseForge plugins and asset packs. Hytale has no
   client mods by design, so server mods only. A "Recommended by the admin" server card for
   the owner's community server (a hobby server; name, address and blurb from the owner).
   Done: Hytale is in the library as "coming soon" with its plan, known limits, a "Get Hytale"
   link and the Histatu Network card (`recommendedServers`, art in `games/hytale/assets/`).
   Next: the Java 25 runtime, then the server itself.
4. **Minecraft: Java Edition** (#8): servers only (vanilla, Paper, Fabric, NeoForge; Modrinth
   first, then CurseForge; one-click modpack servers; server.properties as a form; whitelist,
   ops, backups). Playing stays with **Prism Launcher**, credited by name: a share code becomes
   a modpack file (`.mrpack`) Prism imports, and "Play with these mods" hands it to Prism when
   it's installed. No Prism code is copied (it's GPL-3.0; this app is MIT). Bedrock later.
5. **Discord bot** (from Phase 4): each owner makes their own bot (their token, kept with the
   OS's protection), so there's no shared bot or service to run; `/status`, `/start`, `/stop`,
   `/backup`, limited to the roles the owner picks.
6. **Listings:** winget (`Naftaliro.KestrelsNest`, a manifest per release) and Flathub (a
   Flatpak wrapping the release build; Deck users install from Discover).
7. **More games** from Phase 3: Rust, Enshrouded, Factorio, V Rising, Core Keeper, ARK:
   Survival Ascended, then the rest.
8. **Ideas agreed 2026-12-07:** a status page per server for friends, translations (Spanish,
   Portuguese, German, Russian first), "Will my PC handle it?", off-site backups.
9. **Friends and activity: on hold** (owner's call, 2026-12-07) until there are more users.
   Neither Discord Rich Presence nor accounts for now; the notes (sign-in with Discord or Steam,
   private by default, free-tier backend, privacy policy and 13+ rule) stay for when it's
   reconsidered.
10. **Website, demo video, screenshots:** Catppuccin Mocha with the Knox Launcher site as the
   reference; found in search: a page per game for what people type ("how to host a Valheim
   server"), structured data on every page, the pages in 3hz.dev's sitemap, Search Console and
   Bing Webmaster Tools (the owner signs in). Publishing only with the owner's OK each time.

## Phase 1: first release (done 2026-12-07)

What stood between the app and a download button. Left from it: the website (Next, item 8),
WorldBox checks 12, 14 and 15, and test-leftover cleanup.

1. **Public repo and identity:** repo name (`kestrels-nest`), `BRAND.projectUrl`, the
   website's source link. The identity values in `shared/brand.ts` freeze at this release.
2. **Signing and updates:** same signer as Knox Launcher (decided 2026-12-05). The release
   workflow (`.github/workflows/release.yml`) is ready; left: the Azure setup (docs/SIGNING.md,
   the user's part), then `BRAND.releases` for the public repo.
3. **Linux checks** for WorldBox, 7 Days to Die, Satisfactory and Don't Starve Together.
4. **WorldBox checks**: 1-11, 13 and 16 passed in the game (docs/WORLDBOX.md); left: 12 by
   hand in the game's own window, 14 (router, playit.gg) and 15 (firewall) with a second PC or
   network.
5. **"Report a problem":** done (branch `report-problem`). Settings > Help, error screens and
   crash pop-ups open a short form; the report (versions, system, games found, the game's
   diagnostics, recent app and server log lines) passes through one scrubber and is copied,
   saved, or opened as a prefilled GitHub issue once `BRAND.projectUrl` is real (hidden until
   then). Nothing is sent by itself.
6. **Website live:** set `releasesUrl`, publish, set `BRAND.joinPageUrl`, so chat apps get
   clickable join links.
7. **Cleanup** of test leftovers on the dev PC (firewall rules, test folders).

## Phase 2: polish

- **Steam Deck:** controller navigation and Game Mode: **done** (branch `deck`, docs/CONTROLLER.md):
  the whole app with a controller (spatial d-pad, A/B/X/Y, tabs, scrolling, Start/View), a hints
  bar, Game Mode detection (full screen, starts in controller mode), Steam's keyboard asked for
  on text boxes with STEAM + X always shown. Left: a run on a real Deck in Game Mode.
- **Performance presets** per game, measured, not guessed (roadmap #10).
- A **Devices** screen for headless hosts (roles today are command line only).
- **Nexus Mods sign-in** (7 Days to Die, Palworld, Valheim's Nexus mods).
- "Server installed" vs "Installed" badges: **done** (branch `known-limits`): "Installed",
  "Server only", and "Server" / "Server running" next to it, in the library, sidebar, game page
  and setup guide (docs/ARCHITECTURE.md, "Installed, Server, Server only").
- tModLoader mod configs in the Configs tab: **done**: "Mod settings"
  next to "Server settings" on a modded server. Each file in data/ModConfigs is grouped by mod,
  with the form worked out from the file (the core's generic `jsonTree` codec), byte-for-byte
  saves, the core's undo history, and read only when the JSON is broken (docs/TERRARIA.md,
  "Mod settings"). "Copy from my game" is **done** too: it copies files from the player's own
  tModLoader ModConfigs, and replaced files go to the config history. Still to do: the real
  scope from the mod's code instead of the name.
- **Known limits** in each game's descriptor: **done** (branch `known-limits`): 44 limits over the
  10 games from their docs (anti-cheat, crossplay, versions, Proton, Linux libraries), with "Our
  fix" where the app works around one; on each game's Overview next to "On Windows" / "On Linux",
  and on the website's game pages from the same field. No game doc has Steam Deck-specific notes
  yet (the Deck gets the Linux list); add them as `platforms: ['linux']` limits when there are.
- **WorldBox phase 2:** slot copy/move, world editor, chronicles, map editor.

## Phase 3: more games

From docs/GAMES_CATALOG.md, roughly by players times effort:
**Minecraft Java** (largest audience; Modrinth/CurseForge, Fabric/NeoForge/Paper), **Enshrouded**,
**Factorio**, **Core Keeper**, **V Rising**, **Abiotic Factor**, **Necesse**, **Vintage Story**,
**Hytale**, **Assetto Corsa**, **PEAK**, **Risk of Rain 2**. Thunderstore games are cheapest
(the Valheim/Lethal Company pieces are reused); Steam dedicated servers next (the SteamCMD
template); games with their own launchers or anti-cheat last or never.

## Phase 4: playing together, bigger

Ideas that build on what exists, none started:
- **Stay in sync:** when the host changes mods, friends who joined with a code get "Your
  friend's setup changed: update?" (share codes become subscriptions, not snapshots).
- **Friend groups:** a named group with its servers, setups and who's online in them.
- **Wake on join:** a headless host starts the server when a friend clicks the join link, and
  stops it when it's been empty for a while (saves power; pairs well with a home box).
- **Discord bot:** `/status`, `/start`, `/backup` for a group's servers, on top of the alerts and
  headless pieces, with view-only and full roles mapped to Discord roles.
- **Scheduled jobs:** restarts, updates and backups on a timetable, with warnings in game chat
  first.
- **Off-site backups:** copy snapshots to a folder, a NAS, or cloud storage the user owns.
- **Server templates:** "PvE weekend", "Hardcore", "Kids' world" presets per game, shareable
  as codes.

## Phase 5: our own mods

- A small **companion mod** per game where the game allows it: shows the server's join code and
  who's online in game, and accepts "Join my setup" links from the in-game browser or chat.
- Project-specific mods: **Knox Folk** (PZ NPCs, being built in its own repo), the **WorldBox
  Suite** mods (exist; installed and updated by the app), more where a group-play gap shows up.
- Published only through each game's official channels (Workshop, Thunderstore), installed
  through the app like any other mod.

## Later, maybe

- **Community game modules:** the game descriptor is plain data; a documented SDK would let
  others add games, reviewed before inclusion.
- Translations; accessibility pass (screen readers, keyboard-only). Started 2026-12-06: every
  control in the library, each game's tabs and Settings has a name a screen reader reads (checked
  through Chromium's accessibility tree on a test profile with a modded Terraria server; the
  settings forms' fields read their label, help and problem). One h1 per screen and no skipped
  heading levels (a card's title follows how deep the card is); save and result messages are
  announced. Text contrast, measured on the
  same screens: everything is 4.5:1 or more except the muted text (Mocha overlay2) on a card
  (surface0), 4.45:1, kept because the next lighter Mocha colour is the subtext one; and the
  placeholder art's big initials, decoration hidden from screen readers. PZ's screens were
  checked the same way with servers brought over from the test fixture's fake Knox install.
  Not yet: a run with a real screen reader.
- macOS, if a game list worth it appears.

## The first ten features (approved 2026-12-03)

| # | Feature | Where it ended up |
|---|---------|-------------------|
| 1 | Join links | Done: codes and `kestrelsnest://join/` links; the website join page is ready for release |
| 2 | Setup wizard | Done |
| 3 | Mod profiles | Done (core switcher; per game) |
| 4 | Find the broken mod | Done for Valheim and PZ; more games as their logs are understood |
| 5 | Game update warnings | Done |
| 6 | Server alerts | Done (bell, desktop, Discord, tray) |
| 7 | Steam Deck | 1280x800 layout done; controller and Game Mode done (docs/CONTROLLER.md), not yet run on a real Deck |
| 8 | Headless server mode | Done, plus the desktop client, view-only devices and systemd scopes |
| 9 | Compatibility pages | Done on the website (not published yet) |
| 10 | Performance presets | Phase 2 |
