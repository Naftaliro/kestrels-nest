// Project Zomboid on Linux: the server runs start-server.sh in the background, with what it
// prints going to a file and a named pipe as its console input. The app finds its process in
// /proc and stops it by PID, never by name. The text and parsing is in linuxPz.ts and the
// core's linuxCore.ts (tested there).

import { spawn, execFile } from 'child_process'
import { posix } from 'path'
import {
  existsSync, readFileSync, writeFileSync, openSync, closeSync, writeSync, readSync, fstatSync,
  statSync, lstatSync, unlinkSync, chmodSync, truncateSync, constants as fsc,
} from 'fs'
import { readdir, readFile, stat } from 'fs/promises'
import { parseProcStat, parseCmdline, childEnv, lastLines } from '../../../../core/main/platform/linuxCore'
import { myUid, runtimeDir, home, linuxPlatform } from '../../../../core/main/platform/linux'
import { serverScopeLaunch } from '../../../../core/main/process/systemdScope'
import { serverNameOf, pickServerPids, patchVmMemory, outputFileName, gameDataFolderFor } from './linuxPz'
import type { PzServerPlatform, ServerLaunch } from './types'
import { errorText } from '../../../../shared/errorText'

// Linux paths, also when the tests run this on Windows
const { join } = posix

const PROC = '/proc'

// Every game server process of this user with a -servername, by that name
async function findServerPids(): Promise<Map<string, number>> {
  const uid = myUid()
  let names: string[]
  try { names = await readdir(PROC) } catch { return new Map() }
  const found = await Promise.all(names.filter(n => /^\d+$/.test(n)).map(async n => {
    try {
      const dir = join(PROC, n)
      if (uid !== -1 && (await stat(dir)).uid !== uid) return null
      const name = serverNameOf(parseCmdline(await readFile(join(dir, 'cmdline'))))
      if (!name) return null
      const st = parseProcStat(await readFile(join(dir, 'stat'), 'utf-8'))
      if (!st || st.state === 'Z') return null
      return { pid: st.pid, name, startTime: st.startTime }
    } catch { return null }
  }))
  return pickServerPids(found.filter((f): f is { pid: number; name: string; startTime: number } => !!f))
}

// ── The server's console input: a named pipe ─────────────────────────────────
// The server reads commands typed into its console from its input. It gets a named pipe for
// that, which the app can write "quit" into when RCON isn't answering, also after the app was
// closed and opened again. The pipe lives in the user's own runtime folder (only they can
// get in), so nobody else on the computer can type into the server's admin console

const consolePipe = (serverName: string) => {
  const dir = runtimeDir()
  return dir ? join(dir, `${serverName}.console`) : null
}

function makePipe(path: string): Promise<boolean> {
  try { if (existsSync(path)) unlinkSync(path) } catch { return Promise.resolve(false) }
  return new Promise(resolve => {
    execFile('mkfifo', ['-m', '600', path], { timeout: 5000 }, err => resolve(!err))
  })
}

async function sendConsoleCommand(serverName: string, text: string): Promise<boolean> {
  const path = consolePipe(serverName)
  if (!path) return false
  try {
    if (!lstatSync(path).isFIFO()) return false
    // non-blocking: with nobody reading (the server is gone) this fails instead of hanging
    const fd = openSync(path, fsc.O_WRONLY | fsc.O_NONBLOCK)
    try {
      writeSync(fd, `${text.replace(/[\r\n]+/g, ' ')}\n`)
    } finally {
      closeSync(fd)
    }
    return true
  } catch {
    return false
  }
}

// ── Starting it ──────────────────────────────────────────────────────────────

const outputFile = (serverDir: string, serverName: string) => join(serverDir, outputFileName(serverName))

// Files Steam ships as programs. A folder copied over from somewhere else can lose that
function makeRunnable(serverDir: string) {
  for (const rel of ['start-server.sh', 'ProjectZomboid64', join('jre64', 'bin', 'java')]) {
    const p = join(serverDir, rel)
    try {
      const st = statSync(p)
      if (st.isFile() && (st.mode & 0o100) === 0) chmodSync(p, st.mode | 0o755)
    } catch { /* not in this version of the server */ }
  }
}

function setMemory(serverDir: string, memoryMb: number, log: (line: string) => void) {
  const file = join(serverDir, 'ProjectZomboid64.json')
  try {
    const patched = patchVmMemory(readFileSync(file, 'utf-8'), memoryMb)
    if (!patched) throw new Error("it doesn't look like the game's own file")
    writeFileSync(file, patched, 'utf-8')
    log(`[App] Memory: ${memoryMb} MB`)
  } catch (e) {
    log(`[App] ⚠ Couldn't set the memory in ProjectZomboid64.json, the game's own setting is used: ${errorText(e)}`)
  }
}

async function launchServer(o: ServerLaunch): Promise<void> {
  if (o.memoryMb) setMemory(o.serverDir, o.memoryMb, o.log)
  makeRunnable(o.serverDir)

  const pipe = consolePipe(o.serverName)
  const hasPipe = !!pipe && (await makePipe(pipe))
  if (!hasPipe) o.log("[App] ⚠ Couldn't make the server's console input, so if RCON stops answering the app can't type into it.")

  const out = outputFile(o.serverDir, o.serverName)
  writeFileSync(out, '')
  // appending, so the app can empty it while the server keeps writing (trimOutput)
  const outFd = openSync(out, 'a')
  // read and write: the server is a writer of its own pipe too, so it never sees the end of it
  const inFd = hasPipe ? openSync(pipe!, fsc.O_RDWR) : null
  try {
    // no shell in between: every argument goes to start-server.sh as it is, spaces and all.
    // detached = its own session, so it keeps running when the app closes
    const launch = { exe: 'bash', args: [join(o.serverDir, 'start-server.sh'), '-servername', o.serverName, '-adminpassword', o.adminPassword, `-cachedir=${o.dataPath}`] }
    // under a systemd user manager: in a scope of its own, not the app's (core review O3)
    const run = (await serverScopeLaunch('pz', o.serverName, launch)) || launch
    const child = spawn(run.exe, run.args, {
      cwd: o.serverDir,
      env: childEnv(process.env),
      detached: true,
      stdio: [inFd ?? 'ignore', outFd, outFd],
    })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve())
      child.once('error', reject)
    })
    child.unref()
  } finally {
    closeSync(outFd)
    if (inFd !== null) closeSync(inFd)
  }
}

function lastOutput(serverName: string, serverDir: string): string[] {
  const file = outputFile(serverDir, serverName)
  try {
    const fd = openSync(file, 'r')
    try {
      const size = fstatSync(fd).size
      const length = Math.min(size, 64 * 1024)
      const buf = Buffer.alloc(length)
      readSync(fd, buf, 0, length, size - length)
      return lastLines(buf.toString('utf-8'), 15)
    } finally {
      closeSync(fd)
    }
  } catch {
    return []
  }
}

// The game's own log has the same lines, this file is only for what comes before it starts
// (and a crash), so it's emptied once it gets past a couple of MB
function trimOutput(serverName: string, serverDir: string) {
  const file = outputFile(serverDir, serverName)
  try { if (statSync(file).size > 2 * 1024 * 1024) truncateSync(file, 0) } catch { /* not there */ }
}

export const linuxPzPlatform: PzServerPlatform = {
  // every argument goes to the server as it is, so there's nothing that can't be in them
  launchProblem: ({ adminPassword, dataPath }) => (/\0/.test(adminPassword) || /\0/.test(dataPath) ? "The admin password or the data folder has a character that can't be used." : null),
  launchServer,
  findServerPids,
  isPidAlive: linuxPlatform.isPidAlive,
  killTree: linuxPlatform.killTree,
  // no window of its own: it's in the background, and its output is in a file
  consoleWindowOf: async () => null,
  closeConsoleWindows: async () => undefined,
  sendConsoleCommand,
  lastOutput,
  trimOutput,
  outputHint: (serverName, serverDir) => `Everything it printed is in ${outputFile(serverDir, serverName)}.`,
  gameDataFolder: (gameDir, library) => gameDataFolderFor({
    gameDir, library, home: home(),
    nativeGame: existsSync(join(gameDir, 'ProjectZomboid64')) || existsSync(join(gameDir, 'projectzomboid.sh')),
  }),
}
