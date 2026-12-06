// What closing the app does with running game servers (the question and the plan), without
// Electron so it's tested. core/main/quitGuard.ts asks it.

import { BRAND } from '../../shared/brand'
import type { Work, WorkKind } from './mods/modWork'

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

// The desktop app on Linux told to stop by a signal: the session ending (logout, shutdown:
// systemd stops the scope the desktop started the app in) or a plain `kill`. Nobody is there to
// answer the question, so it does what its default button does: the window goes, every server
// saves and stops its own way, then the app quits. Servers kept running from before are
// followed again by now, so they're stopped too. A repeated signal changes nothing (systemd may
// send one more); the wait has an end before systemd's own 90 s
export interface SignalStoppable { profileId: string; supervisor: { stop(id: string): Promise<unknown> } }

export function signalStop(o: {
  running: () => SignalStoppable[]
  log: (line: string) => void
  hide?: () => void
  quit: () => void
  maxWaitMs?: number
}): (sig: string) => Promise<void> {
  let stopping = false
  return async sig => {
    if (stopping) { o.log(`${sig} again: still stopping the servers`); return }
    stopping = true
    try { o.hide?.() } catch { /* the window is gone already */ }
    const list = o.running()
    o.log(list.length ? `${sig}: stopping ${list.length} server(s), each saves first` : `${sig}: quitting`)
    const all = Promise.all(list.map(r => r.supervisor.stop(r.profileId).catch(e => o.log(`stop ${r.profileId}: ${e instanceof Error ? e.message : e}`))))
    let timer: NodeJS.Timeout | undefined
    await Promise.race([all, new Promise(ok => { timer = setTimeout(ok, o.maxWaitMs ?? 80_000) })])
    clearTimeout(timer)
    o.quit()
  }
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

// what closing now does to each kind of unfinished work
const CLOSE_NOW: Record<WorkKind, string> = {
  mods: `the unfinished mod change is put back the next time you open ${BRAND.shortName}.`,
  install: 'the server download stops; Install or Update finishes it later.',
  restore: "the backup isn't put back; the world stays as it was.",
  world: 'the world change stops part way; open the server to check it.',
}

// work: what's going on (a bare string is a mod change, as before)
export function busyQuestion(work: Array<string | Work>): { message: string; detail: string } {
  const items = work.map(w => typeof w === 'string' ? { kind: 'mods' as const, label: w } : w)
  const kinds = [...new Set(items.map(w => w.kind))]
  const onlyMods = kinds.length === 1 && kinds[0] === 'mods'
  const message = onlyMods
    ? (items.length === 1 ? 'Mods are still being changed.' : `${items.length} mod changes are still being made.`)
    : (items.length === 1 ? `${items[0].label} isn't finished yet.` : `${items.length} things aren't finished yet.`)
  return {
    message,
    detail: [
      items.map(w => `• ${w.label}`).join('\n'),
      '',
      'Finish first, then close: the app closes by itself when it is done.',
      kinds.length === 1 ? `Close now: ${CLOSE_NOW[kinds[0]]}` : ['Close now:', ...kinds.map(k => `  ${CLOSE_NOW[k].replace(/^./, c => c.toUpperCase())}`)].join('\n'),
    ].join('\n'),
  }
}
