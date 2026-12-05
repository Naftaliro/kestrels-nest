// Every game tells the core every secret it keeps (GameMain.secretValues), so headless
// redaction (core/main/remote/redact.ts) and "Report a problem" (shared/report/scrub.ts) can
// cut them out. For each game with servers: a server made through the game's own
// servers:create with known passwords (and a token) has all of them, and every value in the
// game's secret store (admin/RCON/telnet passwords the app made), in secretValues.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext, GameIpcMain, GameSecrets } from '../shared/games/types'
import { storeValues } from '../shared/games/secrets'

const root = mkdtempSync(join(tmpdir(), 'kn-secret-values-'))
const pzHandlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  app: { getPath: () => join(root, 'electron'), getVersion: () => '0.0.0', isPackaged: false, on: () => undefined },
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => pzHandlers.set(name, fn), on: () => undefined },
  shell: { openPath: async () => '', openExternal: async () => undefined },
  clipboard: { writeText: () => undefined, readText: () => '' },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  safeStorage: { isEncryptionAvailable: () => false },
  net: {},
  Notification: class {},
}))

const { GAME_MAINS } = await import('./main')

function memorySecrets(): GameSecrets {
  const m = new Map<string, string>()
  let n = 0
  return {
    getOrCreate: (k) => { if (!m.has(k)) m.set(k, `Made${++n}Secret${k.length}`); return m.get(k)! },
    get: (k) => m.get(k), set: (k, v) => { m.set(k, v) }, remove: (k) => { m.delete(k) },
    keys: (p = '') => [...m.keys()].filter(k => k.startsWith(p)), protectedByOs: () => true,
  }
}

function ctxFor(id: string): CoreContext {
  const os = process.platform === 'win32' ? 'win32' : 'linux'
  return { os, dataDir: join(root, 'games', id), steamcmdDir: join(root, 'steamcmd'), log: { info() {}, warn() {}, error() {} }, secrets: memorySecrets() } as unknown as CoreContext
}

// the game's own IPC, recorded
function ipcOf(id: string, ctx: CoreContext) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ipc = { handle: (c: string, fn: (...args: unknown[]) => unknown) => { handlers.set(c, fn) }, on: () => undefined, send: () => undefined } as unknown as GameIpcMain
  const main = GAME_MAINS.find(g => g.id === id)!
  main.registerIpc!(ipc, ctx, { server: () => null })
  return async (channel: string, ...args: unknown[]) => {
    const r = await handlers.get(channel)!({}, ...args) as { success: boolean; message?: string }
    expect(r.success, `${id} ${channel}: ${r.message}`).toBe(true)
    return r
  }
}

// what each game's "new server" form sends, with passwords we know
const CASES: Array<{ id: string; input: Record<string, unknown>; known: string[] }> = [
  { id: 'valheim', input: { name: 'Vikings', world: 'Midgard', password: 'ValheimJoin1' }, known: ['ValheimJoin1'] },
  { id: 'palworld', input: { name: 'Pals', password: 'PalJoinPw1' }, known: ['PalJoinPw1'] },
  { id: 'sevendays', input: { name: 'Zeds', password: 'SdtdJoinPw1', remoteAdmin: true }, known: ['SdtdJoinPw1'] },
  { id: 'satisfactory', input: { name: 'Factory', adminPassword: 'SfAdminPw1', joinPassword: 'SfJoinPw1' }, known: ['SfAdminPw1', 'SfJoinPw1'] },
  { id: 'dst', input: { name: 'Wilson', password: 'DstJoinPw1', token: 'pds-g^KU_TestToken0123456789^abc=' }, known: ['DstJoinPw1', 'pds-g^KU_TestToken0123456789^abc='] },
  { id: 'terraria', input: { name: 'Terra', password: 'TerraJoinPw1', world: { mode: 'new', name: 'Terra World' } }, known: ['TerraJoinPw1'] },
]

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('GameMain.secretValues knows every secret a game keeps', () => {
  it('covers every game that keeps passwords', () => {
    const withServers = GAME_MAINS.filter(g => g.server).map(g => g.id).sort()
    expect([...CASES.map(c => c.id), 'pz'].sort()).toEqual(withServers)
    for (const id of [...withServers, 'worldbox']) expect(GAME_MAINS.find(g => g.id === id)!.secretValues, id).toBeTypeOf('function')
  })

  for (const c of CASES) {
    it(`${c.id}: a new server's passwords and token, and every stored secret`, async () => {
      const ctx = ctxFor(c.id)
      const call = ipcOf(c.id, ctx)
      await call('servers:create', c.input)
      const values = GAME_MAINS.find(g => g.id === c.id)!.secretValues!(ctx)
      for (const k of c.known) expect(values, `${c.id} is missing ${k}`).toContain(k)
      for (const v of storeValues(ctx.secrets)) expect(values, `${c.id} is missing a stored secret`).toContain(v)
    })
  }

  describe('Project Zomboid (server profiles and friends\' saved logins)', () => {
    beforeAll(async () => {
      const { bindIpc } = await import('./pz/main/ipc')
      bindIpc({ handle: (name: string, fn: (...a: unknown[]) => unknown) => { pzHandlers.set(name, fn) }, on: () => undefined, send: () => undefined } as never)
      const { setupProfileHandlers } = await import('./pz/main/profileManager')
      setupProfileHandlers()
    })
    it('a new server\'s admin, join and RCON passwords', async () => {
      const p = await pzHandlers.get('profiles:save')!({}, { id: '', name: 'Knox', mods: [], port: 16261, adminPassword: 'PzAdminPw1', serverPassword: 'PzJoinPw1', iniSettings: {} }) as Record<string, any>
      const values = GAME_MAINS.find(g => g.id === 'pz')!.secretValues!(ctxFor('pz'))
      expect(values).toContain('PzAdminPw1')
      expect(values).toContain('PzJoinPw1')
      expect(values).toContain(p.iniSettings.RCONPassword)
    })
  })
})
