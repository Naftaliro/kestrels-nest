// Secrets the app makes and keeps for a game (a server's admin password): random letters and
// digits (no quotes or spaces, which game config files choke on), stored per game in
// <game data>/secrets.json, encrypted with the OS's protection where there is one (Electron's
// safeStorage: DPAPI on Windows, the keyring on Linux; Linux without a keyring falls back to
// a plain file and says so). A stored value that can't be decrypted is never treated as
// missing (SecretUnreadableError), and a file that can't be read is never overwritten. The
// window never gets a secret: "Copy" puts it on the clipboard
// from the main side (and clears it again after a while if it's still there). Diagnostics and
// share codes are checked against every stored value.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { randomInt } from 'crypto'
import type { GameSecrets } from '../../../shared/games/types'

export interface SecretCipher {
  // the OS protects what this writes
  available(): boolean
  encrypt(plain: string): string
  decrypt(stored: string): string
}

interface StoredSecret { v: string; enc: 'os' | 'plain' }
type SecretFile = Record<string, StoredSecret>

const KEY = /^[A-Za-z0-9_./-]{1,128}$/
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

// random letters and digits, without the ones people mix up (0/O, 1/l/I)
export function generateSecret(length = 20, rand: (max: number) => number = max => randomInt(max)): string {
  if (!Number.isInteger(length) || length < 8 || length > 128) throw new Error('A secret is 8 to 128 characters.')
  let out = ''
  for (let i = 0; i < length; i++) out += ALPHABET[rand(ALPHABET.length)]
  return out
}

export function secretsFile(dataDir: string): string {
  return join(dataDir, 'secrets.json')
}

// A stored secret that's there but can't be decrypted right now (Linux keyring still locked,
// Windows password reset, a profile copied from another PC). Never the same as "missing":
// nothing may make a new value in its place without the user asking
export class SecretUnreadableError extends Error {
  readonly code = 'SECRET_UNREADABLE'
  constructor(readonly key: string) {
    super("A saved password can't be unlocked right now. If you use Linux, unlock your keyring (log in to the desktop, or open your password manager) and try again. If this profile came from another PC, or your Windows password was reset, enter the password again.")
  }
}

export function isSecretUnreadable(e: unknown): e is SecretUnreadableError {
  return !!e && typeof e === 'object' && (e as { code?: unknown }).code === 'SECRET_UNREADABLE'
}

// The secrets file itself can't be read (locked by a backup tool or antivirus, or damaged)
export class SecretStoreError extends Error {
  readonly code = 'SECRET_STORE'
}

export function createSecretStore(file: string, cipher: SecretCipher | null): GameSecrets {
  // Only a missing file is an empty store. Anything else refuses: a write after a failed read
  // would lose every other secret in the file
  const read = (): SecretFile => {
    let text: string
    try { text = readFileSync(file, 'utf-8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw new SecretStoreError("The app's saved passwords can't be read right now (another program may be using the file). Try again in a moment.")
    }
    let raw: unknown
    try { raw = JSON.parse(text) } catch { raw = undefined }
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as SecretFile
    // damaged: kept aside (never deleted) so nothing is lost, and this time refused
    const aside = `${file}.damaged-${Date.now()}`
    try { renameSync(file, aside) } catch { /* left where it is */ }
    throw new SecretStoreError(`The app's saved passwords file was damaged. It was kept as ${aside}; the passwords in it have to be entered again.`)
  }
  const write = (all: SecretFile) => {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(all, null, 2), { encoding: 'utf-8', mode: 0o600 })
    renameSync(tmp, file)
  }
  const useOs = () => !!cipher && cipher.available()
  const decode = (key: string, s: StoredSecret): string => {
    if (s.enc === 'plain' && typeof s.v === 'string') return s.v
    if (!cipher || typeof s.v !== 'string') throw new SecretUnreadableError(key)
    let plain: string
    try { plain = cipher.decrypt(s.v) } catch { throw new SecretUnreadableError(key) }
    if (typeof plain !== 'string' || !plain) throw new SecretUnreadableError(key)
    return plain
  }
  const checkKey = (key: string) => { if (!KEY.test(key)) throw new Error(`"${key}" isn't a usable secret name.`) }
  const store: GameSecrets = {
    // undefined: there's none. Throws SecretUnreadableError when there is one that can't be
    // decrypted right now
    get(key) {
      checkKey(key)
      const s = read()[key]
      return s ? decode(key, s) : undefined
    },
    status(key) {
      checkKey(key)
      const s = read()[key]
      if (!s) return 'missing'
      try { decode(key, s); return 'ok' } catch { return 'unreadable' }
    },
    set(key, value) {
      checkKey(key)
      if (typeof value !== 'string' || !value) throw new Error('A secret can\'t be empty.')
      const all = read()
      all[key] = useOs() ? { v: cipher!.encrypt(value), enc: 'os' } : { v: value, enc: 'plain' }
      write(all)
    },
    // a new value only when there's none at all: one that can't be decrypted throws instead
    // of being replaced
    getOrCreate(key, length = 20) {
      const have = store.get(key)
      if (have) return have
      const made = generateSecret(length)
      store.set(key, made)
      return made
    },
    remove(key) {
      checkKey(key)
      const all = read()
      if (!(key in all)) return
      delete all[key]
      write(all)
    },
    keys(prefix = '') {
      return Object.keys(read()).filter(k => k.startsWith(prefix)).sort()
    },
    protectedByOs() {
      return useOs()
    },
  }
  return store
}

// Every value in a game's store, for scrubbing diagnostics and checking share codes
export function allSecretValues(store: GameSecrets): string[] {
  return store.keys().map(k => { try { return store.get(k) } catch { return undefined } }).filter((v): v is string => !!v && v.length >= 4)
}

// A share bundle (or anything about to leave the PC) that holds one of these values
export function leaksSecret(value: unknown, secrets: string[]): boolean {
  if (!secrets.length) return false
  const text = JSON.stringify(value ?? null)
  return secrets.some(s => s && text.includes(s))
}

// Puts a secret on the clipboard, then takes it off again after `clearAfterMs` if nobody has
// copied anything else meanwhile
export function copySecret(value: string, clip: { write(text: string): unknown; read(): string | Promise<string> }, clearAfterMs = 120_000, timer: (fn: () => void, ms: number) => unknown = setTimeout): void {
  void clip.write(value)
  const t = timer(() => {
    Promise.resolve().then(() => clip.read()).then(now => { if (now === value) void clip.write('') }).catch(() => undefined)
  }, clearAfterMs) as { unref?: () => void } | undefined
  t?.unref?.()
}

// Electron's safeStorage as a cipher. Linux's 'basic_text' backend (no keyring) is not real
// protection, so it counts as unavailable there
export function electronCipher(safe: { isEncryptionAvailable(): boolean; encryptString(s: string): Buffer; decryptString(b: Buffer): string; getSelectedStorageBackend?(): string }): SecretCipher {
  return {
    available: () => {
      try {
        if (!safe.isEncryptionAvailable()) return false
        const backend = process.platform === 'linux' ? safe.getSelectedStorageBackend?.() : undefined
        return backend !== 'basic_text'
      } catch { return false }
    },
    encrypt: plain => safe.encryptString(plain).toString('base64'),
    decrypt: stored => safe.decryptString(Buffer.from(stored, 'base64')),
  }
}

export function hasSecretsFile(dataDir: string): boolean {
  return existsSync(secretsFile(dataDir))
}
