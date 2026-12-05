// One declarative description per game of a dedicated server that SteamCMD installs:
// which app, which files prove it's installed (per OS), how big it is, its ports, how it
// stops and what line says it's ready. The core installs, checks and updates any such server
// from it (core/main/steam/steamServer.ts); the game keeps only what's really its own.
// Pure: the file checks go through a probe.

import type { PortSpec, StopMethod } from '../games/types'
import { parseAcf } from './acf'

export type ServerOs = 'win32' | 'linux'

export interface SteamServerTemplate {
  /** SteamCMD app id of the dedicated server. */
  appId: number
  /** SteamCMD's anonymous login can download it. */
  anonymous: boolean
  /** What people call it ("the Palworld server"), for progress lines and messages. */
  label: string
  /** OSes SteamCMD has a depot for. */
  platforms: ServerOs[]
  /** Relative to the install folder (forward slashes); all must exist after a good install. */
  requiredFiles: Partial<Record<ServerOs, string[]>>
  /** Rough size in GB per OS (the depots differ: Satisfactory is 16 GB on Windows, 3 on Linux),
   *  for "about X GB" and the "needs X GB free" check. Rounded up from a measured install. */
  downloadGb: Record<ServerOs, number>
  ports: PortSpec[]
  /** How a graceful stop works, then how long until it's killed. */
  stop: { method: StopMethod['method']; stopTimeoutMs: number }
  /** A stdout line that means it's up. */
  readyPattern: RegExp
  /** Files its first start creates (configs), which the app waits for before editing them. */
  firstRunCreates?: Partial<Record<ServerOs, string[]>>
}

export interface TemplateProbe {
  exists(path: string): boolean
  /** File contents, or undefined when missing. */
  readText(path: string): string | undefined
}

export interface InstallCheck {
  ok: boolean
  missing: string[]
  /** Steam's build id from the server's appmanifest (its version, as Steam counts). */
  buildId?: string
  /** Plain message when not ok. */
  message?: string
}

export function joinUnder(os: ServerOs, dir: string, rel: string): string {
  const sep = os === 'win32' ? '\\' : '/'
  const r = os === 'win32' ? rel.replace(/\//g, '\\') : rel
  return dir.replace(/[\\/]+$/, '') + sep + r.replace(/^[\\/]+/, '')
}

/** Are the files there, and which build is it. */
export function checkServerInstall(t: SteamServerTemplate, os: ServerOs, dir: string, fs: TemplateProbe): InstallCheck {
  if (!t.platforms.includes(os)) return { ok: false, missing: [], message: `${cap(t.label)} doesn't run on this system.` }
  const required = t.requiredFiles[os] || []
  const missing = required.filter(f => !fs.exists(joinUnder(os, dir, f)))
  const acf = fs.readText(joinUnder(os, dir, `steamapps/appmanifest_${t.appId}.acf`))
  const buildId = acf ? parseAcf(acf)?.buildId : undefined
  if (!missing.length) return { ok: true, missing, ...(buildId ? { buildId } : {}) }
  return {
    ok: false,
    missing,
    ...(buildId ? { buildId } : {}),
    message: missing.length === required.length
      ? `${cap(t.label)} isn't installed in this folder yet.`
      : `The download of ${t.label} is incomplete. Install it again (the app checks every file and only fetches what's missing).`,
  }
}

/** SteamCMD's last words as a plain outcome. Lines seen on real installs (Palworld, Valheim). */
export function installOutcome(t: Pick<SteamServerTemplate, 'appId' | 'label'>, code: number | null, lines: string[]): { ok: boolean; message: string } {
  const all = lines.join('\n')
  if (new RegExp(`Success! App '${t.appId}' (fully installed|already up to date)`).test(all)) return { ok: true, message: `${cap(t.label)} is installed and up to date.` }
  if (/Missing configuration/i.test(all) || code === 7) return { ok: false, message: 'The download tool needed a second go (it updated itself). Try again.' }
  if (/Not enough disk space|0x202/i.test(all)) return { ok: false, message: 'There isn\'t enough free space on that drive.' }
  if (/No subscription|0x6\b/i.test(all) && /ERROR/i.test(all)) return { ok: false, message: `Steam wouldn't hand out ${t.label} anonymously right now. Try again later.` }
  if (/(No Connection|Timeout|connection)/i.test(all) && /ERROR|FAILED/i.test(all)) return { ok: false, message: 'The download tool couldn\'t reach Steam. Check the internet connection and try again.' }
  return { ok: false, message: `The download tool stopped without finishing (code ${code ?? 'none'}).` }
}

/** The size on this OS, in GB. Takes the window's 'windows' too (hub.platform.os). */
export function downloadGbFor(t: Pick<SteamServerTemplate, 'downloadGb'>, os: ServerOs | 'windows'): number {
  return t.downloadGb[os === 'windows' ? 'win32' : os]
}

/** Free space problem in words, or null when there's room (bytes free on the target drive). */
export function spaceProblem(t: Pick<SteamServerTemplate, 'downloadGb' | 'label'>, os: ServerOs, freeBytes: number | null, alreadyInstalled: boolean): string | null {
  if (freeBytes === null || alreadyInstalled) return null
  const size = downloadGbFor(t, os)
  if (freeBytes >= size * 1024 ** 3) return null
  const gb = (n: number) => (n / 1024 ** 3).toFixed(1)
  return `${cap(t.label)} needs about ${size} GB, and that drive has ${gb(freeBytes)} GB free. Free up some space or pick another folder.`
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
