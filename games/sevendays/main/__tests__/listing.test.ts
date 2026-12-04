// "Who can find this server?" for 7 Days to Die, through the same IPC the window uses: a new
// server's serverconfig.xml says ServerVisibility 0 (the shipped file says 2, public) unless
// "Everyone" was picked; the Server tab's change writes 0 or 2; a 1 someone set stays.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0.1.0' }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

import type { CoreContext, GameSecrets } from '../../../../shared/games/types'
import { sevenDaysMain } from '../index'
import { getServer } from '../store'
import { ensureConfig, readConfigValues, setConfigValues } from '../serverConfig'
import { SEVENDAYS_LISTING, sevenDaysVisibility, sevenDaysVisibilityValue } from '../../shared/listing'

const OS: 'win32' | 'linux' = process.platform === 'win32' ? 'win32' : 'linux'
// the shipped file's line, as in V3.4.0
const SHIPPED = '<?xml version="1.0"?>\r\n<ServerSettings>\r\n\t<property name="ServerName"\t\tvalue="My Game Host"/>\r\n\t<property name="ServerPort"\t\tvalue="26900"/>\r\n\t<property name="ServerVisibility"\tvalue="2"/>\t<!-- Visibility of this server: 2 = public, 1 = only shown to friends, 0 = not listed. As you are never friend of a dedicated server setting this to "1" will only work when the first player connects manually by IP. -->\r\n\t<property name="TelnetEnabled"\tvalue="true"/>\r\n\t<property name="GameWorld"\tvalue="Navezgane"/>\r\n</ServerSettings>\r\n'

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
  root = mkdtempSync(join(tmpdir(), 'sd-listing-'))
  ctx = { os: OS, dataDir: join(root, 'data'), steamcmdDir: join(root, 'kn', 'steamcmd'), log: { info() {}, warn() {}, error() {} }, secrets: memorySecrets() } as unknown as CoreContext
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function ipcOf(c: CoreContext) {
  const h = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
  sevenDaysMain.registerIpc!({ handle: (ch, fn) => { h.set(ch, fn) }, on() {}, send() {} }, c, { server: () => null })
  return async (ch: string, ...a: unknown[]) => (await h.get(ch)!(null, ...a)) as { success: boolean; message?: string; server: { id: string; settings: { visibility: string } } }
}
const visOf = (id: string) => readConfigValues(getServer(ctx, id)).ServerVisibility
function installShipped(id: string) {
  const s = getServer(ctx, id)
  mkdirSync(s.installDir, { recursive: true })
  writeFileSync(join(s.installDir, 'serverconfig.xml'), SHIPPED)
  ensureConfig(ctx, s)
}

describe('7 Days to Die: who can find the server', () => {
  it('maps the choice to ServerVisibility 0 / 2, and reads 1 as not public', () => {
    expect(SEVENDAYS_LISTING.kind).toBe('choice')
    expect(sevenDaysVisibilityValue('friends')).toBe('0')
    expect(sevenDaysVisibilityValue('everyone')).toBe('2')
    expect(sevenDaysVisibility('2')).toBe('everyone')
    expect(sevenDaysVisibility('1')).toBe('friends')
    expect(sevenDaysVisibility('0')).toBe('friends')
  })

  it('a new server is "Just friends" (0) when nothing or anything odd is sent, also after the program installs', async () => {
    const call = ipcOf(ctx)
    for (const visibility of [undefined, 'friends', 'public', true, '7']) {
      const r = await call('servers:create', { name: 'Horde', ...(visibility === undefined ? {} : { visibility }) })
      expect(r).toMatchObject({ success: true })
      expect(visOf(r.server.id)).toBe('0')
      expect(r.server.settings.visibility).toBe('0')
    }
    // the file made before the install is rebuilt from the shipped one (which says 2): 0 stays
    const r = await call('servers:create', { name: 'Installed later' })
    installShipped(r.server.id)
    expect(visOf(r.server.id)).toBe('0')
  })

  it('"Everyone" writes 2; the Server tab writes 0 or 2; a 1 stays until someone picks', async () => {
    const call = ipcOf(ctx)
    const r = await call('servers:create', { name: 'Horde', visibility: 'everyone' })
    expect(visOf(r.server.id)).toBe('2')
    await call('servers:setGame', r.server.id, { visibility: 'friends' })
    expect(visOf(r.server.id)).toBe('0')
    await call('servers:setGame', r.server.id, { visibility: 'everyone' })
    expect(visOf(r.server.id)).toBe('2')
    setConfigValues(ctx, getServer(ctx, r.server.id), { ServerVisibility: '1' })
    await call('servers:setGame', r.server.id, { maxPlayers: 6 })
    expect(visOf(r.server.id)).toBe('1')
  })
})
