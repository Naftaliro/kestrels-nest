import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'fs'
import path from 'path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  dependencyProblems, dependents, discoverMods, hashManagedContent, listBundledMods, requiredDependencies, suiteState, type BundledMod,
} from './discovery'
import { GameRunningError, installSuiteMod, migrateLegacyDisabled, recoverInterruptedInstalls, removeSuiteModFiles, setModsEnabled } from './manage'
import { readRecordsFile } from './nmlRecords'
import { addMod, cleanupTemp, HAS_REPO, makeGame, REPO_ROOT, SUITE_FIXTURE, tempDir, write } from './testUtil'

afterEach(cleanupTemp)

const closed = async () => false
const running = async () => true

let bundled: BundledMod[]
beforeAll(async () => { bundled = await listBundledMods(SUITE_FIXTURE) })
const bundle = (folder: string) => bundled.find(b => b.folder === folder)!

describe('listBundledMods', () => {
  it('reads a suite shaped like the repo: core mods + the ModernAge expansion', () => {
    expect(bundled.filter(b => b.tier === 'core').map(b => b.folder).sort()).toEqual(['CoreScale', 'LivingWorld', 'SuiteHub'])
    expect(bundled.filter(b => b.tier === 'expansion').map(b => b.folder)).toEqual(['ModernAge'])
    expect(bundle('SuiteHub').decl.uid).toBe('DEV_3HZ_WORLDBOX_SUITEHUB')
  })

  it.skipIf(!HAS_REPO)('reads the real repo suite: 10 core mods + ModernAge (WORLDBOX_SUITE_DIR)', async () => {
    const real = await listBundledMods(REPO_ROOT)
    expect(real.filter(b => b.tier === 'core').map(b => b.folder).sort()).toEqual(
      ['ApexFactions', 'CoopHost', 'CoreScale', 'EraChronicle', 'GrandWarfare', 'LinkedContinents', 'LivingWorld', 'SuiteHub', 'VisualPolish', 'WorldRelics'])
    expect(real.filter(b => b.tier === 'expansion').map(b => b.folder)).toEqual(['ModernAge'])
  })
})

describe('discoverMods', () => {
  it('finds Mods, native, workshop and Mods_Disabled folders and applies NML records', async () => {
    const g = makeGame(tempDir())
    addMod(path.join(g.modsDir, 'Alpha'), 'Alpha')
    addMod(path.join(g.modsDir, 'Nested', 'inner'), 'Nested')
    mkdirSync(path.join(g.modsDir, 'Empty'))
    write(path.join(g.modsDir, 'Broken', 'mod.json'), '{nope')
    addMod(path.join(g.workshopDir, '3123456789'), 'Wsmod')
    addMod(path.join(g.workshopDir, '3999999999'), 'Alpha') // same UID as Mods/Alpha
    addMod(path.join(g.legacyDisabledDir, 'Old'), 'Old')
    write(path.join(g.modsDir, 'pending.zip'), 'zip')
    write(g.compileRecordsPath, JSON.stringify({ TESTER_WSMOD: { mod_id: 'TESTER_WSMOD', disabled: true, timestamp: 1, compile_timestamp: 1 } }))

    const inv = await discoverMods(g)
    const by = (uid: string, src?: string) => inv.mods.find(m => m.uid === uid && (!src || m.source === src))!
    expect(by('TESTER_ALPHA', 'mods').enabled).toBe(true)
    expect(by('TESTER_ALPHA', 'workshop').shadowedBy).toBe(path.join(g.modsDir, 'Alpha'))
    expect(by('TESTER_NESTED').declDir).toBe(path.join(g.modsDir, 'Nested', 'inner'))
    expect(by('TESTER_WSMOD')).toMatchObject({ enabled: false, workshopId: '3123456789', source: 'workshop' })
    expect(by('TESTER_OLD')).toMatchObject({ enabled: false, source: 'legacy-disabled' })
    expect(inv.mods.find(m => m.folder === 'Empty')?.error).toBe('No mod.json')
    expect(inv.mods.find(m => m.folder === 'Broken')?.error).toMatch(/can't be read/)
    expect(inv.pendingArchives).toEqual([path.join(g.modsDir, 'pending.zip')])
  })

  it('checks dependencies the way NML would', async () => {
    const g = makeGame(tempDir())
    addMod(path.join(g.modsDir, 'Lib'), 'Lib')
    addMod(path.join(g.modsDir, 'App'), 'App', { Dependencies: ['tester.Lib'], IncompatibleWith: ['tester.Rival'] })
    addMod(path.join(g.modsDir, 'Rival'), 'Rival')
    addMod(path.join(g.modsDir, 'Needy'), 'Needy', { Dependencies: ['nobody.Ghost'] })
    const { mods } = await discoverMods(g)
    const probs = dependencyProblems(mods, new Set(['TESTER_APP', 'TESTER_RIVAL', 'TESTER_NEEDY']))
    expect(probs).toEqual(expect.arrayContaining([
      { uid: 'TESTER_APP', kind: 'disabled', other: 'TESTER_LIB' },
      { uid: 'TESTER_APP', kind: 'incompatible', other: 'TESTER_RIVAL' },
      { uid: 'TESTER_NEEDY', kind: 'missing', other: 'NOBODY_GHOST' },
    ]))
    expect(requiredDependencies(mods, 'TESTER_APP')).toEqual(['TESTER_LIB'])
    expect(dependents(mods, 'TESTER_LIB')).toEqual(['TESTER_APP'])
  })
})

describe('setModsEnabled', () => {
  it('writes NML disabled flags, including for workshop mods', async () => {
    const g = makeGame(tempDir())
    addMod(path.join(g.modsDir, 'Alpha'), 'Alpha')
    addMod(path.join(g.workshopDir, '311'), 'Ws')
    const res = await setModsEnabled(g, [{ uid: 'TESTER_ALPHA', enabled: false }, { uid: 'TESTER_WS', enabled: false }, { uid: 'NOPE', enabled: true }], closed)
    expect(res.changed).toEqual(['TESTER_ALPHA', 'TESTER_WS'])
    expect(res.notFound).toEqual(['NOPE'])
    const recs = (await readRecordsFile(g.nmlDir)).records
    expect(recs.TESTER_ALPHA.disabled).toBe(true)
    expect(recs.TESTER_WS.disabled).toBe(true)
    expect(existsSync(path.join(g.modsDir, 'Alpha', 'mod.json'))).toBe(true) // files not moved
    await setModsEnabled(g, [{ uid: 'TESTER_ALPHA', enabled: true }], closed)
    expect((await readRecordsFile(g.nmlDir)).records.TESTER_ALPHA.disabled).toBe(false)
  })

  it('moves a mod out of Mods_Disabled when it is switched on', async () => {
    const g = makeGame(tempDir())
    addMod(path.join(g.legacyDisabledDir, 'Old'), 'Old')
    const res = await setModsEnabled(g, [{ uid: 'TESTER_OLD', enabled: true }], closed)
    expect(res.movedFromLegacy).toEqual(['TESTER_OLD'])
    expect(existsSync(path.join(g.modsDir, 'Old', 'mod.json'))).toBe(true)
    const inv = await discoverMods(g)
    expect(inv.mods.find(m => m.uid === 'TESTER_OLD')).toMatchObject({ enabled: true, source: 'mods' })
  })

  it('refuses while the game runs', async () => {
    const g = makeGame(tempDir())
    await expect(setModsEnabled(g, [], running)).rejects.toBeInstanceOf(GameRunningError)
  })
})

describe('migrateLegacyDisabled', () => {
  it('moves Mods_Disabled folders into Mods, switched off, and keeps conflicts', async () => {
    const g = makeGame(tempDir())
    addMod(path.join(g.legacyDisabledDir, 'ModernAge'), 'ModernAge')
    write(path.join(g.legacyDisabledDir, 'ModernAge', 'modernage_config.json'), '{"x":1.0}')
    addMod(path.join(g.legacyDisabledDir, 'Twice'), 'Twice')
    addMod(path.join(g.modsDir, 'Twice'), 'Twice')
    const res = await migrateLegacyDisabled(g, closed)
    expect(res).toEqual({ moved: ['ModernAge'], conflicts: ['Twice'] })
    expect(readFileSync(path.join(g.modsDir, 'ModernAge', 'modernage_config.json'), 'utf8')).toBe('{"x":1.0}')
    expect((await readRecordsFile(g.nmlDir)).records.TESTER_MODERNAGE.disabled).toBe(true)
    expect(existsSync(path.join(g.legacyDisabledDir, 'Twice'))).toBe(true)
  })

  it('does nothing (and needs no closed game) when there is no Mods_Disabled', async () => {
    const g = makeGame(tempDir())
    expect(await migrateLegacyDisabled(g, running)).toEqual({ moved: [], conflicts: [] })
  })
})

describe('installSuiteMod', () => {
  it('installs fresh, then updates without touching the player files', async () => {
    const g = makeGame(tempDir())
    const b = bundle('LivingWorld')
    const first = await installSuiteMod({ install: g, bundled: b, isGameRunning: closed, enable: true })
    expect(first.fresh).toBe(true)
    const dir = path.join(g.modsDir, 'LivingWorld')
    expect(await hashManagedContent(dir)).toBe(b.contentHash)

    // the player's data and a stale file from an old release
    write(path.join(dir, 'livingworld_config.json'), '{"keep":true}')
    write(path.join(dir, 'chronicles', 'World_chronicle.json'), '{"years":[1]}')
    write(path.join(dir, 'Code', 'OldRemovedFile.cs'), '// gone in the new release')
    write(path.join(dir, '.suite_sha'), 'abc')

    const inv0 = await discoverMods(g)
    expect((await suiteState(inv0, [b]))[0].outdated).toBe(true)

    const second = await installSuiteMod({ install: g, bundled: b, isGameRunning: closed })
    expect(second.fresh).toBe(false)
    expect(readFileSync(path.join(dir, 'livingworld_config.json'), 'utf8')).toBe('{"keep":true}')
    expect(readFileSync(path.join(dir, 'chronicles', 'World_chronicle.json'), 'utf8')).toBe('{"years":[1]}')
    expect(existsSync(path.join(dir, '.suite_sha'))).toBe(true)
    expect(existsSync(path.join(dir, 'Code', 'OldRemovedFile.cs'))).toBe(false)
    expect(existsSync(path.join(g.root, '.worldbox-studio-staging'))).toBe(false)

    const inv = await discoverMods(g)
    expect((await suiteState(inv, [b]))[0].outdated).toBe(false)
    const rec = (await readRecordsFile(g.nmlDir)).records[b.decl.uid]
    expect(rec.disabled).toBe(false)
    expect(rec.compile_timestamp).toBe(0)
  })

  it('never calls a newer installed copy outdated (an old app must not downgrade it)', async () => {
    const g = makeGame(tempDir())
    const b = bundle('LivingWorld')
    await installSuiteMod({ install: g, bundled: b, isGameRunning: closed, enable: true })
    const dir = path.join(g.modsDir, 'LivingWorld')
    const decl = JSON.parse(readFileSync(path.join(dir, 'mod.json'), 'utf8'))
    write(path.join(dir, 'Code', 'NewerFeature.cs'), '// from a later release')

    // same version, different files: a fix shipped without a bump still counts
    expect((await suiteState(await discoverMods(g), [b]))[0].outdated).toBe(true)

    write(path.join(dir, 'mod.json'), JSON.stringify({ ...decl, version: '99.0.0' }))
    expect((await suiteState(await discoverMods(g), [b]))[0].outdated).toBe(false)
  })

  it('keeps a switched-off mod off when updating', async () => {
    const g = makeGame(tempDir())
    const b = bundle('CoreScale')
    await installSuiteMod({ install: g, bundled: b, isGameRunning: closed, enable: false })
    // up to 1.2.2 CoopHost had (the same goes for any suite mod) a WebClient folder (its browser page); an update clears it out
    write(path.join(g.modsDir, 'CoreScale', 'WebClient', 'index.html'), '<h1>old</h1>')
    await installSuiteMod({ install: g, bundled: b, isGameRunning: closed })
    expect((await readRecordsFile(g.nmlDir)).records[b.decl.uid].disabled).toBe(true)
    expect(existsSync(path.join(g.modsDir, 'CoreScale', 'Code'))).toBe(true)
    expect(existsSync(path.join(g.modsDir, 'CoreScale', 'WebClient'))).toBe(false)
  })

  it('updates a copy left in Mods_Disabled by bringing it back first', async () => {
    const g = makeGame(tempDir())
    const b = bundle('ModernAge')
    write(path.join(g.legacyDisabledDir, 'ModernAge', 'mod.json'), readFileSync(path.join(b.path, 'mod.json')))
    write(path.join(g.legacyDisabledDir, 'ModernAge', 'modernage_config.json'), '{"a":1}')
    await installSuiteMod({ install: g, bundled: b, isGameRunning: closed })
    expect(readFileSync(path.join(g.modsDir, 'ModernAge', 'modernage_config.json'), 'utf8')).toBe('{"a":1}')
    expect(existsSync(path.join(g.legacyDisabledDir, 'ModernAge'))).toBe(false)
    expect((await readRecordsFile(g.nmlDir)).records[b.decl.uid].disabled).toBe(true)
  })

  it('will not overwrite a different mod in the same folder name', async () => {
    const g = makeGame(tempDir())
    addMod(path.join(g.modsDir, 'SuiteHub'), 'Impostor')
    await expect(installSuiteMod({ install: g, bundled: bundle('SuiteHub'), isGameRunning: closed })).rejects.toThrow(/different mod/)
  })

  it('refuses while the game runs', async () => {
    const g = makeGame(tempDir())
    await expect(installSuiteMod({ install: g, bundled: bundle('SuiteHub'), isGameRunning: running })).rejects.toBeInstanceOf(GameRunningError)
    expect(existsSync(path.join(g.modsDir, 'SuiteHub'))).toBe(false)
  })

  it('rolls back an install that was interrupted mid-swap', async () => {
    const g = makeGame(tempDir())
    const target = path.join(g.modsDir, 'X')
    write(path.join(target, 'mod.json'), '{"name":"half-new"}') // new file already moved in
    write(path.join(target, 'x_config.json'), '{}')
    const op = path.join(g.root, '.worldbox-studio-staging', 'op-1')
    write(path.join(op, 'old', 'mod.json'), '{"name":"old"}')
    write(path.join(op, 'old', 'Code', 'A.cs'), 'old code')
    writeFileSync(path.join(op, 'journal.json'), JSON.stringify({ target, folder: 'X', phase: 'swapping', movedOut: ['mod.json', 'Code'], movedIn: ['mod.json'] }))
    expect(await recoverInterruptedInstalls(g)).toEqual(['X'])
    expect(readFileSync(path.join(target, 'mod.json'), 'utf8')).toBe('{"name":"old"}')
    expect(readFileSync(path.join(target, 'Code', 'A.cs'), 'utf8')).toBe('old code')
    expect(existsSync(path.join(target, 'x_config.json'))).toBe(true)
    expect(existsSync(path.join(g.root, '.worldbox-studio-staging'))).toBe(false)
  })

  it('removes only the managed files on uninstall', async () => {
    const g = makeGame(tempDir())
    const b = bundle('CoreScale')
    await installSuiteMod({ install: g, bundled: b, isGameRunning: closed })
    write(path.join(g.modsDir, 'CoreScale', 'corescale_config.json'), '{}')
    expect(await removeSuiteModFiles(g, b.decl.uid, closed)).toBe(true)
    expect(existsSync(path.join(g.modsDir, 'CoreScale', 'mod.json'))).toBe(false)
    expect(existsSync(path.join(g.modsDir, 'CoreScale', 'corescale_config.json'))).toBe(true)
  })
})

describe('linked (symlink / junction) mod folders', () => {
  it('are found, marked, and never written into or deleted', async () => {
    const g = makeGame(tempDir())
    const devCheckout = tempDir('wbmods-dev-')
    const src = path.join(devCheckout, 'SuiteHub')
    addMod(src, 'SuiteHub', { GUID: 'dev.3hz.worldbox.suitehub' })
    write(path.join(src, 'Code', 'Mine.cs'), '// work in progress')
    symlinkSync(src, path.join(g.modsDir, 'SuiteHub'), 'junction')

    const inv = await discoverMods(g)
    const hub = inv.mods.find(m => m.uid === 'DEV_3HZ_WORLDBOX_SUITEHUB')!
    expect(hub).toMatchObject({ source: 'mods', linked: true })

    await expect(installSuiteMod({ install: g, bundled: bundle('SuiteHub'), isGameRunning: closed })).rejects.toThrow(/link to another folder/)
    await expect(removeSuiteModFiles(g, hub.uid, closed)).rejects.toThrow(/link to another folder/)
    // the developer's files are untouched
    expect(readFileSync(path.join(src, 'Code', 'Mine.cs'), 'utf8')).toBe('// work in progress')
    expect(existsSync(path.join(src, 'mod.json'))).toBe(true)
    // switching it on and off only touches NML's records, so that still works
    const res = await setModsEnabled(g, [{ uid: hub.uid, enabled: false }], closed)
    expect(res.changed).toEqual([hub.uid])
  })
})
