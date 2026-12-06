// Who made the Linux update, not only that it arrived whole.
//
// SHA256SUMS.txt (the checksum of every file in a release) is enough to catch a broken download,
// but anyone who could change a release's files could change it too. So the release build signs
// it with an Ed25519 key only the release workflow has (the CHECKSUMS_SIGNING_KEY secret, see
// docs/SIGNING.md), and the app carries the public half (BRAND.checksumsKey). The AppImage
// updater installs nothing unless SHA256SUMS.txt.sig is a valid signature of the exact
// SHA256SUMS.txt it downloaded, by that key. scripts/checksums-key.mjs makes the key and signs.

import { createPublicKey, verify } from 'node:crypto'

export const CHECKSUMS_SIG_ASSET = 'SHA256SUMS.txt.sig'

// the public key is the Ed25519 "x" value, base64url (43 characters), as JWK writes it
const KEY_X = /^[A-Za-z0-9_-]{43}$/

export function isChecksumsKey(x: unknown): x is string {
  return typeof x === 'string' && KEY_X.test(x)
}

// true only for a well-formed signature (base64, 64 bytes) of these exact bytes by this key.
// Any malformed input is false, never an exception
export function checksumsSignedBy(sums: Buffer, sigText: string, keyX: string): boolean {
  if (!isChecksumsKey(keyX)) return false
  const b64 = sigText.trim()
  if (!/^[A-Za-z0-9+/]{86}==$/.test(b64)) return false
  const sig = Buffer.from(b64, 'base64')
  if (sig.length !== 64) return false
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: keyX }, format: 'jwk' })
    return verify(null, sums, key, sig)
  } catch {
    return false
  }
}
