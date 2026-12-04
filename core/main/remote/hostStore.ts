// The headless hosts this desktop app is paired with (docs/HEADLESS.md section 6), in
// <userData>/remote-hosts/:
//   hosts.json    name, address, pinned certificate fingerprint, this PC's device id and name
//                 on the host. Nothing secret
//   secrets.json  each host's device key (the cookie the host handed out at pairing), through
//                 the app's secrets store: encrypted with the OS (safeStorage) where it can be,
//                 the same fallback as every other secret where it can't
// The key is only read by the main process, to put it into that host's window session and to
// ask the host about this PC. viewOf() is what the window gets: never the key. No Electron.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { createSecretStore, type SecretCipher } from '../security/secrets'
import type { GameSecrets } from '../../../shared/games/types'
import { cleanHostName, HOST_ID, normalizeFingerprint, parseOrigin, type RemoteHostView, type RemoteStatus } from '../../../shared/remote/client'

export const MAX_HOSTS = 20

export interface RemoteHost {
  id: string
  name: string
  // scheme://host:port
  origin: string
  // the certificate checked at pairing (null: http on this computer)
  fingerprint: string | null
  // this PC on the host (for revoking an old pairing after pairing again)
  deviceId?: string
  deviceName: string
  pairedAt: number
}

interface HostsFile { v: 1; hosts: RemoteHost[] }

const tokenKey = (id: string) => `host/${id}/token`

function validHost(h: unknown): h is RemoteHost {
  if (!h || typeof h !== 'object') return false
  const x = h as Partial<RemoteHost>
  const o = parseOrigin(x.origin)
  if (!o || typeof x.id !== 'string' || !HOST_ID.test(x.id) || typeof x.name !== 'string') return false
  // https always has a pinned certificate, http never
  return o.scheme === 'https' ? !!normalizeFingerprint(x.fingerprint) : x.fingerprint === null
}

export class RemoteHostStore {
  readonly file: string
  private secrets: GameSecrets

  constructor(readonly dir: string, cipher: SecretCipher | null) {
    this.file = join(dir, 'hosts.json')
    this.secrets = createSecretStore(join(dir, 'secrets.json'), cipher)
  }

  private read(): HostsFile {
    let text: string
    try { text = readFileSync(this.file, 'utf-8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { v: 1, hosts: [] }
      throw e
    }
    let raw: Partial<HostsFile> | null = null
    try { raw = JSON.parse(text) } catch { /* below */ }
    if (!raw || raw.v !== 1 || !Array.isArray(raw.hosts)) {
      // kept aside, never deleted: the keys in secrets.json still belong to it
      try { renameSync(this.file, `${this.file}.damaged-${Date.now()}`) } catch { /* left as is */ }
      return { v: 1, hosts: [] }
    }
    return { v: 1, hosts: raw.hosts.filter(validHost).map(h => ({ ...h, fingerprint: h.fingerprint === null ? null : normalizeFingerprint(h.fingerprint) })) }
  }

  private write(f: HostsFile) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(f, null, 2), { encoding: 'utf-8', mode: 0o600 })
    renameSync(tmp, this.file)
  }

  list(): RemoteHost[] {
    return this.read().hosts
  }

  get(id: string): RemoteHost | undefined {
    return this.read().hosts.find(h => h.id === id)
  }

  byOrigin(origin: string): RemoteHost | undefined {
    return this.read().hosts.find(h => h.origin === origin)
  }

  // A new host, or a new pairing for one already listed (replaceId): the key is stored before
  // the list says the host is there
  save(input: { replaceId?: string; name: string; origin: string; fingerprint: string | null; deviceId?: string; deviceName: string }, token: string, now = Date.now()): RemoteHost {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,200}$/.test(token)) throw new Error('The host handed out a key this app can\'t use.')
    const f = this.read()
    const old = input.replaceId ? f.hosts.find(h => h.id === input.replaceId) : undefined
    if (input.replaceId && !old) throw new Error('That host isn\'t in the list any more.')
    if (!old && f.hosts.length >= MAX_HOSTS) throw new Error(`The app keeps up to ${MAX_HOSTS} hosts. Remove one first.`)
    const clash = f.hosts.find(h => h.origin === input.origin && h.id !== old?.id)
    if (clash) throw new Error(`That address is already in the list as "${clash.name}".`)
    const host: RemoteHost = {
      id: old?.id ?? `h_${randomBytes(6).toString('hex')}`,
      name: cleanHostName(input.name, old?.name ?? 'Host'),
      origin: input.origin,
      fingerprint: input.fingerprint === null ? null : normalizeFingerprint(input.fingerprint),
      ...(input.deviceId ? { deviceId: input.deviceId } : {}),
      deviceName: input.deviceName,
      pairedAt: now,
    }
    if (!validHost(host)) throw new Error('That host\'s address or certificate isn\'t usable.')
    this.secrets.set(tokenKey(host.id), token)
    f.hosts = old ? f.hosts.map(h => (h.id === old.id ? host : h)) : [...f.hosts, host]
    this.write(f)
    return host
  }

  rename(id: string, name: unknown): RemoteHost {
    const f = this.read()
    const h = f.hosts.find(x => x.id === id)
    if (!h) throw new Error('That host isn\'t in the list any more.')
    h.name = cleanHostName(name, h.name)
    this.write(f)
    return h
  }

  remove(id: string): boolean {
    const f = this.read()
    const before = f.hosts.length
    f.hosts = f.hosts.filter(h => h.id !== id)
    if (f.hosts.length !== before) this.write(f)
    this.secrets.remove(tokenKey(id))
    return f.hosts.length !== before
  }

  // The device key: main process only. Undefined when there's none; throws when there is one
  // that can't be decrypted right now (SecretUnreadableError)
  token(id: string): string | undefined {
    if (!HOST_ID.test(id)) return undefined
    return this.secrets.get(tokenKey(id))
  }

  protectedByOs(): boolean {
    return this.secrets.protectedByOs()
  }
}

// What the window is told about a host: everything but its key
export function viewOf(h: RemoteHost, s: { status: RemoteStatus; seenFingerprint?: string; message?: string; checkedAt?: number }, open: boolean): RemoteHostView {
  return {
    id: h.id,
    name: h.name,
    origin: h.origin,
    https: h.origin.startsWith('https://'),
    fingerprint: h.fingerprint,
    deviceName: h.deviceName,
    pairedAt: h.pairedAt,
    status: s.status,
    ...(s.seenFingerprint ? { seenFingerprint: s.seenFingerprint } : {}),
    ...(s.message ? { message: s.message } : {}),
    ...(s.checkedAt ? { checkedAt: s.checkedAt } : {}),
    open,
  }
}
