import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createSecretStore, generateSecret, leaksSecret, allSecretValues, copySecret, electronCipher, SecretUnreadableError, SecretStoreError } from './secrets'

const fakeCipher = (on = true) => ({
  available: () => on,
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => Buffer.from(s.slice(4), 'base64').toString(),
})

describe('secrets the app keeps for a game', () => {
  it('makes letters-and-digits secrets without look-alike characters', () => {
    const s = generateSecret(32)
    expect(s).toMatch(/^[A-Za-z2-9]{32}$/)
    expect(s).not.toMatch(/[01OIl"' ]/)
    expect(generateSecret(10, () => 0)).toBe('AAAAAAAAAA')
    expect(() => generateSecret(4)).toThrow()
  })

  it('stores them encrypted when the OS can, and only once', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gh-sec-')), 'secrets.json')
    const store = createSecretStore(file, fakeCipher())
    const a = store.getOrCreate('server/s-1/admin')
    expect(store.getOrCreate('server/s-1/admin')).toBe(a)
    expect(readFileSync(file, 'utf-8')).not.toContain(a)
    expect(JSON.parse(readFileSync(file, 'utf-8'))['server/s-1/admin'].enc).toBe('os')
    expect(store.protectedByOs()).toBe(true)
    store.set('server/s-2/admin', 'other-value')
    expect(store.keys('server/s-1/')).toEqual(['server/s-1/admin'])
    expect(allSecretValues(store).sort()).toEqual([a, 'other-value'].sort())
    store.remove('server/s-1/admin')
    expect(store.get('server/s-1/admin')).toBeUndefined()
    expect(() => store.get('../x y')).toThrow()
  })

  it('falls back to a plain file (and says so) without OS protection', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gh-sec-')), 'secrets.json')
    const store = createSecretStore(file, fakeCipher(false))
    store.set('k', 'plain-value')
    expect(store.protectedByOs()).toBe(false)
    expect(JSON.parse(readFileSync(file, 'utf-8')).k).toEqual({ v: 'plain-value', enc: 'plain' })
    // a value written with OS protection can't be read without it: it's just missing
    const other = createSecretStore(file, null)
    expect(other.get('k')).toBe('plain-value')
  })

  it('treats Linux without a keyring as unprotected', () => {
    const safe = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString(), getSelectedStorageBackend: () => 'basic_text' }
    const c = electronCipher(safe)
    expect(c.available()).toBe(process.platform !== 'linux')
    expect(c.decrypt(c.encrypt('x'))).toBe('x')
  })

  it('spots a secret in anything about to be shared', () => {
    expect(leaksSecret({ configs: { s: { ServerName: 'Fun' } } }, ['Xy7kP2mQ9rT4'])).toBe(false)
    expect(leaksSecret({ server: { password: 'Xy7kP2mQ9rT4' } }, ['Xy7kP2mQ9rT4'])).toBe(true)
    expect(leaksSecret({ any: 'thing' }, [])).toBe(false)
  })

  it('copies to the clipboard and clears it later only if still there', async () => {
    let clip = ''
    let fire: (() => void) | null = null
    copySecret('s3cret', { write: t => { clip = t }, read: () => clip }, 1000, fn => { fire = fn })
    expect(clip).toBe('s3cret')
    fire!()
    await new Promise(r => setTimeout(r, 0))
    expect(clip).toBe('')
    copySecret('s3cret', { write: t => { clip = t }, read: () => clip }, 1000, fn => { fire = fn })
    clip = 'something else the user copied'
    fire!()
    await new Promise(r => setTimeout(r, 0))
    expect(clip).toBe('something else the user copied')
  })
})

// Review M4: a stored secret that can't be decrypted right now (locked keyring, another PC)
// must never be treated as missing and replaced
describe('a secret that cannot be decrypted right now', () => {
  // a cipher whose OS store stops working (the keyring locks)
  const flaky = () => {
    let broken = false
    const c = {
      available: () => !broken,
      encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
      decrypt: (s: string) => { if (broken) throw new Error('keyring locked'); return Buffer.from(s.slice(4), 'base64').toString() },
    }
    return { c, lock: () => { broken = true }, unlock: () => { broken = false } }
  }

  it('is never replaced by getOrCreate, and comes back once the keyring unlocks', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gh-sec-')), 'secrets.json')
    const f = flaky()
    const store = createSecretStore(file, f.c)
    const a = store.getOrCreate('server/s-1/admin')
    const before = readFileSync(file, 'utf-8')
    f.lock()
    expect(() => store.getOrCreate('server/s-1/admin')).toThrow(SecretUnreadableError)
    expect(() => store.get('server/s-1/admin')).toThrow(/keyring/)
    expect(store.status!('server/s-1/admin')).toBe('unreadable')
    expect(store.status!('server/s-9/admin')).toBe('missing')
    // nothing was written over it
    expect(readFileSync(file, 'utf-8')).toBe(before)
    f.unlock()
    expect(store.get('server/s-1/admin')).toBe(a)
    expect(store.status!('server/s-1/admin')).toBe('ok')
  })

  it('an OS-protected value read without the OS store is unreadable, not missing', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gh-sec-')), 'secrets.json')
    createSecretStore(file, fakeCipher()).set('k', 'value-1')
    const other = createSecretStore(file, null)
    expect(() => other.getOrCreate('k')).toThrow(SecretUnreadableError)
    expect(JSON.parse(readFileSync(file, 'utf-8')).k.enc).toBe('os')
    // diagnostics scrubbing skips it instead of failing
    expect(allSecretValues(other)).toEqual([])
  })
})

// Review L7: a read error must not wipe the other secrets
describe('a secrets file that cannot be read', () => {
  it('refuses to write when the file is there but unreadable, and keeps it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sec-'))
    const file = join(dir, 'secrets.json')
    const store = createSecretStore(file, fakeCipher())
    store.set('a', 'value-a')
    // the path becomes something that can't be read as a file (like a lock: EISDIR/EBUSY)
    const kept = readFileSync(file, 'utf-8')
    rmSync(file)
    mkdirSync(file)
    expect(() => store.set('b', 'value-b')).toThrow(/can't be read right now/)
    expect(() => store.getOrCreate('c')).toThrow(SecretStoreError)
    rmSync(file, { recursive: true })
    writeFileSync(file, kept)
    expect(store.get('a')).toBe('value-a')
  })

  it('sets a damaged file aside (never deleted) instead of overwriting it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sec-'))
    const file = join(dir, 'secrets.json')
    writeFileSync(file, '{"a": {"v": "half-writ')
    const store = createSecretStore(file, fakeCipher())
    expect(() => store.set('b', 'value-b')).toThrow(/damaged/)
    const aside = readdirSync(dir).find(n => n.startsWith('secrets.json.damaged-'))
    expect(aside).toBeTruthy()
    expect(readFileSync(join(dir, aside!), 'utf-8')).toBe('{"a": {"v": "half-writ')
    // the next save starts a fresh file
    store.set('b', 'value-b')
    expect(store.get('b')).toBe('value-b')
  })

  it('a missing file is just an empty store', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'gh-sec-')), 'none', 'secrets.json')
    const store = createSecretStore(file, fakeCipher())
    expect(store.get('x')).toBeUndefined()
    expect(store.keys()).toEqual([])
  })
})
