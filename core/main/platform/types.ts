// What the app needs from the OS that's done differently on Windows and Linux. One object per
// OS (windows.ts, linux.ts), picked once in index.ts. Everything else in the app goes through
// it instead of checking the platform itself. No Electron in here or in either OS's file, so
// the tests can load both on any PC.
//
// A game whose server needs OS-specific starting (Project Zomboid's console window on
// Windows, its named pipe on Linux) keeps that in games/<id>/main/platform and uses these
// building blocks (PIDs, killing a tree) from here.

import type { HostOS, LibsAdvice } from '../../../shared/platform'

export interface SteamCmdFacts {
  // the file in the SteamCMD folder that's run
  exeName: string
  // Valve's download
  downloadUrl: string
  // the download's file name in the SteamCMD folder
  archiveName: string
}

export interface Platform {
  os: HostOS

  // ── Processes ──────────────────────────────────────────────────────────────

  isPidAlive(pid: number): Promise<boolean>
  // Stop a process and everything it started, right away (no saving). Only ever a PID the
  // app found as a game server or started itself, never a program by its name
  killTree(pid: number): Promise<void>

  // ── Files ──────────────────────────────────────────────────────────────────

  // A folder's size, worked out in a process of its own. null when that didn't work (the
  // caller then adds it up itself)
  fastFolderSize(dir: string): Promise<number | null>

  // ── Steam ──────────────────────────────────────────────────────────────────

  steamcmd: SteamCmdFacts
  // Unpack Valve's SteamCMD download into its folder
  unpackSteamCmd(archive: string, dir: string): Promise<void>
  // Is this the SteamCMD the app runs (by its full path and file name)
  isSteamCmd(path: string): boolean
  // How to run it: the program and its arguments, and what it gets for an environment
  steamCmdCommand(exe: string, args: string[]): { command: string; args: string[]; env: NodeJS.ProcessEnv }
  // What SteamCMD's own log is called, for the progress it doesn't print
  steamCmdLogs(steamcmdDir: string): string[]
  // What's missing for SteamCMD to run here, null when nothing is
  steamCmdMissing(): Promise<LibsAdvice | null>
  // The Steam client's folders (the main library), most likely first
  steamRoots(): Promise<string[]>
  // The usual places a Steam library is, for "Find it" buttons
  steamLibrarySpots(): string[]
}
