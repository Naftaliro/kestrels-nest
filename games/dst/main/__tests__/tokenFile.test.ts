// The server token file (cluster_token.txt): written only for an online server's start, readable
// by this user only on Linux from the moment it exists (it used to be written with the default
// mode and chmod-ed afterwards), gone for a home-network server.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0.1.0' }, shell: {}, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

import type { CoreContext, GameSecrets } from '../../../../shared/games/types'
import { createServer, updateServer, writeFileAtomic } from '../store'
import { tokenFilePath, writeTokenFile } from '../files'
import { tokenKey } from '../../shared/token'

const posix = process.platform !== 'win32'
const mode = (p: string) => statSync(p).mode & 0o777

function memorySecrets(): GameSecrets {
  const m = new Map<string, string>()
  return {
    getOrCreate: (k) => { if (!m.has(k)) m.set(k, 'x'); return m.get(k)! },
    get: (k) => m.get(k), set: (k, v) => { m.set(k, v) }, remove: (k) => { m.delete(k) },
    keys: (p = '') => [...m.keys()].filter(k => k.startsWith(p)), protectedByOs: () => false,
  }
}

let root: string
let ctx: CoreContext
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dst-token-'))
  ctx = { os: posix ? 'linux' : 'win32', dataDir: join(root, 'data'), steamcmdDir: join(root, 'steamcmd'), log: { info() {}, warn() {}, error() {} }, secrets: memorySecrets() } as unknown as CoreContext
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the DST server token file', () => {
  it.skipIf(!posix)('writeFileAtomic makes the file with the mode given, also over an older file', () => {
    const p = join(root, 'a', 'secret.txt')
    writeFileSync(join(root, 'plain.txt'), 'x')
    writeFileAtomic(p, 'first')
    expect(mode(p)).toBe(mode(join(root, 'plain.txt')))
    writeFileAtomic(p, 'second', 0o600)
    expect(mode(p)).toBe(0o600)
    expect(readFileSync(p, 'utf-8')).toBe('second')
    // a stale temp file from a crash doesn't keep its looser mode
    writeFileSync(`${p}.${process.pid}.tmp`, 'stale', { mode: 0o644 })
    writeFileAtomic(p, 'third', 0o600)
    expect(mode(p)).toBe(0o600)
    expect(existsSync(`${p}.${process.pid}.tmp`)).toBe(false)
  })

  it('is written for an online server with a token (0600 on Linux) and removed for a home-network one', () => {
    const s = createServer(ctx, { name: 'T', caves: false, access: 'internet' })
    ctx.secrets!.set(tokenKey(s.id), 'pds-g^KU_abc^token')
    expect(writeTokenFile(ctx, s)).toBe(true)
    const p = tokenFilePath(ctx, s)
    expect(readFileSync(p, 'utf-8')).toBe('pds-g^KU_abc^token')
    if (posix) expect(mode(p)).toBe(0o600)
    const home = updateServer(ctx, s.id, { access: 'home' })
    expect(writeTokenFile(ctx, home)).toBe(false)
    expect(existsSync(p)).toBe(false)
  })
})
