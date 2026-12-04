import { describe, it, expect } from 'vitest'
import { findSave, snapshotEntries, listSaves, type SaveProbe } from './saves'

const join = (...p: string[]) => p.join('/')
function probe(files: Record<string, number>): SaveProbe {
  const all = Object.keys(files)
  return {
    exists: p => all.some(f => f === p || f.startsWith(`${p}/`)),
    dirs: p => [...new Set(all.filter(f => f.startsWith(`${p}/`)).map(f => f.slice(p.length + 1).split('/')).filter(s => s.length > 1).map(s => s[0]))],
    mtime: p => files[p] ?? null,
  }
}

describe('where the world is', () => {
  const fs = probe({
    '/d/Saves/Navezgane/MyGame/main.ttw': 10,
    '/d/Saves/Navezgane/Old/main.ttw': 5,
    '/d/Saves/Old Seed Land/MyGame/main.ttw': 30,
    '/d/GeneratedWorlds/Old Seed Land/map_info.xml': 1,
    '/d/Saves/serveradmin.xml': 1,
  })
  it('finds Saves/<world>/<save name> for a built-in world', () => {
    expect(findSave(join, '/d', { GameWorld: 'Navezgane', GameName: 'MyGame' }, fs)).toEqual({ world: 'Navezgane', game: 'MyGame', saveDir: 'Saves/Navezgane/MyGame', modifiedAtMs: 10 })
    expect(findSave(join, '/d', { GameWorld: 'Pregen06k01', GameName: 'MyGame' }, fs)).toBeNull()
  })
  it('for a random world, the newest save of a world generated here', () => {
    expect(findSave(join, '/d', { GameWorld: 'RWG', GameName: 'MyGame' }, fs)).toMatchObject({ world: 'Old Seed Land', generatedDir: 'GeneratedWorlds/Old Seed Land' })
  })
  it('snapshots the save, a generated world, the admin list and the settings', () => {
    const loc = findSave(join, '/d', { GameWorld: 'RWG', GameName: 'MyGame' }, fs)
    expect(snapshotEntries(loc)).toEqual(['Saves/Old Seed Land/MyGame', 'GeneratedWorlds/Old Seed Land', 'Saves/serveradmin.xml', 'serverconfig.xml'])
    expect(snapshotEntries(null)).toEqual(['Saves/serveradmin.xml', 'serverconfig.xml'])
  })
  it('lists every save, newest first', () => {
    expect(listSaves(join, '/d', fs).map(s => `${s.world}/${s.game}`)).toEqual(['Old Seed Land/MyGame', 'Navezgane/MyGame', 'Navezgane/Old'])
  })
})
