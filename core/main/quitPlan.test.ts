import { describe, it, expect } from 'vitest'
import { busyQuestion, quitChoice, quitPlan, quitQuestion, signalStop, QUIT_BUTTONS } from './quitPlan'
import { modWorkIdle, modWorkRunning, trackWork, workRunning } from './mods/modWork'
import { restoreSnapshot } from './backups/snapshots'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

describe('the quit question knows about more than mod changes', () => {
  it('words a server download and says what closing now does to it', () => {
    const q = busyQuestion([{ kind: 'install', label: 'Downloading the Palworld server' }])
    expect(q.message).toBe("Downloading the Palworld server isn't finished yet.")
    expect(q.detail).toContain('Close now: the server download stops; Install or Update finishes it later.')
  })

  it('lists each kind once when several things are going on', () => {
    const q = busyQuestion(['Valheim: mods', { kind: 'restore', label: 'Putting a backup back' }])
    expect(q.message).toBe("2 things aren't finished yet.")
    expect(q.detail).toContain('The unfinished mod change is put back')
    expect(q.detail).toContain("The backup isn't put back")
  })

  it('keeps the mod-only wording', () => {
    expect(busyQuestion(['A', 'B']).message).toBe('2 mod changes are still being made.')
  })

  it('tracks work by kind, and "finish first" waits for all of it', async () => {
    let done!: () => void
    const job = trackWork('install', 'Downloading the Test server', () => new Promise<void>(r => { done = r }))
    expect(workRunning()).toContainEqual({ kind: 'install', label: 'Downloading the Test server' })
    expect(modWorkRunning()).not.toContain('Downloading the Test server')
    expect(await modWorkIdle(30, 5)).toBe(false)
    done()
    await job
    expect(await modWorkIdle(30, 5)).toBe(true)
    let other = true
    const waiting = modWorkIdle(500, 5, () => other)
    other = false
    expect(await waiting).toBe(true)
  })

  it('a backup being put back is listed while it runs, and not after it fails', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kn-quit-'))
    try {
      const p = restoreSnapshot(root, 'not-an-id', { base: root })
      expect(workRunning().some(w => w.kind === 'restore')).toBe(true)
      await expect(p).rejects.toThrow('Unknown backup.')
      expect(workRunning().some(w => w.kind === 'restore')).toBe(false)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})

const a = { gameName: 'Valheim', profileId: 'a', label: 'Friday', detachable: true }
const b = { gameName: 'Other', profileId: 'b', detachable: false }

describe('closing the app with servers running', () => {
  it('offers stop (default), keep running and cancel', () => {
    expect(QUIT_BUTTONS).toEqual(['Stop servers', 'Keep running in background', 'Cancel'])
    expect(quitChoice(0)).toBe('stop')
    expect(quitChoice(1)).toBe('keep')
    expect(quitChoice(2)).toBe('cancel')
    // closing the dialog some other way is a cancel
    expect(quitChoice(-1)).toBe('cancel')
  })

  it('stops everything, keeps what can run alone, or does nothing', () => {
    expect(quitPlan([a, b], 'stop')).toEqual({ stop: [a, b], keep: [] })
    expect(quitPlan([a, b], 'keep')).toEqual({ stop: [b], keep: [a] })
    expect(quitPlan([a, b], 'cancel')).toEqual({ stop: [], keep: [] })
  })

  it('names the servers and says which can\'t keep running', () => {
    const q = quitQuestion([a, b])
    expect(q.message).toBe('2 game servers are still running.')
    expect(q.detail).toContain('Valheim: Friday')
    expect(q.detail).toContain("b can't run without the app")
    expect(quitQuestion([a]).message).toBe('A game server is still running.')
    expect(quitQuestion([a]).detail).not.toContain("can't run")
  })
})

describe('the desktop app told to stop by a signal (Linux: logout, shutdown, kill)', () => {
  const server = (profileId: string, ms: number, fail = false) => {
    const stopped: string[] = []
    return { stopped, entry: { profileId, supervisor: { stop: (id: string) => new Promise<void>((ok, no) => setTimeout(() => { stopped.push(id); fail ? no(new Error('stuck')) : ok() }, ms)) } } }
  }

  it('hides the window, stops every server its own way without asking, then quits', async () => {
    const order: string[] = []
    const x = server('a', 30)
    const y = server('b', 10, true)
    const logs: string[] = []
    const stop = signalStop({ running: () => [x.entry, y.entry], log: l => logs.push(l), hide: () => order.push('hide'), quit: () => order.push('quit') })
    await stop('SIGTERM')
    expect(x.stopped).toEqual(['a'])
    expect(y.stopped).toEqual(['b'])
    expect(order).toEqual(['hide', 'quit'])
    expect(logs[0]).toBe('SIGTERM: stopping 2 server(s), each saves first')
    // one server's trouble doesn't keep the others from stopping or the app from quitting
    expect(logs).toContain('stop b: stuck')
  })

  it('ignores a repeated signal while the servers save, and quits once', async () => {
    let quits = 0
    const x = server('a', 40)
    const logs: string[] = []
    const stop = signalStop({ running: () => [x.entry], log: l => logs.push(l), quit: () => { quits++ } })
    const first = stop('SIGTERM')
    await stop('SIGTERM')
    await stop('SIGHUP')
    expect(quits).toBe(0)
    await first
    expect(quits).toBe(1)
    expect(logs.filter(l => l.includes('again'))).toHaveLength(2)
  })

  it('quits at once with no servers, and stops waiting for a server that hangs', async () => {
    let quits = 0
    await signalStop({ running: () => [], log: () => {}, quit: () => { quits++ } })('SIGHUP')
    expect(quits).toBe(1)
    const hung = { profileId: 'h', supervisor: { stop: () => new Promise<void>(() => {}) } }
    await signalStop({ running: () => [hung], log: () => {}, quit: () => { quits++ }, maxWaitMs: 30 })('SIGTERM')
    expect(quits).toBe(2)
  })
})
