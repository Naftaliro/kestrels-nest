import { describe, it, expect } from 'vitest'
import { serverAlertTap } from './serverAlerts'
import type { AlertEvent } from '../../../shared/notify/events'

function tap() {
  const out: AlertEvent[] = []
  const names: Record<string, string> = { w1: 'My world' }
  const t = serverAlertTap('valheim', e => out.push(e), id => names[id])
  return { t, out, names, kinds: () => out.map(e => e.kind) }
}

describe('alerts from the server controller', () => {
  it('turns a normal run into started, ready, stopped', () => {
    const { t, out, kinds } = tap()
    t.onState('w1', 'starting')
    t.onState('w1', 'running')
    t.onState('w1', 'stopping')
    t.onState('w1', 'stopped')
    expect(kinds()).toEqual(['server-started', 'server-ready', 'server-stopped'])
    expect(out[1]).toEqual({ gameId: 'valheim', profileId: 'w1', serverName: 'My world', kind: 'server-ready' })
  })

  it("doesn't call a server it found already running (adopted) ready", () => {
    const { t, kinds } = tap()
    t.onState('w1', 'running', 'It was still running from before.')
    expect(kinds()).toEqual([])
    t.onState('w1', 'stopped')
    expect(kinds()).toEqual(['server-stopped'])
  })

  it('a crash while starting is "couldn\'t start", while running "crashed", and no stop after it', () => {
    const { t, out } = tap()
    t.onState('w1', 'starting')
    t.onState('w1', 'crashed', 'It closed on its own (exit code 1).')
    t.onState('w1', 'stopped')
    expect(out.map(e => e.kind)).toEqual(['server-started', 'server-crashed'])
    expect(out[1]).toMatchObject({ how: 'start-failed', detail: 'It closed on its own (exit code 1).' })
    t.onState('w1', 'starting')
    t.onState('w1', 'running')
    t.onState('w1', 'crashed')
    expect(out.at(-1)).toMatchObject({ kind: 'server-crashed', how: 'crashed' })
  })

  it('keeps the name after the controller forgot it (it forgets on stop)', () => {
    const { t, out, names } = tap()
    t.onState('w1', 'starting')
    delete names.w1
    t.onState('w1', 'stopped')
    expect(out.at(-1)).toMatchObject({ kind: 'server-stopped', serverName: 'My world' })
  })

  it('counts players, ignores a join read twice, and passes leaves on', () => {
    const { t, out } = tap()
    t.onState('w1', 'starting')
    t.onState('w1', 'running')
    t.onEvent('w1', { kind: 'player-joined', name: 'alice', id: 'Steam_1' })
    t.onEvent('w1', { kind: 'player-joined', name: 'alice', id: 'Steam_1' })
    t.onEvent('w1', { kind: 'player-joined', name: 'bob' })
    t.onEvent('w1', { kind: 'player-left', name: 'alice', id: 'Steam_1' })
    // someone who was on before the app followed the server
    t.onEvent('w1', { kind: 'player-left', name: 'carol' })
    const players = out.filter(e => e.kind === 'player-joined' || e.kind === 'player-left')
    expect(players).toEqual([
      { gameId: 'valheim', profileId: 'w1', serverName: 'My world', kind: 'player-joined', player: 'alice', online: 1 },
      { gameId: 'valheim', profileId: 'w1', serverName: 'My world', kind: 'player-joined', player: 'bob', online: 2 },
      { gameId: 'valheim', profileId: 'w1', serverName: 'My world', kind: 'player-left', player: 'alice', online: 1 },
      { gameId: 'valheim', profileId: 'w1', serverName: 'My world', kind: 'player-left', player: 'carol', online: 1 },
    ])
    // a restart starts the count over
    t.onState('w1', 'stopped')
    t.onState('w1', 'starting')
    t.onEvent('w1', { kind: 'player-joined', name: 'alice', id: 'Steam_1' })
    expect(out.at(-1)).toMatchObject({ kind: 'player-joined', online: 1 })
  })

  it('puts a join code in the ready alert, or says it once it comes later', () => {
    const { t, out } = tap()
    t.onState('w1', 'starting')
    t.onEvent('w1', { kind: 'joinable', joinCode: '123456' })
    t.onState('w1', 'running')
    expect(out.at(-1)).toMatchObject({ kind: 'server-ready', joinCode: '123456' })
    const n = out.length
    t.onEvent('w1', { kind: 'joinable', joinCode: '123456' })
    expect(out.length).toBe(n)
    t.onEvent('w1', { kind: 'joinable', joinCode: '654321' })
    expect(out.at(-1)).toMatchObject({ kind: 'server-ready', joinCode: '654321' })
    t.onEvent('w1', { kind: 'joinable' })
    expect(out.length).toBe(n + 1)
  })

  it('passes saves on, and problems that are about mods', () => {
    const { t, kinds, out } = tap()
    t.onEvent('w1', { kind: 'saved' })
    t.onEvent('w1', { kind: 'problem', message: 'Plugin ValheimPlus failed to load' })
    t.onEvent('w1', { kind: 'problem', message: 'Port 2456 is in use' })
    expect(kinds()).toEqual(['server-saved', 'mod-problem'])
    expect(out[1]).toMatchObject({ detail: 'Plugin ValheimPlus failed to load' })
  })

  it('never lets a failing publisher break the server', () => {
    const t = serverAlertTap('valheim', () => { throw new Error('boom') }, () => undefined)
    expect(() => { t.onState('w1', 'starting'); t.onEvent('w1', { kind: 'saved' }) }).not.toThrow()
  })
})
