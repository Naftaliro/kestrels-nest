// The checks before a Terraria server starts, in plain words, each with its one-click fix when
// there is one. Pure: the main side gathers the facts.

import type { PreStartProblem } from '../../../shared/games/types'
import { distroFamily, type DistroInfo } from '../../../shared/platform'
import { versionLabel } from './worldFile'

export const PROBLEM = {
  notInstalled: 'not-installed',
  noWorld: 'no-world',
  worldTooNew: 'world-too-new',
  portClash: 'port-clash',
  needsXna: 'needs-xna',
  needsIcu: 'needs-icu',
} as const

export interface PreStartFacts {
  installed: boolean
  installMessage?: string
  /** the world file is there, or a new one is waiting to be made */
  worldExists: boolean
  newWorldPending: boolean
  worldVersion?: number
  /** the version of world files this server writes (279 for tModLoader 1.4.4) */
  serverWorldVersion?: number
  clash: string | null
  /** Windows vanilla: XNA isn't installed and the portable build isn't on */
  needsXna?: boolean
  /** Linux tModLoader: the system has no ICU library and our fix isn't on (with the distro, for the command) */
  needsIcu?: DistroInfo
}

/** The install command for ICU on this distro (none where there's no simple one). */
export function icuCommand(d: DistroInfo): string | undefined {
  switch (distroFamily(d)) {
    case 'debian': return 'sudo apt install libicu-dev'
    case 'fedora': return 'sudo dnf install libicu'
    case 'arch': return 'sudo pacman -S icu'
    default: return undefined
  }
}

export function preStartProblems(f: PreStartFacts): PreStartProblem[] {
  const out: PreStartProblem[] = []
  if (!f.installed) {
    out.push({ id: PROBLEM.notInstalled, level: 'error', title: 'The server program isn\'t installed yet', message: f.installMessage || 'Press "Install the server" first.' })
  }
  if (!f.worldExists && !f.newWorldPending) {
    out.push({ id: PROBLEM.noWorld, level: 'error', title: 'There\'s no world to load', message: 'The world file is gone. Pick another world or make a new one (Server tab, World).' })
  }
  if (f.worldExists && f.worldVersion && f.serverWorldVersion && f.worldVersion > f.serverWorldVersion) {
    out.push({
      id: PROBLEM.worldTooNew, level: 'error', title: 'This world is from a newer Terraria',
      message: `The world was saved by ${versionLabel(f.worldVersion)}, and this server can't load worlds newer than it is (tModLoader is still on Terraria 1.4.4). Use it on a vanilla server, or pick another world.`,
    })
  }
  if (f.clash) out.push({ id: PROBLEM.portClash, level: 'error', title: 'Port already taken', message: f.clash })
  if (f.needsXna) {
    out.push({
      id: PROBLEM.needsXna, level: 'error', title: 'This PC is missing Microsoft XNA Framework',
      message: "Terraria's Windows server needs Microsoft XNA Framework 4.0. Steam installs it the first time you start Terraria, so starting the game once usually sorts it out. You can also install it from Microsoft, or use our fix.",
      fix: {
        label: 'Use the portable server (our fix)',
        explain: 'Runs the server build Re-Logic ships for Linux, which doesn\'t need XNA, on Windows. It comes in the same official download. Experimental: it uses the older networking (players still join by IP), and Steam/crossplay joining isn\'t available.',
        undoExplain: 'Goes back to the normal Windows server.',
      },
    })
  }
  if (f.needsIcu) {
    const command = icuCommand(f.needsIcu)
    out.push({
      id: PROBLEM.needsIcu, level: 'error', title: 'This computer is missing the ICU library',
      message: `tModLoader runs on .NET, which stops right away without ICU (libicu, a common system library). ${command ? 'Run this in a terminal, then start again, or use our fix:' : "Install it with your distro's package manager (it's usually called icu or libicu), or use our fix."}`,
      ...(command ? { command } : {}),
      fix: {
        label: 'Run without ICU (our fix)',
        explain: "Starts tModLoader with .NET's invariant mode (DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1, with any language name allowed), which needs no ICU. The game and the server work the same; dates and numbers in the server's own messages use one neutral format, and a mod that depends on the system's language settings could act differently.",
        undoExplain: 'Starts tModLoader the normal way again (it needs ICU then).',
      },
    })
  }
  return out
}
