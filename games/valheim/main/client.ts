// The game on this PC: where Steam put it (or the folder the user picked), and how to start
// it with a mod profile through Steam. Steam's own files are never changed: on Linux the
// launch option the mod loader needs is shown for the user to paste.

import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import type { ClientLaunch, CoreContext } from '../../../shared/games/types'
import { clientLaunch, detectClientInstalls, steamRootCandidates, type ClientInstall, type FsProbe } from '../shared/platform'
import { CLIENT_EXE } from '../shared/constants'
import { loadSettings } from './store'

const realProbe: FsProbe = {
  exists: p => existsSync(p),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return undefined } },
}

export function findClient(ctx: CoreContext, env: NodeJS.ProcessEnv = process.env, probe: FsProbe = realProbe): ClientInstall | null {
  if (ctx.os === 'darwin') return null
  const roots = steamRootCandidates(ctx.os, env)
  const picked = loadSettings(ctx).clientDir
  if (picked) {
    const win = join(picked, CLIENT_EXE.win32)
    const native = join(picked, CLIENT_EXE.linux)
    const runtime = ctx.os === 'win32' ? (probe.exists(win) ? 'windows' : null) : probe.exists(native) ? 'linux-native' : probe.exists(win) ? 'proton' : null
    if (!runtime) return null
    const root = roots.find(r => probe.exists(r.path)) || roots[0]
    return { steamRoot: root, library: join(picked, '..', '..', '..'), gameDir: picked, exe: runtime === 'linux-native' ? native : win, runtime, fullyInstalled: true }
  }
  return detectClientInstalls(ctx.os, roots, probe)[0] || null
}

export interface JoinTarget { address: string; port?: number; password?: string }

// Steam starts the game (it needs Steam for sign-in), with the mod loader pointed at the
// profile, or switched off for vanilla. Joining: Valheim's +connect and +password
export function launchSpec(install: ClientInstall, profileDir: string | null, join?: JoinTarget): ClientLaunch {
  const extra: string[] = []
  if (join?.address) {
    extra.push('+connect', `${join.address}${join.port ? `:${join.port}` : ''}`)
    if (join.password) extra.push('+password', join.password)
  }
  const spec = clientLaunch(install, { modded: !!profileDir, ...(profileDir ? { profileDir } : {}), extraArgs: extra })
  return {
    via: 'steam', exe: spec.exe, args: spec.args,
    ...(spec.launchOptions ? { launchOptionsRequired: spec.launchOptions } : {}),
    warnings: spec.warnings.filter(w => !w.startsWith('Set Steam launch options')),
  }
}
