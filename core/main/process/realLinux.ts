// What the Linux real tests (games/*/main/__tests__/real.linux.test.ts) look at on a real Linux
// box: a process's session and systemd unit, who listens on a port, a scope's ordering. Read
// only; used by tests run by hand, never by the app.

import { execFile, execFileSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { makeScopeLauncher, type ScopeLauncher } from './systemdScope'

// /proc/<pid>/stat: process group and session (after the ") " that ends the program name)
export function sessionOf(pid: number): { pgid: number; sid: number } | null {
  try {
    const f = readFileSync(`/proc/${pid}/stat`, 'utf-8').split(') ')[1].split(' ')
    return { pgid: Number(f[2]), sid: Number(f[3]) }
  } catch { return null }
}

export function parentOf(pid: number): number | null {
  try { return Number(readFileSync(`/proc/${pid}/stat`, 'utf-8').split(') ')[1].split(' ')[1]) } catch { return null }
}

// the last systemd unit (service or scope) in the process's cgroup v2 path
export function unitOf(pid: number): string | null {
  try {
    const line = readFileSync(`/proc/${pid}/cgroup`, 'utf-8').split('\n').find(l => l.startsWith('0::')) || ''
    return line.split('/').reverse().find(p => /\.(scope|service)$/.test(p)) || null
  } catch { return null }
}

export function cgroupOf(pid: number): string {
  try { return readFileSync(`/proc/${pid}/cgroup`, 'utf-8').trim() } catch { return '' }
}

// systemctl --user show <unit> -p ...
export function unitProps(unit: string, props: string[]): Record<string, string> {
  try {
    const out = execFileSync('systemctl', ['--user', 'show', unit, ...props.flatMap(p => ['-p', p])], { encoding: 'utf-8', timeout: 10_000 })
    return Object.fromEntries(out.split('\n').filter(Boolean).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  } catch { return {} }
}

// sockets bound on a port (ss -H -[t|u]lnp), with the PIDs ss can see (our own processes)
export function bound(port: number, proto: 'tcp' | 'udp'): Array<{ addr: string; pids: number[] }> {
  let out = ''
  try { out = execFileSync('ss', ['-H', proto === 'tcp' ? '-ltnp' : '-lunp', `sport = :${port}`], { encoding: 'utf-8', timeout: 10_000 }) } catch { return [] }
  return out.split('\n').filter(Boolean).map(l => {
    const cols = l.trim().split(/\s+/)
    return { addr: cols[3], pids: [...l.matchAll(/pid=(\d+)/g)].map(m => Number(m[1])) }
  })
}

// every port (tcp listening, udp bound) these PIDs hold
export function portsOf(pids: number[]): Array<{ proto: 'tcp' | 'udp'; addr: string; port: number }> {
  const out: Array<{ proto: 'tcp' | 'udp'; addr: string; port: number }> = []
  for (const proto of ['tcp', 'udp'] as const) {
    let text = ''
    try { text = execFileSync('ss', ['-H', proto === 'tcp' ? '-ltnp' : '-lunp'], { encoding: 'utf-8', timeout: 10_000 }) } catch { continue }
    for (const l of text.split('\n').filter(Boolean)) {
      const ps = [...l.matchAll(/pid=(\d+)/g)].map(m => Number(m[1]))
      if (!ps.some(p => pids.includes(p))) continue
      const local = l.trim().split(/\s+/)[3]
      out.push({ proto, addr: local, port: Number(local.slice(local.lastIndexOf(':') + 1)) })
    }
  }
  return out
}

export const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

// a scope launcher like the app's (systemdScope.ts enableServerScopes), with the environment
// given: the real one (under the user manager), or one without XDG_RUNTIME_DIR (what a system
// unit or a box without a user manager looks like)
export function testScopeLauncher(env: NodeJS.ProcessEnv, log: (l: string) => void): ScopeLauncher {
  const l = makeScopeLauncher({
    platform: 'linux', env, exists: p => existsSync(p),
    readCgroup: () => readFileSync('/proc/self/cgroup', 'utf-8'),
    run: (exe, args, timeoutMs) => new Promise(resolve => {
      execFile(exe, args, { timeout: timeoutMs, env }, err => {
        if (!err) return resolve(0)
        const code = (err as { code?: unknown }).code
        resolve(typeof code === 'number' ? code : null)
      })
    }),
    now: () => Date.now(),
    log,
  })
  l.rememberStartUnits()
  return l
}

export function envWithoutUserManager(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.XDG_RUNTIME_DIR
  delete env.DBUS_SESSION_BUS_ADDRESS
  return env
}
