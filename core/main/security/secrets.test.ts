import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createSecretStore, generateSecret, leaksSecret, allSecretValues, copySecret, electronCipher } from './secrets'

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
