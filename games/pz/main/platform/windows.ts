// Project Zomboid on Windows: the server runs StartServer64.bat in a console window of its own,
// PowerShell finds its java process, taskkill stops it (by PID, through the core platform).
// The .bat text itself is in winPzScripts.ts (tested there)

import { spawn, execFile, ChildProcess } from 'child_process'
import { join } from 'path'
import { readFileSync, writeFileSync } from 'fs'
import { sendKeysScript, PS_UTF8_OUTPUT, psJson } from '../../../../core/main/platform/winScripts'
import { isPidAlive, killProcessTree } from '../../../../core/main/platform/windows'
import { patchStartBat, launcherScript, serverWindowCommand } from './winPzScripts'
import type { PzServerPlatform, ServerLaunch } from './types'
import { errorText } from '../../../../shared/errorText'

// The window's title, which QuickEdit and SendKeys go by
const windowTitle = (serverName: string) => `PZ Server - ${serverName}`
const launcherName = (serverName: string) => `_pzm_launch_${serverName}.bat`

// ---------------------------------------------------------------------------
// Make a copy of StartServer64.bat we can tweak every launch (see patchStartBat).
// Regenerated on every start so Steam updates to the real bat still apply.
// ---------------------------------------------------------------------------
function writePatchedStartBat(serverDir: string, serverName: string, memoryMb?: number): string {
  const original = readFileSync(join(serverDir, 'StartServer64.bat'), 'utf-8')
  const name = `_pzm_StartServer64_${serverName}.bat`
  writeFileSync(join(serverDir, name), patchStartBat(original, memoryMb))
  return name
}

// QuickEdit is on by default in console windows. One click inside the server window
// puts it in "Select" mode, which blocks every write to the console, so java freezes
// on its next log line (players get a black screen, then can't reconnect).
// Windows reads per-title console settings from HKCU\Console\<title> when `start "<title>"`
// creates the window, so this turns QuickEdit off for the server window only.
// (Calling SetConsoleMode from a helper inside the bat doesn't stick, powershell restores it on exit.)
function disableQuickEdit(title: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      ['add', `HKCU\\Console\\${title}`, '/v', 'QuickEdit', '/t', 'REG_DWORD', '/d', '0', '/f'],
      { timeout: 5000, windowsHide: true },
      (err) => resolve(!err)
    )
  })
}

// one process as Get-CimInstance ... | ConvertTo-Json gives it (one alone isn't in a list)
type ProcRow = { ProcessId: number; CommandLine: string | null; CreationDate?: string }

// wmic got removed in newer Windows 11 builds, so ask CIM through powershell.
// Returns every java process that has a -servername, keyed by that name.
function findServerPids(): Promise<Map<string, number>> {
  return new Promise((resolve) => {
    const script = `${PS_UTF8_OUTPUT} Get-CimInstance Win32_Process -Filter "Name LIKE 'java%.exe'" | Select-Object ProcessId,CommandLine,CreationDate | ConvertTo-Json -Compress`
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 15000, windowsHide: true },
      (err, stdout) => {
        const result = new Map<string, number>()
        if (err || !stdout || !stdout.trim()) return resolve(result)
        try {
          const parsed = psJson(stdout) as ProcRow | ProcRow[]
          const procs: Array<{ ProcessId: number; CommandLine: string | null; CreationDate?: string }> = Array.isArray(parsed) ? parsed : [parsed]
          // with two copies of one server running, the first one started is the one that
          // got the ports, so lowest creation time wins
          const created = new Map<string, number>()
          for (const p of procs) {
            const match = (p.CommandLine || '').match(/-servername\s+"?([^"\s]+)"?/i)
            if (!match) continue
            const at = Number(String(p.CreationDate || '').match(/\d+/)?.[0] || Infinity)
            if (!result.has(match[1]) || at < (created.get(match[1]) ?? Infinity)) {
              result.set(match[1], p.ProcessId)
              created.set(match[1], at)
            }
          }
        } catch { /* bad json, treat as none */ }
        resolve(result)
      }
    )
  })
}

// The console window java runs in: `start` runs our launcher as `cmd /K`, which
// would otherwise sit at a prompt after the server is gone. Only returns the parent
// if it really is our launcher, so we never close some other cmd window.
function findLauncherWindowPid(javaPid: number): Promise<number | null> {
  return new Promise((resolve) => {
    const script = `${PS_UTF8_OUTPUT} $p = Get-CimInstance Win32_Process -Filter "ProcessId=${javaPid}"; if ($p) { Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress }`
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 15000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) return resolve(null)
        try {
          const parent: { ProcessId: number; Name: string; CommandLine: string | null } = psJson(stdout) as typeof parent
          const ours = /^cmd\.exe$/i.test(parent.Name) && /_pzm_launch_/i.test(parent.CommandLine || '')
          resolve(ours ? parent.ProcessId : null)
        } catch { resolve(null) }
      }
    )
  })
}

// Every console window of ours for this server, found by the launcher it runs
// (_pzm_launch_<name>.bat, so "Server1" never matches "Server10"). Works after java is gone too
function findLauncherWindows(serverName: string): Promise<number[]> {
  return new Promise((resolve) => {
    const script = `${PS_UTF8_OUTPUT} Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe'" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress`
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 15000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) return resolve([])
        try {
          const parsed = psJson(stdout) as ProcRow | ProcRow[]
          const procs: Array<{ ProcessId: number; CommandLine: string | null }> = Array.isArray(parsed) ? parsed : [parsed]
          const launcher = launcherName(serverName).toLowerCase()
          resolve(procs.filter(p => (p.CommandLine || '').toLowerCase().includes(launcher)).map(p => p.ProcessId))
        } catch { resolve([]) }
      }
    )
  })
}

// Last resort when RCON isn't answering: type into the console window.
function sendKeysToWindow(serverName: string, text: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Command', sendKeysScript(windowTitle(serverName), text)],
      { timeout: 5000, windowsHide: true },
      () => resolve(true)
    )
  })
}

export const windowsPzPlatform: PzServerPlatform = {
  // both go inside "..." in the launcher, where a quote would end them early
  launchProblem({ adminPassword, dataPath }) {
    if (/["\r\n]/.test(adminPassword)) return 'The admin password can\'t have a " in it. Change it in the server settings and start again.'
    if (/["\r\n]/.test(dataPath)) return 'The world save folder can\'t have a " in it. Change it in the server settings and start again.'
    return null
  },

  async launchServer(o: ServerLaunch) {
    let startBatName = 'StartServer64.bat'
    try {
      startBatName = writePatchedStartBat(o.serverDir, o.serverName, o.memoryMb)
      if (o.memoryMb) o.log(`[App] Memory: ${o.memoryMb} MB`)
    } catch (e) {
      o.log(`[App] ⚠ Couldn't patch StartServer64.bat, using stock one: ${errorText(e)}`)
    }

    // -cachedir always, so the game uses this server's data folder (world, db, log, its own
    // backups) and nothing else, whatever its default is
    const launcherPath = join(o.serverDir, launcherName(o.serverName))
    writeFileSync(launcherPath, launcherScript({
      serverName: o.serverName, serverDir: o.serverDir, startBat: startBatName, adminPassword: o.adminPassword, cacheDir: o.dataPath,
    }))

    const title = windowTitle(o.serverName)
    if (!(await disableQuickEdit(title))) {
      o.log(`[App] ⚠ Couldn't turn off QuickEdit. Clicking inside the server window will freeze it, press Esc if that happens.`)
    }

    // minimized so it stays out of the way but still shows up in the taskbar
    // built as one verbatim string: node escapes quotes inside args as \" and `start`
    // chokes on that, so the server silently never launched
    const launch = serverWindowCommand(title, o.serverDir, launcherPath)
    const proc: ChildProcess = spawn(
      'cmd.exe',
      [launch.args],
      { cwd: o.serverDir, env: { ...process.env, ...launch.env }, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }
    )
    proc.unref()
  },

  findServerPids,
  isPidAlive,
  killTree: killProcessTree,
  consoleWindowOf: findLauncherWindowPid,
  async closeConsoleWindows(serverName) {
    for (const pid of await findLauncherWindows(serverName)) await killProcessTree(pid)
  },
  sendConsoleCommand: sendKeysToWindow,
  // the window stays open after a crash, that's where to read it
  lastOutput: () => [],
  trimOutput: () => undefined,
  outputHint: (_name, _dir, when) => (when === 'closed' ? 'Its window stays open in the taskbar in case it says more.' : 'Open its window in the taskbar to see why.'),
  gameDataFolder: () => null,
}
