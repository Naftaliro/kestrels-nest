// Game servers in a systemd scope of their own (Linux, headless mode: docs/HEADLESS.md, review O3).
//
// Under a systemd user manager Chromium sometimes moves the app into an
// app-kestrels-nest-<pid>.scope. A server started after that is a child in the same scope, and
// when the whole user manager goes down (shutdown, logout without linger) systemd sends SIGTERM
// to everything in that scope, servers included, next to the app's own graceful stop. A game
// that doesn't save on SIGTERM could lose its last minutes.
//
// So each server starts through `systemd-run --user --scope`: systemd-run makes a scope unit
// (kestrels-nest-<game>-<server>-<time>.scope) for itself and then becomes the server (it execs
// it: same PID, same pipes, same session), so the supervisor's PIDs, process groups, stop
// methods and run records work as before. The scope is ordered Before= the app's own units
// (the service, and the scope Chromium may have made): when the user manager goes down, systemd
// stops the app first, the app saves and stops every server its own way, and only then the
// server scopes, by which time they are empty. `systemctl --user stop` of the app alone never
// touches the scopes (Before= is ordering only). With --keep-servers-on-exit the servers live on
// in their own scopes, not in the app's.
//
// When it can't be used (not Linux, no systemd-run, no user manager: a system unit, a distro
// without systemd, a desktop without it), or the test start fails, the server starts as before.

import { execFile } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { BRAND } from '../../../shared/brand'

export interface ScopeDeps {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  exists(path: string): boolean
  // /proc/self/cgroup
  readCgroup(): string
  // runs a program, resolves with its exit code (null: it couldn't run or timed out)
  run(exe: string, args: string[], timeoutMs: number): Promise<number | null>
  now(): number
  log?(line: string): void
}

export interface Launch { exe: string; args: string[] }

const UNIT = /^[A-Za-z0-9:_.\\@-]{1,250}\.(service|scope)$/

// systemd-run on PATH (or where distributions put it)
export function findSystemdRun(env: NodeJS.ProcessEnv, exists: (p: string) => boolean): string | null {
  // Linux PATHs: colon separated, absolute folders only
  const dirs = [...(env.PATH || '').split(':').filter(d => d.startsWith('/')), '/usr/bin', '/bin', '/usr/local/bin']
  for (const d of dirs) {
    const p = `${d.replace(/\/+$/, '')}/systemd-run`
    if (exists(p)) return p
  }
  return null
}

// Is a systemd user manager there to ask? Its private socket is in the user's runtime folder
export function userManagerThere(env: NodeJS.ProcessEnv, exists: (p: string) => boolean): boolean {
  const rt = env.XDG_RUNTIME_DIR
  if (!rt || !rt.startsWith('/')) return false
  return exists(`${rt}/systemd/private`) || exists(`${rt}/bus`)
}

// The user-manager units a /proc/<pid>/cgroup puts the process in (the last service or scope
// under user@<uid>.service). A session scope (session-3.scope) belongs to the system manager:
// none
export function unitsFromCgroup(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    // cgroup v2 ("0::/...") or the systemd hierarchy of v1 ("1:name=systemd:/...")
    const m = /^\d+:(?:name=systemd)?:(\/.*)$/.exec(line.trim())
    if (!m) continue
    const parts = m[1].split('/')
    const user = parts.findIndex(p => /^user@\d+\.service$/.test(p))
    if (user < 0) continue
    const leaf = [...parts.slice(user + 1)].reverse().find(p => UNIT.test(p))
    if (leaf && !out.includes(leaf)) out.push(leaf)
  }
  return out
}

// kestrels-nest-valheim-friday-m3x9k2.scope: whose server it is, and unique (a server kept
// running from before may still have its own)
export function scopeUnitName(gameId: string, name: string, now: number): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'server'
  return `${BRAND.exeName}-${clean(gameId)}-${clean(name)}-${now.toString(36)}.scope`
}

// The command line that starts a server in its own scope; the server's own program and
// arguments go after "--" exactly as they were
export function scopeCommand(o: { systemdRun: string; unit: string; description: string; before: string[]; launch: Launch }): Launch {
  return {
    exe: o.systemdRun,
    args: [
      '--user', '--scope', '--quiet', '--collect',
      `--unit=${o.unit}`,
      `--description=${o.description}`,
      // systemd-run reads the value with backslash escapes: Chromium's scope name has one
      // (app-kestrels\x2dnest-<pid>.scope), so it's doubled or the order points nowhere
      ...o.before.filter(u => UNIT.test(u)).map(u => `--property=Before=${u.replace(/\\/g, '\\\\')}`),
      '--', o.launch.exe, ...o.launch.args,
    ],
  }
}

export interface ScopeLauncher {
  // the launch to use instead (null: start it as it is)
  wrap(gameId: string, name: string, launch: Launch): Promise<Launch | null>
}

// The app's units, as early as possible (before Chromium may move it): call once at start
export function makeScopeLauncher(deps: ScopeDeps): ScopeLauncher & { rememberStartUnits(): void } {
  let startUnits: string[] = []
  // the test start's answer, kept for a minute (a start is rare; the user manager rarely goes)
  let probe: { at: number; ok: boolean } | null = null
  let said = ''
  const say = (line: string) => { if (line !== said) { said = line; deps.log?.(line) } }

  const appUnits = (): string[] => {
    let now: string[] = []
    try { now = unitsFromCgroup(deps.readCgroup()) } catch { /* no /proc */ }
    // the unit files in docs/headless name the service (KN_SYSTEMD_UNIT=%n), whatever cgroup
    // Chromium put the app in
    const named = deps.env.KN_SYSTEMD_UNIT && UNIT.test(deps.env.KN_SYSTEMD_UNIT) ? [deps.env.KN_SYSTEMD_UNIT] : []
    return [...new Set([...named, ...startUnits, ...now])]
  }

  const usable = async (systemdRun: string): Promise<boolean> => {
    if (probe && deps.now() - probe.at < 60_000) return probe.ok
    const unit = `${BRAND.exeName}-check-${deps.now().toString(36)}.scope`
    const code = await deps.run(systemdRun, ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, '--', 'true'], 5_000).catch(() => null)
    probe = { at: deps.now(), ok: code === 0 }
    return probe.ok
  }

  return {
    rememberStartUnits() {
      try { startUnits = unitsFromCgroup(deps.readCgroup()) } catch { startUnits = [] }
    },
    async wrap(gameId, name, launch) {
      if (deps.platform !== 'linux' || deps.env.KN_NO_SERVER_SCOPE === '1') return null
      const systemdRun = findSystemdRun(deps.env, deps.exists)
      if (!systemdRun || !userManagerThere(deps.env, deps.exists)) { say('servers start as children of the app (no systemd user manager here)'); return null }
      if (!(await usable(systemdRun))) { say('servers start as children of the app (systemd-run --user --scope did not work here)'); return null }
      const unit = scopeUnitName(gameId, name, deps.now())
      const before = appUnits()
      deps.log?.(`${gameId} server "${name}" starts in ${unit}${before.length ? ` (stopped after ${before.join(', ')})` : ''}`)
      return scopeCommand({ systemdRun, unit, description: `${BRAND.name}: ${gameId} server ${name}`, before, launch })
    },
  }
}

// ── the app's one launcher ──────────────────────────────────────────────────

let launcher: (ScopeLauncher & { rememberStartUnits(): void }) | null = null

// Headless mode on Linux turns it on, as early as it can (main.ts / earlyHeadless). The desktop
// app is unchanged: its servers start as children, as before
export function enableServerScopes(log?: (line: string) => void): void {
  if (process.platform !== 'linux' || launcher) return
  launcher = makeScopeLauncher({
    platform: process.platform,
    env: process.env,
    exists: p => existsSync(p),
    readCgroup: () => readFileSync('/proc/self/cgroup', 'utf-8'),
    run: (exe, args, timeoutMs) => new Promise(resolve => {
      execFile(exe, args, { timeout: timeoutMs, windowsHide: true }, err => {
        if (!err) return resolve(0)
        const code = (err as { code?: unknown }).code
        resolve(typeof code === 'number' ? code : null)
      })
    }),
    now: () => Date.now(),
    ...(log ? { log } : {}),
  })
  launcher.rememberStartUnits()
}

// For the supervisor and games that start their own servers: the launch to use (null: as is)
export async function serverScopeLaunch(gameId: string, name: string, launch: Launch): Promise<Launch | null> {
  if (!launcher) return null
  try { return await launcher.wrap(gameId, name, launch) } catch { return null }
}
