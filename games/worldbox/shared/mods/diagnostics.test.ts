import { copyFileSync, utimesSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { analyzePlayerLog, formatDiagnosticReport, redactPaths, type KnownMod } from './diagnostics'
import { cleanupTemp, FIXTURES, tempDir, write } from './testUtil'

afterEach(cleanupTemp)

const SUITE = ['SuiteHub', 'CoreScale', 'VisualPolish', 'GrandWarfare', 'LinkedContinents', 'EraChronicle', 'ApexFactions', 'WorldRelics', 'CoopHost', 'ModernAge']
const MODS: KnownMod[] = SUITE.map(f => ({ uid: `DEV_3HZ_WORLDBOX_${f.toUpperCase()}`, name: f, folder: f }))
const uid = (f: string) => `DEV_3HZ_WORLDBOX_${f.toUpperCase()}`

describe('real Player.log (sanitized copy)', () => {
  it('sees NML, the game version and every loaded suite mod, with no false alarms', async () => {
    const d = await analyzePlayerLog({ playerLog: path.join(FIXTURES, 'Player.sample.log'), mods: MODS })
    expect(d.found).toBe(true)
    expect(d.gameVersion).toBe('0.51.2')
    expect(d.nml).toEqual({ running: true, version: '1.2.1.1', commit: 'f6017bdcb6a3cfd4855d634e41b274f013463092' })
    expect(d.workshopFolderMissing).toBe(true)
    const health = Object.fromEntries(d.mods.map(m => [m.name, m.health]))
    for (const f of SUITE.filter(f => f !== 'ModernAge')) expect(health[f], f).toBe('ok')
    expect(health.ModernAge).toBe('not-loaded') // it's switched off on that machine
    expect(d.mods.find(m => m.name === 'CoreScale')?.loadedVersion).toBe('0.2.0')
    // "Failed Allocations" memory stats and NML's class list ("...FeatureLoadException") are not problems
    expect(d.issues).toEqual([])
  })
})

describe('problems', () => {
  const LOG = [
    '[NeoModLoader] Loading NeoModLoader.dll',
    '[NeoModLoader] NeoModLoader.api.FeatureLoadException',
    '[NML]: Failed to compile mod DEV_3HZ_WORLDBOX_CORESCALE:',
    'Mods/CoreScale/Code/Main.cs(12,5): error CS0103: The name \'foo\' does not exist in the current context',
    'Mods/CoreScale/Code/Main.cs(20,1): error CS1002: ; expected',
    '',
    '[NML]: Mod SOMEONE_ADDON has missing dependencies:',
    '    SOMEONE_LIB',
    'Grab the missing dependency mod and try again.',
    '[NML]: Repeat Mod with DEV_3HZ_WORLDBOX_SUITEHUB, Only load one of them',
    '[NML]: GrandWarfare has been disabled due to an init error. Please check the log for details.',
    '005: Load Resources From Mod VisualPolish = 0.01',
    '005: Load Resources From Mod Some Addon = 0.01',
    'NullReferenceException: Object reference not set to an instance of an object',
    '  at VisualPolish.KingdomColorAndBorderSystem.Update () [0x00012] in <abc>:0',
    '  at WorldBox.Thing.Tick () [0x00000] in <abc>:0',
    '',
    'NullReferenceException: Object reference not set to an instance of an object',
    '  at VisualPolish.KingdomColorAndBorderSystem.Update () [0x00012] in <abc>:0',
    '  at WorldBox.Thing.Tick () [0x00000] in <abc>:0',
    '',
    'ArgumentException: An item with the same key has already been added.',
    'System.Collections.Generic.Dictionary`2[TKey,TValue].Add (TKey key, TValue value) (at <x>:0)',
    'MapBox:update(Single)',
    '',
    '      Failed Allocations. Bucket layout:',
  ].join('\n')

  it('turns NML messages and exceptions into issues blamed on the right mod', async () => {
    const dir = tempDir()
    write(path.join(dir, 'Player.log'), LOG)
    const mods = [...MODS, { uid: 'SOMEONE_ADDON', name: 'Some Addon' }]
    const d = await analyzePlayerLog({ playerLog: path.join(dir, 'Player.log'), mods })
    const kinds = d.issues.map(i => `${i.kind}:${i.modUid ?? '-'}`)
    expect(kinds).toEqual([
      `compile-error:${uid('CoreScale')}`,
      'missing-dependency:SOMEONE_ADDON',
      `duplicate:${uid('SuiteHub')}`,
      `disabled-by-error:${uid('GrandWarfare')}`,
      `exception:${uid('VisualPolish')}`,
      'exception:-',
    ])
    const compile = d.issues[0]
    expect(compile.detail).toContain('error CS0103')
    expect(compile.detail.split('\n')).toHaveLength(2)
    expect(d.issues[1].detail).toBe('SOMEONE_LIB')
    expect(d.issues[4].count).toBe(2)
    expect(d.issues[4].title).toBe('NullReferenceException in VisualPolish.KingdomColorAndBorderSystem.Update ()')
    const health = Object.fromEntries(d.mods.map(m => [m.name, m.health]))
    expect(health).toMatchObject({ CoreScale: 'failed', GrandWarfare: 'failed', VisualPolish: 'runtime-errors', 'Some Addon': 'failed', SuiteHub: 'not-loaded' })
  })

  it('recognises a world the game gave up loading (a save naming an asset that no longer exists)', async () => {
    const dir = tempDir()
    write(path.join(dir, 'Player.log'), [
      '060: Loading Conway                      = 0.0000',
      'System.NullReferenceException: Object reference not set to an instance of an object',
      '  at Subspecies.recalcBaseStats () [0x00021] in /github/workspace/Assets/Scripts/base/species/Subspecies.cs:388 ',
      '  at MetaObjectWithTraits`2[TData,TBaseTrait].fillTraitAssetsFromStringList (System.Collections.Generic.List`1[T] pList) [0x00054] in /github/workspace/Assets/Scripts/base/base_system/MetaObjectWithTraits.cs:147 ',
      '  at Subspecies.loadData (SubspeciesData pData) [0x00000] in /github/workspace/Assets/Scripts/base/species/Subspecies.cs:829 ',
      '  at CoreSystemManager`2[TObject,TData].loadFromSave (System.Collections.Generic.List`1[T] pList) [0x00000] in /github/workspace/Assets/Scripts/base/base_system/CoreSystemManager.cs:41 ',
      '  at SaveManager.loadSubspecies () [0x0000e] in /github/workspace/Assets/Scripts/tools/saves/SaveManager.cs:1424 ',
      '  at SmoothLoader.doActions () [0x00052] in /github/workspace/Assets/Scripts/assets/SmoothLoader.cs:202 ',
      'Experimental mode is enabled',
      '',
    ].join('\n'))
    const d = await analyzePlayerLog({ playerLog: path.join(dir, 'Player.log'), mods: MODS })
    const load = d.issues.filter(i => i.kind === 'world-load-failed')
    expect(load).toHaveLength(1)
    expect(load[0].modUid).toBeUndefined()
    expect(load[0].detail).toContain('Subspecies.recalcBaseStats')
    expect(d.issues.some(i => i.kind === 'exception')).toBe(false)
  })

  it('reads crash reports from this session only', async () => {
    const dir = tempDir()
    write(path.join(dir, 'Player.log'), '[NeoModLoader] Loading NeoModLoader.dll\n')
    write(path.join(dir, 'Player-prev.log'), 'old session')
    const logs = path.join(dir, 'logs')
    write(path.join(logs, 'error_2026_01_01_00_00_00.log'), '- error[0]: OldException: old\n- stack:\nOld.Frame ()\n')
    copyFileSync(path.join(FIXTURES, 'error_sample.log'), path.join(logs, 'error_2026_11_27_14_32_36.log'))
    const old = new Date('2026-01-01T00:00:00Z')
    utimesSync(path.join(logs, 'error_2026_01_01_00_00_00.log'), old, old)
    utimesSync(path.join(dir, 'Player-prev.log'), new Date('2026-06-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'))
    const d = await analyzePlayerLog({ playerLog: path.join(dir, 'Player.log'), prevPlayerLog: path.join(dir, 'Player-prev.log'), errorLogsDir: logs, mods: MODS })
    expect(d.issues.map(i => i.source)).toEqual(['error_2026_11_27_14_32_36.log'])
    expect(d.issues[0].title).toBe('NullReferenceException in DiplomacyHelpersRebellion.startRebellion (Actor pActor, Plot pPlot, System.Boolean pCheckForHappiness)')
    expect(d.issues[0].modUid).toBeUndefined() // vanilla game code
    expect(d.gameVersion).toBe('0.51.2')
  })

  it('handles a missing log', async () => {
    const d = await analyzePlayerLog({ playerLog: path.join(tempDir(), 'nope.log'), mods: MODS })
    expect(d.found).toBe(false)
    expect(d.mods.every(m => m.health === 'unknown')).toBe(true)
  })
})

describe('report', () => {
  it('formats a shareable report with the home folder hidden', async () => {
    const dir = tempDir()
    write(path.join(dir, 'Player.log'), '[NeoModLoader] Loading NeoModLoader.dll\n[NML]: Failed to load mod DEV_3HZ_WORLDBOX_COOPHOST: C:\\Users\\alice\\x broke\n')
    const d = await analyzePlayerLog({ playerLog: path.join(dir, 'Player.log'), mods: MODS })
    const text = formatDiagnosticReport(d, { appVersion: '0.1.0', home: 'C:\\Users\\alice' })
    expect(text).toContain('App: 0.1.0')
    expect(text).toContain('[load-error] DEV_3HZ_WORLDBOX_COOPHOST failed to load')
    expect(text).toContain('~\\x broke')
    expect(text).not.toContain('alice')
  })

  it('redacts forward-slash paths and the user name', () => {
    expect(redactPaths('C:/Users/alice/a and D:\\x\\alice\\y', 'C:\\Users\\alice')).toBe('~/a and D:\\x\\<user>\\y')
  })
})
