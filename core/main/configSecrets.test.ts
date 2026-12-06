// Review M7 (and L6): secrets the app manages (schema fields marked secret + readOnly: the
// Palworld admin password, PZ's RCON password) never reach the window and never land in
// config history; undo keeps the text it replaces.
import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { ConfigProvider, CoreContext, GameDescriptor } from '../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))
const { readConfig, writeConfigValues, writeConfigRaw, undoLastConfigSave, SECRET_MASK } = await import('./configs')
const { gameById } = await import('../../games/index')
const { PALWORLD_SETTINGS_CODEC } = await import('../../games/palworld/shared/configSchema')

const ADMIN = 'Adm1nS3cretValue77'

function palSetup() {
  const base = mkdtempSync(join(tmpdir(), 'gh-cfgsec-'))
  const dir = join(base, 'server')
  mkdirSync(dir, { recursive: true })
  const ini = join(dir, 'PalWorldSettings.ini')
  writeFileSync(ini, `[/Script/Pal.PalGameWorldSettings]\r\nOptionSettings=(ExpRate=1.000000,ServerName="Pals",AdminPassword="${ADMIN}",ServerPassword="join-me",RESTAPIEnabled=True,RESTAPIPort=8212)\r\n`)
  const game = gameById('palworld')! as GameDescriptor
  const fileId = game.configs!.files[0].id
  const provider: ConfigProvider = { resolve: async (f, s) => (f === fileId && s === 's1' ? ini : null), codec: () => PALWORLD_SETTINGS_CODEC }
  const ctx: CoreContext = { os: 'win32', dataDir: join(base, 'appdata'), steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
  const history = () => {
    const d = join(ctx.dataDir, 'config-history', fileId, 's1')
    try { return readdirSync(d).map(n => readFileSync(join(d, n), 'utf-8')) } catch { return [] }
  }
  return { deps: { game, provider, ctx, allowedFolders: () => [dir] }, ini, fileId, history }
}

describe('app-managed secrets in the config editor', () => {
  it('the window gets a mask instead of the admin password, in the values and the raw text', async () => {
    const { deps, fileId } = palSetup()
    const doc = await readConfig(deps, fileId, 's1')
    expect(JSON.stringify(doc)).not.toContain(ADMIN)
    expect(doc.values!.AdminPassword).toBe(SECRET_MASK)
    expect(doc.text).toContain(`AdminPassword="${SECRET_MASK}"`)
    // the join password is the user's own: still shown
    expect(doc.values!.ServerPassword).toBe('join-me')
  })

  it('a form save keeps the real password and history holds only the mask', async () => {
    const { deps, fileId, ini, history } = palSetup()
    const doc = await readConfig(deps, fileId, 's1')
    const r = await writeConfigValues(deps, fileId, 's1', { ExpRate: 2, AdminPassword: doc.values!.AdminPassword, ServerName: 'Pals' })
    expect(r).toMatchObject({ success: true, written: ['ExpRate'] })
    expect(readFileSync(ini, 'utf-8')).toContain(`AdminPassword="${ADMIN}"`)
    expect(history()).toHaveLength(1)
    expect(history().join()).not.toContain(ADMIN)
    // undo puts the real password back, not the mask
    expect((await undoLastConfigSave(deps, fileId, 's1')).success).toBe(true)
    expect(readFileSync(ini, 'utf-8')).toContain(`AdminPassword="${ADMIN}"`)
    expect(readFileSync(ini, 'utf-8')).toContain('ExpRate=1.000000')
    expect(history().join()).not.toContain(ADMIN)
  })

  it('a raw save of the masked text writes the real password back', async () => {
    const { deps, fileId, ini, history } = palSetup()
    const doc = await readConfig(deps, fileId, 's1')
    expect((await writeConfigRaw(deps, fileId, 's1', doc.text.replace('ExpRate=1.000000', 'ExpRate=3.000000'))).success).toBe(true)
    const now = readFileSync(ini, 'utf-8')
    expect(now).toContain(`AdminPassword="${ADMIN}"`)
    expect(now).toContain('ExpRate=3.000000')
    expect(now).not.toContain(SECRET_MASK)
    expect(history().join()).not.toContain(ADMIN)
    // and an unchanged raw save is no change at all
    expect(await writeConfigRaw(deps, fileId, 's1', (await readConfig(deps, fileId, 's1')).text)).toEqual({ success: true, written: [] })
  })

  it('copies an older version kept in history with the password are masked on the next save', async () => {
    const { deps, fileId, history } = palSetup()
    const ctx = deps.ctx
    const d = join(ctx.dataDir, 'config-history', fileId, 's1')
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, '2026-01-01T00-00-00-000Z.txt'), `OptionSettings=(AdminPassword="${ADMIN}")`)
    await writeConfigValues(deps, fileId, 's1', { ExpRate: 2 })
    expect(history()).toHaveLength(2)
    expect(history().join()).not.toContain(ADMIN)
  })

  it('PZ: the RCON password the app manages is masked too', async () => {
    const base = mkdtempSync(join(tmpdir(), 'gh-cfgsec-'))
    const ini = join(base, 'Friday.ini')
    writeFileSync(ini, 'PVP=true\nRCONPassword=rconSecret99\n')
    const provider: ConfigProvider = { resolve: async () => ini }
    const ctx: CoreContext = { os: 'win32', dataDir: join(base, 'appdata'), steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
    const deps = { game: gameById('pz')! as GameDescriptor, provider, ctx, allowedFolders: () => [base] }
    const doc = await readConfig(deps, 'server-ini', 'p1')
    expect(JSON.stringify(doc)).not.toContain('rconSecret99')
    await writeConfigRaw(deps, 'server-ini', 'p1', doc.text.replace('PVP=true', 'PVP=false'))
    expect(readFileSync(ini, 'utf-8')).toBe('PVP=false\nRCONPassword=rconSecret99\n')
  })
})

describe('L6: undo of a config save keeps what it replaces', () => {
  it('an undo can itself be undone', async () => {
    const { deps, fileId, ini } = palSetup()
    await writeConfigValues(deps, fileId, 's1', { ExpRate: 2 })
    const good = readFileSync(ini, 'utf-8')
    expect((await undoLastConfigSave(deps, fileId, 's1')).success).toBe(true)
    expect(readFileSync(ini, 'utf-8')).toContain('ExpRate=1.000000')
    // undoing the undo brings the good save back
    expect((await undoLastConfigSave(deps, fileId, 's1')).success).toBe(true)
    expect(readFileSync(ini, 'utf-8')).toBe(good)
  })

  it('undo puts back the save before the last one, even when several saves happen in the same millisecond', async () => {
    const { deps, fileId, ini } = palSetup()
    const v1 = readFileSync(ini, 'utf-8')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 6, 18, 0, 0, 0))
    try {
      for (const rate of ['2.000000', '3.000000', '4.000000']) {
        const doc = await readConfig(deps, fileId, 's1')
        expect((await writeConfigRaw(deps, fileId, 's1', doc.text.replace(/ExpRate=[\d.]+/, `ExpRate=${rate}`))).success).toBe(true)
      }
      // the clock never moved: undo still goes back one save at a time, newest first
      expect((await undoLastConfigSave(deps, fileId, 's1')).success).toBe(true)
      expect(readFileSync(ini, 'utf-8')).toContain('ExpRate=3.000000')
      expect(v1).toContain('ExpRate=1.000000')
    } finally { vi.useRealTimers() }
  })
})
