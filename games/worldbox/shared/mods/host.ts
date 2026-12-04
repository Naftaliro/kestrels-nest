// Everything the mods library needs from the machine, behind one interface so tests can fake
// the platform, home folder, registry and running processes. defaultHost() is the real thing.

import { execFile } from 'child_process'
import os from 'os'

export type Platform = 'win32' | 'darwin' | 'linux'

export interface Host {
  platform: Platform
  home: string
  env: Record<string, string | undefined>
  /** Read a registry string value (Windows only). Returns null when missing. */
  readRegistry(key: string, value: string): Promise<string | null>
  /** Is WorldBox running right now? */
  isGameRunning(): Promise<boolean>
}

export type CommandRunner = (file: string, args: string[]) => Promise<{ code: number; stdout: string }>

export const runCommand: CommandRunner = (file, args) =>
  new Promise(resolve => {
    execFile(file, args, { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? Number((err as NodeJS.ErrnoException).code) : 1) : 0
      resolve({ code, stdout: String(stdout ?? '') })
    })
  })

/** Parse `reg query "<key>" /v <value>` output. */
export function parseRegQuery(stdout: string, value: string): string | null {
  for (const line of stdout.split(/\r?\n/)) {
    const m = line.match(/^\s+(.+?)\s{4}(REG_\w+)\s{4}(.*)$/)
    if (m && m[1].toLowerCase() === value.toLowerCase()) return m[3].trim()
  }
  return null
}

/** Process names WorldBox runs as, per platform. */
export const GAME_PROCESS_NAMES: Record<Platform, string[]> = {
  win32: ['worldbox.exe'],
  darwin: ['worldbox'],
  // the Windows build under Proton/Wine runs as worldbox.exe
  linux: ['worldbox', 'worldbox.x86_64', 'worldbox.exe'],
}

/** Does `tasklist /FO CSV /NH` (Windows) or `ps -A -o comm=` (Unix) output list the game? */
export function processListHasGame(platform: Platform, stdout: string): boolean {
  const names = GAME_PROCESS_NAMES[platform].map(n => n.toLowerCase())
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    let name: string
    if (platform === 'win32') {
      const m = line.match(/^"([^"]+)"/)
      name = (m ? m[1] : line.split(/\s+/)[0]).toLowerCase()
    } else {
      // comm can be a full path on macOS
      name = line.split('/').pop()!.toLowerCase()
    }
    if (names.includes(name)) return true
  }
  return false
}

export function makeGameRunningCheck(platform: Platform, run: CommandRunner = runCommand): () => Promise<boolean> {
  return async () => {
    const res = platform === 'win32'
      ? await run('tasklist', ['/FO', 'CSV', '/NH'])
      : await run('ps', ['-A', '-o', 'comm='])
    return processListHasGame(platform, res.stdout)
  }
}

export function defaultHost(run: CommandRunner = runCommand): Host {
  const platform = (['win32', 'darwin'].includes(process.platform) ? process.platform : 'linux') as Platform
  return {
    platform,
    home: os.homedir(),
    env: process.env,
    async readRegistry(key, value) {
      if (platform !== 'win32') return null
      const res = await run('reg', ['query', key, '/v', value])
      return res.code === 0 ? parseRegQuery(res.stdout, value) : null
    },
    isGameRunning: makeGameRunningCheck(platform, run),
  }
}
