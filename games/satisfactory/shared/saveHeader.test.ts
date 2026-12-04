import { describe, it, expect } from 'vitest'
import { readSaveHeader, ticksToMs } from './saveHeader'
import { groupWorlds, filesToClearAfterRestore, snapshotEntries, saveGamesDir, cleanSaveName, type SaveFileInfo } from './saves'

// The first 160 bytes of two real saves from a 1.2.5.2 server (header version 14, save version 60)
const MANUAL = '0e0000003c00000047fc0700120000004b4e204578706c6f7265206d616e75616c001100000050657273697374656e745f4c6576656c00100000003f736b69706f6e626f617264696e67000b0000004b4e204578706c6f72650007000000f07339481752df080028000000000000000000000017000000736d36796c30344858576246672d655f444d336b6877000100000001000000c47833cd18c4145a9e9b'
const AUTO = '0e0000003c00000047fc0700160000004b4e204578706c6f72655f6175746f736176655f30001100000050657273697374656e745f4c6576656c00100000003f736b69706f6e626f617264696e67000b0000004b4e204578706c6f7265000000000080d5ab431752df080028000000000000000000000017000000736d36796c30344858576246672d655f444d336b6877000100000001000000eea0ad350a2d'
const hex = (h: string) => new Uint8Array(h.match(/../g)!.map(b => parseInt(b, 16)))

describe('readSaveHeader on real saves', () => {
  it('reads the session, save name, build and time', () => {
    const h = readSaveHeader(hex(MANUAL))!
    expect(h).toMatchObject({ headerVersion: 14, saveVersion: 60, buildVersion: 523335, saveName: 'KN Explore manual', mapName: 'Persistent_Level', mapOptions: '?skiponboarding', sessionName: 'KN Explore', playDurationSeconds: 7, modded: false })
    // saved on 2026-12-04 (UTC)
    expect(new Date(h.savedAtMs).toISOString().slice(0, 10)).toBe('2026-12-04')
    const a = readSaveHeader(hex(AUTO))!
    expect(a).toMatchObject({ saveName: 'KN Explore_autosave_0', sessionName: 'KN Explore', playDurationSeconds: 0 })
    expect(a.savedAtMs).toBeLessThan(h.savedAtMs)
  })

  it('says null for anything else, cut-off headers included', () => {
    expect(readSaveHeader(new Uint8Array([1, 2, 3]))).toBeNull()
    expect(readSaveHeader(hex(MANUAL).subarray(0, 40))).toBeNull()
    expect(readSaveHeader(new TextEncoder().encode('PK\u0003\u0004 not a save at all, a zip'))).toBeNull()
  })

  it('reads UTF-16 names (negative length)', () => {
    const parts: number[] = []
    const i32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, n, true); parts.push(...b) }
    const u16 = (s: string) => { i32(-(s.length + 1)); for (const c of s) { parts.push(c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8) } parts.push(0, 0) }
    i32(14); i32(60); i32(1); u16('Fabrik ü'); u16('Persistent_Level'); u16(''); u16('Fabrik ü'); i32(5)
    const t = new Uint8Array(8); new DataView(t.buffer).setBigInt64(0, 621355968000000000n, true); parts.push(...t); parts.push(0); i32(40); i32(0); i32(1)
    expect(readSaveHeader(new Uint8Array(parts))).toMatchObject({ sessionName: 'Fabrik ü', savedAtMs: 0, playDurationSeconds: 5, modded: true })
    expect(ticksToMs(621355968000000000n + 10000n)).toBe(1)
  })
})

describe('worlds in the shared saves folder', () => {
  const f = (file: string, session: string, at: number, play = 0): SaveFileInfo => ({ file, sizeBytes: 100, mtimeMs: at, header: { headerVersion: 14, saveVersion: 60, buildVersion: 1, mapName: '', mapOptions: '', sessionName: session, playDurationSeconds: play, savedAtMs: at } })
  const files = [
    f('Base_autosave_0.sav', 'Base', 3000, 30), f('Base_stop.sav', 'Base', 5000, 50), f('Other.sav', 'Other server', 9000),
    { file: 'broken.sav', sizeBytes: 1, mtimeMs: 1, header: null }, f('notes.txt', 'Base', 1),
  ]

  it('groups by the session in each header, newest first', () => {
    const w = groupWorlds(files)
    expect(w.map(x => x.session)).toEqual(['Other server', 'Base'])
    expect(w[1]).toMatchObject({ newestAtMs: 5000, playSeconds: 50, sizeBytes: 200 })
    expect(w[1].saves.map(s => [s.saveName, s.autosave])).toEqual([['Base_stop', false], ['Base_autosave_0', true]])
  })

  it('a snapshot holds only its world; a restore clears that world\'s newer saves only', () => {
    const base = groupWorlds(files).find(w => w.session === 'Base')
    const entries = snapshotEntries(base, false)
    expect(entries).toEqual(['server/Base_stop.sav', 'server/Base_autosave_0.sav'])
    const later = groupWorlds([...files, f('Base_autosave_1.sav', 'Base', 7000)]).find(w => w.session === 'Base')
    expect(filesToClearAfterRestore(later, entries)).toEqual(['server/Base_autosave_1.sav'])
  })

  it('knows where the folder is on each system', () => {
    expect(saveGamesDir('win32', { LOCALAPPDATA: 'C:\\Users\\p\\AppData\\Local' })).toBe('C:\\Users\\p\\AppData\\Local\\FactoryGame\\Saved\\SaveGames')
    expect(saveGamesDir('linux', { HOME: '/home/p' })).toBe('/home/p/.config/Epic/FactoryGame/Saved/SaveGames')
    expect(saveGamesDir('linux', {})).toBeNull()
  })

  it('cleans save names', () => {
    expect(cleanSaveName(' ../My:World.sav ')).toBe('MyWorld')
    expect(cleanSaveName(5)).toBe('')
  })
})
