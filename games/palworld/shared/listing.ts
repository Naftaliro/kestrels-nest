// "Who can find this server?" for Palworld: the start argument -publiclobby, which makes it a
// community server in the in-game server list (docs/PALWORLD.md sections 0.9 and 10). Without
// it Steam players join by address. Xbox and PlayStation players can't type an address: they
// only find community servers, so "Just friends" means friends on PC.
// The stored field keeps its first name, consoleFriends.

import type { ServerListing, ServerVisibility } from '../../../shared/games/types'
import { isListed, visibilityOf } from '../../../shared/games/listing'

export const PALWORLD_LISTING: ServerListing = {
  kind: 'choice',
  setting: '-publiclobby (start argument; a "community server")',
  friendsJoin: 'Friends on PC join with your address (Join Multiplayer Game, or a share code fills it in) and the join password. Xbox and PlayStation friends can only find listed servers.',
  everyone: 'It shows in the in-game community server list, so Xbox and PlayStation friends can join too. Set a join password: anyone can see it.',
}

export const palworldConsoleFriends = (v: ServerVisibility): boolean => isListed(v)
export const palworldVisibility = (s: { consoleFriends: boolean }): ServerVisibility => visibilityOf(s.consoleFriends === true)
