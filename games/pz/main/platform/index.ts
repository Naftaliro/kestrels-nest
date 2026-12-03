// Project Zomboid's server on this OS (see types.ts)

import { IS_WINDOWS } from '../../../../core/main/platform'
import { windowsPzPlatform } from './windows'
import { linuxPzPlatform } from './linux'
import type { PzServerPlatform } from './types'

export type { PzServerPlatform, ServerLaunch } from './types'

export const pzPlatform: PzServerPlatform = IS_WINDOWS ? windowsPzPlatform : linuxPzPlatform
