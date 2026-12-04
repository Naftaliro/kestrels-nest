import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { pzClientProfiles, type InstalledClientMod } from './clientProfiles'
import { ProfileService } from '../../../core/main/mods/profileService'
import { DiagnoseService } from '../../../core/main/mods/diagnose'
import { parseDefaultTxt } from '../shared/defaultTxt'

let root: string
let zomboid: string
let ctx: CoreContext
const INSTALLED: InstalledClientMod[] = [
  { id: 'tsarslib', name: "Tsar's Common Library", workshopId: '2392709985', requires: [] },
  { id: 'TMC_TrueActions', name: 'True Actions', workshopId: '2487022075', requires: [] },
  { id: 'BetterSortCC', name: 'Better Sorting', workshopId: '2313387159', requires: [] },
  { id: 'RV_Interior', name: 'RV Interiors', workshopId: '2822286426', requires: ['tsarslib'] },
  { id: 'MyFix', name: 'My local fix', folder: 'MyFix', requires: [] },
]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gh-pzprof-'))
  zomboid = join(root, 'Zomboid')
  mkdirSync(join(zomboid, 'mods'), { recursive: true })
  ctx = { os: 'win32', dataDir: join(root, 'data'), steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const defaultTxt = () => join(zomboid, 'mods', 'default.txt')
const gameList = () => parseDefaultTxt(readFileSync(defaultTxt(), 'utf-8')).mods
const writeGame = (ids: string[]) => writeFileSync(defaultTxt(), `VERSION = 1,\n\nmods\n{\n${ids.map(i => `    mod = \\${i},\n`).join('')}}\n\nmaps\n{\n}\n`)

function setup(found = true) {
  const a = pzClientProfiles({ zomboidDir: async () => (found ? zomboid : null), build: async () => 'b42', installed: async () => INSTALLED })
  return { a, s: new ProfileService('pz', a, ctx) }
}

describe('Project Zomboid client mod profiles (Zomboid/mods/default.txt)', () => {
  it('takes the mods already on in the game as "My mods" the first time, so nothing is lost', async () => {
    writeGame(['tsarslib', 'RV_Interior'])
    const { s, a } = setup()
    const l = await s.list()
    expect(l.profiles.map(p => p.name)).toEqual(['Vanilla', 'My mods'])
    const id = l.profiles[1].id
    expect(l.active).toBe(id)
    expect((await a.mods(id, ctx)).map(m => [m.id, m.name, m.workshopId, m.requires])).toEqual([
      ['tsarslib', "Tsar's Common Library", '2392709985', []],
      ['RV_Interior', 'RV Interiors', '2822286426', ['tsarslib']],
    ])
  })

  it('switching writes the profile\'s list, Vanilla writes none, and turning mods back on restores it', async () => {
    writeGame(['tsarslib', 'RV_Interior'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    const solo = await s.create('Solo')
    await a.setEnabled(solo, {}, ctx)
    await (a as ReturnType<typeof pzClientProfiles>).setList(solo, [{ id: 'BetterSortCC', name: 'Better Sorting', enabled: true, workshopId: '2313387159' }, { id: 'MyFix', name: 'My local fix', enabled: false }], ctx)
    await s.switchTo(solo)
    expect(gameList()).toEqual(['BetterSortCC'])
    expect(readFileSync(defaultTxt(), 'utf-8')).toContain('mod = \\BetterSortCC,')
    // the original file is kept once
    expect(parseDefaultTxt(readFileSync(join(zomboid, 'mods', 'default.txt.kestrels-nest-backup'), 'utf-8')).mods).toEqual(['tsarslib', 'RV_Interior'])
    await s.turnOffAll()
    expect(gameList()).toEqual([])
    expect(await s.turnBackOn()).toBe(solo)
    expect(gameList()).toEqual(['BetterSortCC'])
    await s.switchTo(mine)
    expect(gameList()).toEqual(['tsarslib', 'RV_Interior'])
  })

  it('keeps changes made in the game\'s own Mods screen in the profile that is on', async () => {
    writeGame(['tsarslib'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    // the player turns things on and off in the game
    writeGame(['TMC_TrueActions', 'tsarslib'])
    const other = await s.create('Other')
    await s.switchTo(other)
    expect((await a.mods(mine, ctx)).map(m => [m.id, m.enabled])).toEqual([['TMC_TrueActions', true], ['tsarslib', true]])
    // a list made in the game while Vanilla was on becomes its own profile
    await s.switchTo('vanilla')
    writeGame(['BetterSortCC'])
    await s.switchTo(mine)
    expect((await s.list()).profiles.map(p => p.name)).toContain("From the game's Mods screen")
  })

  it('shares a profile as a code with Workshop ids, and imports it noting what is missing', async () => {
    writeGame(['tsarslib', 'RV_Interior', 'MyFix'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    const { code } = await s.exportCode(mine)
    const r = await s.importCode(code)
    expect((await a.mods(r.id, ctx)).map(m => [m.id, m.workshopId, m.enabled])).toEqual([['tsarslib', '2392709985', true], ['RV_Interior', '2822286426', true], ['MyFix', undefined, true]])
    // someone without the mods
    const b = pzClientProfiles({ zomboidDir: async () => zomboid, build: async () => 'b42', installed: async () => [] })
    const r2 = await new ProfileService('pz', b, ctx).importCode(code)
    expect(r2.notes[0]).toMatch(/3 mods aren't on this PC yet: subscribe to 2 Workshop items in Steam/)
  })

  it('finds the broken mod on a temporary copy, with requirements, and restores the game\'s list', async () => {
    writeGame(['tsarslib', 'TMC_TrueActions', 'BetterSortCC', 'RV_Interior'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    const d = new DiagnoseService(a, ctx)
    let v = await d.start(null, null)
    expect(gameList()).toEqual([])
    while (!v.result) {
      const on = gameList()
      if (on.includes('RV_Interior')) expect(on).toContain('tsarslib')
      v = await d.answer(on.includes('RV_Interior'))
    }
    expect(v.result).toEqual({ kind: 'one', mods: ['RV Interiors'], needs: ["Tsar's Common Library"] })
    await d.restore()
    expect(gameList()).toEqual(['tsarslib', 'TMC_TrueActions', 'BetterSortCC', 'RV_Interior'])
    expect((await s.list()).profiles.map(p => p.id)).toEqual(['vanilla', mine])
  })

  it('reads console.txt from this session for culprits', async () => {
    writeGame(['BetterSortCC'])
    const { a } = setup()
    const mine = (await a.list(ctx))[0].id
    const log = join(zomboid, 'console.txt')
    writeFileSync(log, 'ERROR: General      f:0, t:1, st:1> ExceptionLogger.logException> Exception thrown\n\tjava.lang.RuntimeException: boom\nSTACK TRACE\nfunction: x -- file: a.lua line # 1 | MOD: Better Sorting\n')
    const r = await a.readCrash!({ key: 'client', profileId: mine }, null, ctx)
    expect(r?.suspects[0]).toMatchObject({ modId: 'BetterSortCC', name: 'Better Sorting' })
    utimesSync(log, new Date(2020, 0, 1), new Date(2020, 0, 1))
    expect(await a.readCrash!({ key: 'client', profileId: mine }, Date.now(), ctx)).toBeNull()
  })

  it('says plainly when the Zomboid folder is unknown', async () => {
    const { s } = setup(false)
    const id = await s.create('A')
    await expect(s.switchTo(id)).rejects.toThrow(/folder wasn't found/)
    expect((await s.list()).active).toBe('vanilla')
    expect(existsSync(defaultTxt())).toBe(false)
  })
})

// Review M5: renaming or editing the active profile must not drop mods the player turned on in
// the game's own Mods screen
describe('changes made in the game before an edit in the app', () => {
  it('rename keeps mods turned on in the game, and the profile learns them', async () => {
    writeGame(['tsarslib'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    // the player turns on two more in PZ's main menu
    writeGame(['tsarslib', 'RV_Interior', 'BetterSortCC'])
    await a.rename(mine, 'Renamed', ctx)
    expect(gameList()).toEqual(['tsarslib', 'RV_Interior', 'BetterSortCC'])
    expect((await a.mods(mine, ctx)).filter(m => m.enabled).map(m => m.id)).toEqual(['tsarslib', 'RV_Interior', 'BetterSortCC'])
  })

  it('turning one mod off in the app keeps the others the game turned on', async () => {
    writeGame(['tsarslib', 'RV_Interior'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    writeGame(['tsarslib', 'RV_Interior', 'BetterSortCC'])
    await a.setEnabled(mine, { RV_Interior: false }, ctx)
    expect(gameList()).toEqual(['tsarslib', 'BetterSortCC'])
  })

  it('opening a profile on the PZ screens saves what the game changed', async () => {
    writeGame(['tsarslib'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    writeGame(['tsarslib', 'MyFix'])
    const pz = a as ReturnType<typeof pzClientProfiles>
    expect((await pz.profile(mine, ctx)).mods.filter(m => m.enabled).map(m => m.id)).toEqual(['tsarslib', 'MyFix'])
    const stored = JSON.parse(readFileSync(join(ctx.dataDir, 'mod-profiles.json'), 'utf-8'))
    expect(JSON.stringify(stored)).toContain('MyFix')
  })

  it('restoring a snapshot keeps mods added since in the list, turned off', async () => {
    writeGame(['tsarslib'])
    const { s, a } = setup()
    const mine = (await s.list()).profiles[1].id
    const snap = await a.snapshot(mine, ctx)
    writeGame(['tsarslib', 'BetterSortCC'])
    await a.restoreSnapshot(mine, snap, ctx)
    expect(gameList()).toEqual(['tsarslib'])
    expect((await a.mods(mine, ctx)).map(m => [m.id, m.enabled])).toEqual([['tsarslib', true], ['BetterSortCC', false]])
  })
})
