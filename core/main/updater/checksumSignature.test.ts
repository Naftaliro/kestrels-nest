import { describe, it, expect } from 'vitest'
import { generateKeyPairSync, sign } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { checksumsSignedBy, isChecksumsKey } from './checksumSignature'
import { BRAND } from '../../../shared/brand'

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { privateKey, x: publicKey.export({ format: 'jwk' }).x as string }
}

const sums = Buffer.from('a'.repeat(64) + '  Kestrels-Nest-1.0.0.AppImage\n')

describe('signed release checksums', () => {
  const k = keyPair()
  const sig = sign(null, sums, k.privateKey).toString('base64')

  it('accepts a signature of the exact checksums by the pinned key', () => {
    expect(checksumsSignedBy(sums, sig, k.x)).toBe(true)
    expect(checksumsSignedBy(sums, sig + '\n', k.x)).toBe(true)
  })

  it('refuses changed checksums', () => {
    const changed = Buffer.from(sums.toString().replace('a', 'b'))
    expect(checksumsSignedBy(changed, sig, k.x)).toBe(false)
    expect(checksumsSignedBy(Buffer.concat([sums, Buffer.from('\n')]), sig, k.x)).toBe(false)
  })

  it('refuses another key', () => {
    expect(checksumsSignedBy(sums, sig, keyPair().x)).toBe(false)
    const other = keyPair()
    expect(checksumsSignedBy(sums, sign(null, sums, other.privateKey).toString('base64'), k.x)).toBe(false)
  })

  it('refuses malformed signatures and keys without throwing', () => {
    for (const bad of ['', 'x', sig.slice(0, -4), sig.replace(/^./, '!'), Buffer.alloc(64).toString('hex'), '<html>Not Found</html>']) {
      expect(checksumsSignedBy(sums, bad, k.x)).toBe(false)
    }
    for (const badKey of ['', 'short', k.x + 'A', k.x.slice(1) + '!']) {
      expect(checksumsSignedBy(sums, sig, badKey)).toBe(false)
    }
  })

  it('the brand key is unset or a well-formed key', () => {
    const key: string | null = BRAND.checksumsKey
    expect(key === null || isChecksumsKey(key)).toBe(true)
  })

  it('scripts/checksums-key.mjs makes a key, signs and verifies the way the app does', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kn-sumskey-'))
    try {
      const script = path.resolve(__dirname, '../../../scripts/checksums-key.mjs')
      const pem = path.join(dir, 'key.pem')
      const out = execFileSync(process.execPath, [script, 'new', pem], { encoding: 'utf-8' })
      const x = out.match(/checksumsKey: '([^']+)'/)?.[1] ?? ''
      expect(isChecksumsKey(x)).toBe(true)
      const sumsFile = path.join(dir, 'SHA256SUMS.txt')
      const sigFile = path.join(dir, 'SHA256SUMS.txt.sig')
      writeFileSync(sumsFile, sums)
      execFileSync(process.execPath, [script, 'sign', sumsFile, sigFile], { env: { ...process.env, CHECKSUMS_SIGNING_KEY: readFileSync(pem, 'utf-8') } })
      expect(checksumsSignedBy(sums, readFileSync(sigFile, 'utf-8'), x)).toBe(true)
      execFileSync(process.execPath, [script, 'verify', sumsFile, sigFile, x])
      expect(() => execFileSync(process.execPath, [script, 'verify', sumsFile, sigFile, keyPair().x], { stdio: 'pipe' })).toThrow()
      // never overwrites a key
      expect(() => execFileSync(process.execPath, [script, 'new', pem], { stdio: 'pipe' })).toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
