// A tModLoader server's mod settings through the core's config editor: listed per file,
// read, saved key by key with the version before kept (Undo last save), never written when
// the file doesn't parse.

import { describe, it, expect, afterAll, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, copyFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext } from '../../../../shared/games/types'
import { AUTOTRASH_TMOD, bytesOf } from '../../shared/fixtures/bytes'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, shell: {} }))
const { readConfig, writeConfigValues, writeConfigRaw, undoLastConfigSave, listConfigFiles, configHistory } = await import('../../../../core/main/configs')
const { terrariaConfigs, clientOffers, copyFromClient } = await import('../configs')
const { createServer } = await import('../store')
const { layoutOf } = await import('../../shared/storedServer')
const { terrariaGame } = await import('../../module')

const tmp = mkdtempSync(join(tmpdir(), 'gh-tml-cfg-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))
const HOST = process.platform === 'win32' ? 'win32' as const : 'linux' as const
const FIX = join(__dirname, '..', '..', 'shared', 'fixtures', 'modconfigs')
const BOSS = 'BossTweaks_BossTweaksServerConfig.json'
const BROKEN = 'AutoTrash_AutoTrashServerConfig.json'
let n = 0

function setup(variant: 'tmodloader' | 'vanilla' = 'tmodloader') {
  const base = join(tmp, `t${n++}`)
  const ctx: CoreContext = { os: HOST, dataDir: join(base, 'appdata'), steamcmdDir: join(base, 'steamcmd'), log: { info() {}, warn() {}, error() {} } }
  const s = createServer(ctx, { variant, installDir: join(base, 'server') })
  const l = layoutOf(HOST, s)
  mkdirSync(l.modConfigsDir, { recursive: true })
  for (const f of readdirSync(FIX)) copyFileSync(join(FIX, f), join(l.modConfigsDir, f))
  // AutoTrash is on the server (a local .tmod) but turned off
  mkdirSync(l.modsDir, { recursive: true })
  writeFileSync(join(l.modsDir, 'AutoTrash.tmod'), bytesOf(AUTOTRASH_TMOD))
  writeFileSync(join(l.modsDir, 'enabled.json'), '[]')
  const deps = { game: terrariaGame, provider: terrariaConfigs, ctx, allowedFolders: () => [s.installDir] }
  return { ctx, s, l, deps }
}

describe('Terraria mod settings (main side)', () => {
  it('lists every mod settings file next to serverconfig.txt', async () => {
    const { deps, s } = setup()
    const files = await listConfigFiles(deps, s.id)
    expect(files.map(f => f.id)).toEqual(['serverconfig', 'tml-AutoTrash_AutoTrashServerConfig', 'tml-Better_Spawns_SpawnServerConfig', 'tml-BossTweaks_BossTweaksServerConfig', 'tml-CalamityMod_CalamityClientConfig', 'tml-CalamityMod_CalamityServerConfig'])
    expect(files.find(f => f.id === 'tml-AutoTrash_AutoTrashServerConfig')).toMatchObject({ label: 'Auto Trash · Auto Trash Server Config', tags: ['Damaged file', 'Mod off'] })
    expect(files.find(f => f.id === 'tml-BossTweaks_BossTweaksServerConfig')!.tags).toEqual(['Not installed'])
  })

  it('a vanilla server, or one without the folder yet, has none', async () => {
    const v = setup('vanilla')
    expect((await listConfigFiles(v.deps, v.s.id)).map(f => f.id)).toEqual(['serverconfig'])
    const m = setup()
    rmSync(m.l.modConfigsDir, { recursive: true, force: true })
    expect((await listConfigFiles(m.deps, m.s.id)).map(f => f.id)).toEqual(['serverconfig'])
  })

  it('saves one key, keeps the version before, and undoes it', async () => {
    const { deps, s, l } = setup()
    const path = join(l.modConfigsDir, BOSS)
    const before = readFileSync(path, 'utf-8')
    const doc = await readConfig(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id)
    expect(doc).toMatchObject({ exists: true, path })
    expect(doc.lockedReason).toBeUndefined()
    expect(doc.values).toMatchObject({ MaxSpawns: '12', 'Spawns.Bosses.MinPlayers': '2', BossBarColor: '"255, 64, 64, 255"' })

    expect(await writeConfigValues(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id, { MaxSpawns: 12 })).toEqual({ success: true, written: [] })
    expect(readFileSync(path, 'utf-8')).toBe(before)

    const r = await writeConfigValues(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id, { MaxSpawns: 20, AnnounceBosses: true })
    expect(r).toEqual({ success: true, written: ['MaxSpawns'] })
    expect(readFileSync(path, 'utf-8')).toBe(before.replace('"MaxSpawns": 12', '"MaxSpawns": 20'))
    // the backup the core keeps for every config save (Undo last save)
    expect(await configHistory(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id)).toHaveLength(1)
    expect(readdirSync(l.modConfigsDir).filter(x => x.endsWith('.tmp'))).toEqual([])
    expect((await undoLastConfigSave(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id)).success).toBe(true)
    expect(readFileSync(path, 'utf-8')).toBe(before)
  })

  it('refuses values that do not fit the field', async () => {
    const { deps, s } = setup()
    const r = await writeConfigValues(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id, { MaxSpawns: 2.5, BannedItems: '[1,' })
    expect(r.success).toBe(false)
    expect(Object.keys(r.problems!).sort()).toEqual(['BannedItems', 'MaxSpawns'])
  })

  it('a file that does not parse is shown read only and never written, in the form or raw', async () => {
    const { deps, s, l } = setup()
    const path = join(l.modConfigsDir, BROKEN)
    const before = readFileSync(path, 'utf-8')
    const doc = await readConfig(deps, 'tml-AutoTrash_AutoTrashServerConfig', s.id)
    expect(doc.text).toBe(before)
    expect(doc.lockedReason).toMatch(/isn't valid JSON .*line 3.*deletes the file/)
    // no "Stop the server" button: stopping it doesn't fix the file
    expect(doc.lockedAction).toBeUndefined()
    expect(doc.readOnly).toBe(true)
    expect((await writeConfigRaw(deps, 'tml-AutoTrash_AutoTrashServerConfig', s.id, '{"MaxItems": 50, "TrashCoins": true}')).success).toBe(false)
    expect((await writeConfigValues(deps, 'tml-AutoTrash_AutoTrashServerConfig', s.id, { MaxItems: 5 })).success).toBe(false)
    expect(readFileSync(path, 'utf-8')).toBe(before)
  })

  it('a raw save of text that is not JSON is refused', async () => {
    const { deps, s, l } = setup()
    const path = join(l.modConfigsDir, BOSS)
    const before = readFileSync(path, 'utf-8')
    const r = await writeConfigRaw(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id, before.replace('"MaxSpawns": 12,', '"MaxSpawns": 12'))
    expect(r).toMatchObject({ success: false, message: expect.stringMatching(/isn't valid JSON/) })
    expect(readFileSync(path, 'utf-8')).toBe(before)
    expect((await writeConfigRaw(deps, 'tml-BossTweaks_BossTweaksServerConfig', s.id, before.replace('12', '13'))).success).toBe(true)
  })

  it('a file id that is not on this server is refused', async () => {
    const { deps, s } = setup()
    await expect(readConfig(deps, 'tml-Nope_Nope', s.id)).rejects.toThrow(/no config file/)
  })
})

describe('copy mod settings from my game', () => {
  function client(base: string) {
    const dir = join(base, 'my-game-ModConfigs')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AutoTrash_AutoTrashServerConfig.json'), JSON.stringify({ MaxItems: 99 }, null, 2))
    writeFileSync(join(dir, BOSS), readFileSync(join(FIX, BOSS), 'utf-8').replace('1.5', '2.5'))
    writeFileSync(join(dir, 'AutoTrash_AutoTrashClientConfig.json'), '{}')
    writeFileSync(join(dir, 'AutoTrash_Broken.json'), '{ nope')
    writeFileSync(join(dir, 'notes.txt'), 'hi')
    return dir
  }

  it('offers what the game has, the useful ones ticked', () => {
    const { ctx, s } = setup()
    const offers = clientOffers(ctx, s, client(s.installDir))
    expect(offers.map(o => o.fileName)).toEqual(['AutoTrash_AutoTrashServerConfig.json', 'AutoTrash_AutoTrashClientConfig.json', BOSS])
    expect(offers[0]).toMatchObject({ status: 'different', onServer: true, clientSide: false, suggested: true })
    expect(offers[1]).toMatchObject({ status: 'new', clientSide: true, suggested: false })
    // Boss Tweaks isn't on this test server
    expect(offers[2]).toMatchObject({ status: 'different', onServer: false, suggested: false })
  })

  it('copies only offered files, keeps the one it replaces in the history', async () => {
    const { ctx, s, l, deps } = setup()
    const dir = client(s.installDir)
    const before = readFileSync(join(l.modConfigsDir, 'AutoTrash_AutoTrashServerConfig.json'), 'utf-8')
    const r = copyFromClient(ctx, s, dir, ['AutoTrash_AutoTrashServerConfig.json', '../outside.json', 'notes.txt', 'AutoTrash_Broken.json', 42])
    expect(r).toEqual({ copied: 1 })
    expect(readFileSync(join(l.modConfigsDir, 'AutoTrash_AutoTrashServerConfig.json'), 'utf-8')).toContain('99')
    expect(readdirSync(l.modConfigsDir)).not.toContain('AutoTrash_Broken.json')
    const hist = await configHistory(deps, 'tml-AutoTrash_AutoTrashServerConfig', s.id)
    expect(hist.length).toBe(1)
    const histDir = join(ctx.dataDir, 'config-history', 'tml-AutoTrash_AutoTrashServerConfig', s.id)
    expect(readFileSync(join(histDir, readdirSync(histDir)[0]), 'utf-8')).toBe(before)
    // nothing left to copy for that file now
    expect(clientOffers(ctx, s, dir).find(o => o.fileName === 'AutoTrash_AutoTrashServerConfig.json')?.status).toBe('same')
  })

  it('a file that can\'t be written doesn\'t stop the others, and leaves nothing behind', () => {
    const { ctx, s, l } = setup()
    const dir = client(s.installDir)
    // a folder where the file would go: the rename onto it fails on every system
    mkdirSync(join(l.modConfigsDir, 'AutoTrash_AutoTrashClientConfig.json'), { recursive: true })
    const r = copyFromClient(ctx, s, dir, ['AutoTrash_AutoTrashClientConfig.json', 'AutoTrash_AutoTrashServerConfig.json'])
    expect(r.copied).toBe(1)
    expect(r.failed).toEqual(['AutoTrash_AutoTrashClientConfig.json'])
    expect(r.message).toMatch(/\((EPERM|EISDIR|EACCES|ENOTEMPTY|EEXIST)\)$/)
    expect(readdirSync(l.modConfigsDir).filter(f => f.endsWith('.tmp'))).toEqual([])
    // only that one, and it fails: the reason comes back as the error
    expect(() => copyFromClient(ctx, s, dir, ['AutoTrash_AutoTrashClientConfig.json'])).toThrow()
    expect(readdirSync(l.modConfigsDir).filter(f => f.endsWith('.tmp'))).toEqual([])
  })

  it('vanilla servers get nothing', () => {
    const { ctx, s } = setup('vanilla')
    expect(clientOffers(ctx, s, client(s.installDir))).toEqual([])
    expect(() => copyFromClient(ctx, s, join(s.installDir, 'x'), [])).toThrow(/modded/)
  })
})

