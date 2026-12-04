// Mod changes in progress, app-wide: what the quit question asks about (closing half way
// through a big mod pack leaves half a mod, put back only on the next start), and the startup
// recovery of plans an earlier run left half done, which mod changes and server starts wait
// for. No Electron in here.

const running = new Map<number, string>()
let nextId = 1
let recovery: Promise<unknown> = Promise.resolve()

// Runs a mod change, listed as running until it ends (however it ends)
export async function trackModWork<T>(label: string, job: () => Promise<T>): Promise<T> {
  const id = nextId++
  running.set(id, label || 'A mod change')
  try {
    return await job()
  } finally {
    running.delete(id)
  }
}

// what's being changed right now, in plain words (one line per job)
export function modWorkRunning(): string[] {
  return [...new Set(running.values())]
}

// resolves once nothing is being changed (or after maxMs)
export async function modWorkIdle(maxMs: number, pollMs = 250): Promise<boolean> {
  const until = Date.now() + maxMs
  while (running.size) {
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
