# Polish sweep before the first release (branch `polish-sweep`)

## How it was checked
- The built app from the worktree (`npx vite build`, then `electron .`) with a throwaway profile
  (`--user-data-dir=C:\KNTest\polish-profile`), a fake home (HOME and USERPROFILE set to
  `C:\KNTest\polish\home`), and WorldBox's test tree (`KESTRELS_NEST_WORLDBOX_TEST_ROOT`, a copy of
  `C:\KNTest\wb-checks\ui-tree`). It was driven over CDP with the wb-checks helpers. The scripts are in
  `C:\KNTest\polish\scripts` (`pol.mjs` start/stop/step, `sweep.js`, `pages.js`, `dialogs.js`,
  `more.js`, `focus.js`, `after.js`).
- No game was launched, no server started, nothing installed. PZ's server path was pointed at a
  folder that doesn't exist (see "Bugs found"). Screens that need a running game or server were
  only seen in their empty or not-installed state.
- Window sizes: 1280x800 (Steam Deck) and 1920x1080 for every screen (CDP viewport), plus the
  icon rail at 1024x640.
- Screens covered: the first-run setup guide (all 3 steps); the library (including a search with no
  hits); all 10 games, every tab, scrolled to the bottom (Overview, Play, Server, Mods, Configs,
  Saves); PZ's server setup page; the create-server dialogs of Valheim, Palworld, Terraria,
  7 Days to Die, Satisfactory and DST (opened, read, closed); Settings top to bottom (setup guide,
  startup, controller, alerts, quiet hours, tray, Discord, remote hosts, downloads, help, about,
  PZ's section); the bell; Join a friend (empty, and with a code that isn't a code); Share (server
  game with no server, lobby game with no profile); Report a problem; Add a remote host.
- Automatic checks on every screenshot (`audit.js`): text sticking out of the window, cut-off
  text, sideways scrollbars, colours not in the Mocha palette, text under 11 px, buttons with no
  name. None were found on any game or settings screen. Keyboard: Tab pressed 40 times on the
  library, Palworld Play, Valheim Mods, WorldBox Play and Settings: everything that got focus showed
  a ring.
- Before: `C:\KNTest\polish\before\` (about 170 shots). After: `C:\KNTest\polish\after\`.
  Names: `<game>-<nn>-<tab>-<1280|1920>[-pN].png`; `d-*` are dialogs, `m-*` setup and create dialogs.

## Fixes (before / after)

| # | What was wrong | Fix | Before | After |
|---|---|---|---|---|
| 1 | Valheim, Lethal Company and R.E.P.O. Play, not installed: a greyed-out Play button, with "Show where..." alone on a second row. The other games offer "Get it on Steam" there | "Get it on Steam" (main button), "Show where X is" and "I have a code" on one row. `core/ui/thunderstore/PlayTab.tsx`, `games/valheim/ui/PlayTab.tsx` | `valheim-02-play-1280`, `lethalcompany-02-play-1280` | same names |
| 2 | "Get it on Steam" (and "Get tModLoader") had a Play triangle icon | A download icon while the game isn't there (DST, Palworld, Satisfactory, 7DTD, Terraria x2, WorldBox Play tabs) | `palworld-02-play-1280`, `terraria-02-play-1280` | same |
| 3 | PZ Mods with no server: the "No server yet" hero took a full page under "Your servers" and repeated the line above it | Compact empty state in a card; shorter text. `games/pz/ui/tabs.tsx` | `pz-04-mods-1280(-p2)` | `pz-04-mods-1280` |
| 4 | PZ Saves empty state: "Backups are of a server's world." | "Each server's world gets backed up." | `pz-06-saves-1920` | `pz-06-saves-*` |
| 5 | Lethal Company/R.E.P.O. Configs empty state said "once ... once" | "Mod settings show up here after you play once with a mod profile that has mods..." | `lethalcompany-04-configs-1280` | same |
| 6 | Thunderstore Saves: the raw save-folder path on screen, and "No saves yet" had no button (rule: every empty state has an action) | Path behind "Where they are"; "Go to Play" button. `core/ui/thunderstore/SavesTab.tsx` | `lethalcompany-05-saves-1280` | same |
| 7 | Share dialog for a lobby game with no profile: "Make a mod profile first" with no button | "Open Mods" (closes the dialog, opens the Mods tab). `ShareDialog.tsx`, `GamePage.tsx` | `d-05-share-lc-1280` | same |
| 8 | Sidebar: a game opened from the library or with Ctrl+number could sit below the fold at 1280x800 (Satisfactory, DST) with no sign it was selected | The open game scrolls into view in the list. `core/ui/library/Library.tsx` | `satisfactory-02-play-1280` (sidebar) | `sidebar-satisfactory-1280` |
| 9 | WorldBox Overview: a "0 of 0 mods on" heading; a bare "Mods" button | "No mods yet" when there are none; "Open Mods". `games/worldbox/ui/OverviewCards.tsx` | `worldbox-01-overview-1280-p2` | `worldbox-01-overview-p2-1280` |
| 10 | WorldBox Play: "Mods" button with a gamepad icon | "Open Mods" with the puzzle icon used for mods elsewhere | `worldbox-02-play-1280` | same |
| 11 | 7 Days to Die Mods: "modlets" (7DTD jargon) | "mods" | `sevendays-04-mods-1280` | same |
| 12 | Bell popover titled "Notifications"; Settings calls the same things "Alerts" ("They show up under the bell") | Popover title and bell tooltip say "Alerts" (test updated) | `d-01-bell-1280` | same |
| 13 | Settings > PZ "Mod backups": uppercase heading and "SAVED IN" label, an old hand-made toggle, unlike every card around it | Same card look as its neighbours: sentence-case heading with icon, the shared Switch, Field, IconButton, Buttons | `settings-1280-p7` | `settings-modbackups-1280` |
| 14 | Settings > PZ playit: a light native checkbox (looked unfinished on the dark card) | The shared Switch with label and description | `settings-1280-p6` | `settings-playit-1280` |
| 15 | Native controls (checkboxes, the list a `<select>` opens, time inputs) were drawn in the light system style | `color-scheme: dark; accent-color: Mauve` on `html` (core/ui/index.css) | `settings-1280-p6` (checkbox) | `settings-playit-1280`, `m-02-create-valheim-1280` |
| 16 | Valheim's create dialog used a checkbox for Crossplay; DST's uses switches for the same kind of choice | Shared Switch | `m-02-create-valheim-1280` | same |
| 17 | Add a remote host: the app's command name hardcoded (`kestrels-nest --headless`, brand rule); the icon wasn't in the round badge the other app dialogs (Join, Share, Report) use | `BRAND.exeName`; round icon badge | `d-07-addhost-1280` | same |
| 18 | Setup guide, "Which game?": installed games said "Installed" twice (line and badge) | The line says "Found on this computer" | `02-wizard-pick-1280` | same |
| 19 | Setup guide, WorldBox Studio import: "1 new. Copied, so WorldBox Studio keeps its own." repeated the line above it | "1 new" (`games/worldbox/main/studioLink.ts`) | `00-wizard-1920` | not re-shot: the offer only shows on a first run that hasn't been answered yet; checked in code |
| 20 | PZ Play: "Version: the normal one" | "Game version: the normal one, not a beta" (a Steam branch is shown as a "beta") | `pz-02-play-1280` | same |

Checks after the fixes: `npx tsc --noEmit` clean; `npx vitest run` 233 files passed / 17 skipped,
2065 tests passed / 80 skipped; no renderer errors in the CDP log or `C:\KNTest\polish\app.log`.

## Round 2 (branch `polish-2`)

The decisions from "Found, not fixed", done everywhere. Checked the same way as round 1 (built app
from the worktree, throwaway profile `C:\KNTest\polish-profile`, fake home, WorldBox test tree,
CDP driver `C:\KNTest\polish\scripts\pol2.mjs` + `round2.js`). PZ's `serverInstallPath` stayed on
a folder that doesn't exist; only tabs were clicked: nothing installed, started, updated or launched,
and SteamCMD didn't run (nothing about it in `app.log`). Shots: `C:\KNTest\polish\round2\`
(every tab of all 10 games, the library, Settings top / alerts / quiet hours and tray; each at
1280x800 and 1920x1080). Names: `<game>-<nn>-<tab>-<1280|1920>.png`.

| # | Decision | What changed | Before | After |
|---|---|---|---|---|
| 1 | One word for copies of a server or world: "backup" | Visible text only, in all games and core: "Snapshot now" is "Back up now", "No snapshots yet" is "No backups yet", toasts, confirm dialogs, Saves tab cards, server settings ("Back up every (minutes)", "Players, ports and backups"), Valheim's config category, module blurbs, main-process messages ("That backup is gone."), WorldBox's Saves card and Studio import lines. The Thunderstore games' Saves tab said "copy" for the same thing: now "Back up now" / "Backup made" too. Tabs named Saves keep the name. Not renamed: code identifiers, IPC channels (`saves:snapshot`), stored folders and settings keys (`snapshots.everyMinutes`), DST's own `max_snapshots`, a WorldBox mod's "chronicle snapshots" (the mod's word). Done with a script that only touched string literals and JSX text, then read through by hand | `valheim-06-saves-1920`, `worldbox-01-overview-1920` | `valheim-06-saves-*`, `worldbox-01-overview-*` ("Worlds and backups") |
| 2 | One switch layout: toggle on the left | `core/ui/notify/Switch.tsx`: `SwitchRow` is now the ds `Switch` (in a plain row so list dividers stay straight); the bare toggle on a Discord channel uses the ds track and knob | `settings-1920` (Alerts) | `settings-alerts-*`, `settings-quiet-tray-*` |
| 3 | Content lines up with its tabs | `mx-auto` dropped from every page container (all 10 games' tabs, the Overview, PZ's pages, Settings, the library); max widths kept (5xl for tabs, 2xl Settings, 6xl library). Padding sits on the max-width box everywhere, so empty states line up exactly | `satisfactory-01-overview-1920`, `settings-1920`, `03-library-1920` | `satisfactory-01-overview-1920`, `settings-1920`, `library-1920` |
| 4 | One primary button per Overview | Hero's Play / Get it on Steam stays primary. Secondary now: the servers card's "Create a server" (new `ActionSpec.variant` on `EmptyState`), "Make a mod profile" (Valheim, Thunderstore games), PZ's "Open Play", WorldBox's "Let Kestrel's Nest manage the suite mods" and "Remove the old updater" (Overview only; still primary on Mods), the import offers' "Bring them over" (Overview only; still primary in the setup guide) | `pz-01-overview-1920`, `worldbox-01-overview-1280-p2` | `pz-01-overview-*`, `worldbox-01-overview-*`, `lethalcompany-01-overview-*` |
| 5 | Empty states look the same everywhere | `EmptyState` no longer centres itself down the page (both sizes sit at the top). PZ's Saves and Server list, the generic Configs panel, "coming soon" and "not on this OS" panels sit in the same `p-6 max-w-5xl` box as the other games' tabs | `pz-06-saves-1920`, `pz-05-configs-1920`, `pz-03-server-1920` | `pz-06-saves-*` |
| 6 | One sentence set for "no server yet" | Overview card unchanged ("No server yet" / "Host one for your friends. It takes about a minute."). Every Server tab, PZ included: "No <game> server yet" / "Host one for your friends. It takes about a minute to set up." then one line of what the app does for that game (download size, backs up the world, tells you when friends can join) | `valheim-03-server-1920`, `pz-03-server-1920` | `valheim-03-server-*`, `palworld-03-server-*`, `terraria-03-server-*`, ... |
| 7 | Library placeholder art and header crop | Placeholder art has no name in it any more (the card title and page header say it; the initials watermark stays). Game header art is capped at 320 px wide (`GamePage.tsx`), so Steam's 460x215 header isn't cropped into a 6:1 strip: PZ's and WorldBox's logos show whole at both sizes | `03-library-1920`, `pz-01-overview-1920` (header) | `library-*`, `pz-01-overview-1920`, `worldbox-01-overview-1280` |

Not re-shot: PZ's "No Project Zomboid server yet" page (the Server tab's list) only shows once PZ's
server setup is done, and marking it done in this profile would let PZ check its server with
SteamCMD; the setup page shows instead. The code is the same box and EmptyState as the other games.
The filled Saves lists ("Back up now" next to a world) need a server or a saved WorldBox world;
checked in code.

Docs: `docs/UX_NOTES.txt` (design rules: left-aligned content, "backup", one primary per Overview,
one switch; `ActionSpec.variant`).

Checks: `npx tsc --noEmit` clean; `npx vitest run` 233 files passed / 17 skipped, 2065 tests passed /
80 skipped (no test asserted the old words except `viewOnly.test.ts`'s "Snapshot now", still a
valid action label there); no renderer errors in the CDP log or `app.log`; the automatic checks
(`audit.js`) found nothing on any round 2 shot.

## Found, not fixed

The first seven items below were decided and done in round 2 (next section); the WorldBox
profile count was fixed on main. What's left:

Needs a decision
- ~~"Knox mod backups" is the default folder name for PZ mod backups (old brand).~~ Decided
  2026-12-06: a folder by that name (Knox Launcher's, or this app's from before) keeps being
  used, so nothing moves and both apps share the copies; new setups get "Server mod backups"
  (`games/pz/main/backupFolder.ts`).

Bigger change
- ~~Advanced text on WorldBox Mods~~ Done 2026-12-06: it says "Downloaded from NeoModLoader's
  official releases and checked before it goes in"; the repo and the checksum details are in its
  tooltip. Settings > Remote hosts keeps its command line: a headless host is started from one
  (the Devices screen on the roadmap replaces that).

Needs a running game or server (not looked at)
- Every server page while a server is running (status, players, console, PZ's server Overview),
  mod lists with real mods, Thunderstore browsing results, a filled-in Saves list, toasts and
  alerts as they arrive, the PZ install/update progress, the Join dialog with a real code.

## Bugs found (not polish, left for main)
1. **A fresh profile runs SteamCMD 8 s after start on a PC with `C:\PZServer`.**
   `games/pz/ui/lib/platform.ts:26` `fallbackServerDir()` and PZ's default settings point at
   `C:\PZServer`. `games/pz/ui/PzRoot.tsx:28-35` finds a server there, marks setup complete and
   sets `serverInstallPath` to it, without asking. `games/pz/main/serverManager.ts:1214-1219` then
   calls `checkServerUpdate(dir)` → `steamBranches()` (`games/pz/main/steamcmd.ts:213-229`), which
   runs SteamCMD (`+app_info_print`). If SteamCMD isn't there, it downloads it first
   (`ensureSteamCmd`, line 220). Seen here at 10:39 and 10:41: read-only anonymous queries in
   `C:\KestrelsNest\steamcmd`.
2. **Settings runs SteamCMD against the default folder before PZ's settings have loaded.**
   `games/pz/ui/pages/AppSettings.tsx:26` uses `settings?.serverInstallPath || fallbackServerDir()`,
   and the effects at lines 34 and 37-38 run `checkInstalled` / `checkUpdate` with it at once. If
   the PZ page hasn't been opened since start, the store is empty, so Settings checks
   `C:\PZServer` and runs SteamCMD (seen at 10:53). Main is fixing this one.
Fixed on main (2026-12-05): (1) the unguarded 8 s check in serverManager.ts is gone; the one in
`games/pz/main/index.ts` onReady stays (hosts with setup done, and only when SteamCMD is already
there, so starting the app never downloads it). Adopting an existing server folder at first run
is kept on purpose (people coming from Knox Launcher). (2) Settings waits for PZ's settings and
asks Steam only for a server that's installed. The WorldBox profile count: profiles now carry
`missingMods` (on in the profile, not on this PC) and the card says "not on this PC yet".
For the rest of the sweep, the profile's PZ `serverInstallPath` was set to a folder that doesn't
exist, and the driver opened the PZ page before anything else. SteamCMD didn't run again.
