// What to sort out before a Palworld server starts, as the core's PreStartProblems (each
// with a one-click fix the app can undo). The big one: a WorldOption.sav in the world folder
// makes the server ignore PalWorldSettings.ini entirely, including the admin password the app
// needs to save and stop it (docs/PALWORLD.md section 7.2, verified). Pure.

import type { PreStartProblem } from '../../../shared/games/types'
import { WORLD_OPTION_FILE } from './constants'
import type { WorldInfo } from './saves'

export const PROBLEM = {
  worldOption: 'world-option',
  notInstalled: 'not-installed',
  portClash: 'port-clash',
} as const

export interface PreStartInput {
  installed: boolean
  installMessage?: string
  /** The world the server will load (DedicatedServerName), if it exists yet. */
  activeWorld?: WorldInfo
  /** Another of our servers clashes (from storedServer.portClash). */
  clash?: string | null
}

export function preStartProblems(i: PreStartInput): PreStartProblem[] {
  const out: PreStartProblem[] = []
  if (!i.installed) {
    out.push({ id: PROBLEM.notInstalled, level: 'error', title: "The Palworld server isn't installed yet", message: i.installMessage || 'Install it first (Server tab, "Install the server").' })
  }
  if (i.clash) out.push({ id: PROBLEM.portClash, level: 'error', title: 'Another server is in the way', message: i.clash })
  if (i.activeWorld?.hasWorldOption) {
    out.push({
      id: PROBLEM.worldOption,
      level: 'error',
      title: 'This world ignores your server settings',
      message: 'The world has its own settings file (usually brought along from a co-op world). While it is there, the server ignores everything on the Configs tab, including the passwords, so the app couldn\'t save or stop it safely.',
      details: ['Every gameplay rate and rule', 'Server name and description', 'Join password', 'Admin password (the app needs it)', 'Max players'],
      fix: {
        label: 'Use my settings',
        explain: `Sets the world's own settings file (${WORLD_OPTION_FILE}) aside, renamed, so the server uses the Configs tab. Nothing is deleted.`,
        undoExplain: 'Puts the file back as it was; the world then uses its own settings again.',
      },
    })
  }
  return out
}

/** The name a set-aside WorldOption.sav gets (sortable, says who did it). */
export function disabledWorldOptionName(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
  return `${WORLD_OPTION_FILE}.disabled-by-kestrels-nest-${stamp}`
}
