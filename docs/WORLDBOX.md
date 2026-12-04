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
5. **Co-op** (`coopCore.ts`, `coopHost.ts`, `coopGuest.ts`, `upnp.ts`, `WorldView.tsx`,
   ~1,500 lines + e2e test): the CoopHost mod's companion. Not ported in phase 1 because it brings
   a network listener, UPnP and an invite format of its own; it should be rebuilt on the core
   join-link and share-code pieces (`hub:share`, `/join/` links) rather than copied, so a
   WorldBox invite is just another Kestrel's Nest code. Needs a security review of the listener
   (bind address, encryption, permissions) before it ships.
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
| 8 | Steam Cloud after a restore | Not done: needs the user's OK (it writes a real, cloud-synced slot) | below |

Check 8, planned (needs the user's OK first). Steam Cloud syncs `saves/**`, `worldboxData`,
`worldboxProgress` and `stats.json` (not autosaves or `mods_config`); the baseline matched (76 of
76 files, local sha1 against `remotecache.vdf`, `C:\KNTest\wb-checks\scripts\cloudcheck.py`).
1. Close WorldBox and WorldBox Studio. Back up the data folder (or use the copy above) and note
   the sha256 of `saves\save13\map.wbox`, and check that `cloudcheck.py` matches.
2. In Kestrel's Nest, Overview: "Bring them over" (WorldBox Studio's snapshot of slot 13, "QA
   Stitched", taken before thinning wild monsters). Saves tab: restore that snapshot into slot 13.
   Note the new sha256 of `saves\save13\map.wbox`.
3. Start WorldBox through Steam, wait for the main menu, close it.
4. Pass when `saves\save13\map.wbox` still has the sha256 from step 2 (Steam didn't bring the old
   cloud copy back), and `remotecache.vdf`'s entry for `saves/save13/map.wbox` now has its sha1
   (the restore went up to the cloud). Load slot 13 in the game: it is the restored world.
5. Put the original slot 13 back from the backup, start and close WorldBox once more so the
   cloud gets it, and check that `cloudcheck.py` matches the backup again.

The old updater was removed on this PC through the app the same day (record and copy in the
test profile's `legacy-backup`, a second copy in `C:\KNTest\worldbox-backup-20261204\legacy`);
`schtasks /Query /TN WorldBoxSuiteAutoUpdater` now answers "cannot find the file", and every
run above loaded the suite.

Afterwards everything was put back from the copy and checked against its manifests (data folder
315 files, `Mods` 265, `StreamingAssets/mods` 70: all match; Studio's `settings.json` absent as
before). Steam Cloud: all 75 save files match the cloud record; only `stats.json` (play counters,
uploaded by Steam after the test starts) differs, and the restored one has the newer time, so it
goes up on the next start.

Found and fixed: "Go back to the earlier version" copied `NeoModLoader.dll.bak` instead of moving
it, so afterwards the button stayed with nothing to go back to. It's moved now, and the button
only shows while a backup is there.

Not for this repo: in the game, SuiteHub's hub says updates come from "WorldBox Studio or by hand"
also when Kestrel's Nest is in charge (`AutoUpdateSystem.StatusLabel`, suite side).

## Linux checks still needed
- Detection of the native build (`worldbox.x86_64`) and data under
  `~/.config/unity3d/mkarpenko/WorldBox`, and the Proton build with data under
  `compatdata/1206560/pfx/.../LocalLow/mkarpenko/WorldBox` (Library card shows "(Proton)").
- Game-running detection (`worldbox.x86_64` is cut to 15 characters by `ps`; Proton shows
  `worldbox.exe`).
- Launch through Steam (`steam steam://rungameid/1206560`).
- The slot worker loading from the packaged AppImage/deb.
- Studio found under `~/.config/worldbox-studio` and its program under `/opt`.
