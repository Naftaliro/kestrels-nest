// The dedicated server's command line. The app starts the real program directly (not
// FactoryServer.exe / FactoryServer.sh), so the PID the core follows is the server's own.
// Options checked against the wiki (Dedicated servers) and a real 1.2.5 server:
//   -Port=<n>          game (UDP) and HTTPS API (TCP). Taken: the server quietly tries the next
//                      port up, so the app checks ports before a start
//   -ReliablePort=<n>  reliable messaging (TCP). Taken: the server doesn't start
//   -multihome=<ip>    listen on one address only (the real test uses 127.0.0.1)
//   -log -unattended   log to stdout, no dialogs (defaults on Linux, harmless there)
//   -DisableSeasonalEvents
// Pure.

import { PROJECT_ARG, SERVER_BINARY, type ServerPlatform } from './constants'

export interface LaunchInput {
  platform: ServerPlatform
  serverDir: string
  port: number
  reliablePort: number
  /** listen on this address only (empty: every address) */
  bindAddress?: string
  seasonalEvents?: boolean
  extraArgs?: string[]
}

export interface BuiltLaunch {
  exe: string
  args: string[]
  cwd: string
}

export function joinPath(platform: ServerPlatform, ...parts: string[]): string {
  const sep = platform === 'win32' ? '\\' : '/'
  return parts.map((p, i) => {
    let s = platform === 'win32' ? p.replace(/\//g, '\\') : p
    if (i > 0) s = s.replace(/^[\\/]+/, '')
    if (i < parts.length - 1) s = s.replace(/[\\/]+$/, '')
    return s
  }).filter(Boolean).join(sep)
}

// what the app sets itself: never from "extra" arguments
const OWNED = /^-(port|reliableport|multihome|log|unattended|disableseasonalevents)(=|$)/i

export function cleanExtraArgs(args: string[] | undefined): string[] {
  return (args || []).map(a => a.trim()).filter(a => /^-[A-Za-z][A-Za-z0-9_.:\-]*(=[^\s"]{0,200})?$/.test(a) && !OWNED.test(a)).slice(0, 20)
}

export const isIpv4 = (s: string) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(s) && s.split('.').every(n => Number(n) <= 255)

export function buildLaunch(i: LaunchInput): BuiltLaunch {
  const args = [
    PROJECT_ARG,
    `-Port=${i.port}`,
    `-ReliablePort=${i.reliablePort}`,
    '-log',
    '-unattended',
    ...(i.bindAddress && isIpv4(i.bindAddress) ? [`-multihome=${i.bindAddress}`] : []),
    ...(i.seasonalEvents === false ? ['-DisableSeasonalEvents'] : []),
    ...cleanExtraArgs(i.extraArgs),
  ]
  return { exe: joinPath(i.platform, i.serverDir, SERVER_BINARY[i.platform]), args, cwd: i.serverDir }
}
