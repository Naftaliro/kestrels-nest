// "Who can find this server?" for Project Zomboid: Public= in the server's .ini. Unit tests only
// (by rule nothing here starts Project Zomboid or its server): a new server is Public=false
// unless "Everyone" was picked, and what's saved is what lands in the .ini.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const userData = mkdtempSync(join(tmpdir(), 'pzm-listing-'))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn) },
  app: { getPath: () => userData, isPackaged: false },
}))

const { setupProfileHandlers, DEFAULT_INI_SETTINGS } = await import('./profileManager')
const { bindIpc } = await import('./ipc')
const { iniSettingsFor } = await import('./serverManager')
const { mergeIni, parseIni } = await import('../shared/gameConfig')
const { PZ_LISTING, pzPublic, pzVisibility } = await import('../shared/listing')
const { DEFAULT_VISIBILITY } = await import('../../../shared/games/listing')

bindIpc({ handle: (name, fn) => { handlers.set(name, fn) }, on: () => undefined, send: () => undefined })
beforeAll(() => setupProfileHandlers())
afterAll(() => rmSync(userData, { recursive: true, force: true }))
const save = (profile: unknown) => handlers.get('profiles:save')!({}, profile) as Promise<Record<string, any>>
// the game's own servertest.ini lines, as the server writes them the first time
const GAME_INI = '# Players can hurt and kill other players\nPVP=true\n# Shows the server on the in-game browser.\nPublic=false\nPublicName=My PZ Server\n'
const iniOf = (p: Record<string, any>) => parseIni(mergeIni(GAME_INI, iniSettingsFor(p as never))).values

describe('Project Zomboid: who can find the server', () => {
  it('maps the choice to Public=', () => {
    expect(PZ_LISTING.kind).toBe('choice')
    expect(pzPublic('friends')).toBe(false)
    expect(pzPublic('everyone')).toBe(true)
    expect(pzVisibility({ Public: true })).toBe('everyone')
    expect(pzVisibility({ Public: 'true' })).toBe('everyone')
    expect(pzVisibility({ Public: false })).toBe('friends')
    expect(pzVisibility(undefined)).toBe('friends')
    expect(DEFAULT_INI_SETTINGS.Public).toBe(false)
  })

  it('a new server is "Just friends": Public=false, also when the wizard sends nothing', async () => {
    const made = await save({ id: '', name: 'Friday', mods: [], port: 16261, iniSettings: { Public: pzPublic(DEFAULT_VISIBILITY) } })
    expect(made.iniSettings.Public).toBe(false)
    expect(String(iniOf(made).Public)).toBe('false')
    const bare = await save({ id: '', name: 'Bare', mods: [], port: 16263, iniSettings: {} })
    expect(bare.iniSettings.Public).toBe(false)
    expect(String(iniOf(bare).Public)).toBe('false')
  })

  it('"Everyone" writes Public=true; changing it in settings writes it back', async () => {
    const made = await save({ id: '', name: 'Open house', mods: [], port: 16265, iniSettings: { Public: pzPublic('everyone') } })
    expect(String(iniOf(made).Public)).toBe('true')
    const changed = await save({ ...made, iniSettings: { ...made.iniSettings, Public: pzPublic('friends') } })
    expect(String(iniOf(changed).Public)).toBe('false')
  })
})
