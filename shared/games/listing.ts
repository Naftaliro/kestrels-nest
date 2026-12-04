// "Who can find this server?": the words and the small rules every game shares. Each game maps
// the answer to its own setting (games/<id>/shared/listing.ts); the core shows the question
// (core/ui/game/ServerListing.tsx) from the descriptor's server.listing.

import type { ServerListing, ServerVisibility } from './types'

export type { ServerListing, ServerVisibility }

// a new server is never listed unless someone picked "Everyone"
export const DEFAULT_VISIBILITY: ServerVisibility = 'friends'

// anything that isn't exactly "everyone" (missing, old, garbage from a remote call) is "friends"
export function asVisibility(v: unknown): ServerVisibility {
  return v === 'everyone' ? 'everyone' : 'friends'
}

// for games whose setting is a plain on/off ("-public 1", "Public=true", "-publiclobby")
export const visibilityOf = (listed: boolean): ServerVisibility => (listed ? 'everyone' : 'friends')
export const isListed = (v: ServerVisibility | undefined): boolean => v === 'everyone'

// only 'choice' games get the question; 'always' and 'none' get one line instead
export const asksVisibility = (l: ServerListing | undefined): boolean => l?.kind === 'choice'

export const LISTING_WORDS = {
  question: 'Who can find this server?',
  friends: 'Just friends',
  friendsShort: 'Not in the public server list.',
  everyone: 'Everyone',
  everyoneShort: "In the game's public server list.",
} as const

// a few words for a server's header ("Just friends" / "In the public list")
export function visibilityLabel(v: ServerVisibility): string {
  return v === 'everyone' ? 'In the public list' : 'Just friends'
}

// what's wrong with a game's listing, for the registry test
export function listingProblems(id: string, l: ServerListing | undefined): string[] {
  if (!l) return [`${id}: a server game has to say whether its servers can be kept out of a public list (server.listing)`]
  const p: string[] = []
  if (!['choice', 'always', 'none'].includes(l.kind)) p.push(`${id}: listing kind "${l.kind}" isn't one of choice, always, none`)
  if (!l.friendsJoin?.trim()) p.push(`${id}: listing has to say how friends get in`)
  if (l.kind === 'choice' && (!l.setting?.trim() || !l.everyone?.trim())) p.push(`${id}: a listing choice has to name the game's setting and say what "Everyone" means`)
  if (l.kind !== 'choice' && !l.why?.trim()) p.push(`${id}: listing "${l.kind}" has to say why there's no question`)
  return p
}
