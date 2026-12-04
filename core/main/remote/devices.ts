// Paired devices and pairing codes of headless mode (docs/HEADLESS.md "Pairing"), in
// <userData>/remote/devices.json (mode 0600):
//   - a pairing code is 8 letters/digits (no 0/O/1/I/L), good for 10 minutes and one device,
//     printed in the terminal and written to pairing-code.txt (0600). Only its SHA-256 is kept
//     in devices.json; 5 wrong tries burn it (the IP and global limits are on top, server.ts)
//   - pairing gives the device a random 256-bit token (its cookie). Only the token's SHA-256 is
//     stored, with the device's name, when it paired, when and from where it was last seen
//   - a device can be revoked (here, the CLI, or the Devices page); one unused for 90 days
//     stops working by itself
//   - a device has a role: full (everything a person at the app can do) or view (only looks;
//     channels.ts says which channels only look). The code says which one the device gets;
//     devices paired before roles existed have none in the file and are full
// The running server and the CLI (--pair, --list-devices, --revoke, a separate process) share
// the file: every change is read-modify-write under a lock file, so a revoke is never undone
// by a last-seen update. No Electron in here.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import type { DeviceRole } from './channels'

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_TTL_MS = 10 * 60_000
export const CODE_MAX_FAILURES = 5
export const DEVICE_IDLE_MS = 90 * 24 * 3600_000
const SEEN_EVERY_MS = 60_000
const MAX_DEVICES = 50

export interface Device {
  id: string
  name: string
  tokenHash: string
  createdAt: number
  lastSeenAt: number
  lastIp?: string
  // missing: full (devices paired before roles existed)
  role?: DeviceRole
}

interface PendingCode { codeHash: string; expiresAt: number; failures: number; role?: DeviceRole }
interface DeviceFile { v: 1; devices: Device[]; pairing: PendingCode | null }

export type PublicDevice = Omit<Device, 'tokenHash' | 'role'> & { role: DeviceRole }

// anything but 'view' is full: a file without roles keeps working as before
export const roleOf = (v: unknown): DeviceRole => (v === 'view' ? 'view' : 'full')
export const roleLabel = (r: DeviceRole) => (r === 'view' ? 'view only' : 'full access')

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

// what the user typed: case, spaces and dashes don't matter
export function normalizeCode(input: unknown): string {
  return typeof input === 'string' ? input.toUpperCase().replace(/[\s-]/g, '').slice(0, 32) : ''
}

export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

export function cleanDeviceName(input: unknown): string {
  // eslint-disable-next-line no-control-regex
  const s = typeof input === 'string' ? input.replace(/[\u0000-\u001f\u007f<>"'`]/g, '').trim().slice(0, 40) : ''
  return s || 'Browser'
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export class DeviceStore {
  readonly file: string
  readonly codeFile: string
  private lockFile: string

  constructor(readonly dir: string, private now: () => number = Date.now) {
    this.file = join(dir, 'devices.json')
    this.codeFile = join(dir, 'pairing-code.txt')
    this.lockFile = join(dir, 'devices.lock')
  }

  private read(): DeviceFile {
    let text: string
    try { text = readFileSync(this.file, 'utf-8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { v: 1, devices: [], pairing: null }
      throw e
    }
    const raw = JSON.parse(text) as Partial<DeviceFile>
    // a damaged file pairs nobody (fail closed) rather than being reset
    if (!raw || raw.v !== 1 || !Array.isArray(raw.devices)) throw new Error(`${this.file} isn't a devices file this version can read.`)
    return { v: 1, devices: raw.devices.filter(d => d && typeof d.tokenHash === 'string' && typeof d.id === 'string'), pairing: raw.pairing && typeof raw.pairing.codeHash === 'string' ? raw.pairing : null }
  }

  private write(f: DeviceFile) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(f, null, 2), { encoding: 'utf-8', mode: 0o600 })
    renameSync(tmp, this.file)
  }

  // one change at a time, across processes (the CLI and the server)
  private change<T>(fn: (f: DeviceFile) => T): T {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const deadline = Date.now() + 5_000
    let fd: number | null = null
    while (fd === null) {
      try { fd = openSync(this.lockFile, 'wx', 0o600) } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        // a lock left by a process that died holding it
        try { if (Date.now() - statSync(this.lockFile).mtimeMs > 10_000) rmSync(this.lockFile, { force: true }) } catch { /* gone already */ }
        if (Date.now() > deadline) throw new Error('The devices file is busy. Try again.')
        sleepSync(15)
      }
    }
    try {
      const f = this.read()
      const out = fn(f)
      this.write(f)
      return out
    } finally {
      closeSync(fd)
      rmSync(this.lockFile, { force: true })
    }
  }

  // A new pairing code (any earlier one stops working). Also written to pairing-code.txt,
  // readable only by the user, for when the terminal isn't at hand (a systemd service)
  // role: what the device that uses it may do
  newPairingCode(ttlMs = CODE_TTL_MS, role: DeviceRole = 'full'): { code: string; expiresAt: number; role: DeviceRole } {
    let code = ''
    for (let i = 0; i < 8; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
    const expiresAt = this.now() + ttlMs
    this.change(f => { f.pairing = { codeHash: sha256(code), expiresAt, failures: 0, ...(role === 'view' ? { role } : {}) } })
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    writeFileSync(this.codeFile, `${formatCode(code)}\nvalid until ${new Date(expiresAt).toISOString()}, for one device (${roleLabel(role)})\n`, { encoding: 'utf-8', mode: 0o600 })
    return { code, expiresAt, role }
  }

  // the role the pending code gives, null when there's none (or it expired)
  pendingCodeRole(): DeviceRole | null {
    const p = this.read().pairing
    return p && p.expiresAt > this.now() ? roleOf(p.role) : null
  }

  hasPendingCode(): boolean {
    const p = this.read().pairing
    return !!p && p.expiresAt > this.now()
  }

  // Trades a pairing code for a device token. The token is returned once and never stored
  pair(codeInput: unknown, nameInput: unknown, ip?: string): { ok: true; device: PublicDevice; token: string } | { ok: false; reason: 'none' | 'wrong' | 'expired' | 'burned' | 'full' } {
    const code = normalizeCode(codeInput)
    return this.change(f => {
      const p = f.pairing
      if (!p) return { ok: false as const, reason: 'none' as const }
      if (p.expiresAt <= this.now()) { f.pairing = null; this.dropCodeFile(); return { ok: false as const, reason: 'expired' as const } }
      if (!code || !sameHash(sha256(code), p.codeHash)) {
        p.failures++
        if (p.failures >= CODE_MAX_FAILURES) { f.pairing = null; this.dropCodeFile(); return { ok: false as const, reason: 'burned' as const } }
        return { ok: false as const, reason: 'wrong' as const }
      }
      this.prune(f)
      if (f.devices.length >= MAX_DEVICES) return { ok: false as const, reason: 'full' as const }
      f.pairing = null
      this.dropCodeFile()
      const token = randomBytes(32).toString('base64url')
      const t = this.now()
      const device: Device = { id: `d_${randomBytes(6).toString('hex')}`, name: cleanDeviceName(nameInput), tokenHash: sha256(token), createdAt: t, lastSeenAt: t, ...(ip ? { lastIp: ip } : {}), role: roleOf(p.role) }
      f.devices.push(device)
      return { ok: true as const, device: publicOf(device), token }
    })
  }

  // The device a token belongs to, or null (unknown, revoked, idle too long)
  authenticate(token: unknown, ip?: string): PublicDevice | null {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null
    const h = sha256(token)
    let f: DeviceFile
    try { f = this.read() } catch { return null }
    const d = f.devices.find(x => sameHash(x.tokenHash, h))
    if (!d) return null
    const t = this.now()
    if (t - d.lastSeenAt > DEVICE_IDLE_MS) return null
    if (t - d.lastSeenAt > SEEN_EVERY_MS || (ip && d.lastIp !== ip)) {
      try {
        this.change(ff => { const x = ff.devices.find(y => y.id === d.id); if (x) { x.lastSeenAt = t; if (ip) x.lastIp = ip } })
      } catch { /* last-seen is only informative */ }
    }
    return publicOf({ ...d, lastSeenAt: t, ...(ip ? { lastIp: ip } : {}) })
  }

  list(): PublicDevice[] {
    return this.read().devices.map(publicOf)
  }

  // by id, or by name when exactly one device has it. The removed devices
  revoke(idOrName: string): PublicDevice[] {
    return this.change(f => {
      const byId = f.devices.filter(d => d.id === idOrName)
      const hit = byId.length ? byId : f.devices.filter(d => d.name.toLowerCase() === idOrName.trim().toLowerCase())
      if (hit.length !== 1) return []
      f.devices = f.devices.filter(d => d !== hit[0])
      return hit.map(publicOf)
    })
  }

  // by id, or by name when exactly one device has it. The device as it is now, or null
  setRole(idOrName: string, role: DeviceRole): PublicDevice | null {
    return this.change(f => {
      const byId = f.devices.filter(d => d.id === idOrName)
      const hit = byId.length ? byId : f.devices.filter(d => d.name.toLowerCase() === idOrName.trim().toLowerCase())
      if (hit.length !== 1) return null
      hit[0].role = role
      return publicOf(hit[0])
    })
  }

  revokeAll(): number {
    return this.change(f => { const n = f.devices.length; f.devices = []; return n })
  }

  private prune(f: DeviceFile) {
    const t = this.now()
    f.devices = f.devices.filter(d => t - d.lastSeenAt <= DEVICE_IDLE_MS)
  }

  private dropCodeFile() {
    try { if (existsSync(this.codeFile)) rmSync(this.codeFile, { force: true }) } catch { /* best effort */ }
  }
}

function publicOf(d: Device): PublicDevice {
  const { tokenHash: _t, role, ...rest } = d
  return { ...rest, role: roleOf(role) }
}
