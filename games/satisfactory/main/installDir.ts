// Where SteamCMD may put a Satisfactory server: its default folder, the folder it already has, a
// folder inside the app's servers folder, or one the user picked in a folder dialog; never a
// system folder. Paths are tidied up first and checked by containment, not by string prefix
// (review L3: "<root>\..\..\Users\me\Desktop" or "<root>-evil" used to pass).

import type { CoreContext } from '../../../shared/games/types'
import { installDirProblem, insidePickedFolder, insideRoots, localPath } from '../../../core/main/security/allowedPaths'
import type { HostOS } from '../../../core/main/platform/index'
import { listServers } from './store'
import { defaultInstallDir, serversInstallRoot } from './paths'

const hostOf = (ctx: CoreContext): HostOS => (ctx.os === 'win32' ? 'windows' : 'linux')

export function checkedInstallDir(ctx: CoreContext, dir: string, id?: string): string {
  const os = hostOf(ctx)
  const local = localPath(dir, undefined, os)
  if (!local) throw new Error("That folder can't be used. Pick one on this PC with \"Choose another folder\".")
  const known = [...(id ? [defaultInstallDir(ctx, id)] : []), ...listServers(ctx).map(s => s.installDir)]
  const same = (a: string, b: string) => (os === 'windows' ? a.toLowerCase() === b.toLowerCase() : a === b)
  const ok = known.some(k => same(localPath(k, undefined, os) || k, local)) || insidePickedFolder(local, os) || insideRoots(local, [serversInstallRoot(ctx)], os)
  if (!ok) throw new Error('Pick the folder with "Choose another folder" first.')
  const why = installDirProblem(local, process.env, os)
  if (why) throw new Error(why)
  return local
}
