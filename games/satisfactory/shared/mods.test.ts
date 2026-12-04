import { describe, it, expect } from 'vitest'
import { cmp, satisfies } from './semver'
import { fitsGame, fitsTargets, planChanges, resolveMods } from './resolver'
import { parseSearch, parseVersions, readGameBuild, searchVariables, downloadUrl } from './ficsit'
import type { ModVersion } from './ficsit'

describe('semver (the ranges ficsit.app mods use)', () => {
  it.each([
    ['3.12.1', '^3.12.0', true], ['4.0.0', '^3.12.0', false], ['3.11.9', '^3.12.0', false],
    ['0.2.5', '^0.2.1', true], ['0.3.0', '^0.2.1', false],
    ['1.4.9', '~1.4', true], ['1.5.0', '~1.4', false],
    ['1.9.0', '1.x', true], ['2.0.0', '1.x', false],
    ['523335', '>=520140', true], ['491125', '>=520140', false],
    ['2.1.0', '^1.0.0 || ^2.0.0', true], ['1.5.0', '>=1.2.0 <2.0.0', true], ['2.0.0', '>=1.2.0 <2.0.0', false],
    ['1.5.0', '>= 1.2', true], ['1.2.3', '1.2.3', true], ['1.2.4', '1.2.3', false],
    ['3.0.0-beta.1', '^3.0.0', false], ['3.0.0-beta.2', '>=3.0.0-beta.1', true], ['3.0.0', '*', true],
    ['1.5.0', '1.2.0 - 1.6', true], ['1.7.0', '1.2.0 - 1.6', false],
  ])('%s in %s: %s', (v, r, ok) => {
    expect(satisfies(v, r)).toBe(ok)
  })

  it('orders versions, prereleases first', () => {
    expect(['1.0.0', '1.0.0-rc.1', '0.9.10', '0.9.9', '1.0.0-beta'].sort(cmp)).toEqual(['0.9.9', '0.9.10', '1.0.0-beta', '1.0.0-rc.1', '1.0.0'])
  })

  it('a range it can\'t read matches nothing', () => {
    expect(satisfies('1.0.0', 'banana')).toBe(false)
  })
})

const t = (...names: Array<'Windows' | 'WindowsServer' | 'LinuxServer'>) => names.map(name => ({ name, link: `/v1/version/x/${name}/download` }))
const v = (version: string, o: Partial<ModVersion> = {}): ModVersion => ({ id: version, version, gameVersion: '>=520140', requiredOnRemote: true, stability: 'release', targets: t('Windows', 'WindowsServer', 'LinuxServer'), dependencies: [], ...o })
const sml = (version: string, game = '>=520140') => v(version, { gameVersion: game })

describe('targets and game build', () => {
  it('a mod both sides need must have every target asked for', () => {
    expect(fitsTargets(v('1', { targets: t('Windows', 'WindowsServer') }), ['WindowsServer'])).toBe(true)
    expect(fitsTargets(v('1', { targets: t('Windows') }), ['WindowsServer'])).toBe(false)
    expect(fitsTargets(v('1', { targets: t('Windows', 'WindowsServer') }), ['Windows', 'LinuxServer'])).toBe(false)
  })
  it('a one-side mod fits when it has the client OR the server targets', () => {
    expect(fitsTargets(v('1', { requiredOnRemote: false, targets: t('Windows') }), ['Windows', 'WindowsServer'])).toBe(true)
    expect(fitsTargets(v('1', { requiredOnRemote: false, targets: t('Windows') }), ['WindowsServer'])).toBe(false)
  })
  it('checks the game build (empty range: nothing)', () => {
    expect(fitsGame(v('1'), 523335)).toBe(true)
    expect(fitsGame(v('1', { gameVersion: '>=530000' }), 523335)).toBe(false)
    expect(fitsGame(v('1', { gameVersion: '' }), 523335)).toBe(false)
    expect(fitsGame(v('1', { gameVersion: '' }), null)).toBe(true)
  })
})

describe('resolveMods', () => {
  const repo: Record<string, ModVersion[]> = {
    SML: [sml('3.12.1'), sml('3.12.0'), sml('3.11.3', '>=416835 <520000')],
    Belts: [v('3.0.33', { dependencies: [{ modReference: 'SML', condition: '^3.12.0', optional: false }] })],
    OldMod: [v('1.0.0', { gameVersion: '>=273254 <400000', dependencies: [{ modReference: 'SML', condition: '^3.7.0', optional: false }] })],
    NeedsOldSml: [v('2.0.0', { dependencies: [{ modReference: 'SML', condition: '~3.11.0', optional: false }] }), v('1.0.0', { dependencies: [{ modReference: 'SML', condition: '^3.12.0', optional: false }] })],
    WinOnly: [v('1.0.0', { targets: t('Windows'), dependencies: [{ modReference: 'SML', condition: '^3.12.0', optional: false }] })],
    WithOptional: [v('1.0.0', { dependencies: [{ modReference: 'SML', condition: '^3.12.0', optional: false }, { modReference: 'Belts', condition: '^4.0.0', optional: true }] })],
  }
  const versionsOf = async (r: string) => repo[r] ?? null
  const run = (wanted: string[], o: Partial<Parameters<typeof resolveMods>[0]> = {}) =>
    resolveMods({ wanted: wanted.map(reference => ({ reference })), versionsOf, gameBuild: 523335, targets: ['WindowsServer'], ...o })

  it('adds SML and picks the newest versions that fit', async () => {
    const r = await run(['Belts'])
    expect(r.ok && Object.fromEntries(Object.entries(r.mods).map(([k, x]) => [k, x.version]))).toEqual({ Belts: '3.0.33', SML: '3.12.1' })
  })

  it('backtracks to an older version when a dependency can\'t fit the game', async () => {
    const r = await run(['NeedsOldSml'])
    expect(r.ok && r.mods.NeedsOldSml.version).toBe('1.0.0')
  })

  it('keeps installed versions when they fit', async () => {
    const r = await run(['Belts'], { preferred: { SML: '3.12.0' } })
    expect(r.ok && r.mods.SML.version).toBe('3.12.0')
  })

  it('says why in plain words', async () => {
    expect(await run(['OldMod'])).toEqual({ ok: false, problem: expect.stringContaining('no version for this game version') })
    expect(await run(['WinOnly'])).toEqual({ ok: false, problem: expect.stringContaining('runs on') })
    expect(await run(['Nope'])).toEqual({ ok: false, problem: expect.stringContaining("isn't on ficsit.app") })
  })

  it('optional dependencies only count when the mod is there', async () => {
    expect((await run(['WithOptional'])).ok).toBe(true)
    // Belts 3.x doesn't match the optional ^4.0.0, so together they can't go
    expect((await run(['WithOptional', 'Belts'])).ok).toBe(false)
  })

  it('stops a search that explodes', async () => {
    const r = await run(['Belts'], { maxSteps: 1 })
    expect(r).toEqual({ ok: false, problem: expect.stringContaining('too many') })
  })

  it('plans changes', () => {
    expect(planChanges({ SML: '3.12.0', Gone: '1.0.0', Same: '1.0.0' }, { SML: { version: '3.12.1' }, New: { version: '1.0.0' }, Same: { version: '1.0.0' } }))
      .toEqual({ add: ['New'], update: [{ reference: 'SML', from: '3.12.0', to: '3.12.1' }], remove: ['Gone'], keep: ['Same'] })
  })
})

describe('ficsit.app answers (shapes from the live API, 2026-12-04)', () => {
  it('search variables: popular when empty (search must not be empty there)', () => {
    expect(searchVariables('', 0).filter).toEqual({ limit: 20, offset: 0, hidden: false, order_by: 'popularity', order: 'desc' })
    expect(searchVariables(' belts ', 2).filter).toMatchObject({ search: 'belts', offset: 40, order_by: 'search' })
  })

  it('parses search results and skips bad references', () => {
    const r = parseSearch({ data: { getMods: { count: 2, mods: [
      { id: 'a', mod_reference: 'UndergroundBelts', name: 'Underground Belts', short_description: 'Belts under', downloads: 173678, latestVersions: { release: { version: '3.0.33', required_on_remote: true, size: 1, targets: [{ targetName: 'Windows' }, { targetName: 'WindowsServer' }, { targetName: 'Mac' }] } } },
      { id: 'b', mod_reference: '../evil', name: 'x' },
    ] } } })
    expect(r.mods).toHaveLength(1)
    expect(r.mods[0]).toMatchObject({ reference: 'UndergroundBelts', latest: { version: '3.0.33', targets: ['Windows', 'WindowsServer'], requiredOnRemote: true } })
  })

  it('parses versions; only download links of the known form and real sha256 hashes', () => {
    const r = parseVersions({ data: { getModByReference: { mod_reference: 'SML', name: 'Satisfactory Mod Loader', versions: [
      { id: 'CzPqe1eeMDoBUw', version: '3.12.1', game_version: '>=520140', required_on_remote: true, stability: 'release', targets: [
        { targetName: 'WindowsServer', link: '/v1/version/CzPqe1eeMDoBUw/WindowsServer/download', hash: 'a'.repeat(64), size: 10 },
        { targetName: 'LinuxServer', link: 'https://evil.example/x', hash: 'b'.repeat(64) },
      ], dependencies: [] },
    ] } } })!
    expect(r.versions[0].targets).toEqual([{ name: 'WindowsServer', link: '/v1/version/CzPqe1eeMDoBUw/WindowsServer/download', hash: 'a'.repeat(64), size: 10 }])
    expect(downloadUrl(r.versions[0].targets[0])).toBe('https://api.ficsit.app/v1/version/CzPqe1eeMDoBUw/WindowsServer/download')
  })

  it('a GraphQL error becomes a plain error', () => {
    expect(() => parseSearch({ errors: [{ message: 'boom' }], data: null })).toThrow(/boom/)
  })

  it('reads the server build from its .version file', () => {
    expect(readGameBuild('{"MajorVersion":5,"Changelist":523335,"GameVersion":"1.2.5.2","BranchName":"++FactoryGame+rel-main-1.2.6"}')).toEqual({ changelist: 523335, gameVersion: '1.2.5.2' })
    expect(readGameBuild('nope')).toBeNull()
  })
})
