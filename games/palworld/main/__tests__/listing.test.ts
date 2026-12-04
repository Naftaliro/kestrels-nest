// "Who can find this server?" for Palworld, through the same IPC the window uses: a new server
// is started without -publiclobby unless "Everyone" was picked.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0.1.0' }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

import type { CoreContext, GameSecrets } from '../../../../shared/games/types'
import { palworldMain } from '../index'
import { getServer } from '../store'
import { launchFor } from '../server'
import { PALWORLD_LISTING, palworldConsoleFriends, palworldVisibility } from '../../shared/listing'

function memorySecrets(): GameSecrets {
  const m = new Map<string, string>()
  return {
    getOrCreate: (k) => { if (!m.has(k)) m.set(k, `Gen${m.size}SecretPw`); return m.get(k)! },
    get: (k) => m.get(k), set: (k, v) => { m.set(k, v) }, remove: (k) => { m.delete(k) },
    keys: (p = '') => [...m.keys()].filter(k => k.startsWith(p)), protectedByOs: () => true,
  }
}

let root: string
let ctx: CoreContext
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pal-listing-'))
  ctx = { os: process.platform === 'win32' ? 'win32' : 'linux', dataDir: join(root, 'data'), steamcmdDir: join(root, 'steamcmd'), log: { info() {}, warn() {}, error() {} }, secrets: memorySecrets() } as unknown as CoreContext
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function ipcOf(c: CoreContext) {
  const h = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
  palworldMain.registerIpc!({ handle: (ch, fn) => { h.set(ch, fn) }, on() {}, send() {} }, c, { server: () => null })
  return async (ch: string, ...a: unknown[]) => (await h.get(ch)!(null, ...a)) as { success: boolean; message?: string; server: { id: string } }
}
const argsOf = (id: string) => launchFor(ctx, getServer(ctx, id)).args

describe('Palworld: who can find the server', () => {
  it('maps the choice to -publiclobby (a community server)', () => {
    expect(PALWORLD_LISTING.kind).toBe('choice')
    expect(palworldConsoleFriends('friends')).toBe(false)
    expect(palworldConsoleFriends('everyone')).toBe(true)
    expect(palworldVisibility({ consoleFriends: false })).toBe('friends')
    expect(palworldVisibility({ consoleFriends: true })).toBe('everyone')
  })

  it('a new server is "Just friends" (no -publiclobby) when nothing or anything odd is sent', async () => {
    const call = ipcOf(ctx)
    for (const visibility of [undefined, 'friends', 'public', true]) {
      const r = await call('servers:create', { name: 'Pals', ...(visibility === undefined ? {} : { visibility }) })
      expect(r).toMatchObject({ success: true })
      expect(getServer(ctx, r.server.id).consoleFriends).toBe(false)
      expect(argsOf(r.server.id)).not.toContain('-publiclobby')
    }
  })

  it('"Everyone" adds -publiclobby; the server tab can take it off; the old consoleFriends input still works', async () => {
    const call = ipcOf(ctx)
    const r = await call('servers:create', { name: 'Pals', visibility: 'everyone' })
    expect(argsOf(r.server.id)).toContain('-publiclobby')
    await call('servers:update', r.server.id, { consoleFriends: palworldConsoleFriends('friends') })
    expect(argsOf(r.server.id)).not.toContain('-publiclobby')
    const old = await call('servers:create', { name: 'Old caller', consoleFriends: true })
    expect(argsOf(old.server.id)).toContain('-publiclobby')
  })
})
