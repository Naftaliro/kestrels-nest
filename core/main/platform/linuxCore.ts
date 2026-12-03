// The Linux side's text and parsing: /proc, autostart entries, the AppImage update.
// (Project Zomboid's own parts are in games/pz/main/platform/linuxPz.ts.) No Electron and no file access in here, so the tests can
// check all of it on any PC. linux.ts does the reading and running.

import { BRAND } from '../../../shared/brand'

// ── Processes (/proc) ────────────────────────────────────────────────────────

export interface ProcStat {
  pid: number
  state: string
  ppid: number
  pgrp: number
  // clock ticks after boot, for "which one started first"
  startTime: number
}

// /proc/<pid>/stat: "1234 (name) S 1200 1200 ...". The name can have spaces and brackets
// in it, so everything is counted from the last ")"
export function parseProcStat(text: string): ProcStat | null {
  const close = text.lastIndexOf(')')
  const pid = parseInt(text, 10)
  if (close === -1 || !Number.isInteger(pid)) return null
  const f = text.slice(close + 2).trim().split(/\s+/)
  // f[0] is field 3 (state), so field n is f[n - 3]
  const num = (n: number) => Number(f[n - 3])
  if (f.length < 20 || !Number.isFinite(num(4))) return null
  return { pid, state: f[0], ppid: num(4), pgrp: num(5), startTime: num(22) }
}

// /proc/<pid>/cmdline: the arguments with a NUL after each
export function parseCmdline(raw: string | Buffer): string[] {
  const s = typeof raw === 'string' ? raw : raw.toString('utf-8')
  return s.split('\0').filter((a, i, all) => a !== '' || i < all.length - 1)
}

// Every process a process started, and what those started, the deepest first (so nothing
// gets a new parent before it's stopped)
export function descendantsOf(pid: number, rows: Array<{ pid: number; ppid: number }>): number[] {
  const children = new Map<number, number[]>()
  for (const r of rows) {
    if (r.pid === r.ppid) continue
    children.set(r.ppid, [...(children.get(r.ppid) || []), r.pid])
  }
  const out: number[] = []
  const seen = new Set<number>([pid])
  const walk = (p: number) => {
    for (const c of children.get(p) || []) {
      if (seen.has(c)) continue
      seen.add(c)
      walk(c)
      out.push(c)
    }
  }
  walk(pid)
  return out
}

// ── What the app's processes hand on ─────────────────────────────────────────
// Inside an AppImage the app runs with the AppImage's own folders in LD_LIBRARY_PATH and
// friends. The game server and SteamCMD bring their own libraries and shouldn't pick up the
// app's, so those entries are taken out of what they get
export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env }
  const appDir = env.APPDIR
  if (appDir) {
    for (const key of ['LD_LIBRARY_PATH', 'LD_PRELOAD', 'PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR', 'PYTHONPATH', 'PERLLIB', 'QT_PLUGIN_PATH']) {
      const v = out[key]
      if (v === undefined) continue
      const kept = v.split(':').filter(p => p && p !== appDir && !p.startsWith(`${appDir}/`))
      if (kept.length) out[key] = kept.join(':')
      else delete out[key]
    }
    for (const key of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']) delete out[key]
  }
  return out
}

// ── Start when you log in (XDG autostart) ────────────────────────────────────
// A .desktop file in ~/.config/autostart, which GNOME, KDE (Steam Deck's desktop mode too),
// Xfce, Cinnamon and the rest start at login

export const AUTOSTART_FILE = BRAND.desktopFile

// One argument on a .desktop Exec line: quoted, with " ` $ \ escaped inside the quotes, %
// doubled (a single one is a field code), and then every \ doubled again because the whole
// value is a desktop-entry string first (the spec's two levels of escaping)
export function desktopExecArg(arg: string): string {
  const quoted = `"${arg.replace(/(["`$\\])/g, '\\$1')}"`
  return quoted.replace(/%/g, '%%').replace(/\\/g, '\\\\')
}

export function autostartEntry(exec: string, args: string[]): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${BRAND.name}`,
    'Comment=Game servers, mods and configs',
    `Exec=${[exec, ...args].map(desktopExecArg).join(' ')}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')
}

// The program an autostart entry starts (the first thing on its Exec line), to tell whether
// it's this copy of the app
export function autostartExec(entry: string): string | null {
  const line = entry.split(/\r?\n/).find(l => /^Exec=/.test(l))
  if (!line) return null
  // the string level first (\\ is one \), then the quoting
  const rest = line.slice(5).trim().replace(/\\\\/g, '\\')
  if (!rest.startsWith('"')) return rest.split(/\s+/)[0].replace(/%%/g, '%') || null
  let out = ''
  for (let i = 1; i < rest.length; i++) {
    const c = rest[i]
    if (c === '\\' && i + 1 < rest.length) { out += rest[++i]; continue }
    if (c === '"') return out.replace(/%%/g, '%')
    out += c
  }
  return null
}

// ── The AppImage update ──────────────────────────────────────────────────────

// An AppImage (type 2): a Linux program (ELF) with "AI" and 2 at byte 8
export function isAppImage(head: Uint8Array): boolean {
  return head.length >= 11 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46
    && head[8] === 0x41 && head[9] === 0x49 && head[10] === 0x02
}

// SHA256SUMS.txt from the release: "<64 hex>  <file name>" per line (sha256sum's own format,
// "*" before the name in binary mode)
export function parseChecksums(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/)
    if (m) out.set(m[2].trim(), m[1].toLowerCase())
  }
  return out
}

// ── SteamCMD's 32-bit libraries ──────────────────────────────────────────────

// Where each distro keeps the 32-bit loader and libgcc (Debian/Ubuntu multiarch and lib32,
// Fedora's /usr/lib, Arch's lib32). Each one found is checked to really be 32-bit: on Arch
// /usr/lib/libgcc_s.so.1 is the 64-bit one
export const LIBS32 = {
  loader: ['/lib/ld-linux.so.2', '/usr/lib/ld-linux.so.2', '/lib32/ld-linux.so.2', '/usr/lib32/ld-linux.so.2', '/lib/i386-linux-gnu/ld-linux.so.2', '/usr/lib/i386-linux-gnu/ld-linux.so.2'],
  libgcc: ['/lib32/libgcc_s.so.1', '/usr/lib32/libgcc_s.so.1', '/lib/i386-linux-gnu/libgcc_s.so.1', '/usr/lib/i386-linux-gnu/libgcc_s.so.1', '/lib/libgcc_s.so.1', '/usr/lib/libgcc_s.so.1'],
}

// ELF header byte 4: 1 = 32-bit, 2 = 64-bit
export function isElf32(head: Uint8Array): boolean {
  return head.length >= 5 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46 && head[4] === 1
}

// SteamCMD's own words for a missing library ("error while loading shared libraries", or the
// shell not finding linux32/steamcmd because its 32-bit loader isn't there)
export function looksLikeMissingLibs(output: string[]): boolean {
  return output.some(l => /error while loading shared libraries|linux32\/steamcmd: (No such file or directory|cannot execute)|ld-linux\.so\.2/i.test(l))
}

// ── The server's output ──────────────────────────────────────────────────────

// The last few lines worth showing
export function lastLines(text: string, count: number): string[] {
  return text.split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim()).slice(-count)
}
