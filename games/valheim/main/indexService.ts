// Valheim's handle on its Thunderstore index (the core's worker or in-process index).

import { makeIndexService as coreMake, type IndexService } from '../../../core/main/mods/thunderstore/indexService'
import { VALHEIM_COMMUNITY } from '../shared/constants'

export { inProcessIndex, workerIndex } from '../../../core/main/mods/thunderstore/indexService'
export type { IndexService } from '../../../core/main/mods/thunderstore/indexService'

export function makeIndexService(cacheDir: string, userAgent: string, dir = __dirname): IndexService {
  return coreMake(VALHEIM_COMMUNITY, cacheDir, userAgent, dir)
}
