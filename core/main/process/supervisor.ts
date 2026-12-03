// The process supervisor for dedicated servers that run as a child of the app (most games:
// Valheim, Palworld, 7 Days...). It starts the command line a game builds, without a shell,
// reads stdout/stderr (and any log files the game names) line by line, says "running" when
// the game's ready line shows up, notices crashes, and stops a server gracefully (the game's
// own way: a console command, RCON) before killing its process tree by PID after a timeout.
//
// Games whose server can't be a child of the app (Project Zomboid: its own console window on
// Windows, so it survives the app closing) drive their own lifecycle and implement a
// ServerController directly (see shared/games/types.ts).
//
// No Electron in here: the tests run real child processes (node) through it.

import { spawn as nodeSpawn, type ChildProcess } from 'child_process'
import type { LaunchSpec, ServerEvent, ServerHandle, ServerState } from '../../../shared/games/types'
import { takeLines } from './logTail'
import { followFile } from './logTail'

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
}

interface Running {
  child: ChildProcess
  handle: ServerHandle
  state: ServerState
  opts: SuperviseOptions
  stopping: boolean
  tails: Array<{ stop: () => void }>
  exited: Promise<number | null>
  spec: LaunchSpec
  joinable: boolean
}

const DEFAULT_STOP_TIMEOUT = 30_000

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

export class ProcessSupervisor {
  private running = new Map<string, Running>()
  private states = new Map<string, ServerState>()

  constructor(private deps: SupervisorDeps) {}

  state(profileId: string): ServerState {
    return this.states.get(profileId) || 'stopped'
  }

  handle(profileId: string): ServerHandle | undefined {
    return this.running.get(profileId)?.handle
  }

  isRunning(profileId: string): boolean {
    const s = this.state(profileId)
    return s === 'starting' || s === 'running' || s === 'stopping'
  }

  private setState(profileId: string, state: ServerState, detail?: string) {
    this.states.set(profileId, state)
    const r = this.running.get(profileId)
    if (r) r.state = state
    this.deps.onState?.(profileId, state, detail)
  }

  private line(profileId: string, text: string) {
    const r = this.running.get(profileId)
    this.deps.onLine?.(profileId, text)
    if (!r || r.stopping) return
    if (r.state === 'starting' && r.opts.readyPattern.test(text)) this.setState(profileId, 'running')
    let events: ServerEvent[] = []
    try { const e = r.opts.parseLine?.(text); events = !e ? [] : Array.isArray(e) ? e : [e] } catch { /* a parser bug never stops the server */ }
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

  async start(profileId: string, spec: LaunchSpec, opts: SuperviseOptions): Promise<ServerHandle> {
    if (this.isRunning(profileId)) throw new Error('That server is already running.')
    const problem = launchProblem(spec)
    if (problem) throw new Error(problem)
    const spawn = this.deps.spawn || nodeSpawn
    // no shell: every argument reaches the server as it is
    const child = spawn(spec.exe, spec.args, {
      cwd: spec.cwd,
      env: { ...process.env, ...(spec.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve())
      child.once('error', reject)
    })
    const pid = child.pid!
    const handle: ServerHandle = {
      profileId,
      pid,
      write: (text: string) => {
        if (!child.stdin || child.stdin.destroyed) return false
        child.stdin.write(`${text.replace(/[\r\n]+/g, ' ')}\n`)
        return true
      },
    }
    const exited = new Promise<number | null>(resolve => child.once('exit', code => resolve(code)))
    const r: Running = { child, handle, state: 'starting', opts, stopping: false, tails: [], exited, spec, joinable: false }
    this.running.set(profileId, r)
    this.setState(profileId, 'starting')

    for (const stream of [child.stdout, child.stderr]) {
      let rest: Buffer = Buffer.alloc(0)
      stream?.on('data', (chunk: Buffer) => {
        const out = takeLines(rest, chunk)
        rest = out.rest
        out.lines.forEach(l => { if (l.trim()) this.line(profileId, l) })
      })
      stream?.on('end', () => { if (rest.length) this.line(profileId, rest.toString('utf-8')) })
    }
    for (const file of opts.logFiles || []) r.tails.push(followFile(file, l => this.line(profileId, l), 500))

    void exited.then(code => {
      r.tails.forEach(t => t.stop())
      this.running.delete(profileId)
      if (r.stopping) this.setState(profileId, 'stopped')
      else if (this.state(profileId) !== 'crashed') this.setState(profileId, 'crashed', `It closed on its own (exit code ${code ?? 'unknown'}).`)
    })
    return handle
  }

  // Gracefully, then by force. Resolves once the process is gone
  async stop(profileId: string): Promise<void> {
    const r = this.running.get(profileId)
    if (!r) { if (this.state(profileId) !== 'stopped') this.setState(profileId, 'stopped'); return }
    if (r.stopping) { await r.exited; return }
    r.stopping = true
    this.setState(profileId, 'stopping')
    const timeout = r.opts.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT
    let timer: NodeJS.Timeout | undefined
    const timedOut = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), timeout) })
    try {
      if (r.opts.gracefulStop) await Promise.race([r.opts.gracefulStop(r.handle).catch(() => undefined), timedOut])
      else this.askToStop(profileId, r)
      const result = await Promise.race([r.exited.then(() => 'exited' as const), timedOut])
      if (result === 'timeout') {
        this.deps.onLine?.(profileId, "It didn't stop in time, so it was closed.")
        await this.deps.killTree(r.handle.pid)
        await Promise.race([r.exited, new Promise(resolve => setTimeout(resolve, 5000))])
      }
    } finally {
      clearTimeout(timer)
    }
  }

// The launch spec's own stop method, when the game didn't give a stop() of its own
  private askToStop(profileId: string, r: Running) {
    const how = r.spec.stop
    if (!how) return
    const os = this.deps.os || process.platform
    if (how.method === 'stdin') { r.handle.write(how.command); return }
    if (how.method === 'sigint' && os !== 'win32') { try { process.kill(r.handle.pid, 'SIGINT') } catch { /* gone */ } return }
    if (how.method === 'ctrl-c' || how.method === 'sigint') {
      // Windows: a Ctrl+C has to go to the server's own console, which needs a small helper
      // that isn't written yet (docs/CORE_NOTES.txt). Until then it's stopped by force after the timeout
      this.deps.onLine?.(profileId, 'Asking it to save and stop on Windows is not built yet; it will be closed after the timeout.')
    }
  }

  isJoinable(profileId: string): boolean {
    return !!this.running.get(profileId)?.joinable
  }

  // Everything this supervisor started, stopped (the app is quitting)
  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map(id => this.stop(id)))
  }
}
