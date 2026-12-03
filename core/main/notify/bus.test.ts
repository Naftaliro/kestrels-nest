import { describe, it, expect, vi } from 'vitest'
import { AlertBus } from './bus'
import type { AlertEvent } from '../../../shared/notify/events'

describe('the alert bus', () => {
  it('hands every alert to every listener, checked first', () => {
    const bus = new AlertBus()
    const a: AlertEvent[] = [], b: AlertEvent[] = []
    bus.subscribe(e => a.push(e))
    bus.subscribe(e => b.push(e))
    const out = bus.publish({ gameId: 'pz', kind: 'player-joined', player: 'alice', online: 1, sneaky: true })
    expect(out).toEqual({ gameId: 'pz', kind: 'player-joined', player: 'alice', online: 1 })
    expect(a).toEqual([out])
    expect(b).toEqual([out])
  })

  it('drops things that are not alerts', () => {
    const bus = new AlertBus()
    const fn = vi.fn()
    bus.subscribe(fn)
    expect(bus.publish({ kind: 'server-ready' })).toBeNull()
    expect(bus.publish({ gameId: 'pz', kind: 'launch-missiles' })).toBeNull()
    expect(bus.publish('server-ready')).toBeNull()
    expect(fn).not.toHaveBeenCalled()
  })

  it('filters by kind and unsubscribes', () => {
    const bus = new AlertBus()
    const crashes = vi.fn()
    const off = bus.subscribe(crashes, ['server-crashed'])
    bus.publish({ gameId: 'pz', kind: 'server-ready' })
    bus.publish({ gameId: 'pz', kind: 'server-crashed' })
    expect(crashes).toHaveBeenCalledTimes(1)
    off()
    bus.publish({ gameId: 'pz', kind: 'server-crashed' })
    expect(crashes).toHaveBeenCalledTimes(1)
    expect(bus.size).toBe(0)
  })

  it("never lets a failing listener stop the others or the publisher", () => {
    const errors: unknown[] = []
    const bus = new AlertBus(e => errors.push(e))
    const after = vi.fn()
    bus.subscribe(() => { throw new Error('boom') })
    bus.subscribe(after)
    expect(() => bus.publish({ gameId: 'pz', kind: 'server-stopped' })).not.toThrow()
    expect(after).toHaveBeenCalledTimes(1)
    expect(errors).toHaveLength(1)
  })

  it("stops a listener that publishes again from looping forever", () => {
    const bus = new AlertBus()
    let calls = 0
    bus.subscribe(() => { calls++; bus.publish({ gameId: 'pz', kind: 'server-saved' }) })
    bus.publish({ gameId: 'pz', kind: 'server-saved' })
    expect(calls).toBe(5)
  })
})
