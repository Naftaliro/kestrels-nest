import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { detectLegacy, planCleanup, applyCleanup, describeAction, LEGACY_TASK, type LegacyDeps } from './legacy'

// The old installer only ever ran on Windows, and legacy.ts builds Windows paths
const onWindows = describe.runIf(process.platform === 'win32')

// A pretend PC in a temp folder: LOCALAPPDATA, Desktop, Start Menu, and a schtasks that only
// remembers what it was asked
function pc(opts: { install?: boolean; task?: 'ours' | 'other' | 'none'; desktopTarget?: string | 'old'; startMenu?: boolean; config?: string } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'wbs-legacy-'))
  const localAppData = join(base, 'Local')
  const desktop = join(base, 'Desktop')
  const programs = join(base, 'Programs')
  const root = join(localAppData, 'WorldBoxSuite')
  for (const d of [localAppData, desktop, programs]) mkdirSync(d, { recursive: true })
  const targets = new Map<string, string>()
  if (opts.install !== false) {
    mkdirSync(join(root, 'tools', 'studio'), { recursive: true })
    mkdirSync(join(root, 'scripts'), { recursive: true })
    mkdirSync(join(root, 'local', 'output'), { recursive: true })
    writeFileSync(join(root, 'local', 'output', 'my_world.wbox'), 'keep me')
    writeFileSync(join(root, 'WorldBox Studio.bat'), '@echo off')
    writeFileSync(join(root, 'install_info.json'), '\uFEFF{ "worldbox_dir": "C:\\\\Steam\\\\worldbox", "studio_root": "x" }')
    if (opts.config !== undefined) writeFileSync(join(root, 'local', 'studio_config.json'), opts.config)
  }
  if (opts.desktopTarget) {
    const lnk = join(desktop, 'WorldBox Studio.lnk')
    writeFileSync(lnk, 'lnk')
    targets.set(lnk, opts.desktopTarget === 'old' ? join(root, 'WorldBox Studio.bat') : opts.desktopTarget)
  }
  if (opts.startMenu) {
    const lnk = join(programs, 'WorldBox Suite', 'WorldBox Studio.lnk')
    mkdirSync(join(programs, 'WorldBox Suite'))
    writeFileSync(lnk, 'lnk')
    targets.set(lnk, join(root, 'WorldBox Studio.bat'))
  }
  const calls: string[][] = []
  let taskThere = (opts.task ?? 'ours') !== 'none'
  const deps: LegacyDeps = {
    env: { LOCALAPPDATA: localAppData },
    desktopDir: desktop,
    programsDir: programs,
    exists: existsSync,
    readText: p => { try { return readFileSync(p, 'utf-8') } catch { return null } },
    listDir: p => readdirSync(p),
    remove: p => rmSync(p, { recursive: true, force: true }),
    schtasks: async (args) => {
      calls.push(args)
      if (args[0] === '/Query') {
        if (!taskThere) return { code: 1, stdout: '' }
        const run = opts.task === 'other' ? 'C:\\Tools\\backup.exe' : `-File "${join(root, 'scripts', 'auto_update.ps1')}"`
        return { code: 0, stdout: `<Task><Actions><Exec><Command>powershell.exe</Command><Arguments>${run}</Arguments></Exec></Actions></Task>` }
      }
      if (args[0] === '/Delete') { taskThere = false; return { code: 0, stdout: '' } }
      return { code: 1, stdout: '' }
    },
    shortcutTarget: lnk => targets.get(lnk) ?? null,
  }
  return { base, root, desktop, programs, deps, calls }
}

onWindows('detectLegacy', () => {
  it('finds nothing on a PC that never had the old install', async () => {
    const p = pc({ install: false, task: 'none' })
    expect(await detectLegacy(p.deps)).toBeNull()
  })

  it('finds the folder, the task, both shortcuts and the old profiles', async () => {
    const p = pc({
      desktopTarget: 'old', startMenu: true,
      config: JSON.stringify({ profiles: { 'Classic Medieval': ['SuiteHub', 'CoreScale'], Broken: 'x' }, world_profiles: { 'slots:save1_map.wbox': 'Classic Medieval', bad: 3 } }),
    })
    const f = (await detectLegacy(p.deps))!
    expect(f.root).toBe(p.root)
    expect(f.gameDir).toBe('C:\\Steam\\worldbox')
    expect(f.task).toBe(true)
    expect(f.shortcuts).toHaveLength(2)
    expect(f.config).toEqual({ profiles: { 'Classic Medieval': ['SuiteHub', 'CoreScale'] }, worldProfiles: { 'slots:save1_map.wbox': 'Classic Medieval' } })
    expect(f.codeEntries).toEqual(expect.arrayContaining(['tools', 'scripts', 'WorldBox Studio.bat']))
    expect(f.codeEntries).not.toContain('local')
  })

  it("leaves the new app's own shortcut and someone else's task alone", async () => {
    const p = pc({ desktopTarget: 'C:\\Users\\a\\AppData\\Local\\Programs\\worldbox-studio\\WorldBox Studio.exe', task: 'other' })
    const f = (await detectLegacy(p.deps))!
    expect(f.shortcuts).toEqual([])
    expect(f.task).toBe(false)
  })
})

onWindows('cleanup', () => {
  it('a dry run lists everything and changes nothing', async () => {
    const p = pc({ desktopTarget: 'old', startMenu: true })
    const f = (await detectLegacy(p.deps))!
    const actions = planCleanup(f, { removeCode: true })
    expect(actions.map(a => a.kind)).toEqual(expect.arrayContaining(['delete-task', 'delete-shortcut', 'delete-folder-if-empty', 'remove-code']))
    const res = await applyCleanup(actions, p.deps, f, { dryRun: true })
    expect(res.done).toHaveLength(actions.length)
    expect(p.calls.filter(c => c[0] === '/Delete')).toEqual([])
    expect(existsSync(join(p.desktop, 'WorldBox Studio.lnk'))).toBe(true)
    expect(existsSync(join(p.root, 'tools'))).toBe(true)
    for (const a of actions) expect(describeAction(a)).toMatch(/\S/)
  })

  it('removes the task, the old shortcuts and the old code, and keeps local\\', async () => {
    const p = pc({ desktopTarget: 'old', startMenu: true })
    const f = (await detectLegacy(p.deps))!
    const res = await applyCleanup(planCleanup(f, { removeCode: true }), p.deps, f, { dryRun: false })
    expect(res.failed).toEqual([])
    expect(p.calls).toContainEqual(['/Delete', '/TN', LEGACY_TASK, '/F'])
    expect(existsSync(join(p.desktop, 'WorldBox Studio.lnk'))).toBe(false)
    expect(existsSync(join(p.programs, 'WorldBox Suite'))).toBe(false)
    expect(existsSync(join(p.root, 'tools'))).toBe(false)
    expect(existsSync(join(p.root, 'WorldBox Studio.bat'))).toBe(false)
    expect(readFileSync(join(p.root, 'local', 'output', 'my_world.wbox'), 'utf-8')).toBe('keep me')
    expect(existsSync(join(p.root, 'install_info.json'))).toBe(true)
    // nothing left to find but the kept folder
    const again = (await detectLegacy(p.deps))!
    expect(again.task).toBe(false)
    expect(again.shortcuts).toEqual([])
  })

  it('keeps the old code unless asked, and a Start Menu folder with other things in it', async () => {
    const p = pc({ startMenu: true })
    writeFileSync(join(p.programs, 'WorldBox Suite', 'Something else.lnk'), 'x')
    const f = (await detectLegacy(p.deps))!
    await applyCleanup(planCleanup(f, { removeCode: false }), p.deps, f, { dryRun: false })
    expect(existsSync(join(p.root, 'tools'))).toBe(true)
    expect(existsSync(join(p.programs, 'WorldBox Suite', 'Something else.lnk'))).toBe(true)
  })

  it("won't touch anything that wasn't found, even if the list asks", async () => {
    const p = pc({})
    const f = (await detectLegacy(p.deps))!
    const outside = join(p.base, 'Desktop')
    const res = await applyCleanup([
      { kind: 'remove-code', path: join(p.root, 'local') },
      { kind: 'delete-shortcut', path: join(outside, 'Important.lnk') },
      { kind: 'delete-task', name: 'SomethingElse' },
      { kind: 'delete-folder-if-empty', path: outside },
    ], p.deps, f, { dryRun: false })
    expect(res.done).toEqual([])
    expect(res.failed).toHaveLength(4)
    expect(existsSync(join(p.root, 'local', 'output', 'my_world.wbox'))).toBe(true)
    expect(existsSync(outside)).toBe(true)
  })
})
