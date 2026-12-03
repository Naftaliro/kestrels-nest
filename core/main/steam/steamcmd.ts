// SteamCMD for every game: getting it (Valve's download, https only, unpacked by the OS's own
// tools), running it without a shell, one copy at a time, and turning its output into
// progress. A game builds its own +app_update / +workshop_download_item lines with the
// helpers here and its own app ids.
// Moved from Knox Launcher's steamcmd.ts as it was; the Project Zomboid parts stay in
// games/pz/main/steamcmd.ts.

import { join, dirname } from 'path'
import { existsSync, mkdirSync, readFileSync } from 'fs'
import { spawn } from 'child_process'
import https from 'https'
import fs from 'fs'
import { redirectTarget } from '../security/httpsOnly'
import { platform, paths, HOST_OS } from '../platform/index'
import type { LibsAdvice } from '../../../shared/platform'
import { libraryFolders } from './locations'
import { realFs } from './realFs'

// SteamCMD can't run here until the user installs something (Linux: its 32-bit libraries).
// The message says what, the window also gets the command to copy
export class SteamCmdNeedsLibs extends Error {
  constructor(readonly advice: LibsAdvice) {
    super(advice.command ? `${advice.message} ${advice.command}` : advice.message)
  }
}

// A folder for +force_install_dir: a full path. No quotes (Windows doesn't allow them in
// names, and SteamCMD would read one as the end of the path) and nothing SteamCMD would read
// as the start of another +command
export function checkedDir(dir: string): string {
  if (typeof dir !== 'string' || !paths.isAbsolute(dir) || /["\0\r\n]/.test(dir) || /(^|\s)\+/.test(dir)) {
    throw new Error(`"${String(dir)}" isn't a folder SteamCMD can install into.`)
  }
  return dir
}

// SteamCMD is always our own steamcmd.exe (steamcmd.sh on Linux), never some other program
// the window names
export function checkedSteamCmd(exe: string): string {
  if (!platform.isSteamCmd(exe)) {
    throw new Error(`"${String(exe)}" isn't SteamCMD.`)
  }
  return exe
}

// SteamCMD falls over if two copies run against the same folder, so everything goes through here one at a time
let queue: Promise<unknown> = Promise.resolve()
export function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.catch(() => undefined)
  return run
}

// The +app_update line for an app (a dedicated server), always with its branch (see
// branchArgs in the game's own code for the -beta part)
export function appUpdateArgs(appId: string | number, installDir: string, branchArgs: string[] = [], validate = true): string[] {
  if (!/^\d{1,10}$/.test(String(appId))) throw new Error(`"${String(appId)}" isn't a Steam app id.`)
  return [
    '+force_install_dir', checkedDir(installDir),
    '+login', 'anonymous',
    '+app_update', String(appId), ...branchArgs, ...(validate ? ['validate'] : []),
    '+quit',
  ]
}

// +workshop_download_item lines for one app. Only plain numbers get anywhere near SteamCMD
export function workshopItemArgs(appId: string | number, installDir: string, workshopIds: string[]): string[] {
  if (!/^\d{1,10}$/.test(String(appId))) throw new Error(`"${String(appId)}" isn't a Steam app id.`)
  const bad = workshopIds.find(id => typeof id !== 'string' || !/^\d{1,20}$/.test(id))
  if (bad !== undefined) throw new Error(`"${String(bad)}" isn't a Workshop item id.`)
  return [
    '+force_install_dir', checkedDir(installDir),
    '+login', 'anonymous',
    ...workshopIds.flatMap(id => ['+workshop_download_item', String(appId), id]),
    '+quit',
  ]
}

// Every Steam library folder (they can be on any drive), from Steam's own list. Where Steam
// is: the registry on Windows, ~/.steam (or the Flatpak's or Snap's folder) on Linux
export async function steamLibraries(): Promise<string[]> {
  return libraryFolders(await platform.steamRoots(), realFs)
}

export async function ensureSteamCmd(targetDir: string): Promise<string> {
  // nothing gets downloaded that can't run here anyway
  const missing = await platform.steamCmdMissing()
  if (missing) throw new SteamCmdNeedsLibs(missing)
  if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true })
  const exe = join(targetDir, platform.steamcmd.exeName)
  if (existsSync(exe)) return exe

  const archive = join(targetDir, platform.steamcmd.archiveName)
  await downloadFile(platform.steamcmd.downloadUrl, archive)
  await platform.unpackSteamCmd(archive, targetDir)
  fs.unlinkSync(archive)
  await bootstrapSteamCmd(exe)
  return exe
}

// A fresh steamcmd.exe is only the updater: its first run downloads the rest of SteamCMD and
// exits (code 7) without doing anything it was asked to. Get that over with right after
// unzipping, so the first real job (the 7 GB server download) doesn't fail. A run that has
// nothing left to update exits 0. It also fetches the app info once: with an empty cache the
// first +app_update fails with "Missing configuration"
const BOOTSTRAP_ARGS = ['+login', 'anonymous', '+app_info_update', '1', '+quit']
async function bootstrapSteamCmd(exe: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = await runSteamCmd(exe, BOOTSTRAP_ARGS, () => undefined).catch(() => null)
    if (code === 0) return
  }
}

// SteamCMD stopped for a reason that goes away when it runs again: it updated itself (7), or
// its app info cache was still empty ("Missing configuration")
export function worthRetrying(code: number | null, output: string[]): boolean {
  return code === 7 || output.some(l => /Failed to install app '\d+' \(Missing configuration\)/i.test(l))
}

// SteamCMD's " Update state (0x61) downloading, progress: 42.17 (...)" as "<what>: downloading 42%".
// Its last line is "(0x0) unknown, progress: 0.00", which says nothing
export function steamProgress(line: string, what: string): string {
  const m = line.match(/Update state \(0x[0-9a-f]+\)\s*([a-z ]+?),\s*progress:\s*([\d.]+)/i)
  if (!m || /unknown/i.test(m[1])) return `${what}...`
  const stage = m[1].trim().replace(/^verifying update$/i, 'checking files').replace(/^committing$/i, 'installing files')
  return `${what}: ${stage} ${Math.round(parseFloat(m[2]))}%`
}

// Run steamcmd with the given +commands, feeding each output line to onLine. No shell: the
// arguments go to steamcmd as they are, so & | > and the like in them are just text
export async function runSteamCmd(exe: string, args: string[], onLine: (line: string) => void): Promise<number | null> {
  checkedSteamCmd(exe)
  const missing = await platform.steamCmdMissing()
  if (missing) throw new SteamCmdNeedsLibs(missing)
  const run = platform.steamCmdCommand(exe, args)
  return new Promise((resolve, reject) => {
    const proc = spawn(run.command, run.args, { cwd: dirname(exe), windowsHide: true, env: run.env })
    const handle = (prefix: string) => (data: Buffer) => {
      for (const line of data.toString().split(/\r?\n/)) {
        const trimmed = line.trim()
        if (trimmed) onLine(prefix + trimmed)
      }
    }
    proc.stdout.on('data', handle(''))
    proc.stderr.on('data', handle('[ERR] '))
    proc.on('close', resolve)
    proc.on('error', reject)
  })
}

export function downloadFile(url: string, dest: string, redirects = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    https.get(url, (response) => {
      if ((response.statusCode === 301 || response.statusCode === 302) && response.headers.location) {
        response.resume()
        // SteamCMD is a program the app runs, so https all the way
        const next = redirectTarget(url, response.headers.location)
        if (!next || redirects >= 10) { reject(new Error("Steam's download link went somewhere unexpected")); return }
        downloadFile(next, dest, redirects + 1).then(resolve).catch(reject)
        return
      }
      const file = fs.createWriteStream(dest)
      response.pipe(file)
      file.on('finish', () => file.close(() => resolve()))
      file.on('error', reject)
    }).on('error', (err) => {
      try { fs.unlinkSync(dest) } catch { /* nothing to clean */ }
      reject(err)
    })
  })
}

// Installs or updates an app (a dedicated server) and says whether it worked. A run that
// stops for a reason that goes away on its own (SteamCMD updated itself: exit code 7, or an
// empty app info cache) is run once more. One SteamCMD at a time (exclusive)
export type SteamCmdRun = (args: string[], onLine: (line: string) => void) => Promise<number | null>

export async function installAppWith(run: SteamCmdRun, appId: string | number, installDir: string, onLine: (line: string) => void, o: { validate?: boolean; branchArgs?: string[] } = {}): Promise<{ success: boolean; code: number | null; message?: string }> {
  const args = appUpdateArgs(appId, installDir, o.branchArgs || [], o.validate ?? true)
  let code: number | null = null
  for (let attempt = 0; attempt < 2; attempt++) {
    const lines: string[] = []
    code = await run(args, l => { lines.push(l); onLine(l) })
    if (lines.some(l => /Success! App '\d+' (fully installed|already up to date)/i.test(l))) return { success: true, code }
    if (attempt === 0 && worthRetrying(code, lines)) { onLine('The download tool updated itself; starting it again...'); continue }
    const err = lines.reverse().find(l => /^ERROR!|Error!|Failed to install/i.test(l))
    return { success: false, code, message: err ? err.replace(/^\[ERR\]\s*/, '') : `The download tool stopped (code ${code ?? 'unknown'}).` }
  }
  return { success: false, code, message: `The download tool stopped (code ${code ?? 'unknown'}).` }
}

export function installApp(exe: string, appId: string | number, installDir: string, onLine: (line: string) => void, o: { validate?: boolean; branchArgs?: string[] } = {}) {
  return exclusive(() => installAppWith((args, line) => runSteamCmd(exe, args, line), appId, installDir, onLine, o))
}
