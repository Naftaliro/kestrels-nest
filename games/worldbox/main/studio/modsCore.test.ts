// Against the real suite mods: needs WORLDBOX_SUITE_DIR (a worldbox-suite checkout, read only)
import { existsSync, readFileSync, readdirSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { HAS_REPO, cleanupTemp, makeGame, REAL_GAME, REPO_ROOT, tempDir, write, addMod } from '../../shared/mods/testUtil'
import { discoverMods, layoutFromRoot, sha256, type GameInstall } from '../../shared/mods'
import {
  applyProfile, autoUpdateSuite, experimentalState, installFromBundle, modRows, modsStatus, readModSettings,
  runSetup, saveModSettings, setEnabled, suiteRows, turnOffInGameUpdater, uninstallSuiteMod, bundledMods,
  outdatedSuiteFolders, SUITEHUB_CONFIG, type ModsDeps,
} from './modsCore'
import { normalizeProfilesState, CLASSIC_PROFILE, MODERN_PROFILE } from '../../shared/mods'
import { suiteState } from '../../shared/mods'

afterEach(cleanupTemp)

const REAL_DLL = layoutFromRoot('win32', REAL_GAME).nmlDll
const realDll = existsSync(REAL_DLL) ? readFileSync(REAL_DLL) : null

function deps(install: GameInstall, running = false): ModsDeps {
  return { install, resourcesDir: REPO_ROOT, archiveDir: path.join(tempDir('wbarch-'), 'archive'), isGameRunning: async () => running }
}

function releaseJsonFor(dll: Buffer) {
  return {
    tag_name: 'latest',
    name: 'v1.2.1.1',
    body: '1.2.1.1',
    assets: [{ name: 'NeoModLoader.dll', browser_download_url: 'https://github.com/WorldBoxOpenMods/ModLoader/releases/download/latest/NeoModLoader.dll', digest: `sha256:${sha256(dll)}`, size: dll.length }],
  }
}

const CORE = ['ApexFactions', 'CoopHost', 'CoreScale', 'EraChronicle', 'GrandWarfare', 'LinkedContinents', 'LivingWorld', 'SuiteHub', 'VisualPolish', 'WorldRelics']

describe.skipIf(!HAS_REPO)('runSetup', () => {
  it.skipIf(!realDll)('installs NeoModLoader, the core pack, moves Mods_Disabled back and turns off the in-game updater', async () => {
    const g = makeGame(tempDir())
    // a mod the old Studio switched off
    addMod(path.join(g.legacyDisabledDir, 'Other'), 'Other', { GUID: 'x.other' })
    const progress: string[] = []
    const res = await runSetup({ ...deps(g), fetchJson: async () => releaseJsonFor(realDll!), fetchBytes: async () => realDll! }, l => progress.push(l))
    expect(res.steps.map(s => [s.id, s.status])).toEqual([['nml', 'done'], ['migrate', 'done'], ['suite', 'done'], ['updater', 'done']])
    expect(res.success).toBe(true)
    expect(progress.length).toBeGreaterThan(2)
    expect(sha256(readFileSync(g.nmlDll))).toBe(sha256(realDll!))
    expect(readdirSync(g.modsDir).sort()).toEqual([...CORE, 'Other'].sort())
    expect(existsSync(g.legacyDisabledDir)).toBe(false)
    const inv = await discoverMods(g)
    expect(inv.mods.find(m => m.folder === 'Other')!.enabled).toBe(false)
    expect(inv.mods.filter(m => m.isSuite).every(m => m.enabled)).toBe(true)
    expect(JSON.parse(readFileSync(path.join(g.modsDir, 'SuiteHub', SUITEHUB_CONFIG), 'utf8')).AutoUpdateMods).toBe(false)

    const status = await modsStatus(deps(g), { release: null, diag: null })
    expect(status.needsSetup).toBe(false)
    expect(status.coreInstalled).toBe(CORE.length)
    expect(status.outdated).toBe(0)

    // second run: nothing new to do
    const again = await runSetup({ ...deps(g), fetchJson: async () => releaseJsonFor(realDll!), fetchBytes: async () => { throw new Error('should not download') } })
    expect(again.steps.find(s => s.id === 'nml')!.status).toBe('skipped')
    expect(again.steps.find(s => s.id === 'updater')!.status).toBe('skipped')
  })

  it('still installs the mods when GitHub is unreachable, and says NeoModLoader failed', async () => {
    const g = makeGame(tempDir())
    const res = await runSetup({ ...deps(g), fetchJson: async () => { throw new Error('offline') }, fetchBytes: async () => Buffer.alloc(0) })
    expect(res.success).toBe(false)
    expect(res.steps.find(s => s.id === 'nml')!.status).toBe('failed')
    expect(res.steps.find(s => s.id === 'suite')!.status).toBe('done')
  })

  it('refuses while WorldBox runs, before touching anything', async () => {
    const g = makeGame(tempDir())
    const res = await runSetup({ ...deps(g, true), fetchJson: async () => ({}), fetchBytes: async () => Buffer.alloc(0) })
    expect(res.success).toBe(false)
    expect(res.message).toMatch(/running/)
    expect(readdirSync(g.modsDir)).toEqual([])
  })

  it('skips core mods the player removed', async () => {
    const g = makeGame(tempDir())
    await runSetup({ ...deps(g), fetchJson: async () => { throw new Error('offline') }, fetchBytes: async () => Buffer.alloc(0), skipFolders: ['CoopHost'] })
    expect(readdirSync(g.modsDir)).not.toContain('CoopHost')
  })
})

describe.skipIf(!HAS_REPO)('status and rows', () => {
  it('reports missing loader and suite as needing setup', async () => {
    const g = makeGame(tempDir())
    const s = await modsStatus(deps(g), { release: null, diag: null })
    expect(s.needsSetup).toBe(true)
    expect(s.nml.installed).toBe(false)
    expect(s.missingCore).toBe(CORE.length)
    expect(s.suite.find(r => r.folder === 'ModernAge')!.tier).toBe('expansion')
  })

  it('marks an installed mod outdated when its files differ, and lists it for updating', async () => {
    const g = makeGame(tempDir())
    await installFromBundle(deps(g), ['CoreScale'])
    expect(await outdatedSuiteFolders(deps(g))).toEqual([])
    write(path.join(g.modsDir, 'CoreScale', 'Code', 'Main.cs'), '// changed')
    expect(await outdatedSuiteFolders(deps(g))).toEqual(['CoreScale'])
    const rows = suiteRows(await suiteState(await discoverMods(g), await bundledMods(REPO_ROOT)))
    expect(rows.find(r => r.folder === 'CoreScale')).toMatchObject({ installed: true, outdated: true, enabled: true })
  })

  it('builds mod rows with suite first, icons, problems and settings flags', async () => {
    const g = makeGame(tempDir())
    await installFromBundle(deps(g), ['SuiteHub', 'CoreScale'])
    addMod(path.join(g.modsDir, 'Needy'), 'Needy', { GUID: 'x.needy', Dependencies: ['x.absent'] })
    const rows = await modRows(await discoverMods(g), await bundledMods(REPO_ROOT))
    expect(rows[0].isSuite).toBe(true)
    expect(rows[rows.length - 1].name).toBe('Needy')
    expect(rows[rows.length - 1].problems[0]).toMatch(/isn't installed/)
    const cs = rows.find(r => r.folder === 'CoreScale')!
    expect(cs.icon).toMatch(/^data:image\/png;base64,/)
    expect(cs.hasSettings).toBe(true)
  })

  it('infers Experimental Mode from the log', () => {
    expect(experimentalState({ found: false, nml: { running: false } }, { installed: true })).toBe('unknown')
    expect(experimentalState({ found: true, nml: { running: true } }, { installed: true })).toBe('on')
    expect(experimentalState({ found: true, modifiedAt: 100000, nml: { running: false } }, { installed: true }, 1000)).toBe('off')
    // log older than the loader: the game hasn't run since it was installed
    expect(experimentalState({ found: true, modifiedAt: 1000, nml: { running: false } }, { installed: true }, 100000)).toBe('unknown')
  })
})

describe.skipIf(!HAS_REPO)('on/off and profiles', () => {
  it('switches mods with the NML flag and refuses while the game runs', async () => {
    const g = makeGame(tempDir())
    await installFromBundle(deps(g), ['CoreScale'])
    const uid = (await bundledMods(REPO_ROOT)).find(b => b.folder === 'CoreScale')!.decl.uid
    expect((await setEnabled(deps(g), [{ uid, enabled: false }])).success).toBe(true)
    expect((await discoverMods(g)).mods[0].enabled).toBe(false)
    const res = await setEnabled(deps(g, true), [{ uid, enabled: true }])
    expect(res.success).toBe(false)
    expect(res.message).toMatch(/running/)
  })

  it('applies Modern Warfare by installing ModernAge, then Classic switches it off', async () => {
    const g = makeGame(tempDir())
    const bundled = await bundledMods(REPO_ROOT)
    await installFromBundle(deps(g), CORE)
    const state = normalizeProfilesState(null, bundled)
    const modern = await applyProfile(deps(g), state.profiles.find(p => p.name === MODERN_PROFILE)!)
    expect(modern.success).toBe(true)
    expect(modern.installed).toEqual(['ModernAge'])
    expect((await discoverMods(g)).mods.find(m => m.folder === 'ModernAge')!.enabled).toBe(true)
    const classic = await applyProfile(deps(g), state.profiles.find(p => p.name === CLASSIC_PROFILE)!)
    expect(classic.disabled).toHaveLength(1)
    expect((await discoverMods(g)).mods.find(m => m.folder === 'ModernAge')!.enabled).toBe(false)
  })
})

describe.skipIf(!HAS_REPO)('uninstall', () => {
  it("archives the player's files, then removes the folder completely", async () => {
    const g = makeGame(tempDir())
    const d = deps(g)
    await installFromBundle(d, ['EraChronicle'])
    const dir = path.join(g.modsDir, 'EraChronicle')
    write(path.join(dir, 'erachronicle_config.json'), '{"x": 1}')
    write(path.join(dir, 'chronicles', 'w_chronicle.json'), '{}')
    const uid = (await bundledMods(REPO_ROOT)).find(b => b.folder === 'EraChronicle')!.decl.uid
    const res = await uninstallSuiteMod(d, uid)
    expect(res.success).toBe(true)
    expect(existsSync(dir)).toBe(false)
    expect(readFileSync(path.join(res.archivedTo!, 'erachronicle_config.json'), 'utf8')).toBe('{"x": 1}')
    expect(existsSync(path.join(res.archivedTo!, 'chronicles', 'w_chronicle.json'))).toBe(true)
    expect(existsSync(path.join(res.archivedTo!, 'Code'))).toBe(false)
    expect((await discoverMods(g)).records.records[uid]).toBeUndefined()
  })

  it('refuses third-party mods', async () => {
    const g = makeGame(tempDir())
    addMod(path.join(g.modsDir, 'Theirs'), 'Theirs', { GUID: 'x.theirs' })
    const res = await uninstallSuiteMod(deps(g), 'X_THEIRS')
    expect(res.success).toBe(false)
    expect(existsSync(path.join(g.modsDir, 'Theirs'))).toBe(true)
  })
})

describe.skipIf(!HAS_REPO)('automatic suite updates', () => {
  it('does nothing until the suite was set up', async () => {
    const g = makeGame(tempDir())
    expect((await autoUpdateSuite(deps(g), { uninstalled: [] })).skipped).toBe('suite not set up')
  })

  it('updates outdated mods (keeping them off if off), adds new core mods, skips removed ones', async () => {
    const g = makeGame(tempDir())
    const d = deps(g)
    const bundled = await bundledMods(REPO_ROOT)
    const uid = (f: string) => bundled.find(b => b.folder === f)!.decl.uid
    await installFromBundle(d, ['SuiteHub', 'CoreScale', 'VisualPolish'])
    await setEnabled(d, [{ uid: uid('CoreScale'), enabled: false }])
    write(path.join(g.modsDir, 'CoreScale', 'Code', 'Main.cs'), '// old version')
    write(path.join(g.modsDir, 'CoreScale', 'corescale_config.json'), '{"keep": true}')
    const res = await autoUpdateSuite(d, { uninstalled: [uid('CoopHost')] })
    expect(res.updated).toEqual(['CoreScale'])
    expect(res.installed.sort()).toEqual(CORE.filter(f => !['SuiteHub', 'CoreScale', 'VisualPolish', 'CoopHost'].includes(f)).sort())
    expect(readdirSync(g.modsDir)).not.toContain('CoopHost')
    const inv = await discoverMods(g)
    expect(inv.mods.find(m => m.folder === 'CoreScale')!.enabled).toBe(false)
    expect(readFileSync(path.join(g.modsDir, 'CoreScale', 'corescale_config.json'), 'utf8')).toBe('{"keep": true}')
    expect(await outdatedSuiteFolders(d)).toEqual([])
    expect(JSON.parse(readFileSync(path.join(g.modsDir, 'SuiteHub', SUITEHUB_CONFIG), 'utf8')).AutoUpdateMods).toBe(false)
  })

  it('waits while the game runs', async () => {
    const g = makeGame(tempDir())
    expect((await autoUpdateSuite(deps(g, true), { uninstalled: [] })).skipped).toBe('game running')
  })
})

describe.skipIf(!HAS_REPO)('in-game updater switch', () => {
  it('keeps the other SuiteHub settings and float formatting', async () => {
    const g = makeGame(tempDir())
    await installFromBundle(deps(g), ['SuiteHub'])
    const p = path.join(g.modsDir, 'SuiteHub', SUITEHUB_CONFIG)
    write(p, '{\n  "AutoUpdateMods": true,\n  "Scale": 2.0,\n  "Other": "x"\n}')
    expect(await turnOffInGameUpdater(g, async () => false)).toBe(true)
    const text = readFileSync(p, 'utf8')
    expect(text).toContain('"Scale": 2.0')
    expect(JSON.parse(text)).toEqual({ AutoUpdateMods: false, Scale: 2, Other: 'x' })
    expect(await turnOffInGameUpdater(g, async () => false)).toBe(false)
  })
})

describe.skipIf(!HAS_REPO)('mod settings', () => {
  it('reads schema-driven settings, validates, saves and resets to defaults', async () => {
    const g = makeGame(tempDir())
    const d = deps(g)
    await installFromBundle(d, ['CoreScale'])
    const uid = (await bundledMods(REPO_ROOT)).find(b => b.folder === 'CoreScale')!.decl.uid
    const files = (await readModSettings(d, uid))!
    expect(files.length).toBeGreaterThan(0)
    const f = files[0]
    expect(f.exists).toBe(false)
    const boolField = f.fields.find(x => x.type === 'bool' && typeof x.default === 'boolean')!
    const intField = f.fields.find(x => (x.type === 'int' || x.type === 'float') && typeof x.default === 'number')!
    const bad = await saveModSettings(d, uid, f.fileName, { ...f.values, [intField.name]: 'abc' })
    expect(bad.success).toBe(false)
    expect(bad.errors?.[intField.name]).toBeTruthy()
    const ok = await saveModSettings(d, uid, f.fileName, { ...f.values, [boolField.name]: !boolField.default, ExtraKey: 5 })
    expect(ok.success).toBe(true)
    const saved = JSON.parse(readFileSync(path.join(g.modsDir, 'CoreScale', f.fileName), 'utf8'))
    expect(saved[boolField.name]).toBe(!boolField.default)
    expect(saved.ExtraKey).toBe(5)
    const reset = await saveModSettings(d, uid, f.fileName, {}, { reset: true })
    expect(reset.success).toBe(true)
    const after = JSON.parse(readFileSync(path.join(g.modsDir, 'CoreScale', f.fileName), 'utf8'))
    expect(after[boolField.name]).toBe(boolField.default)
    expect(after.ExtraKey).toBe(5) // unknown keys are kept
  })

  it('refuses unknown files and a running game', async () => {
    const g = makeGame(tempDir())
    await installFromBundle(deps(g), ['CoreScale'])
    const uid = (await bundledMods(REPO_ROOT)).find(b => b.folder === 'CoreScale')!.decl.uid
    expect((await saveModSettings(deps(g), uid, 'evil.json', {})).success).toBe(false)
    expect((await saveModSettings(deps(g, true), uid, 'corescale_config.json', {})).message).toMatch(/running/)
  })
})
