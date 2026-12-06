// The process supervisor for dedicated servers that run as a child of the app (most games:
// Valheim, Palworld, 7 Days...). It starts the command line a game builds, without a shell,
// reads stdout/stderr (and any log files the game names) line by line, says "running" when
// the game's ready line shows up, notices crashes, and stops a server gracefully (the game's
// own way: a console command, SIGINT, a Ctrl+C to its console, RCON) before killing its
// process tree by PID after a timeout.
//
// Three ways a server runs:
//   piped      a plain child: stdout/stderr through pipes, stdin for console commands. It
//              ends when the app does (Node puts children in a job object on Windows)
//   own console (Windows, LaunchSpec.needsOwnConsole) started by the Ctrl+C helper in
//              winConsole.ts: a hidden console of its own, followed by PID, output from its
//              log files only. It can outlive the app
//   detached   (Linux, LaunchSpec.detachable) its own session, stdout/stderr into a file the
//              supervisor follows, SIGINT to stop. It can outlive the app too
// A server that can outlive the app leaves a run record (<runDir>/<profile>.json: PID,
// program, log files), so the next start of the app finds it again (adopt) instead of
// starting a second copy.
//
// Games whose server can't be a child of the app (Project Zomboid: its own console window on
// Windows) drive their own lifecycle and implement a ServerController directly.
//
// No Electron in here: the tests run real child processes (node) through it.

import { spawn as nodeSpawn, type ChildProcess } from 'child_process'
import { openSync, closeSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, renameSync } from 'fs'
import { join } from 'path'
import type { LaunchSpec, ServerEvent, ServerHandle, ServerState } from '../../../shared/games/types'
import { takeLines, followFile } from './logTail'
import { startWithOwnConsole, sendCtrlC, type CtrlCResult } from './winConsole'

export interface SuperviseOptions {
  // the log line that means players can join
  readyPattern: RegExp
  // lines that mean it died even if the process lingers (a fatal error before exit)
  crashPatterns?: RegExp[]
  // files to tail besides stdout
  logFiles?: string[]
  // the game's own graceful stop; the supervisor kills the tree after stopTimeoutMs
  gracefulStop?: (handle: ServerHandle) => Promise<void>
  stopTimeoutMs?: number
  // the game's own reading of each line (players, join codes, saves)
  parseLine?: (line: string) => ServerEvent | ServerEvent[] | null
  // undoes a server's own output glitches before anything sees the line (one line in, the lines
  // it really was out); the console, the parser and the ready/crash checks get the result
  cleanLine?: (line: string) => string[]
}

// What a server that can outlive the app leaves behind while it runs
export interface RunRecord {
  profileId: string
  pid: number
  exe: string
  startedAt: string
  logFiles: string[]
  // how it's asked to stop
  stop?: LaunchSpec['stop']
}

export interface SupervisorDeps {
  // kills a process and everything under it by PID (the core platform's killTree)
  killTree: (pid: number) => Promise<void>
  spawn?: typeof nodeSpawn
  onLine?: (profileId: string, line: string) => void
  onState?: (profileId: string, state: ServerState, detail?: string) => void
  onEvent?: (profileId: string, event: ServerEvent) => void
  // which OS the stop methods are for (tests pass one)
  os?: NodeJS.Platform
  // where run records and detached servers' output files go (none: nothing outlives the app)
  runDir?: string
  // the Windows own-console helpers (tests swap them)
  startOwnConsole?: (spec: { exe: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }) => Promise<number>
  ctrlC?: (pid: number, expectedExe?: string) => Promise<CtrlCResult>
  isPidAlive?: (pid: number) => boolean
  // the program a PID is running, for adopting a server after a restart (null: unknown)
  processPath?: (pid: number) => Promise<string | null>
  // how often a PID-followed server is checked (ms)
  pollMs?: number
  // Linux under a systemd user manager: the command line that starts a server in a systemd scope of its own
  // (systemdScope.ts; it execs the server, so the PID and pipes are the server's). null: as it is
  wrapLaunch?: (name: string, launch: { exe: string; args: string[] }) => Promise<{ exe: string; args: string[] } | null>
}

interface Running {
  child?: ChildProcess
  handle: ServerHandle
  state: ServerState
  opts: SuperviseOptions
  stopping: boolean
  tails: Array<{ stop: () => void }>
  exited: Promise<number | null>
  spec: Pick<LaunchSpec, 'exe' | 'stop'>
  joinable: boolean
  // followed by PID (own console, detached, adopted): no pipes
  byPid: boolean
  // can outlive the app
  detachable: boolean
  release?: () => void
}

const DEFAULT_STOP_TIMEOUT = 30_000

// One process of a server made of several (ServerProcessSpec on the game side)
export interface GroupPart {
  id: string
  label: string
  spec: LaunchSpec
  opts: SuperviseOptions
}

// A server made of several processes: each part runs under an inner supervisor of its own
// (piped, never detached or adopted); this keeps the server's one state from theirs
interface Group {
  inner: ProcessSupervisor
  parts: Array<{ id: string; label: string; key: string }>
  stopping: boolean
  // a part closed on its own: the rest are being stopped, then the server is 'crashed'
  crash?: string
  handle: ServerHandle
  gone: Promise<void>
  killed: boolean
}

const partKey = (profileId: string, part: string) => `${profileId}~${part}`

// What's wrong with a launch spec, null when it can run: a full path to the program, plain
// string arguments, no NUL anywhere (spawn would refuse it anyway, this says why)
export function launchProblem(spec: LaunchSpec): string | null {
  if (!spec || typeof spec.exe !== 'string' || !spec.exe) return 'No program to start.'
  if (!Array.isArray(spec.args) || spec.args.some(a => typeof a !== 'string')) return 'The arguments are broken.'
  const all = [spec.exe, spec.cwd, ...spec.args, ...Object.entries(spec.env || {}).flat()]
  if (all.some(s => typeof s === 'string' && s.includes(String.fromCharCode(0)))) return 'A setting has a character that can\'t be used.'
  if (typeof spec.cwd !== 'string' || !spec.cwd) return 'No folder to start in.'
  return null
}

// How a spec runs on this OS
export function runMode(spec: Pick<LaunchSpec, 'needsOwnConsole' | 'detachable'>, os: NodeJS.Platform, canDetach: boolean): 'piped' | 'own-console' | 'detached' {
  if (os === 'win32' && spec.needsOwnConsole) return 'own-console'
  if (os !== 'win32' && spec.detachable && canDetach) return 'detached'
  return 'piped'
}

const defaultAlive = (pid: number) => {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

const safeId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id)

export function readRunRecords(runDir: string): RunRecord[] {
  let names: string[] = []
  try { names = readdirSync(runDir) } catch { return [] }
  const out: RunRecord[] = []
  for (const n of names) {
    if (!n.endsWith('.json')) continue
    try {
      const r = JSON.parse(readFileSync(join(runDir, n), 'utf-8')) as RunRecord
      if (safeId(r.profileId) && Number.isInteger(r.pid) && r.pid > 0 && typeof r.exe === 'string' && Array.isArray(r.logFiles)) out.push(r)
    } catch { /* a broken record is ignored */ }
  }
  return out
}

export class ProcessSupervisor {
  private running = new Map<string, Running>()
  private groups = new Map<string, Group>()
  private states = new Map<string, ServerState>()
  // starts between the first check and the 'spawn' event: a second start in that window
  // would make a second copy of the server
  private pending = new Set<string>()

  constructor(private deps: SupervisorDeps) {}

  private get os(): NodeJS.Platform { return this.deps.os || process.platform }

  state(profileId: string): ServerState {
    return this.states.get(profileId) || 'stopped'
  }

  // part: one process of a server made of several (startGroup); without it, the first
  handle(profileId: string, part?: string): ServerHandle | undefined {
    const g = this.groups.get(profileId)
    if (g) {
      if (part === undefined) return g.handle
      const p = g.parts.find(x => x.id === part)
      const h = p && g.inner.handle(p.key)
      return h ? { ...h, profileId, part: p!.id } : undefined
    }
    return this.running.get(profileId)?.handle
  }

  isRunning(profileId: string): boolean {
    if (this.pending.has(profileId)) return true
    // a server made of several processes counts until the last one is gone
    if (this.groups.has(profileId)) return true
    const s = this.state(profileId)
    return s === 'starting' || s === 'running' || s === 'stopping'
  }

  // the servers this supervisor has going, and whether each can outlive the app
  runningServers(): Array<{ profileId: string; detachable: boolean }> {
    return [
      ...[...this.running.entries()].map(([profileId, r]) => ({ profileId, detachable: r.detachable })),
      ...[...this.groups.keys()].map(profileId => ({ profileId, detachable: false })),
    ]
  }

  private setState(profileId: string, state: ServerState, detail?: string) {
    this.states.set(profileId, state)
    const r = this.running.get(profileId)
    if (r) r.state = state
    this.deps.onState?.(profileId, state, detail)
  }

  private line(profileId: string, raw: string) {
    let lines = [raw]
    try { lines = this.running.get(profileId)?.opts.cleanLine?.(raw) ?? lines } catch { /* keep it as it came */ }
    for (const text of lines) this.oneLine(profileId, text)
  }

  private oneLine(profileId: string, text: string) {
    const r = this.running.get(profileId)
    this.deps.onLine?.(profileId, text)
    if (!r) return
    let events: ServerEvent[] = []
    try { const e = r.opts.parseLine?.(text); events = !e ? [] : Array.isArray(e) ? e : [e] } catch { /* a parser bug never stops the server */ }
    // while stopping only the events still count (the save line), not the states
    if (r.stopping) { for (const e of events) this.deps.onEvent?.(profileId, e); return }
    if (r.state === 'starting' && r.opts.readyPattern.test(text)) this.setState(profileId, 'running')
    for (const e of events) {
      if (e.kind === 'ready' && r.state === 'starting') this.setState(profileId, 'running')
      if (e.kind === 'joinable') { r.joinable = true; if (r.state === 'starting') this.setState(profileId, 'running') }
      this.deps.onEvent?.(profileId, e)
    }
    if (r.opts.crashPatterns?.some(p => p.test(text))) {
      this.setState(profileId, 'crashed', text)
      void this.deps.killTree(r.handle.pid)
    }
  }

  private recordPath(profileId: string): string | null {
    return this.deps.runDir && safeId(profileId) ? join(this.deps.runDir, `${profileId}.json`) : null
  }

  private writeRecord(rec: RunRecord) {
    const p = this.recordPath(rec.profileId)
    if (!p) return
    mkdirSync(this.deps.runDir!, { recursive: true })
    writeFileSync(`${p}.tmp`, JSON.stringify(rec, null, 2), 'utf-8')
    renameSync(`${p}.tmp`, p)
  }

  private dropRecord(profileId: string) {
    const p = this.recordPath(profileId)
    if (p) rmSync(p, { force: true })
  }

  // a promise that settles when the PID is gone (checked every pollMs)
  private watchPid(pid: number): { exited: Promise<number | null>; cancel: () => void } {
    const alive = this.deps.isPidAlive || defaultAlive
    let timer: NodeJS.Timeout | undefined
    let cancelled = false
    const exited = new Promise<number | null>(resolve => {
      const check = () => {
        if (cancelled) return
        if (!alive(pid)) { resolve(null); return }
        timer = setTimeout(check, this.deps.pollMs ?? 1000)
      }
      timer = setTimeout(check, this.deps.pollMs ?? 1000)
    })
    return { exited, cancel: () => { cancelled = true; clearTimeout(timer) } }
  }

  private wire(profileId: string, r: Running, logFiles: string[], fromStart: boolean) {
    this.running.set(profileId, r)
    for (const file of logFiles) r.tails.push(followFile(file, l => this.line(profileId, l), 500, fromStart))
    void r.exited.then(code => {
      if (this.running.get(profileId) !== r) return
      r.tails.forEach(t => t.stop())
      r.release?.()
      this.running.delete(profileId)
      this.dropRecord(profileId)
      if (r.stopping) this.setState(profileId, 'stopped')
      else if (this.state(profileId) !== 'crashed') this.setState(profileId, 'crashed', `It closed on its own${code === null ? '' : ` (exit code ${code})`}.`)
    })
  }

  async start(profileId: string, spec: LaunchSpec, opts: SuperviseOptions): Promise<ServerHandle> {
    if (this.isRunning(profileId)) throw new Error('That server is already running.')
    const problem = launchProblem(spec)
    if (problem) throw new Error(problem)
    // taken before the first await, given back once the state says 'starting' (or it failed)
    this.pending.add(profileId)
    try {
      return await this.spawnServer(profileId, spec, opts)
    } finally {
      this.pending.delete(profileId)
    }
  }

  private async spawnServer(profileId: string, spec: LaunchSpec, opts: SuperviseOptions): Promise<ServerHandle> {
    const mode = runMode(spec, this.os, !!this.deps.runDir && safeId(profileId))
    const env = { ...process.env, ...(spec.env || {}) }
    const logFiles = [...(opts.logFiles || [])]

    if (mode === 'own-console') {
      const start = this.deps.startOwnConsole || startWithOwnConsole
      const pid = await start({ exe: spec.exe, args: spec.args, cwd: spec.cwd, env })
      const watch = this.watchPid(pid)
      const handle: ServerHandle = { profileId, pid, write: () => false }
      const r: Running = { handle, state: 'starting', opts, stopping: false, tails: [], exited: watch.exited, spec, joinable: false, byPid: true, detachable: true, release: watch.cancel }
      this.writeRecord({ profileId, pid, exe: spec.exe, startedAt: new Date().toISOString(), logFiles, ...(spec.stop ? { stop: spec.stop } : {}) })
      this.wire(profileId, r, logFiles, false)
      this.setState(profileId, 'starting')
      return handle
    }

    const spawn = this.deps.spawn || nodeSpawn
    let outFile: string | null = null
    let fd: number | null = null
    if (mode === 'detached') {
      mkdirSync(this.deps.runDir!, { recursive: true })
      outFile = join(this.deps.runDir!, `${profileId}.out.log`)
      fd = openSync(outFile, 'w')
      logFiles.unshift(outFile)
    }
    // no shell: every argument reaches the server as it is (through systemd-run --scope, which
    // becomes the server, when the app runs under a systemd user manager on Linux)
    const wrapped = await this.deps.wrapLaunch?.(profileId, { exe: spec.exe, args: spec.args }).catch(() => null) ?? null
    const child = spawn(wrapped?.exe ?? spec.exe, wrapped?.args ?? spec.args, {
      cwd: spec.cwd,
      env,
      stdio: fd !== null ? ['ignore', fd, fd] : ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
      ...(mode === 'detached' ? { detached: true } : {}),
    })
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', () => resolve())
        child.once('error', reject)
      })
    } finally {
      // the child has its own copy of the file now
      if (fd !== null) closeSync(fd)
    }
    const pid = child.pid!
    const handle: ServerHandle = {
      profileId,
      pid,
      write: (text: string) => {
        if (!child.stdin || child.stdin.destroyed) return false
        child.stdin.write(stdinBytes(text, spec.stdinEncoding))
        return true
      },
    }
    const exited = new Promise<number | null>(resolve => child.once('exit', code => resolve(code)))
    const r: Running = { child, handle, state: 'starting', opts, stopping: false, tails: [], exited, spec, joinable: false, byPid: mode === 'detached', detachable: mode === 'detached' }
    if (mode === 'detached') {
      // the app can quit without waiting for it
      child.unref()
      this.writeRecord({ profileId, pid, exe: spec.exe, startedAt: new Date().toISOString(), logFiles, ...(spec.stop ? { stop: spec.stop } : {}) })
    }
    this.wire(profileId, r, logFiles, false)
    this.setState(profileId, 'starting')

    for (const stream of mode === 'piped' ? [child.stdout, child.stderr] : []) {
      let rest: Buffer = Buffer.alloc(0)
      stream?.on('data', (chunk: Buffer) => {
        const out = takeLines(rest, chunk)
        rest = out.rest
        out.lines.forEach(l => { if (l.trim()) this.line(profileId, l) })
      })
      stream?.on('end', () => { if (rest.length) this.line(profileId, rest.toString('utf-8')) })
    }
    return handle
  }

  // A server left running by an earlier run of the app (its run record): followed again if
  // its PID is still the same program, the record dropped otherwise. Its log is read from
  // the top, so the game's state (join code, players) comes back
  async adopt(rec: RunRecord, opts: SuperviseOptions): Promise<boolean> {
    if (this.isRunning(rec.profileId)) return true
    // no start while the PID is being checked
    this.pending.add(rec.profileId)
    try {
      return await this.adoptRecord(rec, opts)
    } finally {
      this.pending.delete(rec.profileId)
    }
  }

  private async adoptRecord(rec: RunRecord, opts: SuperviseOptions): Promise<boolean> {
    const alive = (this.deps.isPidAlive || defaultAlive)(rec.pid)
    const path = alive && this.deps.processPath ? await this.deps.processPath(rec.pid).catch(() => null) : null
    const same = alive && (!this.deps.processPath || (!!path && samePathLoose(path, rec.exe, this.os)))
    if (!same) { this.dropRecord(rec.profileId); return false }
    const watch = this.watchPid(rec.pid)
    const handle: ServerHandle = { profileId: rec.profileId, pid: rec.pid, write: () => false }
    const r: Running = {
      handle, state: 'running', opts, stopping: false, tails: [], exited: watch.exited, spec: { exe: rec.exe, ...(rec.stop ? { stop: rec.stop } : {}) },
      joinable: false, byPid: true, detachable: true, release: watch.cancel,
    }
    this.wire(rec.profileId, r, rec.logFiles.filter(f => existsSync(f)), true)
    this.setState(rec.profileId, 'running', 'It was still running from before.')
    return true
  }

  // Gracefully, then by force. Resolves once the process is gone; killed: it didn't stop in
  // time and was closed by force
  async stop(profileId: string): Promise<{ killed: boolean }> {
    if (this.groups.has(profileId)) return this.stopGroup(profileId)
    const r = this.running.get(profileId)
    if (!r) { if (this.state(profileId) !== 'stopped') this.setState(profileId, 'stopped'); return { killed: false } }
    if (r.stopping) { await r.exited; return { killed: false } }
    r.stopping = true
    this.setState(profileId, 'stopping')
    const timeout = r.opts.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT
    let timer: NodeJS.Timeout | undefined
    const timedOut = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), timeout) })
    try {
      if (r.opts.gracefulStop) await Promise.race([r.opts.gracefulStop(r.handle).catch(() => undefined), timedOut])
      else await this.askToStop(profileId, r)
      const result = await Promise.race([r.exited.then(() => 'exited' as const), timedOut])
      if (result === 'timeout') {
        this.deps.onLine?.(profileId, "It didn't stop in time, so it was closed.")
        await this.deps.killTree(r.handle.pid)
        await Promise.race([r.exited, new Promise(resolve => setTimeout(resolve, 5000))])
        return { killed: true }
      }
      return { killed: false }
    } finally {
      clearTimeout(timer)
    }
  }

  // The launch spec's own stop method, when the game didn't give a stop() of its own
  private async askToStop(profileId: string, r: Running) {
    const how = r.spec.stop
    if (!how) return
    if (how.method === 'stdin') { r.handle.write(how.command); return }
    if (how.method === 'sigint' && this.os !== 'win32') { try { process.kill(r.handle.pid, 'SIGINT') } catch { /* gone */ } return }
    if (how.method === 'ctrl-c' || how.method === 'sigint') {
      if (!r.byPid) {
        this.deps.onLine?.(profileId, "It wasn't started in a console of its own, so it can't be asked to save; it will be closed after the timeout.")
        return
      }
      const send = this.deps.ctrlC || sendCtrlC
      const result = await send(r.handle.pid, r.spec.exe).catch(() => 'failed' as const)
      if (result === 'failed') this.deps.onLine?.(profileId, "Couldn't ask it to save and stop; it will be closed after the timeout.")
      if (result === 'not-ours') this.deps.onLine?.(profileId, 'That process is no longer the server.')
    }
  }

  isJoinable(profileId: string): boolean {
    const g = this.groups.get(profileId)
    if (g) return g.parts.every(p => g.inner.isJoinable(p.key))
    return !!this.running.get(profileId)?.joinable
  }

  // Everything this supervisor started, stopped (the app is quitting)
  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys(), ...this.groups.keys()].map(id => this.stop(id)))
  }

  // ── Servers made of several processes ──

  // Starts every part in order (each one's own launch spec and options) as one server under
  // profileId. If one can't be started, the ones already going are stopped again. The handle
  // writes to the first part; handle(profileId, part) gives the others
  async startGroup(profileId: string, parts: GroupPart[]): Promise<ServerHandle> {
    if (this.isRunning(profileId)) throw new Error('That server is already running.')
    if (!parts.length) throw new Error('No program to start.')
    const ids = new Set<string>()
    for (const p of parts) {
      if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(p.id) || ids.has(p.id)) throw new Error(`The server's part "${p.id}" has a bad or repeated name.`)
      ids.add(p.id)
      const problem = launchProblem(p.spec)
      if (problem) throw new Error(`${p.label}: ${problem}`)
    }
    this.pending.add(profileId)
    try {
      return await this.spawnGroup(profileId, parts)
    } finally {
      this.pending.delete(profileId)
    }
  }

  private async spawnGroup(profileId: string, parts: GroupPart[]): Promise<ServerHandle> {
    const labelOf = (key: string) => parts.find(p => partKey(profileId, p.id) === key)?.label || key
    let group: Group | undefined
    let resolveGone!: () => void
    const gone = new Promise<void>(r => { resolveGone = r })
    const inner: ProcessSupervisor = new ProcessSupervisor({
      killTree: this.deps.killTree,
      ...(this.deps.spawn ? { spawn: this.deps.spawn } : {}),
      ...(this.deps.os ? { os: this.deps.os } : {}),
      ...(this.deps.isPidAlive ? { isPidAlive: this.deps.isPidAlive } : {}),
      ...(this.deps.ctrlC ? { ctrlC: this.deps.ctrlC } : {}),
      ...(this.deps.startOwnConsole ? { startOwnConsole: this.deps.startOwnConsole } : {}),
      ...(this.deps.pollMs !== undefined ? { pollMs: this.deps.pollMs } : {}),
      // each part in a scope of its own too, named after the server and the part
      ...(this.deps.wrapLaunch ? { wrapLaunch: (key: string, l: { exe: string; args: string[] }) => this.deps.wrapLaunch!(key.replace('~', '-'), l) } : {}),
      onLine: (key, line) => this.deps.onLine?.(profileId, `[${labelOf(key)}] ${line}`),
      onEvent: (_key, e) => this.deps.onEvent?.(profileId, e),
      onState: (key, s, detail) => { if (group) this.groupPartState(profileId, group, key, s, detail, resolveGone) },
    })
    const started: string[] = []
    try {
      for (const p of parts) {
        const key = partKey(profileId, p.id)
        const opts: SuperviseOptions = {
          ...p.opts,
          // the game's own stop sees the server's id and which part it is
          ...(p.opts.gracefulStop ? { gracefulStop: (h: ServerHandle) => p.opts.gracefulStop!({ ...h, profileId, part: p.id }) } : {}),
        }
        // parts are always piped children: they stop with the app and are never adopted
        await inner.start(key, { ...p.spec, detachable: false }, opts)
        started.push(key)
      }
    } catch (e) {
      await Promise.all(started.map(k => inner.stop(k).catch(() => undefined)))
      throw e
    }
    const first = partKey(profileId, parts[0].id)
    const firstHandle = inner.handle(first)!
    group = {
      inner,
      parts: parts.map(p => ({ id: p.id, label: p.label, key: partKey(profileId, p.id) })),
      stopping: false,
      handle: { profileId, pid: firstHandle.pid, part: parts[0].id, write: line => inner.handle(first)?.write(line) ?? false },
      gone,
      killed: false,
    }
    this.groups.set(profileId, group)
    this.setState(profileId, 'starting')
    // a part that went 'running' (or died) before the group was set up
    for (const p of group.parts) this.groupPartState(profileId, group, p.key, inner.state(p.key), undefined, resolveGone)
    return group.handle
  }

  private groupPartState(profileId: string, g: Group, key: string, s: ServerState, detail: string | undefined, resolveGone: () => void) {
    if (this.groups.get(profileId) !== g) return
    const states = g.parts.map(p => g.inner.state(p.key))
    const label = g.parts.find(p => p.key === key)?.label || key
    const allGone = states.every(x => x === 'stopped' || x === 'crashed')
    if (!g.stopping && !g.crash && s === 'crashed') {
      // one part closed on its own: the server is broken, so save and stop the others
      g.crash = `${label}: ${detail || 'It closed on its own.'}`
      this.deps.onLine?.(profileId, `${label} stopped unexpectedly, so the rest of the server is being saved and stopped.`)
      if (!allGone) {
        this.setState(profileId, 'stopping', g.crash)
        void Promise.all(g.parts.map(p => g.inner.stop(p.key).catch(() => ({ killed: false })))).then(r => { if (r.some(x => x.killed)) g.killed = true })
      }
    }
    if (allGone) {
      this.groups.delete(profileId)
      if (g.crash) this.setState(profileId, 'crashed', g.crash)
      else if (g.stopping) this.setState(profileId, 'stopped')
      else this.setState(profileId, 'crashed', `${label}: ${detail || 'It closed on its own.'}`)
      resolveGone()
      return
    }
    if (g.stopping || g.crash) return
    const now = this.state(profileId)
    if (states.every(x => x === 'running')) { if (now !== 'running') this.setState(profileId, 'running') }
  }

  private async stopGroup(profileId: string): Promise<{ killed: boolean }> {
    const g = this.groups.get(profileId)!
    if (g.stopping || g.crash) { await g.gone; return { killed: g.killed } }
    g.stopping = true
    this.setState(profileId, 'stopping')
    // every part is asked at once (each saves its own world); each is killed after its own timeout
    const results = await Promise.all(g.parts.map(p => g.inner.stop(p.key).catch(() => ({ killed: false }))))
    if (results.some(r => r.killed)) g.killed = true
    await g.gone
    return { killed: g.killed }
  }

  // The app is quitting and the user wants these to keep running: stop following them, keep
  // their run records for the next start
  release(profileId: string) {
    const r = this.running.get(profileId)
    if (!r || !r.detachable) return
    r.tails.forEach(t => t.stop())
    r.release?.()
    this.running.delete(profileId)
  }
}

// One console line as the bytes the server reads: UTF-8 + LF, or UTF-16LE + CRLF for servers
// whose console reads UTF-16 (LaunchSpec.stdinEncoding)
export function stdinBytes(text: string, encoding: LaunchSpec['stdinEncoding'] = 'utf8'): Buffer {
  const line = text.replace(/[\r\n]+/g, ' ')
  return encoding === 'utf16le' ? Buffer.from(`${line}\r\n`, 'utf16le') : Buffer.from(`${line}\n`, 'utf-8')
}

function samePathLoose(a: string, b: string, os: NodeJS.Platform): boolean {
  const norm = (p: string) => (os === 'win32' ? p.replace(/\//g, '\\').toLowerCase() : p).replace(/[\\/]+$/, '')
  return norm(a) === norm(b)
}
