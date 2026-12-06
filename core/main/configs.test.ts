import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { ConfigProvider, CoreContext, GameDescriptor } from '../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))
const { readConfig, writeConfigValues, writeConfigRaw, undoLastConfigSave, configHistory, listConfigFiles } = await import('./configs')
const { gameById } = await import('../../games/index')

const pz = gameById('pz')! as GameDescriptor

function setup(initial: string | null) {
  const base = mkdtempSync(join(tmpdir(), 'gh-cfg-'))
  const serverDir = join(base, 'Zomboid', 'Server')
  mkdirSync(serverDir, { recursive: true })
  const ini = join(serverDir, 'Friday.ini')
  if (initial !== null) writeFileSync(ini, initial)
  const after: Array<Record<string, string>> = []
  const provider: ConfigProvider = {
    resolve: async (fileId, scope) => (fileId === 'server-ini' && scope === 'p1' ? ini : fileId === 'server-ini' && scope === 'evil' ? join(base, 'elsewhere.ini') : null),
    afterWrite: async (_f, _s, values) => { after.push(values) },
  }
  const ctx: CoreContext = { os: 'win32', dataDir: join(base, 'appdata'), steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
  const deps = { game: pz, provider, ctx, allowedFolders: () => [serverDir] }
  return { deps, ini, after, base }
}

const INI = '# Players can hurt and kill each other\nPVP=true\nMaxPlayers=16\nMods=A;B\nCustomThing=keep me\n'

describe('config editor (main side)', () => {
  it('reads the file and every raw value', async () => {
    const { deps } = setup(INI)
    const doc = await readConfig(deps, 'server-ini', 'p1')
    expect(doc).toMatchObject({ exists: true, values: { PVP: 'true', MaxPlayers: '16', Mods: 'A;B', CustomThing: 'keep me' } })
  })

  it('writes only the changed keys, keeps the rest, and can undo it', async () => {
    const { deps, ini, after } = setup(INI)
    const r = await writeConfigValues(deps, 'server-ini', 'p1', { PVP: false, MaxPlayers: 16, Mods: ['X'], NotInSchema: 'x' })
    expect(r).toEqual({ success: true, written: ['PVP'] })
    expect(readFileSync(ini, 'utf-8')).toBe(INI.replace('PVP=true', 'PVP=false'))
    expect(after).toEqual([{ PVP: 'false' }])
    expect(await configHistory(deps, 'server-ini', 'p1')).toHaveLength(1)
    expect((await undoLastConfigSave(deps, 'server-ini', 'p1')).success).toBe(true)
    expect(readFileSync(ini, 'utf-8')).toBe(INI)
  })

  it("refuses values the schema doesn't allow, and writes nothing", async () => {
    const { deps, ini } = setup(INI)
    const r = await writeConfigValues(deps, 'server-ini', 'p1', { MaxPlayers: 5000, PublicName: 'a\nPVP=false' })
    expect(r.success).toBe(false)
    expect(Object.keys(r.problems!).sort()).toEqual(['MaxPlayers', 'PublicName'])
    expect(readFileSync(ini, 'utf-8')).toBe(INI)
  })

  it('saves raw text, and never touches a file outside the game folders', async () => {
    const { deps, ini, base } = setup(INI)
    expect((await writeConfigRaw(deps, 'server-ini', 'p1', 'PVP=false\n')).success).toBe(true)
    expect(readFileSync(ini, 'utf-8')).toBe('PVP=false\n')
    await expect(readConfig(deps, 'server-ini', 'evil')).rejects.toThrow(/game's folders/)
    expect(existsSync(join(base, 'elsewhere.ini'))).toBe(false)
  })

  it('needs a real file id and a valid scope', async () => {
    const { deps } = setup(INI)
    await expect(readConfig(deps, 'nope', 'p1')).rejects.toThrow(/no config file/)
    await expect(readConfig(deps, 'server-ini', '../../x')).rejects.toThrow(/Pick a server/)
    expect(await writeConfigValues(deps, 'sandbox', 'p1', { a: 1 })).toMatchObject({ success: false, message: expect.stringMatching(/raw editor/) })
  })

  it("says so when the game hasn't made the file yet", async () => {
    const { deps } = setup(null)
    const doc = await readConfig(deps, 'server-ini', 'p1')
    expect(doc).toMatchObject({ exists: false, text: '', values: {} })
    // a first save creates it
    expect((await writeConfigValues(deps, 'server-ini', 'p1', { PVP: false })).success).toBe(true)
  })

  it("opens a game's dynamic files (one per mod) with the game's own reader and writer", async () => {
    const { deps, base } = setup(INI)
    const cfg = join(base, 'Zomboid', 'Server', 'mod.cfg')
    writeFileSync(cfg, '## kept comment\r\n[General]\r\nSpeed = 1\r\n')
    const written: string[] = []
    const provider: ConfigProvider = {
      ...deps.provider,
      resolve: async (fileId, scope) => (fileId === 'cfg-1' && scope === 'p1' ? cfg : deps.provider.resolve(fileId, scope, deps.ctx)),
      files: async (scope) => (scope === 'p1' ? [{ id: 'cfg-1', label: 'mod.cfg', format: 'ini', scope: 'server', schema: { fields: [{ key: 'General.Speed', label: 'Speed', type: 'int' }] } }] : []),
      // a codec of the game's own (here: upper-cases what it writes, so it's clear it was used)
      codec: (fileId) => (fileId === 'cfg-1' ? {
        read: (t: string) => ({ 'General.Speed': (t.match(/Speed = (\d+)/) || [])[1] || '' }),
        write: (t: string, c: Record<string, string>) => { written.push(c['General.Speed']); return t.replace(/Speed = \d+/, `SPEED = ${c['General.Speed']}`) },
      } : null),
    }
    const d = { ...deps, provider }
    expect((await listConfigFiles(d, 'p1')).map(f => f.id)).toEqual(['server-ini', 'sandbox', 'cfg-1'])
    expect((await listConfigFiles(d, 'other')).map(f => f.id)).toEqual(['server-ini', 'sandbox'])
    expect((await readConfig(d, 'cfg-1', 'p1')).values).toEqual({ 'General.Speed': '1' })
    expect((await writeConfigValues(d, 'cfg-1', 'p1', { 'General.Speed': 3 })).success).toBe(true)
    expect(readFileSync(cfg, 'utf-8')).toBe('## kept comment\r\n[General]\r\nSPEED = 3\r\n')
    expect(written).toEqual(['3'])
    await expect(readConfig(d, 'cfg-1', 'other')).rejects.toThrow(/no config file/)
  })
})

describe("config files the game rewrites while its server runs (writeWhen: 'stopped')", () => {
  const locked = { ...pz, configs: { files: pz.configs!.files.map(f => (f.id === 'server-ini' ? { ...f, writeWhen: 'stopped' as const } : f)) } }
  it('refuses saves, raw saves and undo while the server runs, with a plain reason', async () => {
    const { deps, ini } = setup(INI)
    let state: 'running' | 'stopped' = 'stopped'
    const d = { ...deps, game: locked, serverState: async () => state }
    expect((await writeConfigValues(d, 'server-ini', 'p1', { PVP: false })).success).toBe(true)
    state = 'running'
    const doc = await readConfig(d, 'server-ini', 'p1')
    expect(doc.lockedReason).toMatch(/Stop the server, then save/)
    expect(doc.lockedAction).toEqual({ kind: 'stop-server', label: 'Stop the server' })
    const before = readFileSync(ini, 'utf-8')
    const r = await writeConfigValues(d, 'server-ini', 'p1', { MaxPlayers: 4 })
    expect(r).toMatchObject({ success: false })
    expect(r.message).toMatch(/rewrites these settings while the server runs/)
    expect((await writeConfigRaw(d, 'server-ini', 'p1', 'x=1')).success).toBe(false)
    expect((await undoLastConfigSave(d, 'server-ini', 'p1')).success).toBe(false)
    expect(readFileSync(ini, 'utf-8')).toBe(before)
    state = 'stopped'
    expect((await readConfig(d, 'server-ini', 'p1')).lockedReason).toBeUndefined()
    expect((await readConfig(d, 'server-ini', 'p1')).lockedAction).toBeUndefined()
    expect((await undoLastConfigSave(d, 'server-ini', 'p1')).success).toBe(true)
  })
  it('leaves files without the flag alone', async () => {
    const { deps } = setup(INI)
    const d = { ...deps, serverState: async () => 'running' as const }
    expect((await writeConfigValues(d, 'server-ini', 'p1', { PVP: false })).success).toBe(true)
  })
})

describe("the game's own lock (ConfigProvider.locked)", () => {
  it('refuses saves with the game\'s reason, and lets them through once it says so', async () => {
    const { deps, ini } = setup(INI)
    let reason: string | null = 'WorldBox is running.'
    const d = { ...deps, provider: { ...deps.provider, locked: async () => reason } }
    expect((await readConfig(d, 'server-ini', 'p1')).lockedReason).toBe('WorldBox is running.')
    // stopping the scope's server wouldn't clear the game's own lock: no button for it
    expect((await readConfig(d, 'server-ini', 'p1')).lockedAction).toBeUndefined()
    const before = readFileSync(ini, 'utf-8')
    expect(await writeConfigValues(d, 'server-ini', 'p1', { PVP: false })).toMatchObject({ success: false, message: 'WorldBox is running.' })
    expect((await writeConfigRaw(d, 'server-ini', 'p1', 'x=1')).success).toBe(false)
    expect(readFileSync(ini, 'utf-8')).toBe(before)
    reason = null
    expect((await writeConfigValues(d, 'server-ini', 'p1', { PVP: false })).success).toBe(true)
  })
})

describe("the codec's check on raw saves (ConfigCodec.check)", () => {
  it('a raw text the codec says is broken is refused, and the file stays', async () => {
    const { deps, ini } = setup(INI)
    const codec = { read: () => ({}), write: (t: string) => t, check: (t: string) => (t.includes('broken') ? 'That is broken.' : null) }
    const d = { ...deps, provider: { ...deps.provider, codec: () => codec } }
    expect(await writeConfigRaw(d, 'server-ini', 'p1', 'broken=1\n')).toEqual({ success: false, message: "That is broken. It wasn't saved." })
    expect(readFileSync(ini, 'utf-8')).toBe(INI)
    expect((await readConfig(d, 'server-ini', 'p1')).readOnly).toBeUndefined()
    expect((await writeConfigRaw(d, 'server-ini', 'p1', 'fine=1\n')).success).toBe(true)
  })

  it('a file already broken is shown read only, and never written', async () => {
    const { deps, ini } = setup('broken=1\n')
    const codec = { read: () => ({}), write: (t: string) => t, check: (t: string) => (t.includes('broken') ? 'That is broken.' : null) }
    const d = { ...deps, provider: { ...deps.provider, codec: () => codec } }
    const doc = await readConfig(d, 'server-ini', 'p1')
    expect(doc).toMatchObject({ readOnly: true, lockedReason: 'That is broken.', text: 'broken=1\n' })
    expect(doc.lockedAction).toBeUndefined()
    expect((await writeConfigRaw(d, 'server-ini', 'p1', 'fine=1\n')).success).toBe(false)
    expect((await writeConfigValues(d, 'server-ini', 'p1', { PVP: false })).success).toBe(false)
    expect(readFileSync(ini, 'utf-8')).toBe('broken=1\n')
  })
})
