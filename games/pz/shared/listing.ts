// "Who can find this server?" for Project Zomboid: Public= in the server's .ini (default false
// in the game's own file and in the app's defaults). true puts it in the game's public server
// list. Hosting guides say the game still reports a Steam server to Steam, so Steam's own server
// list can show it either way: said in the caveat, not hidden.

import type { ServerListing, ServerVisibility } from '../../../shared/games/types'
import { isListed, visibilityOf } from '../../../shared/games/listing'

export const PZ_LISTING: ServerListing = {
  kind: 'choice',
  setting: 'Public= in the server settings (.ini)',
  friendsJoin: 'Friends join with your address and port (Join, then Add server, or a share code fills it in), and the password if you set one.',
  everyone: 'Anyone can find it in the game\'s public server list. Set a password if it\'s only for friends.',
  caveat: 'Steam\'s own server list (in the Steam app, not the game) may still show it. A password keeps strangers out.',
}

// the .ini value
export const pzPublic = (v: ServerVisibility): boolean => isListed(v)
export const pzVisibility = (ini: Record<string, unknown> | undefined): ServerVisibility => visibilityOf(ini?.Public === true || ini?.Public === 'true')
