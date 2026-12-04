// Valheim's mod profiles for the core (GameMain.profiles): the core's BepInEx profiles
// (core/main/mods/thunderstore/profilesAdapter.ts) over profiles/<id>, Vanilla = no active
// profile (valheim.json activeProfile null).
//
// Ids: 'p-xxxx' for client profiles. 'server:s-xxxx' is accepted by mods / setEnabled /
// snapshot / restoreSnapshot / readCrash for a server's own mod set (its updates and last
// working setup), never listed.

import { join } from 'path'
import type { CoreContext, HostPlatform } from '../../../shared/games/types'
import type { CrashReport, ModProfilesAdapter, WatchTarget } from '../../../shared/mods/types'
import { bepinexProfiles, readCrash as coreReadCrash } from '../../../core/main/mods/thunderstore/profilesAdapter'
import { VALHEIM_COMMUNITY, VALHEIM_SERVER_APP_ID } from '../shared/constants'
import { readSet, type ModDeps } from './mods'
import { loadSettings, saveSettings, listServers } from './store'
import { profileDir, profilesDir, serverModsDir } from './paths'
import { isServerId } from '../shared/storedServer'

export { modName } from '../../../core/main/mods/thunderstore/profilesAdapter'

function serverSet(id: string, ctx: CoreContext) {
  const s = id.startsWith('server:') ? id.slice(7) : ''
  return isServerId(s) ? { ref: { kind: 'server' as const, id: s }, dir: serverModsDir(ctx, s) } : null
}

function dirOf(ctx: CoreContext, id: string): string {
  if (/^p-[a-z0-9]{6,16}$/.test(id)) return profileDir(ctx, id)
  const s = serverSet(id, ctx)
  if (s) return s.dir
  throw new Error('That mod profile is gone.')
}

export function valheimProfiles(depsOf: (ctx: CoreContext) => ModDeps): ModProfilesAdapter {
  return bepinexProfiles({
    depsOf: ctx => ({ ...depsOf(ctx), community: VALHEIM_COMMUNITY }),
    profilesDir, profileDir,
    getActive: ctx => loadSettings(ctx).activeProfile,
    setActive: (ctx, id) => saveSettings(ctx, { activeProfile: id }),
    extraSet: serverSet,
    watchTargets: async (ctx) => {
      const out: WatchTarget[] = []
      for (const s of listServers(ctx)) {
        if (!s.installDir) continue
        const set = s.modded ? readSet(serverModsDir(ctx, s.id)) : null
        out.push({
          key: `server:${s.id}`, kind: 'server', label: `Server "${s.name}"`, appId: VALHEIM_SERVER_APP_ID,
          manifestPath: join(s.installDir, 'steamapps', `appmanifest_${VALHEIM_SERVER_APP_ID}.acf`),
          profileId: s.modded ? `server:${s.id}` : null, modded: !!set && set.mods.some(m => m.enabled),
        })
      }
      return out
    },
    clientProcessNames: (os: HostPlatform) => (os === 'win32' ? ['valheim.exe'] : ['valheim.x86_64', 'valheim.exe']),
    cleanMinutes: { client: 10, server: 20 },
    updateAdvice: (t) => [
      t.kind === 'server'
        ? "Steam only offers the newest Valheim server, so the server itself can't go back to the old version; rolling its mods back to the last working setup is the fix until the mod authors catch up."
        : "Steam only offers the newest Valheim (and the public test beta), so the game itself can't go back to the old version. Rolling the mods back to the last working setup, or playing without mods, are the fixes until the mod authors catch up.",
    ],
  })
}

// LogOutput.log of a profile or a server's mod set; null when there's none, or it's older
// than the session (BepInEx rewrites it on every start)
export function readCrash(ctx: CoreContext, profileId: string | null, since: number | null): CrashReport | null {
  return coreReadCrash(ctx, profileId, since, dirOf)
}
