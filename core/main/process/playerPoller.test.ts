import { describe, it, expect } from 'vitest'
import { startPlayerPoller } from './playerPoller'
import { diffPlayerLists } from '../../../shared/games/players'
import type { PlayerInfo, ServerEvent } from '../../../shared/games/types'

describe('players by polling', () => {
  it('diffs two lists by id, or by name when there is no id', () => {
    expect(diffPlayerLists([{ name: 'A', id: '1' }, { name: 'B' }], [{ name: 'A renamed', id: '1' }, { name: 'C' }])).toEqual([
      { kind: 'player-joined', name: 'C' }, { kind: 'player-left', name: 'B' },
    ])
  })

  it('turns polls into events, keeps the list on a failed poll, and everyone leaves on stop', async () => {
    let next: PlayerInfo[] | Error = [{ name: 'Sam', id: 's' }]
    const events: ServerEvent[] = []
    let tick: (() => void) | null = null
    let cleared = false
    const p = startPlayerPoller({
      fetch: async () => { if (next instanceof Error) throw next; return next },
      onEvent: e => events.push(e),
      setTimer: fn => { tick = fn; return { clear: () => { cleared = true } } },
    })
    expect(await p.pollNow()).toEqual([{ kind: 'player-joined', name: 'Sam', id: 's' }])
    next = new Error('busy saving')
    expect(await p.pollNow()).toEqual([])
    expect(p.current()).toEqual([{ name: 'Sam', id: 's' }])
    next = [{ name: 'Sam', id: 's' }, { name: 'Kim', id: 'k' }]
    tick!()
    await new Promise(r => setTimeout(r, 0))
    expect(events.map(e => e.kind + ':' + (e as { name: string }).name)).toEqual(['player-joined:Sam', 'player-joined:Kim'])
    p.stop()
    expect(cleared).toBe(true)
    expect(events.slice(2).map(e => e.kind)).toEqual(['player-left', 'player-left'])
    expect(p.current()).toEqual([])
    expect(await p.pollNow()).toEqual([])
  })

  it('never runs two polls at once', async () => {
    let calls = 0
    let release: (v: PlayerInfo[]) => void = () => undefined
    const p = startPlayerPoller({ fetch: () => { calls++; return new Promise(r => { release = r }) }, onEvent: () => undefined, setTimer: () => ({ clear() {} }) })
    const a = p.pollNow(); const b = p.pollNow()
    release([])
    await Promise.all([a, b])
    expect(calls).toBe(1)
    p.stop()
  })
})
