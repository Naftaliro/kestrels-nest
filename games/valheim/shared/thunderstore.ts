// Valheim's binding of the core Thunderstore client (shared/mods/thunderstore/packages.ts):
// same names as before the move, with Valheim's community filled in.

import {
  ThunderstoreClient as CoreClient, inferSide as coreInferSide, checkInstalled as coreCheckInstalled, packagePageUrl as corePageUrl,
  type ThunderstoreClientOptions, type PackageIndex, type InstalledMod, type InstalledIssue, type SlimPackage, type SideHint,
} from '../../../shared/mods/thunderstore/packages';
import { BEPINEX_PACK_FULL_NAME, THUNDERSTORE_COMMUNITY, VALHEIM_COMMUNITY } from './constants';

export * from '../../../shared/mods/thunderstore/packages';

export const SERVER_SYNC_LIBS = new Set(VALHEIM_COMMUNITY.syncLibs);

export class ThunderstoreClient extends CoreClient {
  constructor(opts: Omit<ThunderstoreClientOptions, 'community'> & { community?: string }) {
    super({ ...opts, community: opts.community ?? THUNDERSTORE_COMMUNITY });
  }
}

export function inferSide(pkg: Pick<SlimPackage, 'fullName' | 'categories'>, deps: string[] = []): SideHint {
  return coreInferSide(VALHEIM_COMMUNITY, pkg, deps);
}

export function checkInstalled(index: PackageIndex, installed: InstalledMod[]): InstalledIssue[] {
  return coreCheckInstalled(index, installed, BEPINEX_PACK_FULL_NAME);
}

export function packagePageUrl(ref: { owner: string; name: string }, community = THUNDERSTORE_COMMUNITY): string {
  return corePageUrl(ref, community);
}
