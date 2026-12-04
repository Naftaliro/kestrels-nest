// "Who can find this server?" for Valheim: the start argument -public 0 / 1 (docs/VALHEIM.md
// section 2.2). The game's own default is 1 (listed); the app's is 0. A crossplay server still
// gets its join code with -public 0 (verified in the real runs, all with -public 0).

import type { ServerListing, ServerVisibility } from '../../../shared/games/types'
import { isListed, visibilityOf } from '../../../shared/games/listing'

export const VALHEIM_LISTING: ServerListing = {
  kind: 'choice',
  setting: '-public 0 / 1 (start argument)',
  friendsJoin: 'Friends join with the join code (crossplay) or your address, and the password.',
  everyone: 'Anyone can find it in the game\'s server list. Valheim needs a password of 5 or more characters for it.',
}

// the stored server's field
export const valheimPublic = (v: ServerVisibility): boolean => isListed(v)
export const valheimVisibility = (s: { public: boolean }): ServerVisibility => visibilityOf(s.public === true)

// how friends get in, for this server's crossplay setting
export function valheimFriendsJoin(crossplay: boolean): string {
  return crossplay
    ? 'Friends join with the join code the server shows once it runs (or a share code), and the password.'
    : 'Friends join with your address (Join game, Add server) or a share code, and the password.'
}

// Valheim refuses a listed server without a proper password
export function valheimListingProblem(v: ServerVisibility, password: string): string | undefined {
  return isListed(v) && password.length < 5 ? 'A server everyone can find needs a password of at least 5 characters.' : undefined
}
