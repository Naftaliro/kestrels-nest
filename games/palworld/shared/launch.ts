// Builds and checks the dedicated server's command line.
//
// Facts (docs/PALWORLD.md section 2): PalServer.exe / PalServer.sh only start
// Pal/Binaries/<Win64|Linux>/PalServer-*-Shipping[-Cmd] with "Pal" first and the rest of
// the arguments after it. gamehub starts that binary itself so the PID it tracks is the
// server's, and adds `-stdout -FullStdOutLogOutput`: without them the server's stdout is
// block-buffered when it's a pipe and nothing arrives until it exits (seen on Windows,
// build v1.0.5.102999).
//
// Stopping is always over the REST API (POST /shutdown, which saves first); there's no
// console Ctrl+C or signal to rely on. That's why the admin API and an admin password are
// required (configSchema.settingsIssues checks the ini side).

import type { LaunchSpec, ModFileOp } from '../../../shared/games/types'
import { DEFAULT_PORTS, LINUX_STEAMCLIENT, MAX_PLAYERS, SERVER_BINARY, SERVER_PROJECT_ARG, type ServerPlatform } from './constants'
import { joinPath } from './paths'

export interface PalworldServerProfile {
  /** Game port (UDP). The only one friends need forwarded. */
  port: number
  /** -players: max players for this run; overrides ServerPlayerMaxNum in the ini. */
  players: number
  /**
   * -publiclobby: register in the in-game community server list. Needed for Xbox and PS5
   * players (they can't join by IP). Off = private, friends join by address.
   */
  community: boolean
  /** -publicip / -publicport: only for community servers when auto-detection gets them wrong. */
  publicIp?: string
  publicPort?: number
  /**
   * -useperfthreads -NoAsyncLoadingThread -UseMultithreadForDS. Pocketpair's 1.0 docs say
   * leaving them off "may improve performance"; the official Docker compose still passes them.
   * Off by default; "Performance presets" can measure both.
   */
  perfThreads?: boolean
  /** -NumberOfWorkerThreadsServer=N, only together with perfThreads. */
  workerThreads?: number
  /** -NoMods: start without any server mods (Windows server; troubleshooting). */
  noMods?: boolean
  /** Passed as-is after everything else (Advanced). */
  extraArgs?: string[]
}

export const PROFILE_DEFAULTS: PalworldServerProfile = {
  port: DEFAULT_PORTS.game,
  players: 8,
  community: false,
  perfThreads: false,
}

export interface ProfileIssue {
  field: keyof PalworldServerProfile | 'restPort'
  level: 'error' | 'warning'
  message: string
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const PRIVATE_IP = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/
/** Args gamehub sets itself; typing them in "Extra arguments" would fight the builder. */
const OWNED_ARGS = /^-(port|players|publiclobby|publicip|publicport|useperfthreads|noasyncloadingthread|usemultithreadfords|numberofworkerthreadsserver|nomods|stdout|fullstdoutlogoutput)\b/i

export function validateProfile(p: PalworldServerProfile, opts: { restPort?: number; serverPassword?: string } = {}): ProfileIssue[] {
  const out: ProfileIssue[] = []
  const portOk = (n: unknown) => Number.isInteger(n) && (n as number) >= 1024 && (n as number) <= 65535
  if (!portOk(p.port)) out.push({ field: 'port', level: 'error', message: 'Pick a port between 1024 and 65535 (the usual one is 8211).' })
  if (!Number.isInteger(p.players) || p.players < 1 || p.players > MAX_PLAYERS) out.push({ field: 'players', level: 'error', message: `Max players must be 1 to ${MAX_PLAYERS}.` })
  if (p.port === DEFAULT_PORTS.query) out.push({ field: 'port', level: 'error', message: `Port ${DEFAULT_PORTS.query} is the server's Steam query port; pick another game port.` })
  if (opts.restPort !== undefined && opts.restPort === p.port) out.push({ field: 'restPort', level: 'warning', message: 'The admin API (TCP) and the game (UDP) share a number. It works, but different numbers are less confusing.' })
  if (p.publicIp !== undefined && p.publicIp !== '') {
    if (!IPV4.test(p.publicIp)) out.push({ field: 'publicIp', level: 'error', message: 'That isn\'t an IPv4 address like 203.0.113.7.' })
    else if (PRIVATE_IP.test(p.publicIp)) out.push({ field: 'publicIp', level: 'warning', message: 'That\'s a home-network address; people outside your network can\'t use it.' })
    if (!p.community) out.push({ field: 'publicIp', level: 'warning', message: 'Public IP only matters for community servers.' })
  }
  if (p.publicPort !== undefined && !portOk(p.publicPort)) out.push({ field: 'publicPort', level: 'error', message: 'Pick a public port between 1024 and 65535.' })
  if (p.workerThreads !== undefined) {
    if (!Number.isInteger(p.workerThreads) || p.workerThreads < 1 || p.workerThreads > 256) out.push({ field: 'workerThreads', level: 'error', message: 'Worker threads must be a whole number from 1 to 256.' })
    if (!p.perfThreads) out.push({ field: 'workerThreads', level: 'warning', message: 'Worker threads only take effect with the multithreading options on.' })
  }
  if (p.community && !opts.serverPassword) out.push({ field: 'community', level: 'warning', message: 'A community server without a join password lets anyone in the server list join.' })
  for (const a of p.extraArgs ?? []) {
    if (OWNED_ARGS.test(a.trim())) out.push({ field: 'extraArgs', level: 'error', message: `${a.trim().split('=')[0]} is set by the app; change it with the settings above.` })
    if (/[\r\n"]/.test(a)) out.push({ field: 'extraArgs', level: 'error', message: 'Extra arguments can\'t contain quotes or line breaks.' })
  }
  return out
}

export function buildArgs(p: PalworldServerProfile): string[] {
  const args = [SERVER_PROJECT_ARG, `-port=${p.port}`, `-players=${p.players}`]
  if (p.community) {
    args.push('-publiclobby')
    if (p.publicIp) args.push(`-publicip=${p.publicIp}`)
    if (p.publicPort) args.push(`-publicport=${p.publicPort}`)
  }
  if (p.perfThreads) {
    args.push('-useperfthreads', '-NoAsyncLoadingThread', '-UseMultithreadForDS')
    if (p.workerThreads) args.push(`-NumberOfWorkerThreadsServer=${p.workerThreads}`)
  }
  if (p.noMods) args.push('-NoMods')
  // unbuffered engine log on stdout: the ready line arrives when it happens
  args.push('-stdout', '-FullStdOutLogOutput')
  for (const a of p.extraArgs ?? []) if (a.trim()) args.push(a.trim())
  return args
}

export interface PalworldLaunch {
  spec: LaunchSpec
  /** Run before starting (Linux: what PalServer.sh does every time). Paths are absolute. */
  prepare: ModFileOp[]
  /** How long the core waits after asking the server to stop before killing it. */
  stopTimeoutMs: number
}

/** Seconds the in-game warning shows before a normal stop; the save itself takes well under a second on a small world. */
export const DEFAULT_SHUTDOWN_WAIT_S = 10

export function buildLaunch(p: PalworldServerProfile, opts: { platform: ServerPlatform; serverDir: string; shutdownWaitS?: number }): PalworldLaunch {
  const problems = validateProfile(p).filter(i => i.level === 'error')
  if (problems.length) throw new Error(problems.map(i => i.message).join(' '))
  const { platform, serverDir } = opts
  const exe = joinPath(platform, serverDir, SERVER_BINARY[platform])
  const prepare: ModFileOp[] = platform === 'linux'
    ? [
        { op: 'copy', from: joinPath('linux', serverDir, LINUX_STEAMCLIENT.from), to: joinPath('linux', serverDir, LINUX_STEAMCLIENT.to) },
        { op: 'chmod', path: exe, mode: 0o755 },
      ]
    : []
  const wait = opts.shutdownWaitS ?? DEFAULT_SHUTDOWN_WAIT_S
  return {
    spec: {
      exe,
      args: buildArgs(p),
      cwd: serverDir,
      // stopped over the REST API by the game's stop(); see restApi.ts
      stop: { method: 'rcon' },
      needsOwnConsole: false,
    },
    prepare,
    stopTimeoutMs: (wait + 30) * 1000,
  }
}
