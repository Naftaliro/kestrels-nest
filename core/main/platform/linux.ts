// Linux: processes are found in /proc and stopped by PID, never by name. SteamCMD runs through
// bash. The text and parsing is in linuxCore.ts (tested there). How a game's own server is
// started (Project Zomboid: start-server.sh with a named pipe as its console) is in that
// game's folder, games/<id>/main/platform.

import { spawn, execFile } from 'child_process'
import { posix } from 'path'
import os from 'os'
import {
  existsSync, readFileSync, writeFileSync, openSync, closeSync, writeSync, readSync, fstatSync,
  statSync, lstatSync, mkdirSync, unlinkSync, chmodSync, truncateSync, readdirSync, realpathSync, constants as fsc,
} from 'fs'
import { readdir, readFile, stat } from 'fs/promises'
import { parseProcStat, descendantsOf, childEnv, LIBS32, isElf32 } from './linuxCore'
import { BRAND } from '../../../shared/brand'
import { libs32Advice, parseOsRelease } from '../../../shared/platform'
import type { Platform } from './types'

// Linux paths, also when the tests run this on Windows
const { join } = posix

const PROC = '/proc'

export function myUid(): number {
  return typeof process.getuid === 'function' ? process.getuid() : -1
}

// ── Finding and stopping the server ──────────────────────────────────────────

export async function procRows(): Promise<Array<{ pid: number; ppid: number }>> {
  let names: string[]
  try { names = await readdir(PROC) } catch { return [] }
  const rows = await Promise.all(names.filter(n => /^\d+$/.test(n)).map(async n => {
    try {
      const st = parseProcStat(await readFile(join(PROC, n, 'stat'), 'utf-8'))
      return st ? { pid: st.pid, ppid: st.ppid } : null
    } catch { return null }
  }))
  return rows.filter((r): r is { pid: number; ppid: number } => !!r)
}

// A process that has ended but whose parent hasn't collected it yet ("zombie") still answers
// signal 0, so /proc gets the last word
function isPidAlive(pid: number): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return Promise.resolve(false)
  try {
    process.kill(pid, 0)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return Promise.resolve(false)
  }
  try {
    const st = parseProcStat(readFileSync(join(PROC, String(pid), 'stat'), 'utf-8'))
    return Promise.resolve(!!st && st.state !== 'Z' && st.state !== 'X')
  } catch {
    return Promise.resolve(true)
  }
}

// The process and everything under it, by PID (the process tree in /proc). Never the app
// itself, never PID 1
async function killTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return
  const tree = [...descendantsOf(pid, await procRows()), pid].filter(p => p > 1 && p !== process.pid)
  for (const p of tree) {
    try { process.kill(p, 'SIGKILL') } catch { /* gone already, or not ours */ }
  }
}

// ── The user's private runtime folder ─────────────────────────────────────────
// For named pipes and other things only this user may touch

export function runtimeDir(): string | null {
  const uid = myUid()
  const base = process.env.XDG_RUNTIME_DIR && existsSync(process.env.XDG_RUNTIME_DIR)
    ? join(process.env.XDG_RUNTIME_DIR, BRAND.dataFolderName)
    : join(os.tmpdir(), `${BRAND.dataFolderName}-${uid}`)
  try {
    mkdirSync(base, { recursive: true, mode: 0o700 })
    const st = lstatSync(base)
    // a folder somebody else made (or a link) in a shared /tmp isn't safe to use
    if (!st.isDirectory() || st.isSymbolicLink() || (uid !== -1 && st.uid !== uid) || (st.mode & 0o077) !== 0) return null
    return base
  } catch {
    return null
  }
}

// ── Files ────────────────────────────────────────────────────────────────────

// find lists every file's size in its own process and the app adds them up as they come
function findSize(dir: string): Promise<number | null> {
  return new Promise((resolve) => {
    let total = 0
    let rest = ''
    let failed = false
    const proc = spawn('find', [dir, '-type', 'f', '-printf', '%s\\n'], { stdio: ['ignore', 'pipe', 'ignore'] })
    const timer = setTimeout(() => { failed = true; proc.kill('SIGKILL') }, 120000)
    proc.stdout.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString('latin1')).split('\n')
      rest = lines.pop() || ''
      for (const l of lines) total += Number(l) || 0
    })
    proc.on('error', () => { failed = true })
    proc.on('close', () => {
      clearTimeout(timer)
      total += Number(rest) || 0
      resolve(failed ? null : total)
    })
  })
}

// ── Steam ────────────────────────────────────────────────────────────────────

function readHead(path: string, bytes: number): Buffer | null {
  try {
    const fd = openSync(path, 'r')
    try {
      const buf = Buffer.alloc(bytes)
      const n = readSync(fd, buf, 0, bytes, 0)
      return buf.subarray(0, n)
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

async function steamCmdMissing() {
  const distro = parseOsRelease((() => { try { return readFileSync('/etc/os-release', 'utf-8') } catch { return '' } })())
  if (process.arch !== 'x64') {
    return { message: "SteamCMD and most dedicated servers only run on 64-bit Intel and AMD processors, so they can't run on this one." }
  }
  const has = (paths: string[]) => paths.some(p => { const h = readHead(p, 5); return !!h && isElf32(h) })
  if (has(LIBS32.loader) && has(LIBS32.libgcc)) return null
  return libs32Advice(distro)
}

export const home = () => process.env.HOME || os.homedir()

// Native Steam, the Flatpak and the Snap, most common first
function steamRootCandidates(): string[] {
  return [
    join(home(), '.steam', 'steam'),
    join(home(), '.local', 'share', 'Steam'),
    join(home(), '.steam', 'root'),
    join(home(), '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
    join(home(), 'snap', 'steam', 'common', '.local', 'share', 'Steam'),
  ]
}

async function steamRoots(): Promise<string[]> {
  const out: string[] = []
  const seen = new Set<string>()
  for (const dir of steamRootCandidates()) {
    try {
      if (!existsSync(join(dir, 'steamapps'))) continue
      const real = realpathSync(dir)
      if (seen.has(real)) continue
      seen.add(real)
      out.push(dir)
    } catch { /* not there */ }
  }
  return out
}

// Other drives: /mnt/<disk>, /media/<user>/<disk>, /run/media/<user>/<disk> (Steam Deck's SD
// card is /run/media/mmcblk0p1 or /run/media/deck/<name>)
function steamLibrarySpots(): string[] {
  const user = os.userInfo().username
  const spots = [...steamRootCandidates(), join(home(), 'SteamLibrary'), join(home(), 'Games', 'SteamLibrary')]
  for (const base of ['/mnt', '/media', join('/media', user), '/run/media', join('/run/media', user)]) {
    let children: string[] = []
    try { children = readdirSync(base) } catch { continue }
    for (const c of children) spots.push(join(base, c), join(base, c, 'SteamLibrary'), join(base, c, 'Steam'))
  }
  return [...new Set(spots)]
}

export const linuxPlatform: Platform = {
  os: 'linux',

  isPidAlive,
  killTree,

  fastFolderSize: findSize,

  steamcmd: {
    exeName: 'steamcmd.sh',
    downloadUrl: 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz',
    archiveName: 'steamcmd_linux.tar.gz',
  },
  unpackSteamCmd: (archive, dir) => new Promise((resolve, reject) => {
    execFile('tar', ['-xzf', archive, '-C', dir], { timeout: 120000 }, (err) => (err ? reject(new Error(`tar couldn't unpack it (${err.message})`)) : resolve()))
  }),
  isSteamCmd: (p) => typeof p === 'string' && posix.isAbsolute(p) && posix.basename(p) === 'steamcmd.sh',
  // through bash, so it runs even when the script lost its "program" flag
  steamCmdCommand: (exe, args) => ({ command: 'bash', args: [exe, ...args], env: childEnv(process.env) }),
  steamCmdLogs: (dir) => [join(dir, 'logs', 'console_log.txt')],
  steamCmdMissing,
  steamRoots,
  steamLibrarySpots,
}
