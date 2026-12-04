// Reads WorldBox's Player.log (and the game's own error_*.log crash reports from this session)
// and turns it into per-mod health plus a list of problems a person can act on.
//
// Signals used (from NeoModLoader's log calls):
//   "[NeoModLoader] Loading NeoModLoader.dll"             NML ran, so Experimental Mode is on
//   "[NeoModLoader] Assembly: NeoModLoader, Version=x"     NML version
//   "[NML]: NeoModLoader Version: <commit>"                NML build commit
//   "NNN: Load Resources From Mod <Name> = t"              that mod compiled and loaded
//   "[NML]: Failed to compile mod <UID>:\n<errors>"        compile failure (error CSxxxx lines)
//   "[NML]: Failed to load mod <UID>: <reason>"            load failure
//   "[NML]: Mod <UID> has missing dependencies:" / "is incompatible with mods:" + indented list
//   "[NML]: <Name> has been disabled due to an (init |post init )?error"
//   "[NML]: Repeat Mod with <UID>, Only load one of them"
//   "[NML]: No mod.json file for folder <path> in Mods"
//   "[<Folder>] Loaded v<version>"                         suite mods' own startup line

import { logEndedCleanly } from './sessionEnd'
import { promises as fs } from 'fs'
import path from 'path'

export interface KnownMod {
  uid: string
  name: string
  folder?: string
  /** C# namespaces to blame stack frames on (defaults to folder and name without spaces) */
  namespaces?: string[]
}

export type ModHealth = 'ok' | 'failed' | 'runtime-errors' | 'warning' | 'not-loaded' | 'unknown'

export type IssueKind =
  | 'compile-error' | 'load-error' | 'missing-dependency' | 'incompatible' | 'disabled-by-error'
  | 'duplicate' | 'no-mod-json' | 'exception' | 'nml-error' | 'world-load-failed'

export interface LogIssue {
  kind: IssueKind
  modUid?: string
  title: string
  detail: string
  count: number
  source: string
  line?: number
}

export interface ModDiagnostics {
  uid: string
  name: string
  health: ModHealth
  loadedVersion?: string
  issues: number
}

export interface Diagnostics {
  found: boolean
  logPath: string
  sizeBytes: number
  totalLines: number
  modifiedAt?: number
  gameVersion?: string
  nml: { running: boolean; version?: string; commit?: string }
  workshopFolderMissing: boolean
  mods: ModDiagnostics[]
  issues: LogIssue[]
  tail: string[]
  /** Unity's shutdown block is in the log: the game closed normally (false while it's still running) */
  endedCleanly: boolean
}

const NML_CLASS_LIST_LINE = /^\[NeoModLoader\] [\w.`+<>[\],]+$/
const EXCEPTION_LINE = /^(?:Rethrow as )?([\w.`]*(?:Exception|Error))(?::\s*(.*))?$/
const STACK_LINE = /^\s*(?:at\s+)?(?:\(wrapper [^)]*\)\s*)?[\w.`<>+[\],|]+(?:\s*\([^)]*\))?\s*(?:\[0x[0-9a-f]+\])?\s*(?:\(at .*\)|in .*)?$/i

function namespacesFor(m: KnownMod): string[] {
  const ns = m.namespaces ?? [m.folder, m.name.replace(/\s+/g, '')].filter((x): x is string => !!x)
  return [...new Set(ns)].filter(n => n.length >= 3)
}

/** Which mod a stack frame belongs to, by namespace prefix */
function blameFrame(frame: string, mods: KnownMod[]): KnownMod | undefined {
  const f = frame.trim().replace(/^at\s+/, '').replace(/^\(wrapper [^)]*\)\s*/, '')
  for (const m of mods) {
    for (const ns of namespacesFor(m)) {
      if (f.startsWith(`${ns}.`) || f.includes(`DMD<${ns}.`) || f.includes(`/${ns}/`) || f.includes(`\\${ns}\\`)) return m
    }
  }
  return undefined
}

function findMod(mods: KnownMod[], token: string): KnownMod | undefined {
  const t = token.trim()
  return mods.find(m => m.uid === t) ?? mods.find(m => m.name === t) ?? mods.find(m => m.folder === t)
}

interface ScanState {
  issues: LogIssue[]
  loaded: Map<string, string | undefined>
  seenNml: { running: boolean; version?: string; commit?: string }
  gameVersion?: string
  workshopMissing: boolean
}

function addIssue(state: ScanState, issue: Omit<LogIssue, 'count'>): void {
  const same = state.issues.find(i => i.kind === issue.kind && i.modUid === issue.modUid && i.title === issue.title && i.detail === issue.detail)
  if (same) { same.count++; return }
  state.issues.push({ ...issue, count: 1 })
}

/** Collect indented / non-blank continuation lines after line i (NML multi-line messages). */
function continuation(lines: string[], i: number, max = 40, pred: (l: string) => boolean = l => l.trim() !== ''): string[] {
  const out: string[] = []
  for (let j = i + 1; j < lines.length && out.length < max; j++) {
    const l = lines[j]
    if (!pred(l)) break
    if (/^\[NML\]:|^\[NeoModLoader\]|^\d{3}: /.test(l)) break
    out.push(l.trimEnd())
  }
  return out
}

function scanPlayerLog(lines: string[], mods: KnownMod[], state: ScanState, source: string): void {
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const line = raw.trim()
    if (!line || NML_CLASS_LIST_LINE.test(line)) {
      const v = line.match(/^\[NeoModLoader\] Assembly: NeoModLoader, Version=([\d.]+)/)
      if (v) state.seenNml.version = v[1]
      continue
    }
    if (line.startsWith('[NeoModLoader] Loading NeoModLoader.dll')) { state.seenNml.running = true; continue }
    const asm = line.match(/^\[NeoModLoader\] Assembly: NeoModLoader, Version=([\d.]+)/)
    if (asm) { state.seenNml.version = asm[1]; state.seenNml.running = true; continue }
    const ver = line.match(/^Ver (\d+\.\d+(?:\.\d+)*)/)
    if (ver) { state.gameVersion = ver[1]; continue }

    const resLoad = line.match(/^(?:<color=\w+>)?\d{3}: Load Resources From Mod (.+?)\s+=\s+[\d.]+/)
    if (resLoad) {
      const m = findMod(mods, resLoad[1])
      const key = m?.uid ?? resLoad[1]
      if (!state.loaded.has(key)) state.loaded.set(key, undefined)
      continue
    }
    const selfLoaded = line.match(/^\[(\w+)\] (?:Loaded v([\w.\-]+)|Expansion loaded)/)
    if (selfLoaded) {
      const m = findMod(mods, selfLoaded[1])
      if (m) state.loaded.set(m.uid, selfLoaded[2] ?? state.loaded.get(m.uid))
    }

    if (line.startsWith('[NML]:')) {
      state.seenNml.running = true
      const msg = line.slice(6).trim()
      let m: RegExpMatchArray | null
      if ((m = msg.match(/^NeoModLoader Version: (\w+)/))) { state.seenNml.commit = m[1]; continue }
      if (msg.startsWith('Workshop folder not found')) { state.workshopMissing = true; continue }
      if ((m = msg.match(/^Failed to compile mod (\S+?)(?: with optional dependencies.*)?:?$/))) {
        const uid = m[1].replace(/:$/, '')
        const optionalOnly = msg.includes('with optional dependencies')
        const errs = continuation(lines, i, 60)
        addIssue(state, {
          kind: optionalOnly ? 'nml-error' : 'compile-error',
          modUid: findMod(mods, uid)?.uid ?? uid,
          title: optionalOnly ? `${uid} compiled only without its optional dependencies` : `${uid} failed to compile`,
          detail: errs.filter(e => /error CS\d+|warning CS\d+/.test(e) || errs.length < 10).slice(0, 30).join('\n'),
          source, line: i + 1,
        })
        continue
      }
      if ((m = msg.match(/^Failed to load mod (\S+?): (.*)$/))) {
        addIssue(state, { kind: 'load-error', modUid: findMod(mods, m[1])?.uid ?? m[1], title: `${m[1]} failed to load`, detail: m[2], source, line: i + 1 })
        continue
      }
      if ((m = msg.match(/^Mod (\S+) has missing dependencies:/))) {
        const deps = continuation(lines, i, 20, l => /^\s+\S/.test(l)).map(s => s.trim())
        addIssue(state, { kind: 'missing-dependency', modUid: findMod(mods, m[1])?.uid ?? m[1], title: `${m[1]} is missing required mods`, detail: deps.join('\n'), source, line: i + 1 })
        continue
      }
      if ((m = msg.match(/^Mod (\S+) is incompatible with mods:/))) {
        const deps = continuation(lines, i, 20, l => /^\s+\S/.test(l)).map(s => s.trim())
        addIssue(state, { kind: 'incompatible', modUid: findMod(mods, m[1])?.uid ?? m[1], title: `${m[1]} conflicts with other mods`, detail: deps.join('\n'), source, line: i + 1 })
        continue
      }
      if ((m = msg.match(/^(.+?) has been disabled due to an? ?(init |post init )?error/))) {
        const mod = findMod(mods, m[1])
        addIssue(state, { kind: 'disabled-by-error', modUid: mod?.uid ?? m[1], title: `${m[1]} was switched off after an error`, detail: msg, source, line: i + 1 })
        continue
      }
      if ((m = msg.match(/^Repeat Mod with (\S+?),/))) {
        addIssue(state, { kind: 'duplicate', modUid: findMod(mods, m[1])?.uid ?? m[1], title: `${m[1]} is installed twice; only one copy loads`, detail: msg, source, line: i + 1 })
        continue
      }
      if ((m = msg.match(/^No mod\.json file for folder (.+) in Mods$/))) {
        addIssue(state, { kind: 'no-mod-json', title: 'A folder in Mods has no mod.json', detail: m[1], source, line: i + 1 })
        continue
      }
      if ((m = msg.match(/^No valid mod component found in assembly .* for mod (\S+)$/))) {
        addIssue(state, { kind: 'load-error', modUid: findMod(mods, m[1])?.uid ?? m[1], title: `${m[1]} has no mod entry class`, detail: msg, source, line: i + 1 })
        continue
      }
    }

    const ex = line.match(EXCEPTION_LINE)
    if (ex && /Exception|Error$/.test(ex[1]) && !/^(Debug|Log)Error$/.test(ex[1])) {
      const stack = continuation(lines, i, 25, l => l.trim() !== '' && STACK_LINE.test(l))
      reportException(state, mods, ex[1], ex[2] ?? '', stack, source, i + 1)
    }
  }
}

/** Stack frames of the game reading a save: an exception here means it gave up on that world */
const WORLD_LOAD_FRAME = /\b(?:CoreSystemManager`?\d*\S*\.loadFromSave|SaveManager\.(?:loadWorld|loadData|startLoad)|MapBox\.loadWorld|SaveManager\.loadMapFromResources)\b|\.loadFromSave\s*\(/

function reportException(state: ScanState, mods: KnownMod[], type: string, message: string, stack: string[], source: string, line: number): void {
  if (stack.some(f => WORLD_LOAD_FRAME.test(f))) {
    const where = stack[0]?.trim().replace(/^at\s+/, '').replace(/\s*\(at .*\)$/, '').replace(/\s*\[0x[0-9a-f]+\].*$/i, '')
    addIssue(state, {
      kind: 'world-load-failed',
      title: 'A world failed to load, so WorldBox started a fresh one',
      detail: [`${type}${message ? `: ${message}` : ''}${where ? ` in ${where}` : ''}`, ...stack.map(s => `  ${s.trim()}`)].join('\n'),
      source, line,
    })
    return
  }
  let mod: KnownMod | undefined
  for (const f of stack) { mod = blameFrame(f, mods); if (mod) break }
  const where = stack[0]?.trim().replace(/^at\s+/, '').replace(/\s*\(at .*\)$/, '').replace(/\s*\[0x[0-9a-f]+\].*$/i, '')
  addIssue(state, {
    kind: 'exception',
    modUid: mod?.uid,
    title: `${type.split('.').pop()}${where ? ` in ${where}` : ''}`,
    detail: [`${type}${message ? `: ${message}` : ''}`, ...stack.map(s => `  ${s.trim()}`)].join('\n'),
    source, line,
  })
}

/** WorldBox's error_YYYY_MM_DD_HH_MM_SS.log format: "- error[n]: X" then "- stack:" lines */
function scanErrorLog(lines: string[], mods: KnownMod[], state: ScanState, source: string): void {
  for (let i = 0; i < lines.length; i++) {
    const gv = lines[i].match(/^Game Version: (\S+)/)
    if (gv && !state.gameVersion) state.gameVersion = gv[1]
    const m = lines[i].match(/^- error\[\d+\]: (.*)$/)
    if (!m) continue
    const ex = m[1].match(/^([\w.`]+?)(?::\s*(.*))?$/)
    let j = i + 1
    if (lines[j]?.startsWith('- stack:')) j++
    const stack: string[] = []
    while (j < lines.length && lines[j].trim() !== '' && !lines[j].startsWith('- ') && stack.length < 25) stack.push(lines[j++])
    reportException(state, mods, ex?.[1] ?? 'Error', ex?.[2] ?? m[1], stack, source, i + 1)
    i = j - 1
  }
}

export interface DiagnosticsInput {
  playerLog: string
  prevPlayerLog?: string
  errorLogsDir?: string
  mods: KnownMod[]
  /** How many crash reports from this session to include */
  maxErrorLogs?: number
}

export async function analyzePlayerLog(input: DiagnosticsInput): Promise<Diagnostics> {
  const state: ScanState = { issues: [], loaded: new Map(), seenNml: { running: false }, workshopMissing: false }
  let text: string | null = null
  let size = 0
  let mtime: number | undefined
  try {
    text = await fs.readFile(input.playerLog, 'utf8')
    const st = await fs.stat(input.playerLog)
    size = st.size
    mtime = st.mtimeMs
  } catch { /* no log yet */ }
  const lines = text ? text.split(/\r?\n/) : []
  if (text) scanPlayerLog(lines, input.mods, state, 'Player.log')

  // Crash reports written during this session: newer than the previous session's log
  if (input.errorLogsDir) {
    let since = 0
    if (input.prevPlayerLog) {
      try { since = (await fs.stat(input.prevPlayerLog)).mtimeMs } catch { /* first run */ }
    }
    try {
      const names = (await fs.readdir(input.errorLogsDir)).filter(n => /^error_.*\.log$/.test(n)).sort()
      const recent: string[] = []
      for (const n of names) {
        const p = path.join(input.errorLogsDir, n)
        try { if ((await fs.stat(p)).mtimeMs > since + 1000) recent.push(p) } catch { /* gone */ }
      }
      for (const p of recent.slice(-(input.maxErrorLogs ?? 3))) {
        const t = await fs.readFile(p, 'utf8')
        scanErrorLog(t.split(/\r?\n/), input.mods, state, path.basename(p))
      }
    } catch { /* no logs folder */ }
  }

  const failedKinds: IssueKind[] = ['compile-error', 'load-error', 'missing-dependency', 'incompatible', 'disabled-by-error']
  const mods: ModDiagnostics[] = input.mods.map(m => {
    const mine = state.issues.filter(i => i.modUid === m.uid)
    let health: ModHealth
    if (!text) health = 'unknown'
    else if (mine.some(i => failedKinds.includes(i.kind))) health = 'failed'
    else if (mine.some(i => i.kind === 'exception')) health = 'runtime-errors'
    else if (state.loaded.has(m.uid)) health = mine.length ? 'warning' : 'ok'
    else if (!state.seenNml.running) health = 'unknown'
    else health = 'not-loaded'
    return { uid: m.uid, name: m.name, health, loadedVersion: state.loaded.get(m.uid), issues: mine.reduce((a, i) => a + i.count, 0) }
  })

  return {
    found: text !== null,
    logPath: input.playerLog,
    sizeBytes: size,
    totalLines: lines.length,
    modifiedAt: mtime,
    gameVersion: state.gameVersion,
    nml: state.seenNml,
    workshopFolderMissing: state.workshopMissing,
    mods,
    issues: state.issues.slice(-100),
    tail: lines.slice(-80),
    endedCleanly: logEndedCleanly(lines),
  }
}

/** Replace the home folder and user name with ~ / <user> so a report can be shared. */
export function redactPaths(text: string, home: string): string {
  if (!home) return text
  const variants = new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')])
  let out = text
  for (const v of variants) out = out.split(v).join('~')
  const user = home.split(/[\\/]/).filter(Boolean).pop()
  if (user && user.length >= 3) out = out.replace(new RegExp(`([\\\\/])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([\\\\/])`, 'gi'), '$1<user>$2')
  return out
}

/** Plain-text report for the "Copy diagnostic report" button. */
export function formatDiagnosticReport(d: Diagnostics, opts: { appVersion?: string; home?: string; extra?: string[] } = {}): string {
  const lines: string[] = []
  lines.push('WorldBox Studio diagnostic report')
  if (opts.appVersion) lines.push(`App: ${opts.appVersion}`)
  lines.push(`Game: ${d.gameVersion ?? 'unknown'}`)
  lines.push(`NeoModLoader: ${d.nml.running ? `running${d.nml.version ? ` v${d.nml.version}` : ''}${d.nml.commit ? ` (${d.nml.commit.slice(0, 7)})` : ''}` : 'not seen in log (Experimental Mode off, or not installed)'}`)
  lines.push(`Log: ${d.found ? `${d.logPath} (${d.totalLines} lines${d.modifiedAt ? `, ${new Date(d.modifiedAt).toISOString()}` : ''})` : 'not found'}`)
  for (const e of opts.extra ?? []) lines.push(e)
  lines.push('')
  lines.push('Mods:')
  for (const m of d.mods) lines.push(`  ${m.health.padEnd(14)} ${m.name}${m.loadedVersion ? ` v${m.loadedVersion}` : ''}${m.issues ? ` (${m.issues} issue${m.issues > 1 ? 's' : ''})` : ''}`)
  if (d.issues.length) {
    lines.push('')
    lines.push('Problems:')
    for (const i of d.issues) {
      lines.push(`- [${i.kind}] ${i.title}${i.count > 1 ? ` (x${i.count})` : ''} — ${i.source}${i.line ? `:${i.line}` : ''}`)
      for (const l of i.detail.split('\n').slice(0, 12)) lines.push(`    ${l}`)
    }
  }
  const text = lines.join('\n')
  return opts.home ? redactPaths(text, opts.home) : text
}
