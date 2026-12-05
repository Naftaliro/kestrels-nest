// The "App and system" part of a problem report, worked out from plain inputs (the
// environment, os.release(), /etc/os-release) so it can be tested. No Electron in here.

import { distroFamily, parseOsRelease } from '../../../shared/platform'
import type { ReportGameLine } from '../../../shared/report/report'
import type { GameSummary } from '../../../shared/games/types'

type Env = Record<string, string | undefined>

// "Windows 11 (10.0.26100), x64": Windows 11 still says 10.0, the build tells them apart
export function windowsName(release: string, arch: string): string {
  const build = Number(release.split('.')[2] || 0)
  const name = build >= 22000 ? 'Windows 11' : release.startsWith('10.') ? 'Windows 10' : 'Windows'
  return `${name} (${release}), ${arch}`
}

// "KDE (wayland)", "GNOME (x11)", "Steam Game Mode (gamescope)", "none (no desktop)"
export function desktopName(env: Env): string {
  const de = env.XDG_CURRENT_DESKTOP || env.DESKTOP_SESSION || env.XDG_SESSION_DESKTOP || ''
  const session = env.XDG_SESSION_TYPE || (env.WAYLAND_DISPLAY ? 'wayland' : env.DISPLAY ? 'x11' : '')
  if (/gamescope/i.test(de) || env.SteamGamepadUI === '1' || env.GAMESCOPE_WAYLAND_DISPLAY) return 'Steam Game Mode (gamescope)'
  if (!de && !session) return 'none (no desktop)'
  return `${de || 'unknown'}${session ? ` (${session})` : ''}`
}

// how the app was installed on Linux: AppImage, Flatpak, Snap, the .deb / pacman package, or
// not packaged (npm run dev)
export function linuxPackage(o: { env: Env; packaged: boolean; execPath: string; osRelease: string }): string {
  if (o.env.APPIMAGE) return 'AppImage'
  if (o.env.FLATPAK_ID || o.env.container === 'flatpak') return 'Flatpak'
  if (o.env.SNAP) return 'Snap'
  if (!o.packaged) return 'not packaged (development run)'
  if (/^\/(opt|usr)\//.test(o.execPath)) {
    const family = distroFamily(parseOsRelease(o.osRelease))
    return family === 'debian' ? '.deb package' : family === 'arch' || family === 'steamos' ? 'pacman package' : 'system package'
  }
  return 'unpacked folder'
}

export function linuxDistro(osRelease: string, kernel: string, arch: string): string {
  const d = parseOsRelease(osRelease)
  return `${d.name || d.id || 'unknown'} (kernel ${kernel}, ${arch})`
}

// one line per game: "installed (Steam, Proton, build 123)", "not installed"
export function gameLines(list: GameSummary[], nameOf: (id: string) => string): ReportGameLine[] {
  return list.map(g => {
    if (g.error) return { name: nameOf(g.id), state: `couldn't check (${g.error.slice(0, 200)})` }
    if (!g.installed) return { name: nameOf(g.id), state: 'not installed' }
    const i = g.install
    const bits = [i?.library ? 'Steam' : 'found', i?.proton ? 'Proton' : '', i?.buildId ? `build ${i.buildId}` : '', i?.version ? `version ${i.version}` : '', i?.serverOnly ? 'only the server' : i?.serverDir ? 'server found' : '']
    return { name: nameOf(g.id), state: `installed (${bits.filter(Boolean).join(', ')})` }
  })
}
