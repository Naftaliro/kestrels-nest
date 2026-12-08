// The game registry and the contract every registered game has to meet. A new game gets
// these checks for free by being added to games/index.ts.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { join } from 'path'
import { GAMES, gameById, tabsFor, descriptorProblems, TAB_LABELS, capabilitySupport, usableOn, fixesFor, limitGroups, fixOfLimit } from './index'
import { schemaProblems } from '../shared/config/schema'
import { codecFor } from '../shared/config/formats'
import type { GameDescriptor } from '../shared/games/types'

const ROOT = join(__dirname, '..')

describe('game registry', () => {
  it("has Project Zomboid, Valheim, Palworld, Lethal Company, R.E.P.O., Terraria, WorldBox, 7 Days to Die, Satisfactory and Don't Starve Together ready, and Hytale coming", () => {
    expect(GAMES.map(g => g.id)).toEqual(['pz', 'valheim', 'palworld', 'lethalcompany', 'repo', 'terraria', 'worldbox', 'sevendays', 'satisfactory', 'dst', 'hytale'])
    expect(gameById('hytale')?.status).toBe('coming-soon')
    expect(gameById('palworld')?.status).toBe('ready')
    expect(gameById('pz')?.status).toBe('ready')
    expect(gameById('valheim')?.status).toBe('ready')
    expect(gameById('lethalcompany')?.status).toBe('ready')
    expect(gameById('repo')?.status).toBe('ready')
    expect(gameById('terraria')?.status).toBe('ready')
    expect(gameById('worldbox')?.status).toBe('ready')
    expect(gameById('dst')?.status).toBe('ready')
    expect(gameById('nope')).toBeUndefined()
  })

  it('has unique ids and Steam app ids', () => {
    const ids = GAMES.map(g => g.id)
    expect(new Set(ids).size).toBe(ids.length)
    const apps = GAMES.flatMap(g => [g.steamAppId, g.serverSteamAppId]).filter(Boolean)
    expect(new Set(apps).size).toBe(apps.length)
  })

  it('gives each game its tabs in the fixed order, share as a button', () => {
    expect(tabsFor(gameById('pz')!)).toEqual(['launch', 'server', 'mods', 'configs', 'saves'])
    const onlyServer: GameDescriptor = { ...gameById('pz')!, capabilities: ['configs', 'server', 'share'] }
    expect(tabsFor(onlyServer)).toEqual(['server', 'configs'])
    expect(TAB_LABELS.launch).toBe('Play')
  })
})

describe('what works on which OS', () => {
  const pz = gameById('pz')!
  it('has Project Zomboid working natively on Windows and Linux, nothing on macOS', () => {
    for (const os of ['win32', 'linux'] as const) {
      expect(usableOn(pz, os)).toBe(true)
      for (const cap of tabsFor(pz)) expect(capabilitySupport(pz, os, cap)).toMatchObject({ usable: true, level: 'native' })
    }
    expect(usableOn(pz, 'darwin')).toBe(false)
    expect(capabilitySupport(pz, 'darwin', 'server')).toMatchObject({ usable: false, level: 'unsupported' })
  })

  it('tells client and server apart, and only counts what the app can do today', () => {
    const winServerOnly: GameDescriptor = {
      ...pz,
      platforms: {
        win32: { client: 'native', server: 'native', mods: 'native' },
        linux: { client: 'proton', server: 'via-wine', mods: 'planned', note: 'The server runs through Wine later.' },
      },
    }
    expect(capabilitySupport(winServerOnly, 'linux', 'launch')).toMatchObject({ usable: true, level: 'proton' })
    expect(capabilitySupport(winServerOnly, 'linux', 'server')).toMatchObject({ usable: false, level: 'via-wine', note: 'The server runs through Wine later.' })
    expect(capabilitySupport(winServerOnly, 'linux', 'mods')).toMatchObject({ usable: false, level: 'planned' })
    // configs and saves follow whichever side works
    expect(capabilitySupport(winServerOnly, 'linux', 'configs')).toMatchObject({ usable: true, level: 'proton' })
    expect(descriptorProblems({ ...pz, knownLimits: [], platforms: { linux: { client: 'sometimes' as never, server: 'native', mods: 'native' } } })).toHaveLength(1)
  })
})

describe('our compatibility fixes', () => {
  const pz = gameById('pz')!
  const withFix: GameDescriptor = {
    ...pz,
    platforms: { ...pz.platforms, linux: { client: 'native', server: 'via-wine', mods: 'native' } },
    compatFixes: [{
      id: 'wine-server', capability: 'server', platforms: ['linux'], title: 'Run the Windows server through Wine',
      explanation: "It doesn't normally run on Linux; our fix runs it through Wine.", status: 'experimental',
      changes: ['Installs the Windows server next to the Linux one'], undo: 'Turning it off deletes that copy.', gives: 'via-wine',
    }],
  }

  it('offers a fix on the OS it is for, and makes the tab usable only once it is on', () => {
    expect(fixesFor(withFix, 'linux', 'server').map(f => f.id)).toEqual(['wine-server'])
    expect(fixesFor(withFix, 'win32', 'server')).toEqual([])
    const off = capabilitySupport(withFix, 'linux', 'server')
    expect(off).toMatchObject({ usable: false, level: 'via-wine' })
    expect(off.fixes).toHaveLength(1)
    const on = capabilitySupport(withFix, 'linux', 'server', ['wine-server'])
    expect(on).toMatchObject({ usable: true, level: 'via-wine', viaFix: { id: 'wine-server' } })
    expect(descriptorProblems(withFix)).toEqual([])
  })

  it('needs every fix to say what it changes and how to undo it', () => {
    const bad = { ...withFix, compatFixes: [{ ...withFix.compatFixes![0], undo: '', changes: [] }] }
    expect(descriptorProblems(bad).join()).toMatch(/how it's undone/)
  })

  it('has the Valheim example fix labeled experimental and for Linux only', () => {
    const fix = gameById('valheim')!.compatFixes?.[0]
    expect(fix).toMatchObject({ status: 'experimental', platforms: ['linux'], capability: 'mods' })
  })
})

describe('known limits', () => {
  const terraria = gameById('terraria')!
  const limit = (id: string, platforms: Array<'win32' | 'linux'>, more: Record<string, string> = {}) => ({ id, platforms, text: `About ${id}.`, ...more })

  it('groups them: true everywhere first, then this OS, then the other', () => {
    const g: GameDescriptor = { ...terraria, knownLimits: [limit('a', ['linux']), limit('b', ['win32', 'linux']), limit('c', ['win32'])] }
    expect(limitGroups(g, 'linux').map(x => [x.key, x.limits.map(l => l.id)])).toEqual([['all', ['b']], ['linux', ['a']], ['win32', ['c']]])
    expect(limitGroups(g, 'win32').map(x => x.key)).toEqual(['all', 'win32', 'linux'])
    // empty groups are left out
    expect(limitGroups({ ...g, knownLimits: [limit('b', ['win32', 'linux'])] }, 'win32').map(x => x.key)).toEqual(['all'])
    expect(limitGroups({ ...g, knownLimits: undefined })).toEqual([])
  })

  it("counts a limit as everywhere when it's on every OS the game is on", () => {
    const linuxOnly: GameDescriptor = { ...terraria, platforms: { linux: terraria.platforms.linux! }, compatFixes: [], knownLimits: [limit('a', ['linux'])] }
    expect(limitGroups(linuxOnly, 'linux').map(x => x.key)).toEqual(['all'])
  })

  it('finds the opt-in fix a limit points at', () => {
    const icu = terraria.knownLimits!.find(l => l.id === 'icu')!
    expect(fixOfLimit(terraria, icu)?.id).toBe('no-icu')
    expect(fixOfLimit(terraria, terraria.knownLimits![0])).toBeUndefined()
  })

  it('refuses limits that are empty, twice, for an OS the game is not on, or point at a fix that is not there', () => {
    const bad = (knownLimits: GameDescriptor['knownLimits']) => descriptorProblems({ ...terraria, knownLimits }).join(' | ')
    expect(bad([limit('a', ['linux']), limit('a', ['win32'])])).toMatch(/used twice/)
    expect(bad([limit('Bad Id', ['linux'])])).toMatch(/bad/)
    expect(bad([{ id: 'a', platforms: ['linux'], text: ' ' }])).toMatch(/no text/)
    expect(bad([limit('a', [])])).toMatch(/isn't for any OS/)
    expect(bad([{ ...limit('a', ['linux']), platforms: ['darwin'] }])).toMatch(/where the game isn't/)
    expect(bad([limit('a', ['linux'], { fixId: 'nope' })])).toMatch(/isn't there/)
    // the ICU fix is Linux only
    expect(bad([limit('a', ['win32', 'linux'], { fixId: 'no-icu' })])).toMatch(/its fix no-icu isn't for/)
    expect(bad([limit('a', ['linux'], { fixId: 'no-icu', ourFix: 'We do it.' })])).toMatch(/both/)
    expect(bad([limit('a', ['linux'], { ourFix: '' })])).toMatch(/empty/)
    expect(bad([limit('a', ['linux'], { fixId: 'no-icu' }), limit('b', ['win32', 'linux'], { ourFix: 'We do it.' })])).toBe('')
  })

  it('has some for every game, in plain sentences', () => {
    for (const g of GAMES) {
      expect(g.knownLimits?.length, g.id).toBeGreaterThan(0)
      for (const l of g.knownLimits!) {
        // a sentence or two, not a paragraph
        expect(l.text, `${g.id}/${l.id}`).toMatch(/^\S.*[.!]$/s)
        expect(l.text.length, `${g.id}/${l.id}`).toBeLessThanOrEqual(260)
        if (l.ourFix) expect(l.ourFix, `${g.id}/${l.id}`).toMatch(/^[A-Z].*\.$/s)
      }
    }
  })

  it('points the Proton mod-loader limits at the Proton fix', () => {
    for (const id of ['valheim', 'lethalcompany', 'repo']) {
      const g = gameById(id)!
      const l = g.knownLimits!.find(x => x.fixId === 'proton-mod-loader')
      expect(l?.platforms, id).toEqual(['linux'])
    }
  })
})

describe.each(GAMES.map(g => [g.id, g] as const))('the contract: %s', (_id, game) => {
  it('has a valid descriptor', () => {
    expect(descriptorProblems(game)).toEqual([])
  })

  it('has config schemas that make sense, in formats the editor can at least open raw', () => {
    for (const file of game.configs?.files || []) {
      if (file.schema) {
        expect(schemaProblems(file.schema), `${game.id}/${file.id}`).toEqual([])
        // a schema is only useful if the form can write the format back
        // (or the game's main side brings its own: gameCodec)
        if (!file.gameCodec) expect(codecFor(file.format), `${game.id}/${file.id} has a schema but no codec for ${file.format}`).not.toBeNull()
      }
    }
  })

  it('a ready game has its main side and screens registered; nothing imports another game', () => {
    const main = readFileSync(join(ROOT, 'games', 'main.ts'), 'utf-8')
    const ui = readFileSync(join(ROOT, 'games', 'ui.ts'), 'utf-8')
    if (game.status === 'ready') {
      expect(main).toContain(`./${game.id}/main`)
      expect(ui).toContain(`./${game.id}/ui`)
    }
    const dir = join(ROOT, 'games', game.id)
    const others = GAMES.map(g => g.id).filter(id => id !== game.id)
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? walk(join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(d, e.name)] : [])
    for (const file of existsSync(dir) ? walk(dir) : []) {
      const text = readFileSync(file, 'utf-8')
      for (const other of others) {
        expect(text, `${file} imports from games/${other}`).not.toMatch(new RegExp(`from '[./]*/(games/)?${other}/`))
      }
    }
  })
})

describe('core only reaches games through the registries', () => {
  it('no file under core/ imports games/<id>/ directly', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? walk(join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(d, e.name)] : [])
    const bad: string[] = []
    for (const file of walk(join(ROOT, 'core'))) {
      const text = readFileSync(file, 'utf-8')
      if (/from '(\.\.\/)+games\/[a-z0-9-]+\//.test(text)) bad.push(file)
    }
    expect(bad).toEqual([])
  })
})

describe('who can find a server (server.listing)', () => {
  it('every ready server game says whether its servers can stay out of a public list', () => {
    const kinds = Object.fromEntries(GAMES.filter(g => g.capabilities.includes('server')).map(g => [g.id, g.server?.listing?.kind]))
    expect(kinds).toEqual({ pz: 'choice', valheim: 'choice', palworld: 'choice', sevendays: 'choice', dst: 'always', satisfactory: 'none', terraria: 'none' })
    // no dedicated server, so no question at all
    for (const id of ['lethalcompany', 'repo', 'worldbox']) expect(gameById(id)!.server?.listing).toBeUndefined()
  })

  it('catches a server game without one, and a listing that leaves friends guessing', () => {
    const vh = gameById('valheim')!
    expect(descriptorProblems({ ...vh, server: { defaultPorts: vh.server!.defaultPorts } }).join()).toMatch(/server\.listing/)
    expect(descriptorProblems({ ...vh, server: { ...vh.server!, listing: { kind: 'choice', friendsJoin: '' } } }).join()).toMatch(/how friends get in|name the game's setting/)
    expect(descriptorProblems({ ...vh, server: { ...vh.server!, listing: { kind: 'none', friendsJoin: 'By address.' } } }).join()).toMatch(/why there's no question/)
  })
})

describe('recommended servers', () => {
  it('only takes https links, a plain address and a #rrggbb colour', () => {
    const base = gameById('hytale')!
    expect(descriptorProblems(base)).toEqual([])
    const bad = { ...base, recommendedServers: [{ id: 'x', name: 'X', address: 'play.x.net', blurb: 'Hi.', website: 'http://x.net', discord: 'javascript:alert(1)', color: 'red' }] }
    expect(descriptorProblems(bad).join('\n')).toMatch(/isn't https[\s\S]*isn't https[\s\S]*colour/)
    expect(descriptorProblems({ ...base, recommendedServers: [{ id: 'x', name: 'X', address: 'play x', blurb: 'Hi.' }] })).toHaveLength(1)
  })

  it("says recommended, never sponsored (the owner's hobby server, nothing paid)", async () => {
    const { readFileSync } = await import('fs')
    const card = readFileSync(new URL('../core/ui/game/RecommendedServers.tsx', import.meta.url), 'utf-8')
    expect(card).toContain('Recommended by the admin')
    expect(card).not.toMatch(/sponsor/i)
  })
})
