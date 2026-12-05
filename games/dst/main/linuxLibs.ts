// Linux: before a start, ldd on the server program (with its own lib64 on LD_LIBRARY_PATH, as the
// launch has it) says which system libraries are missing; shared/linuxLibs.ts turns that into
// a plain problem with the install command for this distro. When ldd can't run, nothing is
// reported (the start goes ahead, and a crash would still show the server's own words).
//
// Dev-only test seam (`npm run dev`, never a packaged app): KN_DST_FAKE_LDD=<file> makes the
// check run on any OS with that file as ldd's output, and KN_DST_FAKE_OS_RELEASE=<file> stands
// in for /etc/os-release. Used for the screenshot of the message on Windows.

import { execFile } from 'child_process'
import { readFileSync } from 'fs'
import type { CoreContext, PreStartProblem } from '../../../shared/games/types'
import { parseOsRelease } from '../../../shared/platform'
import { serverExe, joinPath } from '../shared/launch'
import { SERVER_BIN_DIR } from '../shared/constants'
import { lddMissing, libsProblem } from '../shared/linuxLibs'

export interface LibDeps {
  // run ldd on a program with this LD_LIBRARY_PATH; null when ldd couldn't run
  ldd(exe: string, libDir: string): Promise<string | null>
  osRelease(): string
  // the check runs on this OS even when it isn't Linux (the dev seam)
  simulate: boolean
}

const readOr = (path: string) => { try { return readFileSync(path, 'utf-8') } catch { return '' } }

export function realLibDeps(env: NodeJS.ProcessEnv = process.env): LibDeps {
  const dev = !!env.VITE_DEV_SERVER_URL
  const fakeLdd = dev ? env.KN_DST_FAKE_LDD : undefined
  const fakeOs = dev ? env.KN_DST_FAKE_OS_RELEASE : undefined
  return {
    simulate: !!fakeLdd,
    osRelease: () => readOr(fakeOs || '/etc/os-release'),
    ldd: (exe, libDir) => fakeLdd
      ? Promise.resolve(readOr(fakeLdd))
      : new Promise(resolve => {
        execFile('ldd', [exe], { env: { ...env, LD_LIBRARY_PATH: libDir }, timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
          // ldd exits 1 when something is missing on some systems but still prints the list
          resolve(stdout ? String(stdout) : err ? null : '')
        })
      }),
  }
}

/** The missing-libraries problem for this install, or null (not Linux, nothing missing, no ldd). */
export async function serverLibsProblem(ctx: Pick<CoreContext, 'os'>, installDir: string, deps: LibDeps = realLibDeps()): Promise<PreStartProblem | null> {
  if (ctx.os !== 'linux' && !deps.simulate) return null
  if (!installDir) return null
  const out = await deps.ldd(serverExe('linux', installDir), joinPath('linux', installDir, SERVER_BIN_DIR, 'lib64'))
  if (out === null) return null
  return libsProblem(lddMissing(out), parseOsRelease(deps.osRelease()))
}
