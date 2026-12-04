// The old WorldBox Suite install (before this app): the PowerShell installer put a Python
// "WorldBox Studio" in %LOCALAPPDATA%\WorldBoxSuite, Desktop and Start Menu shortcuts to its
// WorldBox Studio.bat, and a scheduled task (WorldBoxSuiteAutoUpdater) that pulled the repo's
// main branch every 4 hours. This finds those pieces, and cleans them up when the user says so:
//  - the scheduled task goes (this app updates itself from signed releases instead)
//  - shortcuts go, but only ones that point into the old folder (the new app's Desktop
//    shortcut has the same name)
//  - the old mod profiles and per-world bindings are brought over
//  - optionally the old code (tools, scripts, python...) goes; local\ (stitched worlds,
//    backups) is always kept
// Windows only: the old installer only ever ran there.
// Everything that touches the PC comes in through LegacyDeps, so the tests use temp folders
// and a pretend schtasks.

import { win32 } from 'path'

export const LEGACY_TASK = 'WorldBoxSuiteAutoUpdater'
export const LEGACY_FOLDER_NAME = 'WorldBoxSuite'
export const LEGACY_SHORTCUT = 'WorldBox Studio.lnk'
export const LEGACY_START_MENU_FOLDER = 'WorldBox Suite'
// what the old installer copied into the folder; local\ and install_info.json are not in here
export const LEGACY_CODE_ENTRIES = ['tools', 'scripts', 'mods', 'expansions', 'python', 'WorldBox Studio.bat', 'install.bat', 'studio.ico', 'README.md', 'LICENSE', '.suite_sha']

export interface LegacyDeps {
  env: NodeJS.ProcessEnv
  // the Desktop folder (can be moved to OneDrive), and Start Menu\Programs
  desktopDir: string
  programsDir: string
  exists(p: string): boolean
  readText(p: string): string | null
  listDir(p: string): string[]
  remove(p: string): void
  // schtasks.exe with these arguments
  schtasks(args: string[]): Promise<{ code: number; stdout: string }>
  // where a .lnk points, null if it can't be read
  shortcutTarget(lnk: string): string | null
}

export interface LegacyConfig {
  profiles: Record<string, string[]>
  worldProfiles: Record<string, string>
}

export interface LegacyFinding {
  root: string | null
  gameDir?: string
  task: boolean
  shortcuts: string[]
  startMenuFolder?: string
  config?: LegacyConfig
  codeEntries: string[]
}

export type LegacyAction =
  | { kind: 'delete-task'; name: string }
  | { kind: 'delete-shortcut'; path: string }
  | { kind: 'delete-folder-if-empty'; path: string }
  | { kind: 'remove-code'; path: string }

const inside = (child: string, root: string) => {
  const c = win32.resolve(child).toLowerCase()
  const r = win32.resolve(root).toLowerCase().replace(/\\+$/, '')
  return c === r || c.startsWith(`${r}\\`)
}

function readConfig(text: string | null): LegacyConfig | undefined {
  if (!text) return undefined
  try {
    const cfg = JSON.parse(text.replace(/^﻿/, ''))
    const profiles: Record<string, string[]> = {}
    for (const [name, mods] of Object.entries(cfg?.profiles || {})) {
      if (typeof name === 'string' && Array.isArray(mods)) profiles[name] = mods.filter((m): m is string => typeof m === 'string')
    }
    const worldProfiles: Record<string, string> = {}
    for (const [save, prof] of Object.entries(cfg?.world_profiles || {})) {
      if (typeof prof === 'string') worldProfiles[save] = prof
    }
    return { profiles, worldProfiles }
  } catch {
    return undefined
  }
}

// The old updater's task: there, and running the old auto_update.ps1 (not someone else's task
// with the same name)
async function hasLegacyTask(deps: LegacyDeps): Promise<boolean> {
  try {
    const res = await deps.schtasks(['/Query', '/TN', LEGACY_TASK, '/XML'])
    return res.code === 0 && /auto_update\.ps1/i.test(res.stdout)
  } catch {
    return false
  }
}

export async function detectLegacy(deps: LegacyDeps): Promise<LegacyFinding | null> {
  const localAppData = deps.env.LOCALAPPDATA
  const candidate = localAppData ? win32.join(localAppData, LEGACY_FOLDER_NAME) : null
  const root = candidate && (deps.exists(win32.join(candidate, 'install_info.json')) || deps.exists(win32.join(candidate, 'WorldBox Studio.bat'))) ? candidate : null

  let gameDir: string | undefined
  if (root) {
    try {
      const info = JSON.parse((deps.readText(win32.join(root, 'install_info.json')) || '').replace(/^﻿/, ''))
      if (typeof info?.worldbox_dir === 'string') gameDir = info.worldbox_dir
    } catch { /* not there or not JSON */ }
  }

  const task = await hasLegacyTask(deps)

  // only shortcuts into the old folder (the new app makes a Desktop shortcut with the same name)
  const startMenuFolder = win32.join(deps.programsDir, LEGACY_START_MENU_FOLDER)
  const shortcuts = [win32.join(deps.desktopDir, LEGACY_SHORTCUT), win32.join(startMenuFolder, LEGACY_SHORTCUT)].filter(lnk => {
    if (!deps.exists(lnk)) return false
    const target = deps.shortcutTarget(lnk)
    const oldRoot = root || candidate
    return !!target && !!oldRoot && inside(target, oldRoot)
  })

  const config = root ? readConfig(deps.readText(win32.join(root, 'local', 'studio_config.json'))) : undefined
  const codeEntries = root ? LEGACY_CODE_ENTRIES.filter(e => deps.exists(win32.join(root, e))) : []

  if (!root && !task && shortcuts.length === 0) return null
  return {
    root,
    gameDir,
    task,
    shortcuts,
    startMenuFolder: deps.exists(startMenuFolder) ? startMenuFolder : undefined,
    config,
    codeEntries,
  }
}

export function planCleanup(f: LegacyFinding, opts: { removeCode: boolean }): LegacyAction[] {
  const actions: LegacyAction[] = []
  if (f.task) actions.push({ kind: 'delete-task', name: LEGACY_TASK })
  for (const s of f.shortcuts) actions.push({ kind: 'delete-shortcut', path: s })
  if (f.startMenuFolder && f.shortcuts.some(s => inside(s, f.startMenuFolder!))) actions.push({ kind: 'delete-folder-if-empty', path: f.startMenuFolder })
  if (opts.removeCode && f.root) for (const e of f.codeEntries) actions.push({ kind: 'remove-code', path: win32.join(f.root, e) })
  return actions
}

export interface CleanupResult {
  done: LegacyAction[]
  failed: { action: LegacyAction; error: string }[]
}

// dryRun: say what would happen, change nothing
export async function applyCleanup(actions: LegacyAction[], deps: LegacyDeps, finding: LegacyFinding, opts: { dryRun: boolean }): Promise<CleanupResult> {
  const result: CleanupResult = { done: [], failed: [] }
  for (const action of actions) {
    // nothing outside what was found gets touched, whatever the list says
    const allowed =
      action.kind === 'delete-task' ? action.name === LEGACY_TASK
      : action.kind === 'delete-shortcut' ? finding.shortcuts.includes(action.path)
      : action.kind === 'delete-folder-if-empty' ? action.path === finding.startMenuFolder
      : !!finding.root && LEGACY_CODE_ENTRIES.some(e => win32.join(finding.root!, e).toLowerCase() === action.path.toLowerCase())
    if (!allowed) { result.failed.push({ action, error: 'not part of the old install' }); continue }
    if (opts.dryRun) { result.done.push(action); continue }
    try {
      if (action.kind === 'delete-task') {
        const res = await deps.schtasks(['/Delete', '/TN', action.name, '/F'])
        if (res.code !== 0) throw new Error(`schtasks exited with ${res.code}`)
      } else if (action.kind === 'delete-folder-if-empty') {
        if (deps.exists(action.path) && deps.listDir(action.path).length === 0) deps.remove(action.path)
      } else {
        deps.remove(action.path)
      }
      result.done.push(action)
    } catch (err) {
      result.failed.push({ action, error: (err as Error).message })
    }
  }
  return result
}

// What the window shows before asking
export function describeAction(a: LegacyAction): string {
  switch (a.kind) {
    case 'delete-task': return 'Stop the old background updater (scheduled task)'
    case 'delete-shortcut': return `Remove the old shortcut ${a.path}`
    case 'delete-folder-if-empty': return `Remove the empty Start Menu folder ${a.path}`
    case 'remove-code': return `Delete the old program files ${a.path}`
  }
}
