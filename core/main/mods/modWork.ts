// Work in progress, app-wide: what the quit question asks about. Mod changes (closing half way
// through a big mod pack leaves half a mod, put back only on the next start), game server
// installs and updates (SteamCMD stopped half way: the next install or update finishes it), and
// backups being put back. Also the startup recovery of mod plans an earlier run left half done,
// which mod changes and server starts wait for. No Electron in here.

// mods: a mod plan (journaled, put back on the next start); install: a game server being
// downloaded or updated; restore: a backup being put back; world: a world being wiped, moved
// or replaced
export type WorkKind = 'mods' | 'install' | 'restore' | 'world'
export interface Work { kind: WorkKind; label: string }

const running = new Map<number, Work>()
let nextId = 1
let recovery: Promise<unknown> = Promise.resolve()

// Runs a job, listed as running until it ends (however it ends)
export async function trackWork<T>(kind: WorkKind, label: string, job: () => Promise<T>): Promise<T> {
  const id = nextId++
  running.set(id, { kind, label })
  try {
    return await job()
  } finally {
    running.delete(id)
  }
}

export function trackModWork<T>(label: string, job: () => Promise<T>): Promise<T> {
  return trackWork('mods', label || 'A mod change', job)
}

// what's going on right now, in plain words (one per job; the same words once)
export function workRunning(): Work[] {
  const seen = new Set<string>()
  return [...running.values()].filter(w => !seen.has(w.kind + w.label) && !!seen.add(w.kind + w.label))
}

// the mod changes only (labels)
export function modWorkRunning(): string[] {
  return [...new Set([...running.values()].filter(w => w.kind === 'mods').map(w => w.label))]
}

// resolves once nothing is going on (or after maxMs); extra: other work to wait for too
export async function modWorkIdle(maxMs: number, pollMs = 250, extra: () => boolean = () => false): Promise<boolean> {
  const until = Date.now() + maxMs
  while (running.size || extra()) {
    if (Date.now() >= until) return false
    await new Promise(r => setTimeout(r, pollMs))
  }
  return true
}

// the startup recovery: set once, awaited by mod changes and server starts
export function setModRecovery(p: Promise<unknown>) {
  recovery = p.catch(() => undefined)
}

export function modRecoveryDone(): Promise<unknown> {
  return recovery
}
