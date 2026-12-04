import { describe, it, expect } from 'vitest'
import { fakeFs } from './fakeFs'
import { SAVE_REQUIRES_STOPPED, discoverServerWorlds, newWorldId, parseBackupName, readDedicatedServerName, readSavHeader, serverBackupPlan, setDedicatedServerName, worldOptionWarning } from './saves'
import { planCoopMigration } from './migration'

// GameUserSettings.ini as the real server wrote it (shortened)
const GUS = '[/Script/Pal.PalGameLocalSettings]\r\nAudioSettings=(Master=0.500000)\r\nDedicatedServerName=AF7C756741D77582D9596EB965340D25\r\nAntiAliasingType=AAM_TSR\r\n'
const W1 = 'AF7C756741D77582D9596EB965340D25'
const W2 = '0123456789ABCDEF0123456789ABCDEF'

function serverTree(extra: Record<string, string | { size?: number; mtimeMs?: number }> = {}) {
  const root = 'C:/GHTest/palworld/server/Pal/Saved'
  return fakeFs({
    [`${root}/Config/WindowsServer/GameUserSettings.ini`]: GUS,
    [`${root}/SaveGames/0/${W1}/Level.sav`]: { size: 14588, mtimeMs: 1000 },
    [`${root}/SaveGames/0/${W1}/LevelMeta.sav`]: { size: 1899 },
    [`${root}/SaveGames/0/${W1}/Players/3E22F785000000000000000000000000.sav`]: { size: 20000 },
    [`${root}/SaveGames/0/${W1}/Players/3E22F785000000000000000000000000_dps.sav`]: { size: 35000 },
    [`${root}/SaveGames/0/${W1}/backup/world/2026.12.03-13.05.37/Level.sav`]: { size: 14587 },
    [`${root}/SaveGames/0/${W1}/backup/world/2026.12.03-13.06.13/Level.sav`]: { size: 14585 },
    [`${root}/SaveGames/0/${W2}/backup/world/x`]: '',
    [`${root}/SaveGames/0/not-a-world/x`]: '',
    [`${root}/SaveGames/banlist.txt`]: '',
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [`${root}/${k}`, v])),
  })
}

describe('which world runs', () => {
  it('reads and sets DedicatedServerName, keeping the rest of the file', () => {
    expect(readDedicatedServerName(GUS)).toBe(W1)
    expect(readDedicatedServerName('[x]\nDedicatedServerName=\n')).toBeNull()
    const out = setDedicatedServerName(GUS, W2)
    expect(out).toBe(GUS.replace(W1, W2))
    expect(() => setDedicatedServerName(GUS, 'nope')).toThrow(/32 hexadecimal/)
  })

  it('adds the key to a file that lacks it', () => {
    expect(setDedicatedServerName('[/Script/Pal.PalGameLocalSettings]\r\nGraphicsLevel=None\r\n', W2)).toBe(`[/Script/Pal.PalGameLocalSettings]\r\nDedicatedServerName=${W2}\r\nGraphicsLevel=None\r\n`)
    expect(setDedicatedServerName('', W2)).toBe(`[/Script/Pal.PalGameLocalSettings]\nDedicatedServerName=${W2}\n`)
    expect(setDedicatedServerName('[/Script/Engine.GameUserSettings]\nbUseVSync=False\n', W2)).toBe(`[/Script/Engine.GameUserSettings]\nbUseVSync=False\n\n[/Script/Pal.PalGameLocalSettings]\nDedicatedServerName=${W2}\n`)
  })

  it('makes new world ids in the server\'s format', () => {
    expect(newWorldId(n => new Uint8Array(n).fill(0xab))).toBe('AB'.repeat(16))
  })
})

describe('.sav headers', () => {
  it('reads the real 1.0 header (Oodle, PlM) and the older zlib one', () => {
    // first 12 bytes of the real Level.sav: ea 20 04 00 f0 38 00 00 50 6c 4d 31
    expect(readSavHeader(Uint8Array.from([0xea, 0x20, 0x04, 0x00, 0xf0, 0x38, 0x00, 0x00, 0x50, 0x6c, 0x4d, 0x31]))).toEqual({ format: 'PlM', saveType: 0x31, uncompressedSize: 270570, compressedSize: 14576 })
    expect(readSavHeader(Uint8Array.from([1, 0, 0, 0, 2, 0, 0, 0, 0x50, 0x6c, 0x5a, 0x32]))?.format).toBe('PlZ')
    expect(readSavHeader(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0x47, 0x56, 0x41, 0x53]))?.format).toBe('unknown')
    expect(readSavHeader(new Uint8Array(4))).toBeNull()
  })
})

describe('discoverServerWorlds', () => {
  it('lists worlds with the active one first, players, backups and size', () => {
    const worlds = discoverServerWorlds('win32', 'C:\\GHTest\\palworld\\server', serverTree())
    expect(worlds.map(w => [w.id, w.active, w.saved])).toEqual([[W1, true, true], [W2, false, false]])
    expect(worlds[0].players).toEqual(['3E22F785000000000000000000000000'])
    expect(worlds[0].backups.map(b => b.takenAt)).toEqual(['2026-12-03T13:05:37', '2026-12-03T13:06:13'])
    expect(worlds[0].sizeBytes).toBe(14588 + 1899)
    expect(worlds[0].modifiedAtMs).toBe(1000)
    expect(worlds[0].hasWorldOption).toBe(false)
    expect(worlds[0].path).toBe(`C:\\GHTest\\palworld\\server\\Pal\\Saved\\SaveGames\\0\\${W1}`)
  })

  it('parses backup folder names', () => {
    expect(parseBackupName('2026.12.03-13.05.37')).toBe('2026-12-03T13:05:37')
    expect(parseBackupName('latest')).toBeNull()
  })
})

describe('WorldOption.sav', () => {
  it('warns and plans a reversible rename when a world has one', () => {
    const fs = serverTree({ [`SaveGames/0/${W1}/WorldOption.sav`]: { size: 1628 }, [`SaveGames/0/${W1}/WorldOption.sav.disabled-by-kestrels-nest-20261101-120000`]: { size: 10 } })
    const [w] = discoverServerWorlds('win32', 'C:\\GHTest\\palworld\\server', fs)
    expect(w.hasWorldOption).toBe(true)
    expect(w.disabledWorldOptions).toEqual(['WorldOption.sav.disabled-by-kestrels-nest-20261101-120000'])
    const warn = worldOptionWarning('win32', w, new Date('2026-12-03T13:27:00Z'))!
    expect(warn.title).toBe('This world ignores your server settings')
    expect(warn.overrides).toContain('Admin password (the app needs it)')
    expect(warn.fix).toEqual({
      action: 'rename',
      from: `${w.path}\\WorldOption.sav`,
      to: `${w.path}\\WorldOption.sav.disabled-by-kestrels-nest-20261203-132700`,
      undo: expect.stringContaining('Rename the file back'),
      requiresStopped: true,
    })
  })

  it('says nothing for a normal world', () => {
    const [w] = discoverServerWorlds('linux', '/srv/pal', fakeFs({ [`/srv/pal/Pal/Saved/SaveGames/0/${W1}/Level.sav`]: '' }))
    expect(w.active).toBe(false)
    expect(worldOptionWarning('linux', w, new Date())).toBeNull()
  })
})

describe('backups', () => {
  it('copies the world, both config files and the ban list, without the game\'s own backups', () => {
    const plan = serverBackupPlan('linux', '/srv/pal', W1, { running: true })
    expect(plan.include).toEqual([
      `/srv/pal/Pal/Saved/SaveGames/0/${W1}`,
      '/srv/pal/Pal/Saved/Config/LinuxServer/PalWorldSettings.ini',
      '/srv/pal/Pal/Saved/Config/LinuxServer/GameUserSettings.ini',
      '/srv/pal/Pal/Saved/SaveGames/banlist.txt',
    ])
    expect(plan.exclude).toEqual([`/srv/pal/Pal/Saved/SaveGames/0/${W1}/backup`])
    expect(plan.notes[0]).toMatch(/Save through the admin API/)
    expect(serverBackupPlan('linux', '/srv/pal', W1, { includeGameBackups: true }).exclude).toEqual([])
  })

  it('says which operations need the server stopped', () => {
    expect(SAVE_REQUIRES_STOPPED).toMatchObject({ snapshot: false, restore: true, import: true, switchWorld: true, disableWorldOption: true, editSettings: true })
  })
})

describe('planCoopMigration', () => {
  const coop = 'C:/Users/me/AppData/Local/Pal/Saved/SaveGames/76561197960287930/9C1E0F33A5B24D11B0D7E2A0C1F4E5D6'
  const coopFs = (extra: Record<string, string> = {}) => fakeFs({
    [`${coop}/Level.sav`]: '', [`${coop}/LevelMeta.sav`]: '', [`${coop}/LocalData.sav`]: '', [`${coop}/WorldOption.sav`]: '',
    [`${coop}/Players/00000000000000000000000000000001.sav`]: '',
    [`${coop}/Players/00000000000000000000000000000001_dps.sav`]: '',
    [`${coop}/Players/46CED3EE000000000000000000000000.sav`]: '',
    [`${coop}/backup/world/2026.11.30-20.00.00/Level.sav`]: '',
    ...extra,
  })

  it('copies the world and player saves, skips client-only files, and computes the host\'s new id', () => {
    const plan = planCoopMigration({ platform: 'win32', serverDir: 'D:\\PalServer', source: { worldDir: coop.replace(/\//g, '\\'), platform: 'win32' }, fs: coopFs(), serverRunning: false })
    expect(plan.blockers).toEqual([])
    expect(plan.worldId).toBe('9C1E0F33A5B24D11B0D7E2A0C1F4E5D6')
    const target = 'D:\\PalServer\\Pal\\Saved\\SaveGames\\0\\9C1E0F33A5B24D11B0D7E2A0C1F4E5D6'
    expect(plan.ops.map(o => (o.op === 'copy' ? `copy ${o.to}` : `${o.op} ${'path' in o ? o.path : ''}`))).toEqual([
      `mkdir ${target}`,
      `copy ${target}\\Level.sav`,
      `copy ${target}\\LevelMeta.sav`,
      `mkdir ${target}\\Players`,
      `copy ${target}\\Players\\00000000000000000000000000000001_dps.sav`,
      `copy ${target}\\Players\\00000000000000000000000000000001.sav`,
      `copy ${target}\\Players\\46CED3EE000000000000000000000000.sav`,
    ])
    expect(plan.skipped.map(s => s.file).sort()).toEqual(['LocalData.sav', 'WorldOption.sav', 'backup/'])
    expect(plan.setActiveWorld).toBe('9C1E0F33A5B24D11B0D7E2A0C1F4E5D6')
    expect(plan.host).toMatchObject({ present: true, hostSteamId: '76561197960287930', newUid: '3E22F785000000000000000000000000' })
    expect(plan.host.choices.map(c => c.id)).toEqual(['new-character', 'community-tool'])
    expect(plan.host.choices[1].detail).toContain('3E22F785000000000000000000000000')
    expect(plan.caveats[0]).toMatch(/placeholder id/)
    expect(plan.snapshotFirst).toEqual([])
  })

  it('blocks while the server runs, without Level.sav, or over an existing world', () => {
    const existing = fakeFs({ [`${coop}/LevelMeta.sav`]: '', 'D:/PalServer/Pal/Saved/SaveGames/0/9C1E0F33A5B24D11B0D7E2A0C1F4E5D6/Level.sav': '' })
    const plan = planCoopMigration({ platform: 'win32', serverDir: 'D:\\PalServer', source: { worldDir: coop, platform: 'win32' }, fs: existing, serverRunning: true })
    expect(plan.blockers).toHaveLength(3)
    const over = planCoopMigration({ platform: 'win32', serverDir: 'D:\\PalServer', source: { worldDir: coop, platform: 'win32' }, fs: coopFs({ 'D:/PalServer/Pal/Saved/SaveGames/0/9C1E0F33A5B24D11B0D7E2A0C1F4E5D6/Level.sav': '' }), serverRunning: false, overwrite: true })
    expect(over.blockers).toEqual([])
    expect(over.snapshotFirst).toEqual(['D:\\PalServer\\Pal\\Saved\\SaveGames\\0\\9C1E0F33A5B24D11B0D7E2A0C1F4E5D6'])
    expect(planCoopMigration({ platform: 'win32', serverDir: 'D:\\s', source: { worldDir: 'C:/x/notaworld', platform: 'win32' }, fs: fakeFs({}), serverRunning: false }).blockers[0]).toMatch(/isn't a Palworld world/)
  })

  it('moves a Proton co-op world to a Linux server; no host save means no host choices', () => {
    const src = '/home/u/.local/share/Steam/steamapps/compatdata/1623730/pfx/drive_c/users/steamuser/AppData/Local/Pal/Saved/SaveGames/76561198012345678/9C1E0F33A5B24D11B0D7E2A0C1F4E5D6'
    const plan = planCoopMigration({ platform: 'linux', serverDir: '/srv/pal', source: { worldDir: src, platform: 'linux' }, fs: fakeFs({ [`${src}/Level.sav`]: '' }), serverRunning: false })
    expect(plan.blockers).toEqual([])
    expect(plan.host).toMatchObject({ present: false, choices: [] })
    expect(plan.ops[1]).toEqual({ op: 'copy', from: `${src}/Level.sav`, to: '/srv/pal/Pal/Saved/SaveGames/0/9C1E0F33A5B24D11B0D7E2A0C1F4E5D6/Level.sav' })
  })
})
