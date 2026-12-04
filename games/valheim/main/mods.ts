// Valheim mod sets: client profiles (profiles/<id>) and each server's own set
// (servers/<id>/mods), run by the core's BepInEx mod sets (core/main/mods/thunderstore/modSets.ts)
// with Valheim's community. Same names as before the move.

import * as core from '../../../core/main/mods/thunderstore/modSets'
import { BEPINEX_PACK_FULL_NAME, VALHEIM_COMMUNITY } from '../shared/constants'

export { readSet, writeSet, newClientProfileId, isProfileId, readR2z, SET_FILE, downloadUrl } from '../../../core/main/mods/thunderstore/modSets'
export type { SetRef, ModEntry, SetFile, InstallResult } from '../../../core/main/mods/thunderstore/modSets'

// what the core needs, without the community (Valheim's is filled in)
export type ModDeps = Omit<core.ModDeps, 'community'>
type Rest<F> = F extends (d: core.ModDeps, ...a: infer A) => infer R ? (d: ModDeps, ...a: A) => R : never

const bind = <F extends (d: core.ModDeps, ...a: any[]) => any>(f: F): Rest<F> =>
  ((d: ModDeps, ...a: unknown[]) => f({ ...d, community: VALHEIM_COMMUNITY }, ...a)) as Rest<F>

export const loaderState = bind(core.loaderState)
export const installLoader = bind(core.installLoader)
export const installMods = bind(core.installMods)
export const setEnabled = bind(core.setEnabled)
export const removeMod = bind(core.removeMod)
export const updatesFor = bind(core.updatesFor)
export const updateMods = bind(core.updateMods)
export const importProfile = bind(core.importProfile)

export const setAsProfile = (dir: string) => core.setAsProfile(dir, BEPINEX_PACK_FULL_NAME)
export const exportR2z = (dir: string) => core.exportR2z(dir, BEPINEX_PACK_FULL_NAME)
