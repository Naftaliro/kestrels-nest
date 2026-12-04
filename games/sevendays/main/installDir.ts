// Where SteamCMD may put the 7 Days to Die server program and where a server keeps its data:
// the default folders, folders servers already use, a folder inside the app's servers folder,
// or one the user picked in a folder dialog; never a system folder (Palworld's rule, by
// containment, not string prefix).

import type { CoreContext } from '../../../shared/games/types'
import { installDirProblem, insidePickedFolder, insideRoots, localPath } from '../../../core/main/security/allowedPaths'
import type { HostOS } from '../../../core/main/platform/index'
import { listServers } from './store'
import { serversInstallRoot } from './paths'

const hostOf = (ctx: CoreContext): HostOS => (ctx.os === 'win32' ? 'windows' : 'linux')

export function checkedDir(ctx: CoreContext, dir: string): string {
  const os = hostOf(ctx)
  const local = localPath(dir, undefined, os)
  if (!local) throw new Error("That folder can't be used. Pick one on this PC with \"Choose another folder\".")
  const known = listServers(ctx).flatMap(s => [s.installDir, s.dataDir]).filter(Boolean)
  const same = (a: string, b: string) => (os === 'windows' ? a.toLowerCase() === b.toLowerCase() : a === b)
  const ok = known.some(k => same(localPath(k, undefined, os) || k, local)) || insidePickedFolder(local, os) || insideRoots(local, [serversInstallRoot(ctx)], os)
  if (!ok) throw new Error('Pick the folder with "Choose another folder" first.')
  const why = installDirProblem(local, process.env, os)
  if (why) throw new Error(why)
  return local
}
