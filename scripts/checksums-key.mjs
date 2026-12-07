// The key that signs each release's SHA256SUMS.txt, so the Linux AppImage updater can tell the
// release came from the release workflow (core/main/updater/checksumSignature.ts).
//
//   node scripts/checksums-key.mjs new <private-key-file>
//       Makes a key pair. Writes the private key (PEM) to that file and prints the public value
//       for shared/brand.ts checksumsKey. Then: gh secret set CHECKSUMS_SIGNING_KEY < <file>,
//       keep a copy somewhere safe and offline (a password manager), and delete the file.
//   node scripts/checksums-key.mjs sign <SHA256SUMS.txt> <SHA256SUMS.txt.sig>
//       Signs with the private key in the CHECKSUMS_SIGNING_KEY environment variable (the release
//       workflow does this).
//   node scripts/checksums-key.mjs verify <SHA256SUMS.txt> <SHA256SUMS.txt.sig> <public value>
//       Checks a signature the way the app does. Exits 1 if it doesn't match.

import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const [cmd, a, b, c] = process.argv.slice(2)

function fail(msg) {
  console.error(msg)
  process.exit(1)
}

function publicValue(key) {
  return createPublicKey(key).export({ format: 'jwk' }).x
}

if (cmd === 'new') {
  if (!a) fail('usage: node scripts/checksums-key.mjs new <private-key-file>')
  if (existsSync(a)) fail(`${a} already exists; not overwriting a key`)
  const { privateKey } = generateKeyPairSync('ed25519')
  writeFileSync(a, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 })
  console.log(`Private key written to ${a}`)
  console.log('')
  console.log('In shared/brand.ts:')
  console.log(`  checksumsKey: '${publicValue(privateKey)}',`)
  console.log('')
  console.log('Then: gh secret set CHECKSUMS_SIGNING_KEY -R <owner>/<repo> < ' + a)
  console.log('and:  gh secret set CHECKSUMS_SIGNING_KEY -R Naftaliro/worldbox-suite < ' + a + '   (it signs the suite mods with it)')
  console.log('Keep a copy of the private key somewhere safe and offline, then delete the file.')
} else if (cmd === 'sign') {
  if (!a || !b) fail('usage: node scripts/checksums-key.mjs sign <SHA256SUMS.txt> <SHA256SUMS.txt.sig>')
  const pem = process.env.CHECKSUMS_SIGNING_KEY
  if (!pem) fail('CHECKSUMS_SIGNING_KEY is not set')
  const key = createPrivateKey(pem)
  if (key.asymmetricKeyType !== 'ed25519') fail('CHECKSUMS_SIGNING_KEY is not an Ed25519 key')
  writeFileSync(b, sign(null, readFileSync(a), key).toString('base64') + '\n')
  console.log(`Signed ${a} with the key whose public value is ${publicValue(key)}`)
} else if (cmd === 'verify') {
  if (!a || !b || !c) fail('usage: node scripts/checksums-key.mjs verify <SHA256SUMS.txt> <SHA256SUMS.txt.sig> <public value>')
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: c }, format: 'jwk' })
  const sig = Buffer.from(readFileSync(b, 'utf-8').trim(), 'base64')
  if (sig.length !== 64 || !verify(null, readFileSync(a), key, sig)) fail(`${b} is not a signature of ${a} by ${c}`)
  console.log(`${b}: good signature by ${c}`)
} else {
  fail('usage: node scripts/checksums-key.mjs new|sign|verify ... (see the top of this file)')
}
