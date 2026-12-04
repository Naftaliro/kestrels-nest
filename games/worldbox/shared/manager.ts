// Who keeps the WorldBox Suite mods up to date on this PC. Pure: the facts come in, the
// answer goes out, so the rule is tested on its own and the screens and the main side agree.
//
// Three things can update the suite mods in the game folder, and two of them at once would keep
// swapping each other's files:
//   - WorldBox Studio, when it's installed and its "Keep the WorldBox Suite mods up to date"
//     switch is on (the default): on its start and when the game closes
//   - the old PowerShell install's scheduled task (WorldBoxSuiteAutoUpdater): every 4 hours,
//     from the repo's main branch. Studio itself stands back while it exists
//   - Kestrel's Nest
// Kestrel's Nest never writes to Studio's files: handing over is the user flipping Studio's
// switch, and the app checks that it's off before it starts updating.

export type SuiteManager = 'kestrels-nest' | 'studio' | 'legacy'

export interface ManagerFacts {
  // Studio's program or its data folder is on this PC
  studioInstalled: boolean
  // Studio's own "Keep the WorldBox Suite mods up to date" switch (its settings.json; missing = on,
  // its default). null: Studio isn't installed or its settings can't be read
  studioAutoUpdate: boolean | null
  // the old updater's scheduled task: there, gone, or couldn't be checked
  legacyTask: boolean | 'unknown'
  // what the user picked in Kestrel's Nest; null = never asked
  choice: 'kestrels-nest' | 'studio' | null
}

export interface ManagerView {
  // who is in charge right now
  manager: SuiteManager
  // Kestrel's Nest updates the suite mods by itself (on start and when the game closes)
  weAutoUpdate: boolean
  // Kestrel's Nest's own install/update buttons work (fresh installs always do)
  weMayUpdate: boolean
  // the user asked for Kestrel's Nest, but Studio's switch is still on: what's left to do
  handoffPending: boolean
  // one plain sentence for the card's title
  headline: string
  // what that means and what to do, in order
  lines: string[]
  // the buttons the card offers
  canTakeOver: boolean
  canGiveBack: boolean
}

export function decideManager(f: ManagerFacts): ManagerView {
  const studioOn = f.studioInstalled && f.studioAutoUpdate !== false
  if (f.legacyTask === true) {
    return {
      manager: 'legacy', weAutoUpdate: false, weMayUpdate: false, handoffPending: false, canTakeOver: false, canGiveBack: false,
      headline: 'The old WorldBox Suite updater keeps the suite mods up to date',
      lines: [
        'A scheduled task from the old WorldBox Suite install (WorldBoxSuiteAutoUpdater) copies the newest suite mods into the game every few hours.',
        f.studioInstalled
          ? 'WorldBox Studio stands back while it is there, and so does Kestrel\'s Nest. To move on, remove the old install from WorldBox Studio (it offers to clean it up), then come back here.'
          : 'Kestrel\'s Nest stands back while it is there, so the two never swap each other\'s files. To move on, remove the scheduled task (Task Scheduler, WorldBoxSuiteAutoUpdater), then come back here.',
      ],
    }
  }
  if (f.legacyTask === 'unknown') {
    return {
      manager: 'legacy', weAutoUpdate: false, weMayUpdate: false, handoffPending: false, canTakeOver: false, canGiveBack: false,
      headline: "Couldn't check for the old WorldBox Suite updater",
      lines: ["Windows didn't say whether the old scheduled task (WorldBoxSuiteAutoUpdater) is still there, so Kestrel's Nest doesn't update the suite mods by itself for now. Check again later."],
    }
  }
  if (f.choice === 'kestrels-nest') {
    if (studioOn) {
      return {
        manager: 'studio', weAutoUpdate: false, weMayUpdate: false, handoffPending: true, canTakeOver: false, canGiveBack: true,
        headline: 'Almost there: WorldBox Studio still updates the suite mods',
        lines: [
          `Open WorldBox Studio, go to Settings and turn off "Keep the WorldBox Suite mods up to date". Then press Check again here.`,
          'Until then WorldBox Studio stays in charge, so the two apps never swap each other\'s files.',
        ],
      }
    }
    return {
      manager: 'kestrels-nest', weAutoUpdate: true, weMayUpdate: true, handoffPending: false, canTakeOver: false, canGiveBack: f.studioInstalled,
      headline: "Kestrel's Nest keeps the suite mods up to date",
      lines: [
        'New versions go in when Kestrel\'s Nest starts and after WorldBox closes, never while the game runs. Mods you turned off stay off.',
        ...(f.studioInstalled ? ['WorldBox Studio\'s own updating is off. You can still use it for everything else.'] : []),
      ],
    }
  }
  if (f.studioInstalled && (f.choice === 'studio' || f.choice === null)) {
    if (!studioOn) {
      // Studio is there but its switch is off, and nobody asked Kestrel's Nest yet: nobody updates
      return {
        manager: 'studio', weAutoUpdate: false, weMayUpdate: true, handoffPending: false, canTakeOver: true, canGiveBack: false,
        headline: 'Nobody updates the suite mods by themselves',
        lines: [
          'WorldBox Studio is on this PC but its "Keep the WorldBox Suite mods up to date" switch is off.',
          'Let Kestrel\'s Nest manage them, or turn the switch back on in WorldBox Studio.',
        ],
      }
    }
    return {
      manager: 'studio', weAutoUpdate: false, weMayUpdate: false, handoffPending: false, canTakeOver: true, canGiveBack: false,
      headline: 'WorldBox Studio keeps the suite mods up to date',
      lines: [
        'It updates them when it starts and after WorldBox closes. Kestrel\'s Nest leaves that to it, so the two never swap each other\'s files.',
        'You can still switch mods on and off, use mod profiles, edit settings and look after your worlds here.',
      ],
    }
  }
  // no Studio (or it was uninstalled after the user handed back to it)
  return {
    manager: 'kestrels-nest', weAutoUpdate: true, weMayUpdate: true, handoffPending: false, canTakeOver: false, canGiveBack: false,
    headline: "Kestrel's Nest keeps the suite mods up to date",
    lines: [
      'New versions go in when Kestrel\'s Nest starts and after WorldBox closes, never while the game runs. Mods you turned off stay off.',
      ...(f.choice === 'studio' ? ["WorldBox Studio isn't on this PC anymore, so Kestrel's Nest took this back."] : []),
    ],
  }
}
