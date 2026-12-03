// Project Zomboid's Linux parts: which process is a PZ server, its memory setting in
// ProjectZomboid64.json, where the player's Zomboid folder is and the server's output file.
// No Electron and no file access in here (games/pz/main/platform/linux.ts does that).

import { posix } from 'path'

// What the game server's process is called: the launcher start-server.sh runs, or java
// itself in setups that start it directly. Never the shell running start-server.sh, which
// has the same -servername on its command line
export const SERVER_PROGRAMS = ['ProjectZomboid64', 'ProjectZomboid32', 'java']

export function serverNameOf(args: string[]): string | null {
  if (!args.length || !SERVER_PROGRAMS.includes(posix.basename(args[0]))) return null
  for (let i = 1; i < args.length; i++) {
    const a = args[i]
    if (/^-servername$/i.test(a)) return args[i + 1] || null
    const eq = a.match(/^-servername=(.+)$/i)
    if (eq) return eq[1]
  }
  return null
}

// With two copies of one server running, the one that started first got the ports
export function pickServerPids(procs: Array<{ pid: number; name: string; startTime: number }>): Map<string, number> {
  const best = new Map<string, { pid: number; startTime: number }>()
  for (const p of procs) {
    const had = best.get(p.name)
    if (!had || p.startTime < had.startTime) best.set(p.name, { pid: p.pid, startTime: p.startTime })
  }
  return new Map([...best].map(([name, p]) => [name, p.pid]))
}

// ── The server's memory (ProjectZomboid64.json) ──────────────────────────────
// On Linux start-server.sh runs ProjectZomboid64, which starts java with the vmArgs in
// ProjectZomboid64.json. That's where the memory goes, the way the PZ wiki says to set it.
// The file is the game's own, so Steam puts its version back on an update and the app sets
// the memory again on the next start. Only -Xms and -Xmx change, the rest stays as it is.
// null when the file isn't what's expected (the game's own setting stays then)
export function patchVmMemory(json: string, memoryMb: number): string | null {
  if (!Number.isInteger(memoryMb) || memoryMb < 1024) return null
  let parsed: { vmArgs?: unknown }
  try { parsed = JSON.parse(json) } catch { return null }
  if (!parsed || !Array.isArray(parsed.vmArgs) || !parsed.vmArgs.every(a => typeof a === 'string')) return null
  if ((parsed.vmArgs as string[]).some(a => /^-Xmx\d+[mMgGkK]?$/.test(a))) {
    // in place, so the file looks the same apart from the numbers
    const out = json
      .replace(/"-Xms\d+[mMgGkK]?"/g, `"-Xms${memoryMb}m"`)
      .replace(/"-Xmx\d+[mMgGkK]?"/g, `"-Xmx${memoryMb}m"`)
    try { JSON.parse(out) } catch { return null }
    return out
  }
  const vmArgs = [...(parsed.vmArgs as string[]).filter(a => !/^-Xm[sx]/.test(a)), `-Xms${memoryMb}m`, `-Xmx${memoryMb}m`]
  return `${JSON.stringify({ ...parsed, vmArgs }, null, '\t')}\n`
}

// ── The player's Zomboid folder ──────────────────────────────────────────────
// The game keeps it in ~/Zomboid, but Steam from Flatpak or Snap runs it with a home folder of
// its own, and the Windows game through Proton keeps it inside the Proton prefix. null =
// the usual ~/Zomboid
export function gameDataFolderFor(o: { gameDir: string; library: string; home: string; nativeGame: boolean }): string | null {
  const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`)
  if (!o.nativeGame) return posix.join(o.library, 'steamapps', 'compatdata', '108600', 'pfx', 'drive_c', 'users', 'steamuser', 'Zomboid')
  const flatpak = posix.join(o.home, '.var', 'app', 'com.valvesoftware.Steam')
  if (under(o.gameDir, flatpak) || under(o.library, flatpak)) return posix.join(flatpak, 'Zomboid')
  const snap = posix.join(o.home, 'snap', 'steam')
  if (under(o.gameDir, snap) || under(o.library, snap)) return posix.join(snap, 'common', 'Zomboid')
  return null
}

// What a Linux server prints goes in this file next to its install (the game's own log,
// server-console.txt, starts a bit later and misses errors from before java is up)
export const outputFileName = (serverName: string) => `_pzm_output_${serverName}.txt`

