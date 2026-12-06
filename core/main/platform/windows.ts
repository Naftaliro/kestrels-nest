// Windows: taskkill stops a process tree by PID, robocopy sizes folders, PowerShell unpacks
// SteamCMD. The .bat and PowerShell text itself is in winScripts.ts (tested there). How a
// game's own server is started (Project Zomboid: StartServer64.bat in a console window) is in
// that game's folder, games/<id>/main/platform.

import { spawn, execFile } from 'child_process'
import { join, win32 } from 'path'
import { existsSync } from 'fs'
import { expandArchiveScript, folderSizeArgs, parseFolderSize } from './winScripts'
import type { Platform } from './types'
import { reuseFor } from './reuse'

// Asks Windows directly instead of running tasklist: tasklist can take more than a few
// seconds on a busy PC, and a slow answer used to count as "the server died", which
// set off an auto-restart and a second copy of a server that was still loading
export function isPidAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0)
    return Promise.resolve(true)
  } catch (e) {
    // EPERM = it exists, we just can't signal it
    return Promise.resolve((e as NodeJS.ErrnoException).code === 'EPERM')
  }
}

export function killProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) return resolve()
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 10000, windowsHide: true }, () => resolve())
  })
}

// A world save is tens of thousands of small chunk files and every backup is another copy.
// robocopy reads the sizes out of the folder listing in its own process (1.6 s for VAN, where
// statting them one by one took 40 s)
function robocopySize(dir: string): Promise<number | null> {
  return new Promise((resolve) => {
    // robocopy's exit code is a bit mask (1 = "would copy files"), only 8+ is a failure,
    // so read the totals whatever the code
    execFile('robocopy', folderSizeArgs(dir), { windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024 }, (_err, stdout) => {
      resolve(parseFolderSize(String(stdout || '')))
    })
  })
}

function runCommand(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { windowsHide: true })
    proc.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Command failed with code ${code}`))
    })
    proc.on('error', reject)
  })
}

// Where Steam is installed, from the registry. Each look is a reg.exe process, and every
// game's detection, the library's pictures and the mod watcher ask: one answer stands for a
// minute (reuse.ts)
const steamPath = reuseFor(60_000, lookUpSteamPath)
function lookUpSteamPath(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null)
      const m = stdout.match(/SteamPath\s+REG_SZ\s+(.+)/i)
      resolve(m ? m[1].trim().replace(/\//g, '\\') : null)
    })
  })
}

export const windowsPlatform: Platform = {
  os: 'windows',

  isPidAlive,
  killTree: killProcessTree,

  fastFolderSize: robocopySize,

  steamcmd: {
    exeName: 'steamcmd.exe',
    downloadUrl: 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip',
    archiveName: 'steamcmd.zip',
  },
  unpackSteamCmd: (archive, dir) => runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', expandArchiveScript(archive, dir)]),
  // always our own steamcmd.exe, never some other program the window names
  isSteamCmd: (p) => typeof p === 'string' && win32.isAbsolute(p) && win32.basename(p).toLowerCase() === 'steamcmd.exe',
  steamCmdCommand: (exe, args) => ({ command: exe, args, env: process.env }),
  steamCmdLogs: (dir) => [join(dir, 'logs', 'console_log.txt')],
  steamCmdMissing: async () => null,
  steamRoots: async () => {
    const p = await steamPath()
    return p ? [p] : []
  },
  steamLibrarySpots: () => {
    const spots = ['SteamLibrary', 'Steam', 'Program Files (x86)\\Steam', 'Program Files\\Steam', 'Games\\Steam', 'Games\\SteamLibrary', 'Games']
    return [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].filter(letter => existsSync(`${letter}:\\`)).flatMap(letter => spots.map(spot => join(`${letter}:\\`, spot)))
  },
}
