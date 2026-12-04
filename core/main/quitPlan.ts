// What closing the app does with running game servers (the question and the plan), without
// Electron so it's tested. core/main/quitGuard.ts asks it.

import { BRAND } from '../../shared/brand'

export type QuitChoice = 'stop' | 'keep' | 'cancel'

export const QUIT_BUTTONS = ['Stop servers', 'Keep running in background', 'Cancel'] as const

export function quitChoice(response: number): QuitChoice {
  return response === 0 ? 'stop' : response === 1 ? 'keep' : 'cancel'
}

// Which servers get stopped and which are left running, for a choice
export function quitPlan<T extends { detachable: boolean }>(running: T[], choice: QuitChoice): { stop: T[]; keep: T[] } {
  if (choice === 'cancel') return { stop: [], keep: [] }
  if (choice === 'stop') return { stop: running, keep: [] }
  return { stop: running.filter(r => !r.detachable), keep: running.filter(r => r.detachable) }
}

export function quitQuestion(running: Array<{ gameName: string; label?: string; profileId: string; detachable: boolean }>): { message: string; detail: string } {
  const n = running.length
  const names = running.map(r => `• ${r.gameName}: ${r.label || r.profileId}`).join('\n')
  const cantKeep = running.filter(r => !r.detachable)
  return {
    message: n === 1 ? 'A game server is still running.' : `${n} game servers are still running.`,
    detail: [
      names,
      '',
      'Stop servers: each one saves its world and stops, then the app closes.',
      `Keep running in background: they keep going without the app. Open ${BRAND.shortName} again to see or stop them.`,
      ...(cantKeep.length ? [`(${cantKeep.map(r => r.label || r.profileId).join(', ')} can't run without the app and will be stopped either way.)`] : []),
    ].join('\n'),
  }
}


// Closing while a mod change is still being made (a mod pack being installed): wait for it,
// close anyway (the half-done change is put back on the next start), or cancel
export const BUSY_BUTTONS = ['Finish first, then close', 'Close now', 'Cancel'] as const
export type BusyChoice = 'wait' | 'close' | 'cancel'

export function busyChoice(response: number): BusyChoice {
  return response === 0 ? 'wait' : response === 1 ? 'close' : 'cancel'
}

export function busyQuestion(work: string[]): { message: string; detail: string } {
  return {
    message: work.length === 1 ? 'Mods are still being changed.' : `${work.length} mod changes are still being made.`,
    detail: [
      work.map(w => `• ${w}`).join('\n'),
      '',
      'Finish first, then close: the app closes by itself when it is done.',
      `Close now: the unfinished change is put back the next time you open ${BRAND.shortName}.`,
    ].join('\n'),
  }
}
