import { describe, it, expect } from 'vitest'
import { readWorldHeader, canLoad, worldFamily, isWorldPart, versionLabel, sizeOf } from './worldFile'
import { planAutocreate, checkNewWorld, readSeedCode, isSeedCode, worldFileName } from './worldGen'
import { VANILLA_1462_WLD, TML_1449_WLD, bytesOf } from './fixtures/bytes'

describe('world file headers (real files)', () => {
  it('reads a 1.4.6.2 world the vanilla server made', () => {
    expect(readWorldHeader(bytesOf(VANILLA_1462_WLD))).toEqual({ version: 329, name: 'Auto Test', seed: 'hello123', width: 4200, height: 1200, size: 'small', difficulty: 'classic' })
  })
  it('reads a tModLoader 1.4.4.9 world', () => {
    expect(readWorldHeader(bytesOf(TML_1449_WLD))).toEqual({ version: 279, name: 'Mod Test', seed: '941248769', width: 4200, height: 1200, size: 'small', difficulty: 'classic' })
  })
  it('says no to anything else', () => {
    expect(readWorldHeader(new Uint8Array([1, 2, 3]))).toBeNull()
    expect(readWorldHeader(new TextEncoder().encode('not a world at all, just text in a file'))).toBeNull()
    const broken = bytesOf(VANILLA_1462_WLD).slice(0, 180)
    expect(readWorldHeader(broken)).toBeNull()
    const wrongMagic = bytesOf(VANILLA_1462_WLD); wrongMagic[4] = 0x58
    expect(readWorldHeader(wrongMagic)).toBeNull()
  })
  it('knows which servers can load which worlds', () => {
    expect(canLoad(279, 329)).toBe(true)
    expect(canLoad(329, 279)).toBe(false)
    expect(versionLabel(329)).toMatch(/1\.4\.5 or newer/)
    expect(versionLabel(279)).toBe('Terraria 1.4.4')
    expect(sizeOf(6400)).toBe('medium')
    expect(sizeOf(8400)).toBe('large')
    expect(sizeOf(5000)).toBe('custom')
  })
  it('groups a world with its .twld and backups', () => {
    expect(worldFamily('My_World.wld')).toEqual({ base: 'My_World', files: ['My_World.wld', 'My_World.twld', 'My_World.wld.bak', 'My_World.twld.bak'] })
    expect(worldFamily('notes.txt')).toBeNull()
    expect(isWorldPart('A.wld.bak2')).toBe(true)
    expect(isWorldPart('A.twld')).toBe(true)
    expect(isWorldPart('favorites.json')).toBe(false)
  })
})

describe('making a world without the interactive menu', () => {
  it('puts size, difficulty and evil into a seed code (what the server reads)', () => {
    const p = planAutocreate({ name: 'Friends', size: 'medium', difficulty: 'expert', evil: 'crimson', seed: '555' })
    expect(p).toMatchObject({ autocreate: 2, worldName: 'Friends', seed: '2.2.2.555', configDifficulty: 1, result: { size: 'medium', difficulty: 'expert', evil: 'crimson' } })
    expect(planAutocreate({ name: 'C', size: 'large', difficulty: 'journey', evil: 'corruption' }, () => 42).seed).toBe('3.4.1.42')
  })
  it('picks an evil for "random" so the code stays valid', () => {
    const p = planAutocreate({ name: 'R', size: 'small', difficulty: 'classic', evil: 'random' }, () => 7)
    expect(p.seed).toBe('1.1.2.7')
    expect(p.result.evil).toBe('crimson')
    expect(planAutocreate({ name: 'R', size: 'small', difficulty: 'classic', evil: 'random' }, () => 8).result.evil).toBe('corruption')
  })
  it('uses a copied seed code as it is', () => {
    const p = planAutocreate({ name: 'X', size: 'small', difficulty: 'classic', evil: 'random', seed: ' 3.3.1.123456 ' })
    expect(p).toMatchObject({ autocreate: 3, seed: '3.3.1.123456', configDifficulty: 2, result: { size: 'large', difficulty: 'master', evil: 'corruption' } })
  })
  it('a word seed: the seed decides the evil, the config file the difficulty', () => {
    const p = planAutocreate({ name: 'W', size: 'small', difficulty: 'master', evil: 'crimson', seed: 'hello123' })
    expect(p).toMatchObject({ seed: 'hello123', configDifficulty: 2, result: { evil: 'from-seed', difficulty: 'master' } })
    expect(p.notes[0]).toMatch(/seed decides/)
  })
  it('reads and rejects seed codes like the game does', () => {
    expect(readSeedCode('1.2.2.555')).toEqual({ size: 'small', difficulty: 'expert', evil: 'crimson', number: 555 })
    // an evil of 3 is not a code (the server took "1.2.3.555" as a text seed)
    expect(isSeedCode('1.2.3.555')).toBe(false)
    expect(isSeedCode('1.2.2.99999999999')).toBe(false)
    expect(isSeedCode('4.1.1.1')).toBe(false)
  })
  it('checks names and seeds, and makes file names the way the game does', () => {
    expect(checkNewWorld({ name: '', size: 'small', difficulty: 'classic', evil: 'random' }).problems.name).toBeTruthy()
    expect(checkNewWorld({ name: 'x'.repeat(28), size: 'small', difficulty: 'classic', evil: 'random' }).problems.name).toMatch(/27/)
    expect(checkNewWorld({ name: 'ok', size: 'small', difficulty: 'classic', evil: 'random', seed: 'a"b' }).problems.seed).toBeTruthy()
    expect(checkNewWorld({ name: 'Our World', size: 'small', difficulty: 'classic', evil: 'random', seed: '5' }).ok).toBe(true)
    expect(worldFileName('Our  World!')).toBe('Our_World.wld')
    expect(worldFileName('***')).toBe('World.wld')
  })
})
