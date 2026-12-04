// The server token ("cluster token") from the player's Klei account page: what the server
// sends Klei to prove someone who owns the game runs it. An online server won't start without
// one ("Account Failed (6): E_INVALID_TOKEN ... Your Server Will Not Start", then it hangs);
// a home-network (offline) server doesn't need one. It's a credential: the app keeps it in
// its secret store and only writes cluster_token.txt while the server runs.
//
// Klei's own warning: an extra character at the end (often an invisible one) makes the token
// "expired" (E_EXPIRED_TOKEN), so pasted text is cleaned of spaces, line breaks and invisible
// characters first.

export const tokenKey = (serverId: string) => `server/${serverId}/token`
export const clusterKeyKey = (serverId: string) => `server/${serverId}/cluster-key`

// spaces, line breaks, zero-width characters, the BOM and no-break spaces
const ch = (a: number, b = a) => (a === b ? String.fromCharCode(a) : String.fromCharCode(a) + '-' + String.fromCharCode(b))
const INVISIBLE = new RegExp('[' + [ch(0x09, 0x0d), ch(0x20), ch(0x85), ch(0xa0), ch(0x1680), ch(0x180e), ch(0x2000, 0x200f), ch(0x2028, 0x202f), ch(0x205f, 0x2064), ch(0x3000), ch(0xfeff)].join('') + ']', 'g')

export function cleanToken(text: string): string {
  return String(text ?? '').replace(INVISIBLE, '')
}

// null when it looks like a token, else what's wrong in plain words
export function tokenProblem(cleaned: string): string | null {
  if (!cleaned) return 'Paste the token first.'
  if (/^https?:/i.test(cleaned)) return "That's a web address. Open it, make a token there (Add New Server), then copy the token itself."
  if (cleaned.length < 20) return 'That looks too short to be a server token. Copy the whole token from the Klei page.'
  if (cleaned.length > 1000) return "That's much longer than a server token. Copy just the token."
  if (!/^[\x21-\x7e]+$/.test(cleaned)) return 'That has characters a token never has. Copy it again from the Klei page.'
  return null
}

// the shape Klei's tokens have had since 2016 ("pds-g^KU_...^...")
export function looksLikeKleiToken(cleaned: string): boolean {
  return /^pds-g\^KU_[A-Za-z0-9_-]+\^/.test(cleaned)
}

// what to show instead of the token
export function maskToken(cleaned: string): string {
  return cleaned.length <= 8 ? '••••' : `${cleaned.slice(0, 6)}…${cleaned.slice(-4)}`
}
