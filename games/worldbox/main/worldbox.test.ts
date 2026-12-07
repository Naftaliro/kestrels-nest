// WorldBox's main side against a fake PC (testTree.ts): finding the game, who updates the suite,
// installing and switching mods with NML's own switch, profiles, the suite mods' settings, save
// slot safety, and bringing WorldBox Studio's things over (and taking them back out).

import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTree, type Tree } from './testTree'
import { makeWbHost, forgetGame } from './host'
import { applyEnabledSet, installSuite, installedMods, managerView, modsView, recoverModWork, setManager, autoUpdate, updateSuite, type SuiteContext } from './suite'
import { modWorkRunning } from '../../../core/main/mods/modWork'
import { saveSettings, loadSettings } from './state'
import { wbProfiles } from './profiles'
import { suiteCodec, wbConfigs } from './configs'
import { availablePacks, extractSuite, fetchLatestPack, testFetch } from './packs'
import { planImport, runImport, studioInfo, undoImport } from './studioLink'
import { restoreSnapshot, slotsView, snapshotNow, restoreAutosave } from './slots'
import { readRecordsFile } from '../shared/mods'
import { readConfigSchemas } from '../shared/mods/configs'
import { SUITE_FIXTURE } from '../shared/mods/testUtil'
import { generateTemplateWorld, writeSlot } from '../shared/wbox'
import { writeZip } from '../../../shared/mods/thunderstore/zip'

let trees: Tree[] = []
afterEach(() => { for (const t of trees) t.cleanup(); trees = []; forgetGame() })

function setup(opts: Parameters<typeof makeTree>[0] = {}) {
  const t = makeTree(opts)
  trees.push(t)
  forgetGame()
  const wb = makeWbHost({}, t.env)
  const sc: SuiteContext = { wb, userAgent: 'test' }
  return { t, wb, sc }
}

const hashDir = (dir: string): string => {
  const h = createHash('sha256')
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = path.join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else { h.update(path.relative(dir, p)); h.update(readFileSync(p)) }
    }
  }
  if (existsSync(dir)) walk(dir)
  return h.digest('hex')
}

describe('the test tree stands in for the PC', () => {
  it('finds the fake game, its data folder, the old task and "running" only inside the tree', async () => {
    const { t, wb } = setup()
    expect(wb.paths.test).toBe(t.root)
    const g = await wb.game()
    expect(g?.root).toBe(t.game)
    expect((await wb.userData()).saves).toBe(t.saves)
    expect(await wb.legacyTask()).toBe(false)
    expect(await wb.isGameRunning()).toBe(false)
    mkdirSync(path.join(t.root, 'legacy'), { recursive: true })
    writeFileSync(path.join(t.root, 'legacy', 'WorldBoxSuiteAutoUpdater.task'), '')
    writeFileSync(path.join(t.root, 'game-running'), '')
    expect(await wb.legacyTask()).toBe(true)
    expect(await wb.isGameRunning()).toBe(true)
  })
})

describe('who updates the suite, on a real-looking PC', () => {
  it('stands back for WorldBox Studio, and takes over only once Studio\'s switch is off', async () => {
    const { t, sc } = setup({ studio: true, studioPack: true })
    expect((await managerView(sc, t.ctx)).view).toMatchObject({ manager: 'studio', weAutoUpdate: false })
    let view = await setManager(sc, t.ctx, 'kestrels-nest')
    expect(view).toMatchObject({ handoffPending: true, weAutoUpdate: false })
    expect((await autoUpdate(sc, t.ctx, 'now')).ran).toBe(false)
    // the player turns Studio's switch off (Studio's file; the app never writes it)
    writeFileSync(path.join(t.studioData, 'settings.json'), JSON.stringify({ autoUpdateMods: false }))
    view = (await managerView(sc, t.ctx)).view
    expect(view).toMatchObject({ manager: 'kestrels-nest', weAutoUpdate: true })
  })

  it('refuses to update copies that are there while Studio is in charge, but installs missing ones', async () => {
    const { t, sc } = setup({ studio: true, studioPack: true, nml: true })
    const out = await installSuite(sc, t.ctx, ['CoreScale', 'SuiteHub'])
    expect(out.every(o => o.ok)).toBe(true)
    // make the installed copy differ from the pack: an update is due
    writeFileSync(path.join(t.modsDir, 'CoreScale', 'Code', 'extra.cs'), '// changed')
    const v = await modsView(sc, t.ctx)
    expect(v.status?.outdated).toBe(1)
    await expect(updateSuite(sc, t.ctx)).rejects.toThrow(/WorldBox Studio keeps/)
  })
})

describe('mods and profiles', () => {
  it('installs suite mods from the pack and switches them with NML\'s compile records, never moving folders', async () => {
    const { t, sc } = setup({ studio: true, studioPack: true, nml: true })
    await installSuite(sc, t.ctx, ['CoreScale', 'LivingWorld', 'SuiteHub'])
    let mods = (await installedMods(sc, t.ctx))!
    expect(mods.map(m => m.uid).sort()).toEqual(['DEV_3HZ_WORLDBOX_CORESCALE', 'DEV_3HZ_WORLDBOX_LIVINGWORLD', 'DEV_3HZ_WORLDBOX_SUITEHUB'])
    expect(mods.every(m => m.enabled && m.suite)).toBe(true)
    await applyEnabledSet(sc, t.ctx, new Set(['DEV_3HZ_WORLDBOX_SUITEHUB']))
    mods = (await installedMods(sc, t.ctx))!
    expect(mods.filter(m => m.enabled).map(m => m.uid)).toEqual(['DEV_3HZ_WORLDBOX_SUITEHUB'])
    const rec = await readRecordsFile(t.nmlDir)
    expect(rec.records.DEV_3HZ_WORLDBOX_CORESCALE.disabled).toBe(true)
    expect(existsSync(path.join(t.modsDir, 'CoreScale', 'mod.json'))).toBe(true)
  })

  it('puts back a suite install the last run was closed in the middle of, on start, never while WorldBox runs', async () => {
    const { t, sc } = setup({ studio: true, studioPack: true, nml: true })
    await installSuite(sc, t.ctx, ['CoreScale'])
    const target = path.join(t.modsDir, 'CoreScale')
    const old = readFileSync(path.join(target, 'mod.json'), 'utf8')
    // closed half way through an update: the new mod.json is in, the old one sits in the journal's old/
    const op = path.join(t.game, '.worldbox-studio-staging', 'op-1')
    mkdirSync(path.join(op, 'old'), { recursive: true })
    writeFileSync(path.join(op, 'old', 'mod.json'), old)
    writeFileSync(path.join(target, 'mod.json'), '{"name":"half-new"}')
    writeFileSync(path.join(op, 'journal.json'), JSON.stringify({ target, folder: 'CoreScale', phase: 'swapping', movedOut: ['mod.json'], movedIn: ['mod.json'] }))
    // and a NeoModLoader download that never got moved into place
    const g = (await sc.wb.game())!
    mkdirSync(g.nativeModsDir, { recursive: true })
    const download = `${g.nmlDll}.download-1-2`
    writeFileSync(download, 'part')

    writeFileSync(path.join(t.root, 'game-running'), '')
    expect(await recoverModWork(sc, t.ctx)).toEqual([])
    expect(existsSync(op)).toBe(true)
    rmSync(path.join(t.root, 'game-running'))
    expect(await recoverModWork(sc, t.ctx)).toEqual(['CoreScale'])
    expect(readFileSync(path.join(target, 'mod.json'), 'utf8')).toBe(old)
    expect(existsSync(path.join(t.game, '.worldbox-studio-staging'))).toBe(false)
    expect(existsSync(download)).toBe(false)
  })

  it('runs mod changes asked for at the same time one after the other', async () => {
    const { t, sc } = setup({ studio: true, studioPack: true, nml: true })
    // each install first undoes half-done ones: one asked for while another is copying would
    // undo that one's files
    let firstDone = false
    const first = installSuite(sc, t.ctx, ['CoreScale', 'LivingWorld']).finally(() => { firstDone = true })
    const staging = path.join(t.game, '.worldbox-studio-staging')
    while (!firstDone && !existsSync(staging)) await new Promise(r => setImmediate(r))
    const second = installSuite(sc, t.ctx, ['SuiteHub'])
    const out = [...await first, ...await second]
    expect(out.every(o => o.ok)).toBe(true)
    expect(modWorkRunning()).toEqual([])
    expect((await installedMods(sc, t.ctx))!.map(m => m.uid).sort()).toEqual(['DEV_3HZ_WORLDBOX_CORESCALE', 'DEV_3HZ_WORLDBOX_LIVINGWORLD', 'DEV_3HZ_WORLDBOX_SUITEHUB'])
    expect(existsSync(path.join(t.game, '.worldbox-studio-staging'))).toBe(false)
  })

  it('makes "My mods" from what is on, switches to Vanilla and back, and takes in-game changes', async () => {
    const { t, sc } = setup({ studio: true, studioPack: true, nml: true })
    await installSuite(sc, t.ctx, ['CoreScale', 'LivingWorld', 'SuiteHub'])
    const p = wbProfiles({
      installed: () => installedMods(sc, t.ctx),
      applyEnabled: (on) => applyEnabledSet(sc, t.ctx, on),
      installSuite: async () => ({ installed: [], failed: [] }),
      suiteUids: async () => new Set(),
      playerLog: async () => null,
    })
    const list = await p.list(t.ctx)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: 'My mods', mods: 3, enabledMods: 3 })
    expect(list[0].missingMods).toBeUndefined()
    const mine = list[0].id
    await p.activate(null, t.ctx)
    expect((await installedMods(sc, t.ctx))!.some(m => m.enabled)).toBe(false)
    await p.activate(mine, t.ctx)
    expect((await installedMods(sc, t.ctx))!.every(m => m.enabled)).toBe(true)
    // the player switches LivingWorld off in the game's Mod Manager
    await applyEnabledSet(sc, t.ctx, new Set(['DEV_3HZ_WORLDBOX_CORESCALE', 'DEV_3HZ_WORLDBOX_SUITEHUB']))
    const mods = await p.mods(mine, t.ctx)
    expect(mods.find(m => m.id === 'DEV_3HZ_WORLDBOX_LIVINGWORLD')?.enabled).toBe(false)
    const spec = await p.exportSpec(mine, t.ctx)
    expect(spec.mods.every(m => m.source === 'local')).toBe(true)
    // a profile's mods that aren't on this PC (one brought over from another app) are counted
    const gone = wbProfiles({
      installed: async () => ((await installedMods(sc, t.ctx)) || []).filter(m => m.uid !== 'DEV_3HZ_WORLDBOX_CORESCALE'),
      applyEnabled: async () => undefined,
      installSuite: async () => ({ installed: [], failed: [] }),
      suiteUids: async () => new Set(),
      playerLog: async () => null,
    })
    expect((await gone.list(t.ctx)).find(x => x.id === mine)).toMatchObject({ missingMods: 1 })
  })
})

describe('suite mod settings', () => {
  it('lists each installed suite mod\'s settings, keeps floats as floats and fills in every field', async () => {
    const { t, sc } = setup({ studio: true, studioPack: true, nml: true })
    await installSuite(sc, t.ctx, ['CoreScale', 'SuiteHub'])
    const cfg = wbConfigs(sc)
    const files = await cfg.files!(null, t.ctx)
    const core = files.find(f => f.id === 'CoreScale.corescale_config')!
    expect(core.label).toBe('CoreScale')
    expect(core.schema?.fields.find(f => f.key === 'AutoTargetFps')).toMatchObject({ type: 'float', min: 15, max: 60 })
    expect(core.schema?.fields.find(f => f.key === 'HudKey')).toMatchObject({ type: 'enum' })
    const where = await cfg.resolve('CoreScale.corescale_config', null, t.ctx)
    expect(where).toBe(path.join(t.userData, 'mods_config', 'DEV_3HZ_WORLDBOX_CORESCALE', 'corescale_config.json'))
    const codec = cfg.codec!('CoreScale.corescale_config', null)!
    const text = codec.write('', { AutoTargetFps: '45', TurboMode: 'true', Detail: '3' })
    expect(text).toContain('"AutoTargetFps": 45.0')
    expect(text).toContain('"TurboMode": true')
    expect(text).toContain('"Detail": 3')
    expect(codec.read(text)).toMatchObject({ AutoTargetFps: '45', TurboMode: 'true', Detail: '3' })
    // locked while the game runs
    expect(await cfg.locked!('CoreScale.corescale_config', null, t.ctx)).toBeNull()
    writeFileSync(path.join(t.root, 'game-running'), '')
    expect(await cfg.locked!('CoreScale.corescale_config', null, t.ctx)).toMatch(/WorldBox is running/)
  })

  it('reads with the schema defaults when the file is new', async () => {
    const [schema] = await readConfigSchemas(path.join(SUITE_FIXTURE, 'mods', 'CoreScale'))
    expect(suiteCodec(schema).read('')).toMatchObject({ TurboMode: 'false', AutoTargetFps: '30', Theme: 'Dark' })
  })
})

describe('where the suite comes from', () => {
  it('picks the newest of Studio\'s copy and a download, and pulls mods/ out of a release zip', async () => {
    const { t, wb } = setup({ studio: true, studioPack: true })
    expect(availablePacks(wb.paths, t.ctx.dataDir).map(p => [p.from, p.version])).toEqual([['studio', '1.2.3']])
    // a newer release in the test tree
    const files: Array<{ name: string; data: Uint8Array }> = []
    const add = (rel: string, text: string) => files.push({ name: `Naftaliro-worldbox-suite-abc123/${rel}`, data: Buffer.from(text) })
    add('mods/SuiteHub/mod.json', JSON.stringify({ name: 'SuiteHub', author: 'x', version: '1.3.0', description: '', GUID: 'dev.3hz.worldbox.suitehub' }))
    add('mods/SuiteHub/Code/Main.cs', '// hub')
    add('app/package.json', '{}')
    const zip = writeZip(files)
    mkdirSync(path.join(t.root, 'suite-release'), { recursive: true })
    writeFileSync(path.join(t.root, 'suite-release', 'release.json'), JSON.stringify({ tag_name: 'v1.3.0', zipball_url: 'https://api.github.com/repos/Naftaliro/worldbox-suite/zipball/v1.3.0' }))
    writeFileSync(path.join(t.root, 'suite-release', 'v1.3.0.zip'), zip)
    const r = await fetchLatestPack(t.ctx.dataDir, testFetch(path.join(t.root, 'suite-release')), null)
    expect(r).toMatchObject({ fresh: true, pack: { version: '1.3.0', from: 'download' } })
    expect(existsSync(path.join(r.pack.dir, 'app'))).toBe(false)
    expect(availablePacks(wb.paths, t.ctx.dataDir)[0]).toMatchObject({ from: 'download', version: '1.3.0' })
    expect((await fetchLatestPack(t.ctx.dataDir, testFetch(path.join(t.root, 'suite-release')), null)).fresh).toBe(false)
    const dest = path.join(t.root, 'x')
    expect(extractSuite(zip, dest)).toBe(2)
  })
})

describe('save slots', () => {
  function world(t: Tree, slot: number) {
    writeSlot(t.saves, slot, generateTemplateWorld('template:archipelago'), { snapshotsRoot: path.join(t.root, 'ignored') })
  }

  it('lists worlds with their facts, snapshots them and restores into the same slot', async () => {
    const { t, wb } = setup()
    world(t, 3)
    const d = { savesDir: t.saves, autosavesDir: path.join(t.userData, 'autosaves'), snapshotsRoot: path.join(t.ctx.dataDir, 'slot-snapshots'), keep: 20 }
    const v = await slotsView(wb, d, {})
    expect(v.slots.map(s => s.slot)).toEqual([3])
    expect(v.slots[0].name).toBe('Template: Island Archipelago')
    const snap = await snapshotNow(wb, d, 3)
    expect(snap.snapshot).toMatch(/^save3\//)
    const before = readFileSync(path.join(t.saves, 'save3', 'map.wbox'))
    writeSlot(t.saves, 3, generateTemplateWorld('template:pangaea'), { snapshotsRoot: path.join(t.root, 'ignored') })
    const r = await restoreSnapshot(wb, d, snap.snapshot, 3, false)
    expect(r.snapshot).toMatch(/^save3\//)
    expect(readFileSync(path.join(t.saves, 'save3', 'map.wbox')).equals(before)).toBe(true)
  })

  it('never fills an empty slot, and asks first while the game runs', async () => {
    const { t, wb } = setup()
    world(t, 3)
    const d = { savesDir: t.saves, autosavesDir: path.join(t.userData, 'autosaves'), snapshotsRoot: path.join(t.ctx.dataDir, 'slot-snapshots'), keep: 20 }
    const snap = await snapshotNow(wb, d, 3)
    await expect(restoreSnapshot(wb, d, snap.snapshot, 4, false)).rejects.toThrow(/Slot 4 is empty/)
    expect(existsSync(path.join(t.saves, 'save4'))).toBe(false)
    await expect(restoreAutosave(wb, d, 'auto1', 5, false)).rejects.toThrow(/Slot 5 is empty/)
    writeFileSync(path.join(t.root, 'game-running'), '')
    await expect(restoreSnapshot(wb, d, snap.snapshot, 3, false)).rejects.toMatchObject({ code: 'game-running' })
  })

  it('refuses the slot the running game most likely has open', async () => {
    const { t, wb } = setup()
    world(t, 2)
    world(t, 3)
    const d = { savesDir: t.saves, autosavesDir: path.join(t.userData, 'autosaves'), snapshotsRoot: path.join(t.ctx.dataDir, 'slot-snapshots'), keep: 20 }
    const snap = await snapshotNow(wb, d, 3)
    writeFileSync(path.join(t.root, 'game-running'), '')
    await slotsView(wb, d, {}) // notices the game starting
    await new Promise(r => setTimeout(r, 20))
    world(t, 3) // the game saves slot 3
    await expect(restoreSnapshot(wb, d, snap.snapshot, 3, true)).rejects.toMatchObject({ code: 'open-in-game' })
  })
})

describe('bringing WorldBox Studio\'s things over', () => {
  function studioFiles(t: Tree) {
    writeFileSync(path.join(t.studioData, 'settings.json'), JSON.stringify({ autoUpdateMods: true, gameDir: 'C:\\Games\\worldbox', uninstalledSuite: ['DEV_3HZ_WORLDBOX_LIVINGWORLD'] }))
    writeFileSync(path.join(t.studioData, 'slots.json'), JSON.stringify({ snapshotKeep: 30 }))
    writeFileSync(path.join(t.studioData, 'mod-profiles.json'), JSON.stringify({
      version: 1,
      profiles: [
        { name: 'Classic Medieval', mods: ['DEV_3HZ_WORLDBOX_CORESCALE', 'DEV_3HZ_WORLDBOX_SUITEHUB'], exclusive: false, builtIn: true },
        { name: 'Just the hub', mods: ['DEV_3HZ_WORLDBOX_SUITEHUB'], exclusive: true },
      ],
      worldProfiles: { 'slot:save3': 'Just the hub' },
    }))
    const snap = path.join(t.studioData, 'slot-snapshots', 'save3', '2026-11-30T13-16-50-551Z')
    mkdirSync(snap, { recursive: true })
    writeFileSync(path.join(snap, 'manifest.json'), JSON.stringify({ slot: 3, created: '2026-11-30T13:16:50.551Z', name: 'Old world', reason: 'before editing', files: [] }))
    writeFileSync(path.join(snap, 'map.wbox'), 'x')
  }

  it('offers, copies once, never changes Studio\'s files, and undoes exactly', async () => {
    const { t, wb, sc } = setup({ studio: true, studioPack: true, nml: true })
    await installSuite(sc, t.ctx, ['CoreScale', 'SuiteHub'])
    studioFiles(t)
    const studioBefore = hashDir(t.studioData)
    const info = studioInfo(wb.paths)
    expect(info).toMatchObject({ installed: true, autoUpdate: true })
    const plan = planImport(info, t.ctx)
    expect(plan.offer).toBe(true)
    expect(plan.items.map(i => i.key)).toEqual(['snapshots', 'profiles', 'bindings', 'settings'])
    const deps = { installed: () => installedMods(sc, t.ctx), suiteUids: async () => new Set(['DEV_3HZ_WORLDBOX_CORESCALE', 'DEV_3HZ_WORLDBOX_SUITEHUB']) }
    await runImport(info, t.ctx, deps)
    expect(existsSync(path.join(t.ctx.dataDir, 'slot-snapshots', 'save3', '2026-11-30T13-16-50-551Z', 'manifest.json'))).toBe(true)
    const s = loadSettings(t.ctx.dataDir)
    expect(s).toMatchObject({ gameDir: 'C:\\Games\\worldbox', snapshotKeep: 30, uninstalledSuite: ['DEV_3HZ_WORLDBOX_LIVINGWORLD'] })
    expect(Object.keys(s.worldProfiles)).toEqual(['slot:save3'])
    const store = JSON.parse(readFileSync(path.join(t.ctx.dataDir, 'mod-profiles.json'), 'utf8'))
    const hub = store.profiles.find((p: { name: string }) => p.name === 'Just the hub')
    expect(hub.mods.filter((m: { enabled: boolean }) => m.enabled).map((m: { id: string }) => m.id)).toEqual(['DEV_3HZ_WORLDBOX_SUITEHUB'])
    // nothing new the second time
    expect(planImport(info, t.ctx).offer).toBe(false)
    expect((await runImport(info, t.ctx, deps)).items).toEqual([])
    expect(hashDir(t.studioData)).toBe(studioBefore)
    // undo
    const u = undoImport(t.ctx)
    expect(u.removed.length).toBeGreaterThan(0)
    expect(existsSync(path.join(t.ctx.dataDir, 'slot-snapshots', 'save3', '2026-11-30T13-16-50-551Z'))).toBe(false)
    const back = loadSettings(t.ctx.dataDir)
    expect(back.gameDir).toBeUndefined()
    expect(back.snapshotKeep).toBe(20)
    expect(back.uninstalledSuite).toEqual([])
    expect(back.worldProfiles).toEqual({})
    const after = JSON.parse(readFileSync(path.join(t.ctx.dataDir, 'mod-profiles.json'), 'utf8'))
    expect(after.profiles.some((p: { name: string }) => p.name === 'Just the hub')).toBe(false)
    expect(hashDir(t.studioData)).toBe(studioBefore)
  })

  it('keeps settings the player already set here', async () => {
    const { t, wb, sc } = setup({ studio: true, studioPack: true })
    studioFiles(t)
    saveSettings(t.ctx.dataDir, { gameDir: 'D:\\mine' })
    await runImport(studioInfo(wb.paths), t.ctx, { installed: () => installedMods(sc, t.ctx), suiteUids: async () => new Set() })
    expect(loadSettings(t.ctx.dataDir).gameDir).toBe('D:\\mine')
    undoImport(t.ctx)
    expect(loadSettings(t.ctx.dataDir).gameDir).toBe('D:\\mine')
  })
})
