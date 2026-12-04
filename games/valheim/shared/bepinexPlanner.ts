// Valheim's binding of the core BepInEx planner (shared/mods/thunderstore/planner.ts).

import { planLoaderInstall as coreLoader, planModInstall as coreMod, type LoaderPlan, type LoaderPlanOptions, type InstallPlan } from '../../../shared/mods/thunderstore/planner';
import { VALHEIM_COMMUNITY } from './constants';

export * from '../../../shared/mods/thunderstore/planner';

/** r2modman's Valheim install rules (ecosystem "valheim" + "ValheimServer"). */
export const VALHEIM_ROUTES = VALHEIM_COMMUNITY.routes;

/** Plans BepInExPack_Valheim. */
export function planLoaderInstall(entries: string[], o: LoaderPlanOptions): LoaderPlan {
  return coreLoader(VALHEIM_COMMUNITY, entries, o);
}

export function planModInstall(fullName: string, entries: string[]): InstallPlan {
  return coreMod(VALHEIM_COMMUNITY, fullName, entries);
}
