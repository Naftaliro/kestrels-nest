// The command line for a Terraria server, vanilla or tModLoader, always fully unattended: the
// world, port and player count are on the command line (so the server never stops to ask),
// the rest comes from the server's own serverconfig.txt (Configs tab). Saves go to the
// server's own data folder, never the player's Documents. Pure.
//
// Programs (relative to the server's program folder):
//   vanilla, Windows   TerrariaServer.exe (needs Microsoft XNA Framework 4.0)
//   vanilla, Windows   portable/TerrariaServer.exe with -nogns: the zip's Linux build (FNA) run
//                      on .NET Framework, our fix for PCs without XNA (it can't load the
//                      32-bit networking library, hence -nogns)
//   vanilla, Linux     TerrariaServer.bin.x86_64 (the zip's own runtime; the TerrariaServer
//                      script only sets MONO_IOMAP=all and starts it)
//   tModLoader         dotnet/dotnet(.exe) tModLoader.dll -server (what start-tModLoaderServer
//                      ends up running, without the bash wrapper, so the PID is the server's)
//
// Stopping: "exit" on its console saves and quits (checked on both). tModLoader reads its
// console as UTF-16 on Windows (it sets Console.InputEncoding to Unicode; plain UTF-8 lines
// never arrive) and as UTF-8 on Linux (checked 2026-12-05: UTF-16 lines are "Invalid
// command."); vanilla reads plain text on both.

import type { LaunchSpec } from '../../../shared/games/types'
import type { ServerPlatform, Variant } from './constants'

export interface LaunchInput {
  platform: ServerPlatform
  variant: Variant
  /** the program folder (vanilla zip contents, or the tModLoader release + dotnet/) */
  programDir: string
  /** where worlds (and tModLoader's Mods/ModConfigs) live */
  dataDir: string
  configFile: string
  worldFile: string
  port: number
  players: number
  /** first start of a new world */
  autocreate?: { size: number; name: string; seed: string }
  /** tModLoader: the Workshop folder SteamCMD fills (<dir>/steamapps/workshop) */
  workshopDir?: string
  /** Windows vanilla without XNA: the portable build (our fix) */
  portable?: boolean
  /** tModLoader on Linux without the ICU library: .NET's invariant mode (our fix) */
  noIcu?: boolean
  /** tModLoader on Linux: which encoding its console reads (UTF-8 unless set; see docs/TERRARIA.md) */
  stdinEncoding?: 'utf8' | 'utf16le'
  banlist?: string
  /** UPnP port forwarding on the router (off unless the host turns it on: -noupnp) */
  upnp?: boolean
  /** the server's language: English keeps the lines the app reads the same ("en-US") */
  language?: string
  extraArgs?: string[]
}

export const join = (platform: ServerPlatform, ...parts: string[]) => {
  const sep = platform === 'win32' ? '\\' : '/'
  return parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).filter(Boolean).join(sep)
}

export function programOf(i: Pick<LaunchInput, 'platform' | 'variant' | 'programDir' | 'portable'>): string {
  if (i.variant === 'tmodloader') return join(i.platform, i.programDir, 'dotnet', i.platform === 'win32' ? 'dotnet.exe' : 'dotnet')
  if (i.platform === 'linux') return join(i.platform, i.programDir, 'TerrariaServer.bin.x86_64')
  return i.portable ? join(i.platform, i.programDir, 'portable', 'TerrariaServer.exe') : join(i.platform, i.programDir, 'TerrariaServer.exe')
}

/** The working folder: the program's own (vanilla reads its DLLs from there, tModLoader its dll). */
export function cwdOf(i: Pick<LaunchInput, 'platform' | 'variant' | 'programDir' | 'portable'>): string {
  if (i.variant === 'vanilla' && i.platform === 'win32' && i.portable) return join(i.platform, i.programDir, 'portable')
  return i.programDir
}

const SAFE_ARG = /^[^\0\r\n"]*$/

export function buildLaunch(i: LaunchInput): { spec: LaunchSpec; args: string[] } {
  for (const v of [i.programDir, i.dataDir, i.configFile, i.worldFile, i.workshopDir || '', i.banlist || '']) {
    if (!SAFE_ARG.test(v)) throw new Error(`"${v}" can't be passed to the server (quotes or line breaks).`)
  }
  if (!Number.isInteger(i.port) || i.port < 1 || i.port > 65535) throw new Error('Pick a port between 1 and 65535.')
  if (!Number.isInteger(i.players) || i.players < 1 || i.players > 255) throw new Error('Players must be between 1 and 255.')
  const args: string[] = []
  if (i.variant === 'tmodloader') args.push('tModLoader.dll', '-server')
  args.push('-config', i.configFile)
  // vanilla: -savedirectory; tModLoader: -tmlsavedirectory (no /tModLoader appended)
  args.push(i.variant === 'tmodloader' ? '-tmlsavedirectory' : '-savedirectory', i.dataDir)
  args.push('-world', i.worldFile, '-port', String(i.port), '-players', String(i.players))
  if (i.autocreate) {
    args.push('-autocreate', String(i.autocreate.size), '-worldname', i.autocreate.name)
    if (i.autocreate.seed) args.push('-seed', i.autocreate.seed)
  }
  if (i.banlist) args.push('-banlist', i.banlist)
  if (!i.upnp) args.push('-noupnp')
  if (i.language && /^[a-z]{2}-[A-Z]{2}$/.test(i.language)) args.push('-language', i.language)
  if (i.variant === 'tmodloader') {
    // no Steam lobby (it would ask about friends), mods from our own Workshop folder
    args.push('-nosteam')
    if (i.workshopDir) args.push('-steamworkshopfolder', i.workshopDir)
  }
  if (i.variant === 'vanilla' && i.platform === 'win32' && i.portable) args.push('-nogns')
  for (const a of i.extraArgs || []) if (SAFE_ARG.test(a) && a.trim()) args.push(a)
  const env: Record<string, string> = {}
  if (i.variant === 'tmodloader') env.DOTNET_ROLL_FORWARD = 'Disable'
  // .NET stops at once without ICU (libicu) unless it runs in invariant mode (our fix). Terraria
  // makes CultureInfo("en-US") and the other game languages, which invariant mode refuses
  // unless any culture name is allowed (seen on Linux, tModLoader v2026.10.3.1)
  if (i.variant === 'tmodloader' && i.platform === 'linux' && i.noIcu) {
    env.DOTNET_SYSTEM_GLOBALIZATION_INVARIANT = '1'
    env.DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY = '0'
  }
  if (i.variant === 'vanilla' && i.platform === 'linux') env.MONO_IOMAP = 'all'
  const spec: LaunchSpec = {
    exe: programOf(i),
    args,
    cwd: cwdOf(i),
    ...(Object.keys(env).length ? { env } : {}),
    stop: { method: 'stdin', command: 'exit' },
    ...(stdinEncodingOf(i) === 'utf16le' ? { stdinEncoding: 'utf16le' as const } : {}),
  }
  return { spec, args }
}

/** How the server reads its console. tModLoader: UTF-16 on Windows, UTF-8 on Linux (both checked); a server can override Linux's. */
export function stdinEncodingOf(i: Pick<LaunchInput, 'platform' | 'variant' | 'stdinEncoding'>): 'utf8' | 'utf16le' {
  if (i.variant !== 'tmodloader') return 'utf8'
  if (i.platform === 'win32') return 'utf16le'
  return i.stdinEncoding || 'utf8'
}

/** The command line with the password-ish parts hidden, for "Show command line". */
export function redactArgs(args: string[]): string[] {
  const out = [...args]
  for (let k = 0; k < out.length - 1; k++) if (/^-(pass|password)$/i.test(out[k])) out[k + 1] = '••••'
  return out
}
