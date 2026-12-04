// Review M4: when the stored admin password can't be decrypted (keyring still locked at login,
// a profile from another PC), the app must not make a new one in its place. Starting says what
// to do, a running server can still be saved and stopped (the settings file has the password
// it runs with), and "Fix the admin password" keeps that one.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext } from '../../../../shared/games/types'

vi.mock('electron', () => ({ shell: { openPath: async () => '' }, app: { getPath: () => tmpdir() } }))

import { createSecretStore } from '../../../../core/main/security/secrets'
import { createServer } from '../store'
import { ensureSettings, readSettingsValues, apiPasswordOf, adminPasswordLocked, repairAdminPassword } from '../settingsFile'
import { palworldServer, toProfile } from '../server'
import { adminKeyOf } from '../../shared/storedServer'

const OS: 'win32' | 'linux' = process.platform === 'win32' ? 'win32' : 'linux'
const DEFAULTS = '[/Script/Pal.PalGameWorldSettings]\r\nOptionSettings=(ServerPlayerMaxNum=32,ServerName="Default Palworld Server",AdminPassword="",ServerPassword="",RESTAPIEnabled=False,RESTAPIPort=8212)\r\n'

let root: string
let ctx: CoreContext
let locked = false
const cipher = {
  available: () => !locked,
  encrypt: (s: string) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => { if (locked) throw new Error('keyring locked'); return Buffer.from(s.slice(4), 'base64').toString() },
}

beforeEach(() => {
  locked = false
  root = mkdtempSync(join(tmpdir(), 'pal-lock-'))
  const dataDir = join(root, 'data')
  ctx = { os: OS, dataDir, steamcmdDir: join(root, 'steamcmd'), log: { info() {}, warn() {}, error() {} }, secrets: createSecretStore(join(dataDir, 'secrets.json'), cipher) } as CoreContext
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function serverWithPassword() {
  const s = createServer(ctx, { name: 'Pals' })
  mkdirSync(s.installDir, { recursive: true })
  writeFileSync(join(s.installDir, 'DefaultPalWorldSettings.ini'), DEFAULTS)
  ensureSettings(ctx, s)
  const a = readSettingsValues(ctx, s).AdminPassword
  expect(a).toMatch(/^[A-Za-z2-9]{20}$/)
  return { s, a }
}

describe('a stored admin password that cannot be unlocked', () => {
  it('is never replaced: the start is refused with a plain fix, the file and the store keep the old one', async () => {
    const { s, a } = serverWithPassword()
    const secretsBefore = readFileSync(join(ctx.dataDir, 'secrets.json'), 'utf-8')
    locked = true
    expect(adminPasswordLocked(ctx, s.id)).toBe(true)
    expect(() => ensureSettings(ctx, s)).toThrow(/can't be unlocked right now.*keyring/)
    const provider = palworldServer(() => false)
    await expect(provider.beforeStart!(toProfile(s), ctx)).rejects.toThrow(/Fix the admin password/)
    expect(readSettingsValues(ctx, s).AdminPassword).toBe(a)
    expect(readFileSync(join(ctx.dataDir, 'secrets.json'), 'utf-8')).toBe(secretsBefore)
    locked = false
    expect(ctx.secrets!.get(adminKeyOf(s.id))).toBe(a)
  })

  it('a running server can still be talked to (and so saved and stopped) with the password it runs with', () => {
    const { s, a } = serverWithPassword()
    locked = true
    expect(apiPasswordOf(ctx, s)).toBe(a)
    const provider = palworldServer(() => true)
    expect(provider.adminApi!(toProfile(s), ctx)).toBeTruthy()
  })

  it('"Fix the admin password" keeps the one the server uses', () => {
    const { s, a } = serverWithPassword()
    locked = true
    expect(repairAdminPassword(ctx, s, true)).toEqual({ kept: true })
    expect(adminPasswordLocked(ctx, s.id)).toBe(false)
    expect(ctx.secrets!.get(adminKeyOf(s.id))).toBe(a)
  })

  it('makes a new one only when asked and the settings file has none (server stopped)', () => {
    const { s, a } = serverWithPassword()
    // the settings file lost its password: nothing to keep
    const settings = settingsFile(s.installDir)
    writeFileSync(settings, readFileSync(settings, 'utf-8').replace(`AdminPassword="${a}"`, 'AdminPassword=""'))
    locked = true
    expect(() => repairAdminPassword(ctx, s, true)).toThrow(/Stop the server first/)
    locked = false
    const r = repairAdminPassword(ctx, s, false)
    expect(r).toEqual({ kept: false })
    const b = ctx.secrets!.get(adminKeyOf(s.id))
    expect(b).not.toBe(a)
    expect(readSettingsValues(ctx, s).AdminPassword).toBe(b)
  })
})

function settingsFile(dir: string) {
  return join(dir, 'Pal/Saved/Config', OS === 'win32' ? 'WindowsServer' : 'LinuxServer', 'PalWorldSettings.ini')
}
