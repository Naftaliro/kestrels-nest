# WorldBox (branch `worldbox`)

WorldBox Studio (`worldbox-suite/app`) brought into Kestrel's Nest as the `worldbox` game module.
This is a port, not a move: Studio keeps shipping on its own, and nothing here imports from the
suite repo. The code was copied, then adapted to the module contract.

## What's in phase 1

| Area | What it does | Where |
|------|--------------|-------|
| Library card | Found through Steam (app 1206560, folder `worldbox`), Windows and Linux (native build or the Windows build under Proton). macOS: not offered, same as the other modules. | `module.ts`, `main/host.ts`, `main/env.ts` |
| Play | Starts through Steam (`steam://rungameid/1206560`); shows where the game and its data are. | `ui/PlayTab.tsx`, `main/index.ts` (`play:launch`) |
| NeoModLoader | Install, update, go back to the earlier version. Checked against the release's size and checksum. | `main/suite.ts`, `main/studio/modsCore.ts` |
| Suite mods | Install, update, remove, switch on and off. On/off is the `disabled` flag in `worldbox_Data/StreamingAssets/mods/NML/mod_compile_records.json`, never moving folders. | `main/suite.ts`, `shared/mods/*` |
| Other NML mods | Listed with the suite's; same switch. Workshop items are shown and switched, not installed. | same |
| Mod profiles | The core `ProfileSwitcher`, backed by `<userData>/games/worldbox/mod-profiles.json`. Switching a profile installs missing suite mods, then turns exactly its mods on. "Find the broken mod" uses `Player.log`. | `main/profiles.ts` |
| Share codes | A profile becomes a core profile bundle; importing one installs the suite mods it names and lists Workshop items to subscribe to. | `main/index.ts` (share) |
| Saves | Slot list with world info (map size, age, year, people, kingdoms, preview) read in a main-side worker; snapshots, restore, restore from an autosave, check and repair. | `main/slots.ts`, `main/slotsWorkerEntry.ts`, `ui/SavesTab.tsx` |
| Configs | Each installed suite mod's config file as a plain-language form (core `ConfigEditor`), from the mod's own schema; Performance mode card (CoreScale Turbo Mode); difficulty presets with undo. | `main/configs.ts`, `shared/configMap.ts`, `ui/ConfigsTab.tsx` |
| Studio | Who updates the suite mods, the hand-over switch, and a one-time import of Studio's snapshots and profiles. | `main/studioLink.ts`, `shared/manager.ts`, `ui/ManagerCard.tsx`, `ui/StudioImport.tsx` |

### Save safety (Studio's rules, kept)
- One slot write at a time (`withSlotWrite`).
- While WorldBox runs, a slot that looks open in the game is refused; any other write needs an
  explicit "yes, it's running" from the user.
- Never restore into an empty slot: Steam Cloud brings deleted slots back, so we never create or
  delete slots. Restore and repair only replace a world that is already there.
- A snapshot is taken before every restore and repair. Snapshots live in
  `<userData>/games/worldbox/slot-snapshots/save<N>/<stamp>/` with a manifest; 20 kept per world (3..200).
- Repair works in place on the slot; it never moves or copies slots.
- Config saves are refused while WorldBox runs (the game reads them at start and writes some
  back): `ConfigProvider.locked` (new, see Core changes).

## Living next to WorldBox Studio

Only one app may update the suite mods, or the two would swap each other's files. The rule is a
pure function, `decideManager` in `shared/manager.ts` (tests: `shared/manager.test.ts`):

1. The old updater's scheduled task (`WorldBoxSuiteAutoUpdater`) exists, or we can't tell:
   it is in charge, nobody else updates. We say so, offer "Check again", and (Windows) "Remove
   the old updater" (below).
2. The user chose Kestrel's Nest but Studio's "Keep the WorldBox Suite mods up to date" is still
   on: "Almost there". Studio stays in charge until it's off; we never change Studio's settings.
3. The user chose Kestrel's Nest and Studio's switch is off (or Studio is gone): we update.
4. Studio installed, user hasn't chosen (or chose Studio): Studio is in charge. If its switch is
   off, nobody updates, and we say that too.
5. No Studio: we update.

What the user sees: a card on Overview and Mods that says who is in charge in one sentence.
"Let Kestrel's Nest manage the suite mods" asks once, then shows the step to do in Studio.
"Give it back to WorldBox Studio" undoes it. Switching mods on and off, profiles, configs and
saves work whoever is in charge; only installing newer suite versions waits.

### One-time import
"We found WorldBox Studio. Bring your things over?" on Overview, the first time Studio is found.
It copies Studio's slot snapshots (only ones we don't have) and mod profiles (renamed on a clash),
plus the world-to-profile bindings. Studio's files are read only: nothing in its program or data
folders is written (checked by the tests and in the smoke run with checksums). The record in
`<userData>/games/worldbox/studio-import.json` makes it undoable: Undo removes exactly what was copied and
puts our settings back as they were. Importing twice copies nothing new.

### Removing the old updater (Windows)
`main/legacyLink.ts` on top of Studio's `studio/legacy.ts`; `ui/LegacyCard.tsx` on Overview and
Mods while any of it is there. "Remove the old updater" asks once (the dialog lists every step),
then:
1. copies everything first into `<userData>/games/worldbox/legacy-backup/<stamp>/`: `task.xml`
   (the task's definition from `schtasks /Query /XML`, the file `schtasks /Create /XML` takes
   back), `folder/` (the whole `%LOCALAPPDATA%\WorldBoxSuite`), `shortcuts/`, and
   `folder-manifest.json`. Every file of the copy is checked (size and sha256) against the
   original; on any difference nothing is removed;
2. removes the scheduled task, the old shortcuts (only ones pointing into the old folder) and,
   unless switched off, the old program files. `local\` (worlds made with the old tools) is never
   deleted; when nothing is left in it, the whole old folder goes;
3. writes `record.json` (and `<userData>/games/worldbox/legacy-cleanup.json`): what was removed,
   what was kept, and how to put each piece back.
Rule 1 then stops applying by itself (the task is gone), so WorldBox Studio or Kestrel's Nest is
in charge by rules 2 to 5. Linux: the main side answers null and the card isn't drawn. Channels:
`legacy:view` (allowed), `legacy:cleanup` and `legacy:openBackup` (desktop only). Tests:
`main/legacyLink.test.ts` (fake PC under the test root's `legacy/`).

### Where the suite mods come from
`main/packs.ts`: Studio's own copy (`resources/mod-packs`, read only) when it is installed, or the
suite's latest GitHub release downloaded into `<userData>/games/worldbox/suite-packs/<tag>`
(newest two kept). Newest version wins; Studio's on a tie. Downloads only from GitHub hosts
(`GITHUB_HOSTS`).

From a release, the mods zip comes first: `WorldBoxSuite-mods-<version>.zip` plus
`WorldBoxSuite-mods-<version>.zip.sha256` (`sha256sum` format). The `.sha256` file is read first,
then the zip; its size must match the release page and its sha256 must match the `.sha256` file
and GitHub's own `digest` for the asset when there is one (they must all agree). Only then is it
unpacked. A mismatch stops there: nothing is unpacked and there is no fallback to the source
zip. A zip with neither a `.sha256` nor a digest counts as missing. Releases without the mods zip
(all up to v1.2.3) use the source zip (`zipball_url`) as before, checked by size and contents.
What was used goes into `suite-packs/<tag>/.source.json`; the Mods tab's version badge says
whether that copy was checked against a sha256. Tests: `main/packs.test.ts` with release-page
fixtures in `main/__fixtures__`. The suite side (script, test, workflow change) is ready as a
patch in `docs/suite-release-asset/` (see its README); it isn't applied to the suite repo.

## Test hook

`KESTRELS_NEST_WORLDBOX_TEST_ROOT=<folder>` points everything at a fake PC (and nothing at the
real one):

```
<root>/steam/steamapps/common/worldbox/          the game (worldbox.exe, worldbox_Data/..., Mods/)
<root>/LocalLow/mkarpenko/WorldBox/              saves, autosaves, mods_config, Player.log
<root>/studio/appdata/worldbox-studio/           Studio's data (settings.json, slot-snapshots, mod-profiles.json)
<root>/studio/programs/worldbox-studio/          Studio's program ("WorldBox Studio.exe", resources/mod-packs)
<root>/legacy/WorldBoxSuiteAutoUpdater.task      present = the old updater's task exists
<root>/legacy/WorldBoxSuite/                     the old updater's folder
<root>/game-running                              present = WorldBox is running
<root>/suite-release/release.json + <tag>.zip    the "latest GitHub release" (optional nml-release.json)
```

The Play tab says "Test tree in use" when it is on. `main/testTree.ts` builds one for the tests.

The copied Studio tests that read the real suite repo run when `WORLDBOX_SUITE_DIR` points at a
checkout (read only), and against small fixtures in `shared/mods/__fixtures__/suite` otherwise.
`WORLDBOX_GAME_DIR` enables the few that read a real game install.

## Core changes (small, additive)
- `ConfigProvider.locked?(fileId, scopeId, ctx)`: a game can refuse config saves with its own
  reason. `core/main/configs.ts` asks it first; tested in `core/main/configs.test.ts`.
- `vite.config.mts`: a second main-side entry, `worldboxSlots` (`dist-electron/worldboxSlots.js`),
  the slot reader worker. Loaded with `new Worker(source, { eval: true })`; when the file is
  missing (tests) the same code runs in-process.
- `core/ui/game/Overview.tsx`: the Backups and Play together cards don't mention servers for
  games without one.
- Registries: `games/index.ts`, `main.ts`, `ui.ts`, `preload.ts`; `games/registry.test.ts`.

## Co-op (branch `worldbox-coop`, phase 2 item 5)

Play god together: the host shares their world, friends join and use god powers in it. WorldBox
has no multiplayer of its own, so the card carries the "Our fix · experimental" badge.
Rebuilt from WorldBox Studio 1.2.3 (`coopCore.ts`, `coopHost.ts`, `coopGuest.ts`, `upnp.ts`,
`WorldView.tsx`, the e2e test; Studio's `main` is still `f0ffd2a`, nothing newer to bring over),
on Kestrel's Nest's own share codes and join links.

| Piece | Where |
|---|---|
| Invite = share code (pure) | `shared/coop/invite.ts` |
| Guest rules, limits, cleaning (pure) | `shared/coop/rules.ts` |
| Where it listens (pure) | `shared/coop/reach.ts` |
| Handshake, encryption, frames, map pictures | `main/coop/wire.ts` |
| Link to the game (CoopHost's bridge) | `main/coop/bridge.ts` |
| Host (listener, guests) / guest | `main/coop/host.ts`, `main/coop/guest.ts` |
| Choices (`<game data>/coop.json`), IPC, UPnP, quitting | `main/coop/settings.ts`, `main/coop/index.ts` |
| Screens: Play tab, "Play together" | `ui/coop/CoopCard.tsx`, `WorldView.tsx`, `coopStore.ts` |
| Test stand-in for the game | `main/coop/fakeGame.ts` |

### What the CoopHost mod speaks (unchanged)
CoopHost (suite `mods/CoopHost`, 1.2.3, `Bridge.cs`, `Main.cs`, `WorldStream.cs`) never faces the
network. It listens on `127.0.0.1` only, port `Port` from `coophost_config.json` (27777), and
writes `coop_bridge.json` (`port`, a fresh 64-hex `token`, `pid`, `version`, `listening`) to
`<game data>/mods_config/DEV_3HZ_WORLDBOX_COOPHOST/` at every start. The companion (Studio, now
also this app) connects, sends `{"t":"auth","token"}` first (the mod compares in constant time,
5 s limit), then frames both ways: u32 little-endian length, kind byte (1 JSON, 2 deflated map
blocks from the game), payload, 4 MB cap toward the game.
- app -> game: `hello` (send the world), `hosting {on}`, `stream {on}`, `guests {list}`,
  `act {gid, guest, seq, power, x, y, size, first}`, `cursor`, `pause {on, guest}`, `log {text}`, `resync`.
- game -> app: `hello {version, world, catalog}` (the power list with icons and a `harm` flag),
  map updates (32x32 RGBA blocks, layer 0 map / 1 borders), `state` (kingdoms, cities, wars,
  sampled units, camera) a few times a second, `ack {gid, seq, ok, error}`,
  `startHosting` / `stopHosting` (the CoopHost window and SuiteHub's power-bar button).
- The game runs at most 32 guest powers a frame and queues 512.
We follow the game while the co-op card is open or hosting: every 3 s, if WorldBox runs, read
the file, check its `pid` is alive, connect. `readBridgeInfo` takes only what the mod writes
(port 1024-65535, 32-128 hex token, a file under 4 KB).

### Invites are share codes
An invite is a share code bundle `{ game: 'worldbox', mods: [], extra: { kind: 'coop', v: 1,
key, host, world, addrs: [[host, port, kind], ...] } }` (`KN1.` code, `<protocol>://join/<code>`
link, website link when there is one). `key` is 32 random bytes made when hosting starts (and
on "New code"); each address carries its own port because a playit.gg tunnel's port isn't the
local one; up to 8 addresses (home network, Tailscale, internet). `inviteFromBundle` checks
every field (version, key length, each address is an IPv4/IPv6/host name, ports 1-65535,
names cleaned).
- Pasting it in "Join a friend" (sidebar, setup guide) or clicking the link: the Join dialog
  says it's an invite to a friend's WorldBox world (new `ShareProvider.importDescription`),
  shows "Join Ana's WorldBox world...", the button says "Go to the world" (new
  `ShareProvider.importLabel`), and using it opens WorldBox's Play tab with the invite waiting;
  the person picks a name and presses Join. Nothing is installed.
- The co-op card's own "Join a friend" box takes the code or a link too.
- Studio's `WBX1-` codes aren't accepted (the wire protocol changed too, below).

### Hosting: who can reach you
- **My home network** (default): the listener binds to this PC's private addresses (10/8,
  172.16/12, 192.168/16 on real adapters; WSL, Hyper-V, VirtualBox, VMware, Docker and VPN
  adapters skipped) and its Tailscale address (100.64/10), plus 127.0.0.1. One `net.Server` per
  address. No network: 127.0.0.1 only, and the card says so.
- **Only this PC**: 127.0.0.1 alone.
- **Every network adapter** (0.0.0.0): only when ticked under "More choices", with a warning;
  for ZeroTier/Hamachi-style VPNs.
- **Friends outside your home** (off by default):
  - *Ask my router*: after listening, the core's UPnP (`core/main/net/upnp.ts`, which already
    found the router for the PZ/server checks) now also has `openTcpPort` / `closeTcpPort`:
    AddPortMapping with a 4-hour lease (0 if the router only takes that), the router's external
    address goes first in the invite, a private/CGNAT external address is refused in plain words.
    Removed on Stop hosting and when the app quits (`will-quit` waits up to 3 s); the lease ends
    it anyway if the app dies. Not offered with "Only this PC".
  - *My own address*: a playit.gg TCP tunnel to `127.0.0.1:<port>` (the core's playit pieces stay
    off until playit approves the app, so the address is pasted, like the server Share dialog's
    "Your public or playit.gg address") or a port forwarded by hand. It goes into the invite as typed.
- Windows Firewall: `firewallEntries` gives the core's per-game rule this app's exe and the TCP
  co-op port; the card offers "Let friends through" (one admin prompt) when the rule isn't there.

### Co-op: security review
Done on Studio 1.2.3's listener before porting; every finding below is fixed in this branch
unless it's under "Accepted". Tests named in brackets.

**How it was** (Studio): TCP on 0.0.0.0:27780; clear hello with a 16-byte nonce each way; keys
by HKDF-SHA256 from the invite's 128-bit secret and both nonces; AES-256-GCM per direction with
a counter IV; a wrong key showed only as the guest's first frame failing to decrypt; 32 MB frame
cap both ways; per-guest rate limits on powers, cursors and chat; 8 guests; UPnP opt-in with a
lease, removed on stop.

| # | Finding | Fix |
|---|---|---|
| S1 | Listened on every adapter (0.0.0.0) by default. | Binds to the home network's addresses (or 127.0.0.1); 0.0.0.0 only when the person ticks it. [listener: "listens only where it was told"; reach tests] |
| S2 | No explicit check of the secret; the host did work and answered for anyone; the guest never checked the host. | Both sides prove the code: HMAC-SHA256 over the transcript (both random values and both public keys) with an HKDF-derived key, compared with `crypto.timingSafeEqual`; the host hangs up on a mismatch before anything else happens; the guest refuses a host without the code. 256-bit secret, 32-byte nonces, own magic (`KNWBCOOP`), protocol version 2. [handshake tests] |
| S10 | Keys came from the code and the nonces alone: anyone who recorded a session and later got the code could decrypt it. | A fresh X25519 key pair on each side for every connection, sent in the hello; the session keys come from HKDF-SHA256 over the X25519 shared secret and the code's secret, salted with the transcript. An all-zero shared secret is refused. A recorded session plus the code no longer gives the keys (forward secrecy); the code is still needed, so someone in the middle without it gets nowhere. [handshake tests: "a recorded session plus the code does not give its keys"] |
| S3 | 32 MB frames accepted from guests; deflated guest messages unpacked up to 32 MB. | Guest frames capped at 16 KB (the connection closes); deflated messages from guests ignored. [what a guest can send] |
| S4 | No cap on connections waiting for the handshake, no per-address limit; 8 s timeouts. | 16 waiting at most, 6 tries per address then one per 5 s, 5 s for the handshake and 5 s for the join; `maxConnections` on the server. [listener tests] |
| S5 | A guest could flood messages, ask for the whole world again without limit (an amplifier), or stop reading so the host queued without end. | 120 messages/s (burst 240) or the guest is dropped; one full resend per 5 s; a guest whose queue passes 32 MB is dropped. [flooding, resync tests] |
| S6 | Guest values went to the game as sent: `seq` (any JSON) echoed through the game, chat with control characters, names with direction marks, cursor and tile outside the world. | `seq` must be a small integer, chat and names cleaned (control, bidi, `<>`), powers only from the game's list, tiles and cursors inside the world, brush 0-50, pause only at "Everything". [powers, chat tests] |
| S7 | Guest side trusted the host's map size (65535 x 65535 = a 17 GB buffer) and showed its power list as sent. | Map sides up to 4096, blocks checked against the data, 64 MB unpack cap; power ids, names and icons cleaned (an icon must be plain base64), unknown harm counts as harmful. [map pictures, catalog tests] |
| S8 | UPnP: the router's description and control URLs came from whatever answered the SSDP search. | Only http URLs on 10/8, 172.16/12, 192.168/16 are asked, answers capped at 512 KB (also for the existing UPnP check). [router test] |
| S9 | Invite format of its own (`WBX1-`). | Kestrel's Nest share codes and join links. [invite tests] |

**Accepted** (written down, not changed):
- Whoever has the code can join until "New code" or Stop hosting; the code lands in chat logs.
  It's hidden on screen (streaming); Copy still works.
- Someone who has the code *while* hosting runs can join, or sit in the middle of a new
  connection (they can prove the code to both sides). New code or Stop hosting ends that;
  sessions recorded earlier stay closed to them (S10).
- The code holds the host's addresses (home network, Tailscale, the public one when the router
  was asked): friends learn them. The host sees each guest's address (hover on the name).
- A guest at **Build** (the default, as in Studio) can still change a lot: terrain anywhere,
  up to 30 powers a second. "Harmful" is the mod's guess from the power's id, plus our own list
  of explosives it misses (`ALSO_HARMFUL` in `shared/coop/rules.ts`: TNT, grenade, landmine,
  Crabzilla, Demolish, found in the game check). The host can set
  Watch, remove the guest or make a new code; a snapshot of the world before hosting is the undo
  (worlds aren't saved by co-op itself).
- With the internet way on, anyone can knock: each knock costs the host one X25519 key pair and
  exchange, one HKDF and one HMAC,
  and the limits above apply. Through playit.gg every guest arrives from 127.0.0.1, so the
  per-address limit is shared (6 quick joins, then one per 5 s).
- Anything running as the same user can read `coop_bridge.json` and drive the game (the mod's
  design; local programs are trusted).
- The firewall rule is for every network profile, like the other games' rules, made only on click.
- A headless browser may read the co-op state (it includes the code) and use the host's
  controls over guests already in, but not change the co-op choices, start hosting, join, or
  play (channel table).

### IPC
`game:worldbox:coop:*`: `view`, `watch`, `world`, `settings`, `host:start|stop|newCode|setLevel|
setDefaultLevel|kick|chat`, `guest:join|leave|act|cursor|pause|chat`, `pending:clear`; events
`coop:host`, `coop:guest`, `coop:map`, `coop:state`, `coop:hello`, `coop:chat`, `coop:cursors`,
`coop:ack`, `coop:pending`. Map pictures are only sent while the card is open (`watch`).
Remote rules in `core/main/remote/channels.ts` (docs/HEADLESS.md table).

### Core changes (small, additive)
- `ShareProvider.importLabel?(bundle)`, `importDescription?(bundle)` and
  `importBundle(...).title`: the Join dialog's button, the line under its title and the toast
  for a code that isn't a setup to add; `hub:share:preview` returns `action` and `description`.
- `core/main/net/upnp.ts`: `openTcpPort`, `closeTcpPort`, `isRouterUrl` (S8 applies to the old
  check too); SOAP values escaped.
- `core/ui/game/ShareDialog.tsx`: `CopyRow` (with `masked`, `onReveal`) and `LinkRows` exported.

### Tests
`shared/coop/coop.test.ts` (invites through real share codes and join links, refusals,
addresses, where it listens, rules and cleaning), `main/coop/coop.test.ts` (handshake, the
listener's limits, what a guest can send, map pictures, the bridge file and token, settings,
the router), `main/coop/coop.e2e.test.ts` (Studio's e2e, ported: host and guests on loopback
through a share code and a join link with the game stand-in; `COOP_E2E=<mods_config folder>`
runs it against the real game, which wasn't done here).

## Phase 2 plan

Order: what players use most first, and what is cheapest to port cleanly.

1. **Slot copy, clear, import, move** (`slotsCore.ts` copy/clear/import, `SlotPickerDialog`,
   `ImportShareDialog`). Needs the Steam Cloud rule carried over exactly: only into slots that
   already hold a world, and "clear" means "replace with an empty world", never delete. The
   `slotLock` (Studio's `slotLock.ts`) comes with it. ~400 lines main, ~300 UI.
2. **World editor** (`WorldEditor.tsx`, `draft.ts` + test, `ColorPicker`): kingdom names, colours,
   world name, edited as a draft and written through the existing slot write queue with a
   snapshot first. Reuses `shared/wbox`. ~600 lines.
3. **Chronicles and history** (`historyCore.ts` is already copied with its tests;
   `HistoryView.tsx`, `ChronicleView.tsx`): EraChronicle's per-world history and Hall of Legends
   in the Saves tab detail pane. Read only, so low risk. ~450 lines UI.
4. **Map editor** (`mapEditor*.ts`, `mapMaterial.ts`, `MapCanvas`, `Minimap`, `TilePalette`,
   `pages/MapEditor/*`): the largest piece (~2,500 lines). Its worker becomes a second
   main-side worker entry like `worldboxSlots`; the canvas UI becomes a full-page view inside the
   game page (a new tab, "Map"). Needs a design pass for core/ui/ds and the 1280px width.
5. **Co-op**: done on branch `worldbox-coop`, rebuilt on share codes and join links with the
   listener reviewed first. See "Co-op" above.
6. **Old updater cleanup**: done (branch `worldbox-checks`, "Removing the old updater" above).
7. **Balance Lab**: not a Studio feature but the suite's own test harness
   (`tools/balancelab`, Python, drives the game). Stays in the suite repo. A player-facing
   "benchmark my PC" could come later from its bench mode; not planned yet.
8. **Diagnostics extras** (`diagnostics.ts`, `reportIssue.ts`): fold into the core diagnostics
   copy; the WorldBox part already adds game, data folder, manager and mod lines.

Before phase 2 starts, diff the copied files against Studio's current `main` (copied from
`f0ffd2a`, 1.2.3) and bring over what changed.

## Checks in the game (Windows, 2026-12-04)
WorldBox 0.51.2 through Steam, suite 1.2.3, NeoModLoader 1.2.1.1, the built app of branch
`worldbox-checks` with a separate profile. Before anything: a full copy of the data folder, the
game's `Mods`, `StreamingAssets/mods`, WorldBox's registry key and Steam's `remotecache.vdf`, with
sha256 manifests checked against the live files (`C:\KNTest\worldbox-backup-20261204\state`).
Each run: the game lock, a small test mod (`KNCheck`: blocks autosaves, writes the loaded mods
from `NeoModLoader.WorldBoxMod.LoadedMods`, each suite mod's live `Main.Settings`, and the facts of
each world it loads by folder, then quits the game), Player.log kept, the clean-exit block at its
end checked. Worlds were only loaded by folder from copies; no save slot was written by the
game. Evidence: `C:\KNTest\wb-checks\runs\<run>\` (`Player.log`, `mods-lines.txt`,
`kncheck_result.json`, screenshots) and `runs\shots\` (app screenshots).

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Suite mod off here, start: not loaded | Pass. WorldRelics off: not in NML's list (`Load Resources From Mod ...`) nor in `LoadedMods`; on again before R2 | R1 |
| 2 | Profile, start: only its mods load | Pass. New profile "Quiet sandbox" (SuiteHub, CoreScale, VisualPolish), switched to My mods and back: exactly those three loaded | R2 |
| 3 | Suite from a downloaded release, Kestrel's Nest in charge | Pass. Handoff from Studio ("Almost there" until Studio's auto-update was off), then: WorldRelics uninstalled, GrandWarfare made 1.2.0; "Get the suite mods" downloaded v1.2.3 (source zip: the release has no mods zip yet), install + update: every suite mod `Loaded v1.2.3`; `suitehub_config.json` has `AutoUpdateMods: false` (1.2.3 has no in-game updater any more; the key is ignored) | R3 |
| 4 | NeoModLoader fresh install, and going back | Pass. Fresh (dll removed): 1.2.1.1 installed, game starts (commit `f6017bd`). 1.2.1.0 in place, install → 1.2.1.1 with `.bak`, "Go back" → 1.2.1.0, game starts (commit `0d87dc7`) | R2, R3 |
| 5 | Snapshot and autosave restore load as they were | Pass (copy of the saves). Autosave → slot 3: the slot loads exactly like the autosave (576×576, year 2502, 3,426 units, 50 kingdoms, 73 cities); snapshot → slot 3: map.wbox byte-identical to the original (`b78f9e36…`), loads the same (year 2929, 2,687 units) | R4 |
| 6 | Repair the marked slot | Pass (copy). Slot 6 flagged (1,198 ModernAge items); unrepaired it doesn't load (`NullReferenceException` in `Subspecies.recalcBaseStats`, the game makes a new world); repaired it loads (1536×1536, year 63, 3,562 units, 16 kingdoms) with no new errors | R4 |
| 7 | Mod setting and Performance mode used; refused while running | Pass. ApexFactions mercy 15 → 33 (`Loaded v1.2.3 (mercy=33%...)`, live setting 33.0); Performance mode switched (TurboMode true → false, live false); while the game ran a settings save and a mod switch were both refused with the "close WorldBox first" message | R1 |
| 8 | Steam Cloud after a restore | Pass (real slot 13, "QA Stitched", with the user's OK, 2026-12-04). The restored slot stayed after a game start, Steam uploaded it, and the original went back to the cloud afterwards | C8B-1, C8B-2 |

Check 8, run on 2026-12-04 with the user's OK. Before: a full checked backup
(`C:\KNTest\worldbox-backup-20261204\state-c8b`), 76 of 76 cloud-synced files matching Steam's
record (`remotecache.vdf`, `C:\KNTest\wb-checks\scripts\cloudcheck.py`), slot 13's `map.wbox`
sha256 `0fad04ae...`.
1. The built app (test profile) brought WorldBox Studio's snapshot of slot 13 over ("before
   thinning wild monsters", 16 MB) and restored it into slot 13; verify found no problems, and the
   app kept its own snapshot of what was there. `map.wbox` sha256 became `c4413e3b...`.
2. WorldBox started through Steam and closed (run C8B-1, clean exit). Slot 13 still had
   `c4413e3b...`: Steam did not bring the old cloud copy back. Steam's record for all five slot 13
   files now equals the local files: the restore went up to the cloud. All 76 files matched.
3. Loaded from a copy of the restored slot (run C8B-2): year 1809, 234,600 units (the world before
   its wild monsters were thinned), no errors.
4. The original slot 13 was put back from the backup; the same start (C8B-2) uploaded it: Steam's
   record matched the original again (76 of 76). A last restore put back the files the game runs
   change (logs, analytics, NML's compiled mods, chronicles); every manifest matches the backup.

Manual version, for a re-check: back up; restore a snapshot into a slot from the Saves tab; start
and close WorldBox through Steam; the slot still has the restored file and `cloudcheck.py` shows
its hash in Steam's record; put the original back, start and close once more, check again.

The old updater was removed on this PC through the app the same day (record and copy in the
test profile's `legacy-backup`, a second copy in `C:\KNTest\worldbox-backup-20261204\legacy`);
`schtasks /Query /TN WorldBoxSuiteAutoUpdater` now answers "cannot find the file", and every
run above loaded the suite.

Afterwards everything was put back from the copy and checked against its manifests (data folder
315 files, `Mods` 265, `StreamingAssets/mods` 70: all match; Studio's `settings.json` absent as
before). Steam Cloud: all 75 save files match the cloud record; only `stats.json` (play counters,
uploaded by Steam after the test starts) differs, and the restored one has the newer time, so it
goes up on the next start.

Suite from the release's mods zip (2026-12-04, after `WorldBoxSuite-mods-1.2.3.zip` and its
`.sha256` were added to the v1.2.3 release): fresh test profile, Studio's auto-update off,
Kestrel's Nest in charge. "Get the suite mods" used the asset: `.source.json` says `from: asset`,
564,231 bytes, sha256 `40588921…` checked with the `.sha256` file and GitHub's digest. The Mods
tab badge says "Downloaded from the suite's GitHub release and checked against its sha256".
WorldRelics uninstalled and installed again, and GrandWarfare 1.2.0 updated to 1.2.3, both from
that copy (the game's folder matches the copy file for file). Pass. Then everything was put back
from a fresh checked copy (`C:\KNTest\worldbox-backup-20261204\state-c8`): all manifests match,
Studio's `settings.json` absent again, Steam Cloud as before.

Found and fixed: "Go back to the earlier version" copied `NeoModLoader.dll.bak` instead of moving
it, so afterwards the button stayed with nothing to go back to. It's moved now, and the button
only shows while a backup is there.

Not for this repo: in the game, SuiteHub's hub says updates come from "WorldBox Studio or by hand"
also when Kestrel's Nest is in charge (`AutoUpdateSystem.StatusLabel`, suite side).

## Co-op checks in the game (Windows, 2026-12-04)
Branch `coop-checks`, with the user's OK for the launches. WorldBox 0.51.2 through Steam, suite
1.2.3 (CoopHost 1.2.3), NeoModLoader 1.2.1.1, the built app of this branch. On one PC: the host is
the app with a test profile (`--user-data-dir`), each guest is another copy of the app with its own
profile and a fake WorldBox tree (`KESTRELS_NEST_WORLDBOX_TEST_ROOT`, no game: a friend's PC
without WorldBox or mods), all on "Only this PC" (127.0.0.1; `netstat`: 27780 and the mod's 27777
listen on 127.0.0.1 only). No "every adapter", no router, no firewall rule.

Before: a full checked backup (`C:\KNTest\worldbox-backup-20261204\state-coop`, "backup ok"), 76
of 76 cloud files matching Steam's record. Each run: the game lock, the KNCheck harness
(`C:\KNTest\coop-checks\KNCheck`, now 0.0.2: autosaves blocked, world copies loaded by folder,
and with `serve` it stays up and answers commands from a file: what CoopHost sees (link, hosting,
guests, cursors with their screen position, the activity feed), tiles and units near a tile, the
frame rate per second, the camera, CoopHost's own Start/Stop hosting action, an in-game screenshot,
quit). Worlds: copies of slot 15 "Inner Archipelago" (576x576) and of the repaired slot 6
"Forgotten World" (1536x1536, CoreScale's largest size, 24x24). Three runs, each with a clean exit
(Unity's memory block at the end of Player.log), no harness errors, no save slot written.
Simulated guests for check 16 are the app's own guest code (`main/coop/guest.ts`) bundled into a
small script (`C:\KNTest\coop-checks\sim\simguest.mjs`). Evidence: `C:\KNTest\coop-checks\runs\C1..C3`
(Player.log, harness JSON, game screenshots `game-*.png`) and `C:\KNTest\coop-checks\shots` (app).

| # | Check | Result | Evidence |
|---|---|---|---|
| 9 | Host: link, Start hosting, the game shows it | Pass. Card: "Connected to WorldBox (CoopHost 1.2.3)" and the world (576x576, both layers, the power list: 6 tabs) while the game loaded; Start hosting (clicked) gave a 293-character `KN1.` code, "This PC only"; CoopHost's window: "Hosting: 0 guests" | C1 `coop-*.json`, `game-C9-hud.png`; `C9-1`, `C9-2` |
| 10 | Guest joins; map, creatures, painting, bomb, pause | Pass. Code pasted: joined in 272 ms, whole picture 283 ms. Join link on the command line (as Windows starts the app for a clicked link): the Join dialog, "Go to the world", invite waiting, joined; the same with the app already open (second copy hands the link over). Map: host and guest pictures byte-identical (sha256 of both layers, world paused for the compare). 3 sheep and 3 humans clicked on the guest's map appeared in the game (none of either before); mountains dragged on the guest map: the game's tiles became `mountains` and the guest's picture turned mountain grey 118 ms after letting go. Bomb: greyed at Build ("Bomb (harmful): not allowed for you"), sent anyway: refused by the host; at Everything (set from the host's guest list): used, 85 tiles burnt. Pause: no button at Build and a sent pause did nothing; at Everything the game paused ("Ben paused the world") and resumed | C1 `c10-*.json`; `C10-1`..`C10-12` |
| 11 | Cursor and name in game, chat, kick, New code | Pass. CoopHost shows each guest's ring and name in their colour where they point (two guests at once); chat both ways shows on both screens and in the game's co-op feed; Remove: guest told "The host removed you from the world."; New code: the old code is refused ("old or wrong"), the new one works, the guest already in stays | C1 `c11-*.json`, C2 `game-C11-cursors.png`, `c11-cursor-diag3.json`; `C11-1`..`C11-5` |
| 12 | The game's Start/Stop hosting drives the app | Pass through the harness: it calls CoopHost's own action exactly as the CoopHost window's button does (`AddLog(ToggleServer())`): the app stopped hosting (guests told "The host stopped hosting."), then started again with a new code; the game's feed shows both requests. Hand check still to do, below | C1 `c12-*.json`; `C12-1`, `C12-2` |
| 13 | Quit WorldBox while hosting, start again | Pass. Game quit (clean): the card said "Start WorldBox (Play, above) to host", hosting and both guests stayed, guests got "The host's game closed. The world stops changing until it's back." Started again (app not restarted): linked 2 s after CoopHost wrote its new bridge file, guests got "The host's game is back." and the world again (576x576) | C1, C2; `C13-1`..`C13-4` |
| 14 | Over the internet (router, playit.gg) | Needs a second network, below | |
| 15 | Windows Firewall "Let friends through" | Needs a second PC, below | |
| 16 | Largest world, 2-3 guests painting | Pass. 1536x1536 copy (loaded in 23 s); first whole picture 73-203 ms for each of three simulated guests on loopback, 297 ms in the guest app. Game frame rate (harness, per second): no co-op 39.7 average (median 42.1); hosting, no guests 41.3 (41.9); three guests painting with brush 5 at ~9 powers a second each for 60 s (1,649 powers, all done, answer p50 15 ms, p95 50 ms) 32.8 (33.7, 5% low 25.1, worst frame 297 ms); three at ~22 a second with brush 8 for 45 s (2,973 powers) 34.1 (33.7, 5% low 27.5). Playable | C2 `fps-1536-*.json`, `sim*.json`, `game-C16-painted.png`; `C16-1`, `C16-2` |

Found and fixed (re-checked in the game, run C3):
- CoopHost lists TNT, timed TNT, grenade, landmine, Crabzilla and Demolish as harmless (its guess
  goes by words in the id), so a guest at Build could blow things up. The app now counts them as
  harmful itself (`isHarmful` in `shared/coop/rules.ts`, used when the host reads the game's power
  list and when a guest reads the host's): greyed at Build, refused if sent anyway. Test: "explosives
  the mod calls harmless count as harmful".
- Removing a guest said "Cleo left." in the chat instead of "Cleo was removed by the host." (the
  connection closed before the line was written). Fixed; the e2e test checks the line.

Seen, not changed:
- Suite side (CoopHost 1.2.3): its window and feed still say "WorldBox Studio" ("Asked WorldBox
  Studio to start hosting", "WorldBox Studio isn't connected"); the guest cursor ring (28 px) and
  name (11 px) aren't scaled, so on a 4K screen they're small, and the CoopHost window draws over a
  cursor behind it. Fixed after the check, see "CoopHost names the app, bigger cursors" below.
- A guest's pause and resume showed in the game's feed but not in the app's chat. Fixed after
  the check (branch `small-fixes`): the host sends an activity line (`activity`, `pause: true|false`,
  text "paused the world" / "resumed the world") to its own chat and to every guest; the game
  isn't sent a `log` line for it (its feed has its own). Both screens word it through
  `activityWords()` (rules.ts). Test: "a guest's pause and resume show in the app's chat, host and
  guests" (coop.test.ts). Not re-run against the real game.
- Same-PC only: a second copy of the app on the host's PC with the co-op card open would link to
  the same game and take CoopHost's link over (it keeps one companion). The test guests used a fake
  WorldBox tree; a friend's PC has no game of the host's.

Afterwards everything was put back from `state-coop` and checked (data folder 315 files, `Mods`
265, `StreamingAssets/mods` 70: all match; Studio's `settings.json` absent as before). Steam Cloud:
75 of 76 files match the cloud record; `stats.json` (play counters) differs: Steam uploaded the
one from the test runs, and the restored one has the newer time, so it goes up on the next start
(as after checks 1-8).

### CoopHost names the app, bigger cursors (2026-12-04, run C4)
Suite branch `coop-app-name` (worldbox-suite, not released yet) and app branch `coop-app-name`.
- The app's hello to the mod carries its name (`{"t":"hello","app":BRAND.name}`); CoopHost shows
  it: "Kestrel's Nest connected, not hosting", "Asked Kestrel's Nest to stop hosting." When no app
  is linked it says "No co-op app connected" and "Open Kestrel's Nest or WorldBox Studio and its
  Co-op page to host." WorldBox Studio sends no name, so the mod calls it "WorldBox Studio".
  Older CoopHost versions ignore the field.
- The guest ring and name follow the suite's UI scale (`GameUiStyle.Scale`, the same as its
  windows): unchanged at 1080p, about 2.4 times at 4K.
- SuiteHub's update text names both apps.
- Build: all 11 suite mods compile offline with the .NET 8 SDK against the game's DLLs (NML's
  `Assembly-CSharp-Publicized.dll` as `Assembly-CSharp.dll`); `mods/Directory.Build.props` was
  missing Unity's UI and image modules (the game's own compile passes every DLL, so it never
  showed).
- In the game (run C4, with the user's OK for checks; backup `state-c4` first): the new CoopHost
  and SuiteHub compiled and loaded; this branch's host code plus one guest ("Ana") on "Only this
  PC"; at 3840x2160 the ring is about 68 px with a readable name (`game-cursor-crop.png`); the panel
  read "No co-op app connected" before the link and "Asked Kestrel's Nest to stop hosting." from
  CoopHost's own action (`game-panel-*.png`). Clean exit. Evidence: `C:\KNTest\coop-checks\runs\C4`.
- Afterwards: restored from `state-c4` and checked (315 / 265 / 70 files match). Steam Cloud: 75 of
  76 match; `stats.json` differs (the run's copy went up on exit, the original is back locally with
  a fresh time, so the next start uploads it, as in check 8).

## Still needs a check in the game (with the user's OK)
12. Co-op, by hand (a few minutes): host as above, then in the game press Alt+C, click "Start hosting" in
   the CoopHost window: the app's card goes to "Send this to your friends" within a second; click
   "Stop hosting" there: the card goes back to the choices. Then the same with SuiteHub's co-op
   button on the power bar.
14. Co-op over the internet (needs a second network, e.g. a phone hotspot for the friend's laptop):
   host with "My home network" and "Ask my router" on a UPnP router: the card shows "Internet" in
   "Friends can reach you" and the router's port list (its admin page) has TCP 27780 for
   "Kestrel's Nest WorldBox co-op"; the friend pastes the code and joins; Stop hosting: the mapping
   is gone from the router's list. Then a playit.gg TCP tunnel to 127.0.0.1:27780, its address
   pasted as "My own address": the friend joins through it.
15. Co-op through Windows Firewall (needs a second PC on the same Wi-Fi): host with "My home
   network" before any rule exists (Windows' own "allow access" prompt answered Cancel): the friend
   can't join ("Couldn't reach the host"). Click "Let friends through", accept the admin prompt:
   "Windows Firewall lets friends in", and the friend joins with the same code.

## Linux results (WSL2 Ubuntu 26.04, branch `linux-checks`, 2026-12-05)
Without the game (it isn't owned in WSL): `games/worldbox/main/linux.test.ts` runs the app's own
detection code on a real Linux file system with a throwaway `HOME` (5 tests, all pass), and the
packaged app was driven headless over its HTTP API.
- **Native build**: `worldbox.x86_64` in `~/.local/share/Steam` (reached through the
  `~/.steam/steam` link) is found, data in `~/.config/unity3d/mkarpenko/WorldBox` (and under
  `XDG_CONFIG_HOME` when that is set).
- **Proton build** on a second library: found, `detect()` reports Proton with the prefix and its
  `LocalLow/mkarpenko/WorldBox`; the core's descriptor detection says Proton too.
- **Found and fixed**: with both data folders present (someone who switched between the Linux
  and the Windows build with "Force compatibility tool"), the app took the stale
  `~/.config/unity3d` folder for the Proton build. Now the build in the game folder decides: only
  `worldbox.exe` = Proton, prefix first. Unit tests in `detect.test.ts`.
- **Game running** through the real `ps -A -o comm=`: processes named `worldbox.x86_64`,
  `worldbox.exe` and `worldbox` count; `worldbox.x86_64-helper` (cut to 15 characters,
  `worldbox.x86_64`) counts too, which is the point of the 15-character match.
- **Slot worker**: the built `dist-electron/worldboxSlots.js` reads, snapshots and restores a slot
  (unit test with `KN_WORLDBOX_SLOTS_WORKER`). The packaged AppImage and the .deb's files
  (unpacked, not installed), headless with the test hook tree (`KESTRELS_NEST_WORLDBOX_TEST_ROOT`):
  `saves:view` lists slot 4, `saves:snapshot`, `saves:verify` (no problems) and `saves:restore`
  (with its safety snapshot first) all succeed through the worker inside the package.
- **Studio**: data under `~/.config/worldbox-studio` and `~/.config/WorldBox Studio`, the program
  under `/opt/WorldBox Studio` and `/opt/worldbox-studio` (the deb's folder) are found.

Still for the user's Linux PC (CachyOS), with the game:
1. Steam's "Play" from the Play tab (`steam://rungameid/1206560` through xdg-open) starts the game.
2. While it runs, the Saves tab says WorldBox is running (check `ps -A -o comm= | grep -i world`
   shows `worldbox.x86_64`; under Proton the name may differ, e.g. `worldbox.exe` or `WorldBox.exe`).
3. The Library card: native build, or "(Proton)" after "Force compatibility tool"; Saves shows
   the real slots from the right folder in each case.
4. A snapshot and a restore of a test copy slot with the packaged app (AppImage or the pacman
   package), then the slot loads in the game.
5. WorldBox Studio installed from its AppImage or deb: Kestrel's Nest's import finds its data.
