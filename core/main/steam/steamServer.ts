// Installing, updating and checking any SteamCMD dedicated server from its game's
// SteamServerTemplate (shared/steam/serverTemplate.ts): free space first, SteamCMD (one copy
// at a time, one retry after it updates itself), plain progress lines, then the template's
// file check and Steam's build id. Games only give the template and a folder.

import { existsSync, readFileSync, statfsSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { checkServerInstall, downloadGbFor, installOutcome, spaceProblem, type InstallCheck, type ServerOs, type SteamServerTemplate } from '../../../shared/steam/serverTemplate'
import { trackWork } from '../mods/modWork'
import { ensureSteamCmd, installAppWith, runSteamCmd, exclusive, steamProgress, type SteamCmdRun } from './steamcmd'
import { errorText } from '../../../shared/errorText'

export interface SteamServerDeps {
  // the SteamCMD program (downloaded the first time)
  steamcmd: () => Promise<string>
  run: (exe: string) => SteamCmdRun
  exists: (path: string) => boolean
  readText: (path: string) => string | undefined
  // free bytes on the drive that holds this path (null: unknown)
  freeBytes: (path: string) => number | null
  mkdir: (path: string) => void
}

export function realSteamServerDeps(steamcmdDir: string): SteamServerDeps {
  return {
    steamcmd: () => ensureSteamCmd(steamcmdDir),
    run: exe => (args, onLine) => runSteamCmd(exe, args, onLine),
    exists: p => existsSync(p),
    readText: p => { try { return readFileSync(p, 'utf-8') } catch { return undefined } },
    freeBytes: p => {
      // the nearest folder that exists (the install folder may not yet)
      let at = p
      for (let i = 0; i < 40 && !existsSync(at); i++) { const up = dirname(at); if (up === at) break; at = up }
      try { const s = statfsSync(at); return Number(s.bavail) * Number(s.bsize) } catch { return null }
    },
    mkdir: p => mkdirSync(p, { recursive: true }),
  }
}

export function serverInstallState(t: SteamServerTemplate, os: ServerOs, dir: string, deps: Pick<SteamServerDeps, 'exists' | 'readText'>): InstallCheck {
  return checkServerInstall(t, os, dir, deps)
}

export interface InstallResult {
  success: boolean
  message?: string
  buildId?: string
  // the build before (an update changed it when they differ)
  previousBuildId?: string
}

// Install or update. validate: SteamCMD checks every file (slower, fixes a broken install).
// branchArgs: a Steam beta branch (['-beta', 'v2.6']), passed to app_update as they are
type InstallOptions = { validate?: boolean; onLine?: (line: string) => void; branchArgs?: string[] }

// listed as running while it goes, so closing the app asks first (core/main/mods/modWork.ts)
export function installSteamServer(t: SteamServerTemplate, os: ServerOs, dir: string, deps: SteamServerDeps, o: InstallOptions = {}): Promise<InstallResult> {
  return trackWork('install', `Downloading ${t.label}`, () => installNow(t, os, dir, deps, o))
}

async function installNow(t: SteamServerTemplate, os: ServerOs, dir: string, deps: SteamServerDeps, o: InstallOptions): Promise<InstallResult> {
  const say = o.onLine || (() => undefined)
  if (!t.platforms.includes(os)) return { success: false, message: `${t.label.replace(/^./, c => c.toUpperCase())} doesn't run on this system.` }
  const before = serverInstallState(t, os, dir, deps)
  const space = spaceProblem(t, os, deps.freeBytes(dir), before.ok)
  if (space) return { success: false, message: space }
  try {
    deps.mkdir(dir)
    say('Getting the download tool ready...')
    const exe = await deps.steamcmd()
    say(before.ok ? `Checking ${t.label} for updates...` : `Downloading ${t.label} (about ${downloadGbFor(t, os)} GB the first time)...`)
    const lines: string[] = []
    const r = await exclusive(() => installAppWith(deps.run(exe), t.appId, dir, l => { lines.push(l); say(steamProgress(l, t.label.replace(/^the /, '').replace(/^./, c => c.toUpperCase()))) }, { validate: o.validate ?? !before.ok, ...(o.branchArgs?.length ? { branchArgs: o.branchArgs } : {}) }))
    if (!r.success) return { success: false, message: installOutcome(t, r.code, lines).message, ...(before.buildId ? { previousBuildId: before.buildId } : {}) }
    const after = serverInstallState(t, os, dir, deps)
    if (!after.ok) return { success: false, message: after.message || `The download finished, but some of the server's files aren't there. Try again.` }
    return { success: true, ...(after.buildId ? { buildId: after.buildId } : {}), ...(before.buildId ? { previousBuildId: before.buildId } : {}) }
  } catch (e) {
    return { success: false, message: errorText(e) }
  }
}
