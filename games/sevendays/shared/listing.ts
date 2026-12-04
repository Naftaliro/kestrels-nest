// "Who can find this server?" for 7 Days to Die: ServerVisibility in serverconfig.xml
// (2 public, 1 friends of players on it, 0 not listed; docs/SEVENDAYS.md section 4). The
// game's shipped file says 2, which is how a smoke-test server once showed up in the public
// list; a new server from the app gets 0 unless someone picks "Everyone".
// An existing server on 1 shows as "Just friends" (it isn't in the public list) and stays 1
// until someone picks again.

import type { ServerListing, ServerVisibility } from '../../../shared/games/types'

export const SEVENDAYS_LISTING: ServerListing = {
  kind: 'choice',
  setting: 'ServerVisibility in serverconfig.xml (0 not listed, 2 public)',
  friendsJoin: 'Friends join with Join a Game, Connect to IP and your address (a share code fills it in), and the join password.',
  everyone: 'Anyone can find it in the game\'s server browser. Set a join password if it\'s only for friends.',
}

export const sevenDaysVisibilityValue = (v: ServerVisibility): '0' | '2' => (v === 'everyone' ? '2' : '0')
export const sevenDaysVisibility = (value: string | undefined): ServerVisibility => (value === '2' ? 'everyone' : 'friends')
