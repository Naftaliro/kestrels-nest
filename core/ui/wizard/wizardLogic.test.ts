import { describe, it, expect } from 'vitest'
import type { GameDescriptor } from '../../../shared/games/types'
import { choicesFor, autoPick, stepsFor, guideFor, defaultGuide, shouldOpenGuide } from './wizardLogic'
import { cardInfo, timeAgo, librarySummary } from '../library/libraryState'

const all = { client: 'native', server: 'native', mods: 'native' } as const
const game = (over: Partial<GameDescriptor> & { id: string }): GameDescriptor => ({
  name: over.id.toUpperCase(), status: 'ready', art: { accent: 'mauve', initials: 'XX' },
  platforms: { win32: all, linux: all }, capabilities: ['launch', 'server', 'mods', 'configs', 'share'], ...over,
})

const ready = game({ id: 'alpha', name: 'Alpha', steamAppId: 10 })
const second = game({ id: 'bravo', name: 'Bravo', steamAppId: 20 })
const soon = game({ id: 'soon', name: 'Soon', status: 'coming-soon', roadmap: { launch: 'x', server: 'x', mods: 'x', configs: 'x', share: 'x' } })
const winServer = game({ id: 'winsrv', name: 'WinSrv', platforms: { win32: all, linux: { client: 'proton', server: 'via-wine', mods: 'proton' } } })
const playOnly = game({ id: 'play', name: 'PlayOnly', capabilities: ['launch'] })

describe('setup guide: which games fit', () => {
  it('lists games that can do it first, installed first, and says why the rest cannot', () => {
    const c = choicesFor('host', [soon, second, ready, playOnly], { alpha: { id: 'alpha', installed: false }, bravo: { id: 'bravo', installed: true } }, 'win32')
    expect(c.map(x => x.game.id)).toEqual(['bravo', 'alpha', 'soon'])
    expect(c[2]).toMatchObject({ available: false, reason: 'Coming soon' })
  })
  it('knows a server that only runs on Windows is not for Linux hosts yet', () => {
    const linux = choicesFor('host', [winServer], {}, 'linux')
    expect(linux[0]).toMatchObject({ available: false, reason: 'Not on Linux yet' })
    expect(choicesFor('play', [winServer], {}, 'linux')[0].available).toBe(true)
  })
  it('skips the game step only when one installed game fits', () => {
    const one = choicesFor('host', [ready, soon], { alpha: { id: 'alpha', installed: true } }, 'win32')
    expect(autoPick(one)?.id).toBe('alpha')
    expect(autoPick(choicesFor('host', [ready, soon], {}, 'win32'))).toBeNull()
    expect(autoPick(choicesFor('host', [ready, second], { alpha: { id: 'alpha', installed: true }, bravo: { id: 'bravo', installed: true } }, 'win32'))).toBeNull()
  })
  it('counts a PC with only the server as ready to host, not to play', () => {
    const onlyServer = { alpha: { id: 'alpha', installed: true, install: { dir: '/srv/a', serverDir: '/srv/a', serverOnly: true } } }
    const host = choicesFor('host', [ready], onlyServer, 'linux')
    expect(host[0]).toMatchObject({ installed: true, serverOnly: true })
    expect(autoPick(host)?.id).toBe('alpha')
    const play = choicesFor('play', [ready], onlyServer, 'linux')
    expect(play[0]).toMatchObject({ installed: false, serverOnly: true })
    expect(autoPick(play)).toBeNull()
  })
  it('asks for a code instead of a game when joining', () => {
    expect(stepsFor('join').map(s => s.id)).toEqual(['welcome', 'goal', 'code'])
    expect(stepsFor('host').map(s => s.id)).toEqual(['welcome', 'goal', 'game'])
    expect(stepsFor(null).map(s => s.id)).toEqual(['welcome', 'goal', 'game'])
  })
})

describe('setup guide: where you land', () => {
  it('points hosts at "create a server" on the Server tab', () => {
    expect(defaultGuide('host', ready)).toMatchObject({ tab: 'server', target: 'create-server' })
  })
  it('sends players to Mods when there is one, else Play', () => {
    expect(defaultGuide('play', ready).tab).toBe('mods')
    expect(defaultGuide('play', playOnly)).toMatchObject({ tab: 'launch', target: 'play' })
  })
  it('falls back to the Overview when the game has no matching tab', () => {
    expect(defaultGuide('host', playOnly).tab).toBe('home')
  })
  it("uses the game's own step, but only for a tab it has", () => {
    expect(guideFor('play', ready, { play: { tab: 'launch', title: 'Own' } }).title).toBe('Own')
    expect(guideFor('play', playOnly, { play: { tab: 'mods', title: 'Own' } }).title).toBe('Start playing')
    expect(guideFor('host', ready, { host: { tab: 'home', title: 'Home' } }).tab).toBe('home')
  })
  it('opens by itself only on a first start without a join link', () => {
    expect(shouldOpenGuide({}, false)).toBe(true)
    expect(shouldOpenGuide({ setupGuideDone: true }, false)).toBe(false)
    expect(shouldOpenGuide({}, true)).toBe(false)
    expect(shouldOpenGuide(null, false)).toBe(false)
  })
})

describe('library cards', () => {
  it('says installed, not installed (with Steam), coming soon or not on your OS', () => {
    expect(cardInfo(ready, { id: 'alpha', installed: true }, 'win32')).toMatchObject({ state: 'installed', tone: 'success', action: 'open' })
    expect(cardInfo(ready, { id: 'alpha', installed: false }, 'win32')).toMatchObject({ state: 'not-installed', action: 'get-on-steam', actionLabel: 'Get it on Steam' })
    expect(cardInfo(playOnly, { id: 'play', installed: false }, 'win32')).toMatchObject({ state: 'not-installed', action: 'open' })
    expect(cardInfo(ready, undefined, 'win32').state).toBe('checking')
    expect(cardInfo(soon, { id: 'soon', installed: true }, 'win32')).toMatchObject({ state: 'coming-soon', label: 'Installed · coming soon', installed: true })
    const nothing = game({ id: 'mac', platforms: { darwin: all } })
    expect(cardInfo(nothing, { id: 'mac', installed: false }, 'linux')).toMatchObject({ state: 'unsupported', label: 'Not on Linux' })
  })
  it('sums up the library', () => {
    expect(librarySummary([ready, second, soon], { alpha: { id: 'alpha', installed: true } }, 'win32')).toBe('1 installed · 1 coming soon')
  })
  it('says how long ago in words', () => {
    const now = Date.parse('2026-12-03T12:00:00Z')
    expect(timeAgo('2026-12-03T11:59:30Z', now)).toBe('just now')
    expect(timeAgo('2026-12-03T11:58:00Z', now)).toBe('2 minutes ago')
    expect(timeAgo('2026-12-03T11:00:00Z', now)).toBe('an hour ago')
    expect(timeAgo('2026-12-02T10:00:00Z', now)).toBe('yesterday')
    expect(timeAgo('2026-11-20T12:00:00Z', now)).toBe('13 days ago')
    expect(timeAgo('2025-06-01T12:00:00Z', now)).toBe('over a year ago')
    expect(timeAgo('garbage', now)).toBe('')
    expect(timeAgo(undefined, now)).toBe('')
  })
})
