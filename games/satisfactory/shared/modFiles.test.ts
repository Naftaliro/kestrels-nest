import { describe, it, expect } from 'vitest'
import { modLocation, modOps, readUPlugin, scanMods, upluginOf, MARKER } from './modFiles'

const enc = (s: string) => new TextEncoder().encode(s)

describe('mod files (laid out like ficsit.app tools do)', () => {
  it('reads the version from the .uplugin', () => {
    expect(readUPlugin('﻿{"SemVersion":"3.12.1","VersionName":"x","FriendlyName":"Satisfactory Mod Loader"}')).toEqual({ version: '3.12.1', name: 'Satisfactory Mod Loader', gameFeature: false })
    expect(readUPlugin('{"VersionName":"1.0.0","GameFeature":true}')).toEqual({ version: '1.0.0', gameFeature: true })
    expect(readUPlugin('not json')).toBeNull()
  })

  it('puts game-feature mods under GameFeatures', () => {
    expect(modLocation('Belts', { gameFeature: false })).toBe('Belts')
    expect(modLocation('Belts', { gameFeature: true })).toBe('GameFeatures/Belts')
    expect(() => modLocation('../x', null)).toThrow()
  })

  it('finds managed mods and hand-placed ones', () => {
    const files: Record<string, string> = {
      'SML/SML.uplugin': '{"SemVersion":"3.12.1"}', 'SML/.smm': 'a'.repeat(64),
      'Hand/Hand.uplugin': '{"SemVersion":"0.1.0"}',
      'GameFeatures/GF/.smm': 'b'.repeat(64),
    }
    const found = scanMods([
      { location: 'SML', files: ['SML.uplugin', '.smm', 'Binaries'] },
      { location: 'Hand', files: ['Hand.uplugin'] },
      { location: 'Random', files: ['readme.txt'] },
      { location: 'GameFeatures/GF', files: ['.smm'] },
    ], rel => files[rel])
    expect(found).toEqual([
      { reference: 'GF', location: 'GameFeatures/GF', hash: 'b'.repeat(64) },
      { reference: 'Hand', location: 'Hand', version: '0.1.0' },
      { reference: 'SML', location: 'SML', version: '3.12.1', hash: 'a'.repeat(64) },
    ])
  })

  it('replaces a mod\'s whole folder, writes the marker, refuses unsafe paths', () => {
    const files = new Map<string, Uint8Array>([['SML.uplugin', enc('{"SemVersion":"3.12.1"}')], ['Binaries/Win64/x.dll', enc('dll')], ['Content/', new Uint8Array()]])
    expect(upluginOf(files, 'SML')).toMatchObject({ version: '3.12.1' })
    const installed = [{ reference: 'SML', location: 'SML', version: '3.12.0', hash: 'c'.repeat(64) }, { reference: 'Old', location: 'Old', hash: 'd'.repeat(64) }]
    const ops = modOps([{ reference: 'SML', hash: 'e'.repeat(64), files }], [installed[1]], installed)
    expect(ops.map(o => `${o.op} ${'path' in o ? o.path : ''}`)).toEqual(['delete Old', 'delete SML', 'mkdir SML', 'writeBytes SML/SML.uplugin', 'writeBytes SML/Binaries/Win64/x.dll', `writeBytes SML/${MARKER}`])
    expect(() => modOps([{ reference: 'Bad', hash: 'f', files: new Map([['../../evil.dll', enc('x')]]) }], [], [])).toThrow(/path/)
  })
})
