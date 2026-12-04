import { describe, it, expect } from 'vitest'
import { quitChoice, quitPlan, quitQuestion, signalStop, QUIT_BUTTONS } from './quitPlan'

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
