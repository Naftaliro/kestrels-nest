// The old WorldBox Suite install (the PowerShell one from before WorldBox Studio), seen from
// Kestrel's Nest: its scheduled task (WorldBoxSuiteAutoUpdater) copies the suite's main branch
// into the game every 4 hours, and while it's there nobody else may update the suite mods
// (rule 1 in shared/manager.ts). This finds it (studio/legacy.ts, copied from Studio) and, only
// after the user confirms, removes the task, the old shortcuts and the old program files.
//
// Before anything goes, a full copy is kept in <game data>/legacy-backup/<stamp>/: the task's
// definition (task.xml, the file `schtasks /Create /XML` takes back), the whole old folder and
// the shortcuts, with a record.json that lists what was removed and how to put it back. The copy
// is checked (every file's size and sha256) before a single file is deleted. The old folder's
// local\ (worlds made with the old tools) is never deleted.
//
// Windows only: the old installer only ever ran there. With the test hook on, the "PC" is
// <test root>/legacy/ (LOCALAPPDATA, Desktop, Start Menu) and the task is a file.

import { createHash } from 'crypto'
import { execFile } from 'child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import path from 'path'
import { app, shell } from 'electron'
import type { CoreContext } from '../../../shared/games/types'
import { BRAND } from '../../../shared/brand'
import type { WbPaths } from './env'
import {
  applyCleanup, describeAction, detectLegacy, planCleanup, LEGACY_FOLDER_NAME, LEGACY_TASK,
  type LegacyAction, type LegacyDeps, type LegacyFinding,
} from './studio/legacy'

export interface LegacyView {
  // what the card lists before asking
  steps: string[]
  // the old program files are there (the "also delete them" choice)
  hasCode: boolean
  // worlds or settings made with the old tools that stay where they are
  keptLocal: boolean
  task: boolean
  folder: string | null
  // the last clean-up, if there was one
  last: LegacyRecordSummary | null
}

export interface LegacyRecordSummary { at: string; backupDir: string; removed: string[]; failed: string[] }

export interface LegacyRecord extends LegacyRecordSummary {
  by: string
  task: { name: string; xml: string | null } | null
  folder: string | null
  copiedFolder: string | null
  shortcuts: Array<{ from: string; copy: string; target: string | null }>
  files: number
  bytes: number
  kept: string[]
  howToPutBack: string[]
}

const recordFile = (dataDir: string) => path.join(dataDir, 'legacy-cleanup.json')
export const legacyBackupRoot = (dataDir: string) => path.join(dataDir, 'legacy-backup')

function runSchtasks(args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise(resolve => {
    execFile('schtasks.exe', args, { windowsHide: true, timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? Number((err as NodeJS.ErrnoException).code) : 1) : 0
      resolve({ code, stdout: String(stdout ?? '') })
    })
  })
}

// Electron throws when Windows can't say where the Desktop is (a broken OneDrive redirect)
function desktopDir(): string {
  try { return app.getPath('desktop') } catch { return path.join(process.env.USERPROFILE || app.getPath('home'), 'Desktop') }
}

// The real PC, or the fake one in the test tree: <test>/legacy/{WorldBoxSuite, Desktop,
// Programs}, the task is <test>/legacy/WorldBoxSuiteAutoUpdater.task (its text is the task's
// XML; empty = the old updater's), a shortcut's text is where it points
export function legacyDeps(paths: WbPaths): LegacyDeps {
  const fsDeps = {
    exists: existsSync,
    readText: (p: string) => { try { return readFileSync(p, 'utf-8') } catch { return null } },
    listDir: (p: string) => readdirSync(p),
    remove: (p: string) => rmSync(p, { recursive: true, force: true }),
  }
  if (paths.test) {
    const base = path.dirname(paths.testLegacyTask!)
    const task = paths.testLegacyTask!
    return {
      ...fsDeps,
      env: { LOCALAPPDATA: base },
      desktopDir: path.join(base, 'Desktop'),
      programsDir: path.join(base, 'Programs'),
      schtasks: async (args) => {
        if (args[0] === '/Query') {
          if (!existsSync(task)) return { code: 1, stdout: '' }
          const text = readFileSync(task, 'utf-8')
          return { code: 0, stdout: text.trim() ? text : `<Task><Actions><Exec><Command>powershell.exe</Command><Arguments>-File "${path.join(base, LEGACY_FOLDER_NAME, 'scripts', 'auto_update.ps1')}"</Arguments></Exec></Actions></Task>` }
        }
        if (args[0] === '/Delete') {
          if (!existsSync(task)) return { code: 1, stdout: '' }
          rmSync(task, { force: true })
          return { code: 0, stdout: '' }
        }
        return { code: 1, stdout: '' }
      },
      shortcutTarget: (lnk) => { try { return readFileSync(lnk, 'utf-8').trim() || null } catch { return null } },
    }
  }
  return {
    ...fsDeps,
    env: process.env,
    desktopDir: desktopDir(),
    programsDir: path.join(process.env.APPDATA || path.join(paths.home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    schtasks: runSchtasks,
    shortcutTarget: (lnk) => { try { return shell.readShortcutLink(lnk).target || null } catch { return null } },
  }
}

const supported = (paths: WbPaths) => paths.platform === 'win32' && (paths.test ? process.platform === 'win32' : true)

function localHasFiles(root: string): boolean {
  const local = path.join(root, 'local')
  const walk = (d: string): boolean => {
    let names: string[] = []
    try { names = readdirSync(d) } catch { return false }
    for (const n of names) {
      const p = path.join(d, n)
      try { if (statSync(p).isDirectory() ? walk(p) : true) return true } catch { /* gone */ }
    }
    return false
  }
  return existsSync(local) && walk(local)
}

export function readLegacyRecord(dataDir: string): LegacyRecord | null {
  try {
    const r = JSON.parse(readFileSync(recordFile(dataDir), 'utf-8'))
    return r && typeof r.at === 'string' && typeof r.backupDir === 'string' ? r as LegacyRecord : null
  } catch { return null }
}

export async function legacyView(paths: WbPaths, ctx: CoreContext, opts: { removeCode?: boolean } = {}): Promise<LegacyView | null> {
  if (!supported(paths)) return null
  const rec = readLegacyRecord(ctx.dataDir)
  const last = rec ? { at: rec.at, backupDir: rec.backupDir, removed: rec.removed, failed: rec.failed } : null
  const finding = await detectLegacy(legacyDeps(paths))
  if (!finding) return last ? { steps: [], hasCode: false, keptLocal: false, task: false, folder: null, last } : null
  const steps = planCleanup(finding, { removeCode: opts.removeCode !== false }).map(describeAction)
  return {
    steps, hasCode: finding.codeEntries.length > 0, keptLocal: !!finding.root && localHasFiles(finding.root),
    task: finding.task, folder: finding.root, last,
  }
}

// every file under a folder with its size and sha256, relative paths with /
function manifest(dir: string): Map<string, { size: number; sha256: string }> {
  const out = new Map<string, { size: number; sha256: string }>()
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = path.join(d, n)
      const st = statSync(p)
      if (st.isDirectory()) walk(p)
      else if (st.isFile()) out.set(path.relative(dir, p).split(path.sep).join('/'), { size: st.size, sha256: createHash('sha256').update(readFileSync(p)).digest('hex') })
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

// The copy that comes first: task.xml, folder/, shortcuts/. Throws (and nothing is removed)
// when the copy doesn't match the original file for file
async function backUp(deps: LegacyDeps, finding: LegacyFinding, into: string): Promise<{ xml: string | null; files: number; bytes: number; shortcuts: LegacyRecord['shortcuts'] }> {
  mkdirSync(into, { recursive: true })
  let xml: string | null = null
  if (finding.task) {
    const q = await deps.schtasks(['/Query', '/TN', LEGACY_TASK, '/XML'])
    if (q.code !== 0 || !/<Task[\s>]/.test(q.stdout)) throw new Error("Windows didn't give the old task's definition, so nothing was removed.")
    xml = 'task.xml'
    writeFileSync(path.join(into, xml), q.stdout)
  }
  let files = 0
  let bytes = 0
  if (finding.root && existsSync(finding.root)) {
    const to = path.join(into, 'folder')
    cpSync(finding.root, to, { recursive: true, preserveTimestamps: true, errorOnExist: false, force: true })
    const a = manifest(finding.root)
    const b = manifest(to)
    for (const [rel, m] of a) {
      const c = b.get(rel)
      if (!c || c.size !== m.size || c.sha256 !== m.sha256) throw new Error(`The copy of the old folder didn't match (${rel}), so nothing was removed.`)
      files++
      bytes += m.size
    }
    writeFileSync(path.join(into, 'folder-manifest.json'), JSON.stringify(Object.fromEntries(a), null, 1))
  }
  const shortcuts: LegacyRecord['shortcuts'] = []
  if (finding.shortcuts.length) {
    mkdirSync(path.join(into, 'shortcuts'), { recursive: true })
    finding.shortcuts.forEach((s, i) => {
      const copy = path.join('shortcuts', `${i + 1}-${path.basename(s)}`)
      cpSync(s, path.join(into, copy))
      shortcuts.push({ from: s, copy, target: deps.shortcutTarget(s) })
    })
  }
  return { xml, files, bytes, shortcuts }
}

export interface LegacyCleanupResult { removed: string[]; failed: string[]; kept: string[]; backupDir: string }

export async function legacyCleanup(paths: WbPaths, ctx: CoreContext, opts: { removeCode?: boolean } = {}): Promise<LegacyCleanupResult> {
  if (!supported(paths)) throw new Error('There is nothing to clean up on this system.')
  const deps = legacyDeps(paths)
  const finding = await detectLegacy(deps)
  if (!finding) throw new Error('The old WorldBox Suite install is already gone.')
  const actions: LegacyAction[] = planCleanup(finding, { removeCode: opts.removeCode !== false })
  if (!actions.length) throw new Error('There is nothing of the old WorldBox Suite left to remove.')

  const backupDir = path.join(legacyBackupRoot(ctx.dataDir), stamp())
  let copy: Awaited<ReturnType<typeof backUp>>
  try {
    copy = await backUp(deps, finding, backupDir)
  } catch (e) {
    rmSync(backupDir, { recursive: true, force: true })
    throw e
  }

  const res = await applyCleanup(actions, deps, finding, { dryRun: false })
  const kept: string[] = []
  // nothing but install_info.json and an empty local\ left: the folder itself goes too
  if (finding.root && existsSync(finding.root)) {
    const left = readdirSync(finding.root)
    const onlyLeftovers = left.every(n => n === 'install_info.json' || (n === 'local' && !localHasFiles(finding.root!)))
    if (opts.removeCode !== false && res.failed.length === 0 && onlyLeftovers) {
      try { rmSync(finding.root, { recursive: true, force: true }) } catch { /* left for next time */ }
    }
    if (existsSync(finding.root) && localHasFiles(finding.root)) kept.push(`Worlds and settings made with the old tools stay in ${path.join(finding.root, 'local')}.`)
  }
  const removed = res.done.map(describeAction)
  if (finding.root && !existsSync(finding.root)) removed.push(`Remove the old folder ${finding.root}`)
  const failed = res.failed.map(f => `${describeAction(f.action)}: ${f.error}`)

  const record: LegacyRecord = {
    at: new Date().toISOString(),
    by: BRAND.name,
    backupDir,
    task: finding.task ? { name: LEGACY_TASK, xml: copy.xml } : null,
    folder: finding.root,
    copiedFolder: finding.root ? 'folder' : null,
    shortcuts: copy.shortcuts,
    files: copy.files,
    bytes: copy.bytes,
    removed,
    failed,
    kept,
    howToPutBack: [
      ...(copy.xml ? [`The task: schtasks /Create /TN ${LEGACY_TASK} /XML "${path.join(backupDir, copy.xml)}"`] : []),
      ...(finding.root ? [`The folder: copy "${path.join(backupDir, 'folder')}" back to "${finding.root}"`] : []),
      ...(copy.shortcuts.length ? [`The shortcuts: copy them from "${path.join(backupDir, 'shortcuts')}" back to where "from" says`] : []),
    ],
  }
  writeFileSync(path.join(backupDir, 'record.json'), JSON.stringify(record, null, 2))
  writeFileSync(recordFile(ctx.dataDir), JSON.stringify(record, null, 2))
  return { removed, failed, kept, backupDir }
}
