import { describe, it, expect } from 'vitest'
import { readUeIni, writeUeIni, ueKey } from './ueIni'
import { cleanApiChanges, formValue, SERVER_OPTIONS, ADVANCED_SETTINGS, MAX_PLAYERS_KEY } from './settings'

// the start of a real Engine.ini the 1.2.5 server writes
const ENGINE = [';METADATA=(Diff=true, UseCommands=true)', '[Core.System]', '+Paths=../../../FactoryGame/Content', '', '[/Script/Engine.Engine]', 'NearClipPlane=10.0', ''].join('\r\n')

describe('UE ini codec', () => {
  it('reads keys with dotted section names', () => {
    expect(readUeIni(ENGINE)).toEqual({ [ueKey('/Script/Engine.Engine', 'NearClipPlane')]: '10.0' })
  })

  it('changes a key in place and keeps everything else, CRLF included', () => {
    const out = writeUeIni(ENGINE, { [ueKey('/Script/Engine.Engine', 'NearClipPlane')]: '12.0' })
    expect(out).toBe(ENGINE.replace('NearClipPlane=10.0', 'NearClipPlane=12.0'))
  })

  it('adds keys to their section or a new one at the end', () => {
    const out = writeUeIni(ENGINE, { [ueKey('/Script/Engine.Engine', 'Other')]: '1', [ueKey('/Script/OnlineSubsystemUtils.IpNetDriver', 'NetServerMaxTickRate')]: '60' })
    expect(out.split('\r\n')).toEqual([';METADATA=(Diff=true, UseCommands=true)', '[Core.System]', '+Paths=../../../FactoryGame/Content', '', '[/Script/Engine.Engine]', 'NearClipPlane=10.0', 'Other=1', '', '[/Script/OnlineSubsystemUtils.IpNetDriver]', 'NetServerMaxTickRate=60', ''])
  })

  it('makes a Game.ini from nothing', () => {
    expect(writeUeIni('', { [MAX_PLAYERS_KEY]: '8' })).toBe('[/Script/Engine.GameSession]\nMaxPlayers=8\n')
    expect(readUeIni('[/Script/Engine.GameSession]\nMaxPlayers=8\n')).toEqual({ [MAX_PLAYERS_KEY]: '8' })
  })

  it('refuses line breaks and keys it doesn\'t know', () => {
    expect(() => writeUeIni('', { [MAX_PLAYERS_KEY]: '8\n[x]' })).toThrow()
    expect(() => writeUeIni('', { 'MaxPlayers': '8' })).toThrow()
  })
})

describe('API settings', () => {
  it('turns form values into the strings the server takes', () => {
    const r = cleanApiChanges(SERVER_OPTIONS, { 'FG.DSAutoPause': false, 'FG.AutosaveInterval': 10, 'FG.NetworkQuality': '3', 'FG.Unknown': 'x', 'FG.EnableSeasonalEvents': 'yes' })
    expect(r.changes).toEqual({ 'FG.DSAutoPause': 'False', 'FG.AutosaveInterval': '600.0', 'FG.NetworkQuality': '3' })
    expect(Object.keys(r.problems)).toEqual(['FG.EnableSeasonalEvents'])
    expect(cleanApiChanges(SERVER_OPTIONS, { 'FG.AutosaveInterval': 0 }).problems['FG.AutosaveInterval']).toMatch(/Between 1 and 120/)
  })

  it('reads the server\'s strings back for the form', () => {
    const auto = SERVER_OPTIONS.find(f => f.key === 'FG.AutosaveInterval')!
    expect(formValue(auto, '300.0')).toBe(5)
    expect(formValue(ADVANCED_SETTINGS[0], 'True')).toBe(true)
    expect(formValue(ADVANCED_SETTINGS[0], undefined)).toBe(false)
  })
})
