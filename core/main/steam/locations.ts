// Where Steam keeps things, on Windows and Linux, for every game. Pure path logic with the
// file system passed in, so the tests run it on fake folder trees for either OS on any machine.
//
// Linux has three common Steam installs (all handled the same way):
//   native    ~/.steam/steam (a link) or ~/.local/share/Steam, ~/.steam/root
//   Flatpak   ~/.var/app/com.valvesoftware.Steam/.local/share/Steam
//   Snap      ~/snap/steam/common/.local/share/Steam
// Each one's steamapps/libraryfolders.vdf lists the other library folders (other disks).
//
// Windows games run on Linux through Proton. Their files are still in
// steamapps/common/<game>, but what the game writes to "C:\Users\<you>" (saves, configs) goes
// into a Wine prefix per game: steamapps/compatdata/<appid>/pfx/drive_c/users/steamuser.

import { win32, posix } from 'path'
import type { HostOS } from '../../../shared/platform'
import { parseLibraryFolders } from '../../../shared/steam/acf'
import { steamRootCandidates } from '../../../shared/steam/roots'

export interface FsLike {
  exists(p: string): boolean
  readText(p: string): string | null
  // the real place after links (~/.steam/steam is usually a link to ~/.local/share/Steam)
  realPath(p: string): string
}

export const pathFor = (os: HostOS) => (os === 'windows' ? win32 : posix)

export const FLATPAK_STEAM = ['.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam']

// Native Steam, the Flatpak and the Snap, most common first (the list is in shared/steam/roots.ts)
export function linuxSteamRootCandidates(home: string, xdgDataHome?: string): string[] {
  return steamRootCandidates('linux', { HOME: home, ...(xdgDataHome ? { XDG_DATA_HOME: xdgDataHome } : {}) }).map(r => r.path)
}

export function isFlatpakSteam(root: string): boolean {
  return root.replace(/\\/g, '/').includes('/.var/app/com.valvesoftware.Steam/')
}

// The Steam installs that are really there (have a steamapps folder), each once even when
// reached through two names
export function existingSteamRoots(candidates: string[], fs: FsLike): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const dir of candidates) {
    try {
      if (!fs.exists(pathJoinAny(dir, 'steamapps'))) continue
      const real = fs.realPath(dir)
      if (seen.has(real)) continue
      seen.add(real)
      out.push(dir)
    } catch { /* not there */ }
  }
  return out
}

// joins with the separator the path already uses (a Linux path stays a Linux path)
function pathJoinAny(dir: string, ...parts: string[]): string {
  return (dir.includes('\\') && !dir.includes('/') ? win32 : posix).join(dir, ...parts)
}

// Every library folder: each Steam root, then whatever its libraryfolders.vdf lists
export function libraryFolders(roots: string[], fs: FsLike): string[] {
  const libs: string[] = []
  const seen = new Set<string>()
  const add = (p: string) => {
    let key = p
    try { key = fs.realPath(p) } catch { /* keep as written */ }
    if (seen.has(key)) return
    seen.add(key)
    libs.push(p)
  }
  for (const root of roots) {
    add(root)
    const text = fs.readText(pathJoinAny(root, 'steamapps', 'libraryfolders.vdf'))
    if (!text) continue
    for (const lib of parseLibraryFolders(text)) {
      if (lib.path && fs.exists(lib.path)) add(lib.path)
    }
  }
  return libs
}

// ── Proton ───────────────────────────────────────────────────────────────────

export interface ProtonPrefix {
  // steamapps/compatdata/<appid>/pfx
  prefix: string
  // C:\users\steamuser inside it (the Windows game's home folder)
  userDir: string
}

export function protonPrefixIn(library: string, appId: number): ProtonPrefix {
  const prefix = pathJoinAny(library, 'steamapps', 'compatdata', String(appId), 'pfx')
  return { prefix, userDir: pathJoinAny(prefix, 'drive_c', 'users', 'steamuser') }
}

// The game's Proton prefix: usually in the library the game is in, else any library (Steam
// keeps the prefix where the game was first installed when it's moved)
export function findProtonPrefix(libraries: string[], appId: number, fs: FsLike, preferred?: string): ProtonPrefix | null {
  const order = preferred ? [preferred, ...libraries.filter(l => l !== preferred)] : libraries
  for (const lib of order) {
    const p = protonPrefixIn(lib, appId)
    if (fs.exists(p.userDir)) return p
  }
  return null
}

// Where a Windows game's per-user folder ends up. `parts` is relative to the user's home on
// Windows: ['AppData', 'LocalLow', 'IronGate', 'Valheim'], ['Zomboid'], ['Documents', 'My Games']
export function windowsUserPath(parts: string[], where: { os: HostOS; home: string; proton?: ProtonPrefix | null }): string | null {
  if (where.os === 'windows') return win32.join(where.home, ...parts)
  if (!where.proton) return null
  // Wine names "Documents" as it is; older prefixes have "My Documents" too
  return posix.join(where.proton.userDir.replace(/\\/g, '/'), ...parts)
}

