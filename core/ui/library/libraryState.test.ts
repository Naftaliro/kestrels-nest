// The library's badges: the game, only its dedicated server, or both, and a running server

import { describe, it, expect } from 'vitest'
import { cardInfo, cardLine, isServerOnly, librarySummary, serverState } from './libraryState'
import { presenceOf, onServerState } from './serverPresence'
import { GAMES, gameById } from '../../../games/index'
import type { GameSummary } from '../../../shared/games/types'

const valheim = gameById('valheim')!
const lc = gameById('lethalcompany')!
const client: GameSummary = { id: 'valheim', installed: true, install: { dir: 'C:/Steam/steamapps/common/Valheim', library: 'C:/Steam' } }
const both: GameSummary = { id: 'valheim', installed: true, install: { ...client.install!, serverDir: 'D:/servers/valheim' } }
const serverOnly: GameSummary = { id: 'valheim', installed: true, install: { dir: 'D:/servers/valheim', serverDir: 'D:/servers/valheim', serverOnly: true } }
const none: GameSummary = { id: 'valheim', installed: false }

describe('installed, server, or both', () => {
  it('says "Installed" for the game alone, with no server badge', () => {
    const i = cardInfo(valheim, client, 'win32')
    expect(i).toMatchObject({ state: 'installed', installed: true, serverOnly: false, label: 'Installed', tone: 'success', action: 'open' })
    expect(i.server).toBeUndefined()
    expect(cardLine(i)).toBe('Installed')
  })

  it('adds "Server" when the dedicated server is installed too, and "Server running" when one runs', () => {
    const i = cardInfo(valheim, both, 'win32')
    expect(i.label).toBe('Installed')
    expect(i.server).toMatchObject({ label: 'Server', tone: 'neutral', dot: false })
    expect(cardLine(i)).toBe('Installed · Server')
    const up = cardInfo(valheim, both, 'win32', { servers: 2, running: 1 })
    expect(up.server).toMatchObject({ label: 'Server running', tone: 'success', dot: true })
    expect(up.server!.title).toBe('A Valheim server is running on this PC')
    expect(cardInfo(valheim, both, 'win32', { servers: 2, running: 2 }).server!.title).toBe('2 Valheim servers are running on this PC')
    // a server profile that isn't running changes nothing
    expect(cardInfo(valheim, both, 'win32', { servers: 3, running: 0 }).server?.label).toBe('Server')
  })

  it('says "Server only" on a PC with just the server (a headless box, or hosting without the game)', () => {
    const i = cardInfo(valheim, serverOnly, 'linux')
    expect(i).toMatchObject({ state: 'installed', installed: true, serverOnly: true, label: 'Server only', tone: 'info', action: 'open' })
    // no second "Server" badge: the first one says it
    expect(i.server).toBeUndefined()
    const up = cardInfo(valheim, serverOnly, 'linux', { servers: 1, running: 1 })
    expect(up.server?.label).toBe('Running')
    expect(cardLine(up)).toBe('Server only · Running')
  })

  it('reads an older host that has no serverOnly flag from the folders', () => {
    const old: GameSummary = { id: 'valheim', installed: true, install: { dir: '/srv/valheim', serverDir: '/srv/valheim' } }
    expect(isServerOnly(old)).toBe(true)
    expect(isServerOnly(both)).toBe(false)
    expect(isServerOnly(none)).toBe(false)
    expect(isServerOnly(undefined)).toBe(false)
  })

  it('counts a running server as a server here, even before the next look for games', () => {
    const i = cardInfo(valheim, none, 'win32', { servers: 1, running: 1 })
    expect(i).toMatchObject({ installed: true, serverOnly: true, label: 'Server only', server: { label: 'Running' } })
    expect(cardInfo(valheim, undefined, 'win32', { servers: 1, running: 1 }).label).toBe('Server only')
  })

  it('leaves the rest as it was: not installed, checking, games without a server', () => {
    expect(cardInfo(valheim, none, 'win32')).toMatchObject({ state: 'not-installed', label: 'Not installed', action: 'get-on-steam' })
    expect(cardInfo(valheim, none, 'win32').server).toBeUndefined()
    expect(cardInfo(valheim, undefined, 'win32')).toMatchObject({ state: 'checking', installed: false })
    // Lethal Company has no dedicated server: no server badge, whatever the presence says
    expect(serverState(lc, { id: 'lethalcompany', installed: true, install: { dir: 'x', serverDir: 'y' } }, { servers: 1, running: 1 })).toBe('none')
    expect(cardInfo(lc, { id: 'lethalcompany', installed: true, install: { dir: 'x' } }, 'win32').server).toBeUndefined()
    // a game that doesn't run on this OS stays "Not on macOS"
    expect(cardInfo(valheim, serverOnly, 'darwin')).toMatchObject({ state: 'unsupported', serverOnly: true })
  })

  it('counts running servers in the library line', () => {
    const summaries = { valheim: both }
    expect(librarySummary(GAMES, summaries, 'win32')).toBe('1 installed · 1 coming soon')
    expect(librarySummary(GAMES, summaries, 'win32', { valheim: { servers: 1, running: 1 }, palworld: { servers: 2, running: 2 } })).toBe('2 installed · 3 servers running · 1 coming soon')
  })
})

describe('the servers list as presence', () => {
  it('counts servers, and the ones starting, running or stopping as up', () => {
    expect(presenceOf({ success: true, servers: [{ state: 'running' }, { state: 'stopped' }, { state: 'starting' }, { state: 'crashed' }] })).toEqual({ servers: 4, running: 2 })
    expect(presenceOf({ success: true, servers: [] })).toEqual({ servers: 0, running: 0 })
  })

  it('ignores an answer that failed or is not a list', () => {
    expect(presenceOf({ success: false, message: 'no' })).toBeNull()
    expect(presenceOf(null)).toBeNull()
    expect(presenceOf({ success: true })).toBeNull()
  })

  it("looks again when a game's server changes state, and stops listening when asked", () => {
    const listeners = new Map<string, () => void>()
    let removed = 0
    const game = { on: (ch: string, fn: () => void) => { listeners.set(ch, fn); return () => { removed++ } } }
    let looked = 0
    const off = onServerState(game, () => { looked++ })
    listeners.get('server:state')!()
    listeners.get('server:state')!()
    expect(looked).toBe(2)
    off()
    expect(removed).toBe(1)
    // a game without events (or an old preload whose on() returns nothing) is just skipped
    expect(() => onServerState(undefined, () => undefined)()).not.toThrow()
    expect(() => onServerState({ on: () => undefined }, () => undefined)()).not.toThrow()
  })
})
