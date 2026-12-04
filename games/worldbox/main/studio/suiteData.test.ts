// Against the real suite mods: needs WORLDBOX_SUITE_DIR (a worldbox-suite checkout, read only)
// Player files in <persistentDataPath>/mods_config/<UID>/ (1.2+), with the 1.1 copies in the mod
// folder as a fallback, and suite mods that come from the Steam Workshop.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { HAS_REPO, cleanupTemp, makeGame, REPO_ROOT, tempDir, write } from '../../shared/mods/testUtil'
import {
  canonicalModJson, carryOverNmlKeys, discoverMods, eraChronicleDirs, findConfigDeclarations, hashManagedContent,
  MANAGED_ITEMS, readConfigSchemas, readModConfig, resolveDataFile, writeModConfig, type GameInstall,
} from '../../shared/mods'
import {
  autoUpdateSuite, bundledMods, installFromBundle, modRows, modsStatus, outdatedSuiteFolders, readModSettings, runSetup,
  saveModSettings, suiteDataLines, turnOffInGameUpdater, uninstallSuiteMod, SUITEHUB_CONFIG, type ModsDeps,
} from './modsCore'
import { applyPreset, undoLastPreset } from './presetsCore'
import { readChronicles } from './slotsCore'

afterEach(cleanupTemp)

const GW = 'DEV_3HZ_WORLDBOX_GRANDWARFARE'

function deps(install: GameInstall, modsConfigDir: string, running = false): ModsDeps {
  return { install, resourcesDir: REPO_ROOT, archiveDir: path.join(tempDir('wbarch-'), 'archive'), isGameRunning: async () => running, modsConfigDir }
}

async function setup(folders: string[]) {
  const g = makeGame(tempDir())
  const modsConfig = path.join(tempDir('wbuser-'), 'mods_config')
  const d = deps(g, modsConfig)
  await installFromBundle(d, folders)
  return { g, d, modsConfig }
}

/** Put a bundled mod into Steam's Workshop folder, as Steam would after a subscribe. */
function subscribe(g: GameInstall, folder: string, itemId: string): string {
  const src = ['mods', 'expansions'].map(s => path.join(REPO_ROOT, s, folder)).find(p => existsSync(p))!
  const dst = path.join(g.workshopDir, itemId)
  mkdirSync(dst, { recursive: true })
  for (const item of MANAGED_ITEMS) {
    if (existsSync(path.join(src, item))) cpSync(path.join(src, item), path.join(dst, item), { recursive: true })
  }
  return dst
}

describe.skipIf(!HAS_REPO)('config schemas with the 1.2 data folder', () => {
  it('finds SuiteData.ReadPath declarations and the 1.1 Path.Combine ones', () => {
    const src = `class A { static A Load(string modFolder) { string p = SuiteData.ReadPath(modFolder, "a_config.json"); } }
class B { void Save(string f) { File.WriteAllText(Path.Combine(f, "b_config.json"), ""); } }`
    expect(findConfigDeclarations(src).map(d => d.fileName)).toEqual(['a_config.json', 'b_config.json'])
  })

  it('reads every repo mod\'s schema from the new code', async () => {
    for (const folder of ['CoreScale', 'EraChronicle', 'LinkedContinents', 'SuiteHub']) {
      const schemas = await readConfigSchemas(path.join(REPO_ROOT, 'mods', folder))
      expect(schemas.length, folder).toBeGreaterThan(0)
    }
    const apex = await readConfigSchemas(path.join(REPO_ROOT, 'mods', 'ApexFactions'))
    expect(apex.map(s => s.fileName).sort()).toEqual(['apexfactions_config.json', 'apexfactions_dragons_config.json'])
  })
})

describe.skipIf(!HAS_REPO)('reading and writing settings', () => {
  it('reads the data folder first, falls back to the mod folder, and always writes the data folder', async () => {
    const dir = tempDir()
    const loc = { dataDir: path.join(dir, 'data'), legacyDir: path.join(dir, 'mod') }
    const schema = (await readConfigSchemas(path.join(REPO_ROOT, 'mods', 'GrandWarfare'))).find(s => s.fileName === 'grandwarfare_config.json')!
    expect((await readModConfig(loc, schema)).where).toBe('none')

    write(path.join(loc.legacyDir, schema.fileName), JSON.stringify({ EnableEspionage: false, Mine: 1 }))
    const old = await readModConfig(loc, schema)
    expect(old.where).toBe('mod-folder')
    expect(old.values.EnableEspionage).toBe(false)

    await writeModConfig(loc, schema, { EnableNavalCombat: false })
    const saved = JSON.parse(readFileSync(path.join(loc.dataDir, schema.fileName), 'utf8'))
    // started from the old copy, kept its keys
    expect(saved).toMatchObject({ EnableEspionage: false, EnableNavalCombat: false, Mine: 1 })
    // the old copy is left for the mod to move aside
    expect(JSON.parse(readFileSync(path.join(loc.legacyDir, schema.fileName), 'utf8')).EnableNavalCombat).toBeUndefined()
    expect((await readModConfig(loc, schema)).where).toBe('data')
    expect((await resolveDataFile(loc, schema.fileName)).path).toBe(path.join(loc.dataDir, schema.fileName))
  })

  it('the settings editor works on the data folder, for app and Workshop copies alike', async () => {
    const { g, d, modsConfig } = await setup(['GrandWarfare'])
    write(path.join(g.modsDir, 'GrandWarfare', 'grandwarfare_config.json'), JSON.stringify({ NavalAttackRangeTiles: 30.5 }))
    const before = (await readModSettings(d, GW))!.find(f => f.fileName === 'grandwarfare_config.json')!
    expect(before.values.NavalAttackRangeTiles).toBe(30.5)
    expect((await saveModSettings(d, GW, 'grandwarfare_config.json', { EnableEspionage: false })).success).toBe(true)
    const saved = JSON.parse(readFileSync(path.join(modsConfig, GW, 'grandwarfare_config.json'), 'utf8'))
    expect(saved).toMatchObject({ NavalAttackRangeTiles: 30.5, EnableEspionage: false })

    // the player switches to the Workshop copy: same settings, nothing written into Steam's folder
    await uninstallSuiteMod(d, GW)
    const ws = subscribe(g, 'GrandWarfare', '3400000001')
    const rows = await modRows(await discoverMods(g), await bundledMods(REPO_ROOT), false)
    expect(rows.find(r => r.uid === GW)!.hasSettings).toBe(true)
    expect((await readModSettings(d, GW))!.find(f => f.fileName === 'grandwarfare_config.json')!.values.EnableEspionage).toBe(false)
    expect((await saveModSettings(d, GW, 'grandwarfare_config.json', { EnableEspionage: true })).success).toBe(true)
    expect(readdirSync(ws).sort()).toEqual(['Code', 'icon.png', 'mod.json', 'preview.png'])
  })

  it('presets back up and undo the data folder copy', async () => {
    const { g, d, modsConfig } = await setup(['GrandWarfare'])
    // not migrated yet: the 1.1 copy is what the preset starts from and what undo brings back
    write(path.join(g.modsDir, 'GrandWarfare', 'grandwarfare_config.json'), JSON.stringify({ EnableEspionage: true, NavalAttackRangeTiles: 30.5 }, null, 2))
    const backups = tempDir('wbpre-')
    expect((await applyPreset(d, 'peaceful-sandbox', backups)).success).toBe(true)
    const file = path.join(modsConfig, GW, 'grandwarfare_config.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ EnableEspionage: false, NavalAttackRangeTiles: 30.5 })
    expect((await undoLastPreset(d, backups)).success).toBe(true)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ EnableEspionage: true, NavalAttackRangeTiles: 30.5 })

    // a file that didn't exist anywhere is removed again
    const apexDir = path.join(modsConfig, 'DEV_3HZ_WORLDBOX_APEXFACTIONS')
    await installFromBundle(d, ['ApexFactions'])
    await applyPreset(d, 'peaceful-sandbox', backups)
    expect(existsSync(path.join(apexDir, 'apexfactions_config.json'))).toBe(true)
    await undoLastPreset(d, backups)
    expect(existsSync(path.join(apexDir, 'apexfactions_config.json'))).toBe(false)
  })

  it('switches off the old in-game updater in the data folder', async () => {
    const { g, d, modsConfig } = await setup(['SuiteHub'])
    write(path.join(g.modsDir, 'SuiteHub', SUITEHUB_CONFIG), '{\n  "AutoUpdateMods": true,\n  "Scale": 1.0\n}')
    expect(await turnOffInGameUpdater(g, d.isGameRunning, modsConfig)).toBe(true)
    const text = readFileSync(path.join(modsConfig, 'DEV_3HZ_WORLDBOX_SUITEHUB', SUITEHUB_CONFIG), 'utf8')
    expect(JSON.parse(text).AutoUpdateMods).toBe(false)
    expect(text).toMatch(/"Scale": 1\.0/)
    expect(await turnOffInGameUpdater(g, d.isGameRunning, modsConfig)).toBe(false)
  })

  it('uninstalling archives the data folder and the old copies, and leaves the data folder for a reinstall', async () => {
    const { g, d, modsConfig } = await setup(['EraChronicle'])
    const uid = 'DEV_3HZ_WORLDBOX_ERACHRONICLE'
    write(path.join(modsConfig, uid, 'chronicles', 'A_chronicle.json'), '{}')
    write(path.join(modsConfig, uid, 'erachronicle_config.json'), '{}')
    write(path.join(g.modsDir, 'EraChronicle', '.pre-1.2', 'erachronicle_config.json'), '{"old": true}')
    const res = await uninstallSuiteMod(d, uid)
    expect(res.success).toBe(true)
    expect(existsSync(path.join(g.modsDir, 'EraChronicle'))).toBe(false)
    expect(readFileSync(path.join(res.archivedTo!, 'chronicles', 'A_chronicle.json'), 'utf8')).toBe('{}')
    expect(readFileSync(path.join(res.archivedTo!, 'from-mod-folder', '.pre-1.2', 'erachronicle_config.json'), 'utf8')).toBe('{"old": true}')
    expect(existsSync(path.join(modsConfig, uid, 'chronicles', 'A_chronicle.json'))).toBe(true)
  })

  it('the report says where each mod\'s settings are', async () => {
    const { g, d, modsConfig } = await setup(['CoreScale', 'GrandWarfare'])
    write(path.join(g.modsDir, 'GrandWarfare', 'grandwarfare_config.json'), '{}')
    write(path.join(modsConfig, 'DEV_3HZ_WORLDBOX_CORESCALE', 'migrated.json'), '{}')
    const lines = await suiteDataLines(d)
    expect(lines[0]).toBe(`Suite settings folder: ${modsConfig}`)
    expect(lines.find(l => l.startsWith('CoreScale'))).toMatch(/Mods folder; settings in the data folder$/)
    expect(lines.find(l => l.startsWith('GrandWarfare'))).toMatch(/still in the mod folder/)
  })
})

describe.skipIf(!HAS_REPO)('chronicles', () => {
  it('reads the data folder first; a same-named 1.1 copy is ignored', () => {
    const user = tempDir('wbuser-')
    const g = makeGame(tempDir())
    const dirs = eraChronicleDirs(user, g)
    expect(dirs[0]).toBe(path.join(user, 'mods_config', 'DEV_3HZ_WORLDBOX_ERACHRONICLE', 'chronicles'))
    const doc = (name: string, year: number) => JSON.stringify({ WorldName: name, Entries: [{ Year: year, Kingdoms: [], ActiveWars: [], Events: [] }] })
    write(path.join(dirs[0], 'Blue_chronicle.json'), doc('Blue', 500))
    write(path.join(dirs[1], 'Blue_chronicle.json'), doc('Blue', 100))
    write(path.join(dirs[1], 'Old_chronicle.json'), doc('Old', 50))
    const found = readChronicles(dirs)
    expect(found.map(c => c.file).sort()).toEqual(['Blue_chronicle.json', 'Old_chronicle.json'])
    expect(found.find(c => c.file === 'Blue_chronicle.json')!.entries[0].year).toBe(500)
  })
})

describe.skipIf(!HAS_REPO)('mod.json written by NML\'s uploader', () => {
  const repoJson = () => readFileSync(path.join(REPO_ROOT, 'mods', 'CoreScale', 'mod.json'), 'utf8')
  // what ModDeclare.Save writes after an upload: every property, GUID normalized, its own order
  const nmlJson = (steamId: number) => JSON.stringify({
    name: 'CoreScale', GUID: 'DEV_3HZ_WORLDBOX_CORESCALE', author: 'naftaliro', version: JSON.parse(repoJson()).version,
    description: JSON.parse(repoJson()).description, RepoUrl: 'https://github.com/naftaliro/worldbox-suite', Dependencies: [],
    OptionalDependencies: [], IncompatibleWith: [], targetGameBuild: 0, iconPath: 'preview.png', ModType: 0, UsePublicizedAssembly: true,
    ai_attribution: 'not_ai', ai_badge_corner: 'bottom_right', ai_badge_style: 'standard', ai_check_code: false, ai_check_art: false,
    ai_check_translation: false, ai_check_audio: false, steam_id: steamId, tags: ['Gameplay'],
  }, null, 2)

  it('hashes the same as the repo\'s file', async () => {
    expect(canonicalModJson(nmlJson(3400000002))).toBe(canonicalModJson(repoJson()))
    const { g } = await setup(['CoreScale'])
    const before = await hashManagedContent(path.join(g.modsDir, 'CoreScale'))
    writeFileSync(path.join(g.modsDir, 'CoreScale', 'mod.json'), nmlJson(3400000002))
    expect(await hashManagedContent(path.join(g.modsDir, 'CoreScale'))).toBe(before)
  })

  it('an update keeps the Workshop id and the disclosure, and takes the release\'s tags', async () => {
    const merged = JSON.parse(carryOverNmlKeys(repoJson(), nmlJson(3400000002))!)
    expect(merged.steam_id).toBe(3400000002)
    expect(merged.ai_attribution).toBe('not_ai')
    expect(merged.tags).toEqual(JSON.parse(repoJson()).tags)
    expect(merged.version).toBe(JSON.parse(repoJson()).version)
    expect(carryOverNmlKeys(repoJson(), repoJson())).toBeNull()

    const { g, d } = await setup(['CoreScale'])
    writeFileSync(path.join(g.modsDir, 'CoreScale', 'mod.json'), nmlJson(3400000002))
    write(path.join(g.modsDir, 'CoreScale', 'Code', 'Main.cs'), '// old version')
    expect(await outdatedSuiteFolders(d)).toEqual(['CoreScale'])
    await installFromBundle(d, ['CoreScale'])
    expect(JSON.parse(readFileSync(path.join(g.modsDir, 'CoreScale', 'mod.json'), 'utf8')).steam_id).toBe(3400000002)
    expect(await outdatedSuiteFolders(d)).toEqual([])
  })
})

describe.skipIf(!HAS_REPO)('release files', () => {
  it('the packaged app ships every managed item, and every mod has its Workshop preview', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'app', 'package.json'), 'utf8'))
    for (const res of pkg.build.extraResources) {
      for (const item of MANAGED_ITEMS) {
        expect(res.filter.some((f: string) => f === `*/${item}` || f.startsWith(`*/${item}/`)), `${res.from}: ${item}`).toBe(true)
      }
    }
    for (const parent of ['mods', 'expansions']) {
      for (const folder of readdirSync(path.join(REPO_ROOT, parent))) {
        const json = path.join(REPO_ROOT, parent, folder, 'mod.json')
        if (!existsSync(json)) continue
        const decl = JSON.parse(readFileSync(json, 'utf8'))
        expect(decl.iconPath, folder).toBe('preview.png')
        expect(existsSync(path.join(REPO_ROOT, parent, folder, 'preview.png')), folder).toBe(true)
        expect(existsSync(path.join(REPO_ROOT, parent, folder, 'icon.png')), folder).toBe(true)
      }
    }
  })
})

describe.skipIf(!HAS_REPO)('suite mods from the Steam Workshop', () => {
  it('a Workshop-only suite counts as installed, is never "updated" into Mods, and setup leaves it to Steam', async () => {
    const g = makeGame(tempDir())
    const d = deps(g, path.join(tempDir('wbuser-'), 'mods_config'))
    const hub = subscribe(g, 'SuiteHub', '3400000010')
    subscribe(g, 'CoreScale', '3400000011')
    // an older Workshop version than the app's: still not the app's to touch
    write(path.join(hub, 'Code', 'Main.cs'), '// older')

    const status = await modsStatus(d, { release: null, diag: null })
    const hubRow = status.suite.find(r => r.folder === 'SuiteHub')!
    expect(hubRow).toMatchObject({ installed: true, workshopOnly: true, hasWorkshopCopy: true, outdated: false, source: 'workshop' })
    expect(status.outdated).toBe(0)
    expect(await outdatedSuiteFolders(d)).toEqual([])

    const auto = await autoUpdateSuite(d, { uninstalled: [] })
    expect(auto).toMatchObject({ updated: [], installed: [], skipped: 'suite from the Steam Workshop' })
    expect(readdirSync(g.modsDir)).toEqual([])

    const res = await runSetup({ ...d, fetchJson: async () => { throw new Error('offline') }, fetchBytes: async () => Buffer.alloc(0) })
    const suite = res.steps.find(s => s.id === 'suite')!
    expect(suite.detail).toMatch(/from the Steam Workshop, left to Steam: CoreScale, SuiteHub/)
    expect(readdirSync(g.modsDir)).not.toContain('SuiteHub')
    expect(readdirSync(g.modsDir)).not.toContain('CoreScale')
    expect(readdirSync(g.modsDir)).toContain('GrandWarfare')
    // Steam's folder is exactly as Steam left it
    expect(readFileSync(path.join(hub, 'Code', 'Main.cs'), 'utf8')).toBe('// older')
  })

  it('says where each copy comes from when both are there', async () => {
    const { g } = await setup(['EraChronicle'])
    subscribe(g, 'EraChronicle', '3400000020')
    const rows = await modRows(await discoverMods(g), await bundledMods(REPO_ROOT), false)
    const copies = rows.filter(r => r.uid === 'DEV_3HZ_WORLDBOX_ERACHRONICLE')
    expect(copies.map(r => r.sourceLabel).sort()).toEqual(['Mods folder', 'Steam Workshop (item 3400000020)'])
    const app = copies.find(r => r.source === 'mods')!
    const ws = copies.find(r => r.source === 'workshop')!
    expect(app.notes.join(' ')).toMatch(/Also subscribed on the Steam Workshop/)
    expect(ws.shadowedBy).toBeTruthy()
    expect(ws.problems).toEqual([])
    expect(ws.notes.join(' ')).toMatch(/prefers that one/)
    expect(ws.hasSettings).toBe(false)
  })

  it('an app-installed mod next to a Workshop SuiteHub still gets its update', async () => {
    const { g, d } = await setup(['GrandWarfare'])
    subscribe(g, 'SuiteHub', '3400000030')
    write(path.join(g.modsDir, 'GrandWarfare', 'Code', 'Main.cs'), '// old')
    const auto = await autoUpdateSuite(d, { uninstalled: [] })
    expect(auto.updated).toEqual(['GrandWarfare'])
    expect(auto.installed).toEqual([])
    expect(readdirSync(g.modsDir)).toEqual(['GrandWarfare'])
  })
})
