// Valheim's Thunderstore index: the core's (core/main/mods/thunderstore/indexHost.ts) with
// Valheim's community. Same names as before the move.

import { IndexHost as CoreHost, type IndexHostDeps } from '../../../core/main/mods/thunderstore/indexHost'
import { VALHEIM_COMMUNITY } from '../shared/constants'

export { THUNDERSTORE_HOSTS, thunderstoreFetch, fileCache, compareVersions } from '../../../core/main/mods/thunderstore/indexHost'
export type { PackageSummary, IndexRequest, IndexStatus } from '../../../core/main/mods/thunderstore/indexHost'

export class IndexHost extends CoreHost {
  constructor(deps: Omit<IndexHostDeps, 'community'> & { community?: IndexHostDeps['community'] }) {
    super({ ...deps, community: deps.community ?? VALHEIM_COMMUNITY })
  }
}
