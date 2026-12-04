// Removing the old WorldBox Suite updater through Kestrel's Nest, on the fake PC (testTree.ts):
// <root>/legacy/ stands for LOCALAPPDATA, the Desktop and the Start Menu, and the scheduled task
// is a file. Windows only, like the old installer (legacy.ts builds Windows paths).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTree, type Tree } from './testTree'
import { makeWbHost, forgetGame } from './host'
import { managerView, type SuiteContext } from './suite'
import { legacyCleanup, legacyView, readLegacyRecord } from './legacyLink'

const onWindows = describe.runIf(process.platform === 'win32')

let trees: Tree[] = []
afterEach(() => { for (const t of trees) t.cleanup(); trees = []; forgetGame() })

function setup(opts: { local?: boolean } = {}) {
  const t = makeTree({ studio: true })
  trees.push(t)
  forgetGame()
  const base = path.join(t.root, 'legacy')
  const root = path.join(base, 'WorldBoxSuite')
  mkdirSync(path.join(root, 'scripts'), { recursive: true })
  mkdirSync(path.join(root, 'tools', 'studio'), { recursive: true })
  mkdirSync(path.join(root, 'mods', 'SuiteHub'), { recursive: true })
  mkdirSync(path.join(root, 'local'), { recursive: true })
  writeFileSync(path.join(root, 'scripts', 'auto_update.ps1'), '# pulls main every 4 hours')
  writeFileSync(path.join(root, 'tools', 'studio', 'app.py'), 'print(1)')
  writeFileSync(path.join(root, 'mods', 'SuiteHub', 'mod.json'), '{"version":"1.2.3"}')
  writeFileSync(path.join(root, 'WorldBox Studio.bat'), '@echo off')
  writeFileSync(path.join(root, 'install_info.json'), '{ "worldbox_dir": "C:\\\\Steam\\\\worldbox" }')
  if (opts.local !== false) {
    mkdirSync(path.join(root, 'local', 'output'), { recursive: true })
    writeFileSync(path.join(root, 'local', 'output', 'my_world.wbox'), 'keep me')
  }
  writeFileSync(path.join(base, 'WorldBoxSuiteAutoUpdater.task'), '')
  mkdirSync(path.join(base, 'Desktop'), { recursive: true })
  writeFileSync(path.join(base, 'Desktop', 'WorldBox Studio.lnk'), path.join(root, 'WorldBox Studio.bat'))
  // the new Studio's shortcut in the Start Menu (points elsewhere): never touched
  mkdirSync(path.join(base, 'Programs', 'WorldBox Suite'), { recursive: true })
  writeFileSync(path.join(base, 'Programs', 'WorldBox Suite', 'WorldBox Studio.lnk'), 'C:\\Programs\\worldbox-studio\\WorldBox Studio.exe')
  const wb = makeWbHost({}, t.env)
  const sc: SuiteContext = { wb, userAgent: 'test' }
  return { t, wb, sc, base, root }
}

onWindows('removing the old updater', () => {
  it('shows what would go, and changes nothing before it is asked', async () => {
    const { t, wb, sc, base } = setup()
    expect((await managerView(sc, t.ctx)).view.manager).toBe('legacy')
    const v = (await legacyView(wb.paths, t.ctx))!
    expect(v.task).toBe(true)
    expect(v.hasCode).toBe(true)
    expect(v.keptLocal).toBe(true)
    expect(v.steps.join('\n')).toMatch(/background updater/)
    expect(v.steps.join('\n')).toMatch(/Desktop/)
    expect(v.steps.join('\n')).not.toMatch(/Programs/)
    expect(existsSync(path.join(base, 'WorldBoxSuiteAutoUpdater.task'))).toBe(true)
    expect(v.last).toBeNull()
  })

  it('keeps a checked copy, then removes the task, the shortcut and the program files, and keeps local\\', async () => {
    const { t, wb, sc, base, root } = setup()
    const r = await legacyCleanup(wb.paths, t.ctx)
    expect(r.failed).toEqual([])
    expect(r.removed.join('\n')).toMatch(/background updater/)
    expect(r.kept.join(' ')).toMatch(/local/)
    // gone
    expect(existsSync(path.join(base, 'WorldBoxSuiteAutoUpdater.task'))).toBe(false)
    expect(existsSync(path.join(base, 'Desktop', 'WorldBox Studio.lnk'))).toBe(false)
    expect(existsSync(path.join(root, 'tools'))).toBe(false)
    expect(existsSync(path.join(root, 'scripts'))).toBe(false)
    // kept
    expect(readFileSync(path.join(root, 'local', 'output', 'my_world.wbox'), 'utf-8')).toBe('keep me')
    expect(existsSync(path.join(base, 'Programs', 'WorldBox Suite', 'WorldBox Studio.lnk'))).toBe(true)
    // the copy: the task's definition, the whole folder, the shortcut, a record
    expect(r.backupDir.startsWith(t.ctx.dataDir)).toBe(true)
    expect(readFileSync(path.join(r.backupDir, 'task.xml'), 'utf-8')).toMatch(/auto_update\.ps1/)
    expect(readFileSync(path.join(r.backupDir, 'folder', 'scripts', 'auto_update.ps1'), 'utf-8')).toMatch(/pulls main/)
    expect(readFileSync(path.join(r.backupDir, 'folder', 'local', 'output', 'my_world.wbox'), 'utf-8')).toBe('keep me')
    expect(existsSync(path.join(r.backupDir, 'shortcuts', '1-WorldBox Studio.lnk'))).toBe(true)
    const rec = readLegacyRecord(t.ctx.dataDir)!
    expect(rec).toMatchObject({ backupDir: r.backupDir, task: { name: 'WorldBoxSuiteAutoUpdater', xml: 'task.xml' }, folder: root })
    expect(rec.files).toBe(6)
    expect(rec.howToPutBack.join('\n')).toMatch(/schtasks \/Create/)
    // rule 1 no longer applies: WorldBox Studio is in charge now (it's installed, its switch on)
    expect(await wb.legacyTask()).toBe(false)
    expect((await managerView(sc, t.ctx)).view.manager).toBe('studio')
    // the card has nothing left to offer, and remembers when
    const v = (await legacyView(wb.paths, t.ctx))!
    expect(v.steps).toEqual([])
    expect(v.last?.backupDir).toBe(r.backupDir)
    await expect(legacyCleanup(wb.paths, t.ctx)).rejects.toThrow(/nothing|gone/i)
  })

  it('removes the whole folder when nothing of the player\'s is in it', async () => {
    const { t, wb, root } = setup({ local: false })
    const r = await legacyCleanup(wb.paths, t.ctx)
    expect(existsSync(root)).toBe(false)
    expect(r.removed.join('\n')).toMatch(/old folder/)
    expect(existsSync(path.join(r.backupDir, 'folder', 'install_info.json'))).toBe(true)
  })

  it('leaves the program files when asked to', async () => {
    const { t, wb, base, root } = setup()
    await legacyCleanup(wb.paths, t.ctx, { removeCode: false })
    expect(existsSync(path.join(base, 'WorldBoxSuiteAutoUpdater.task'))).toBe(false)
    expect(existsSync(path.join(root, 'tools', 'studio', 'app.py'))).toBe(true)
  })

  it('is not offered off Windows', async () => {
    const { t, wb } = setup()
    expect(await legacyView({ ...wb.paths, platform: 'linux' }, t.ctx)).toBeNull()
    await expect(legacyCleanup({ ...wb.paths, platform: 'linux' }, t.ctx)).rejects.toThrow(/nothing to clean up/)
  })
})
