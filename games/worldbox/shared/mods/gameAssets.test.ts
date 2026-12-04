import { existsSync, readFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { DECLARATION_WEIGHT, modAssetIds, readUserStrings } from './gameAssets'
import { cleanupTemp, tempDir, write } from './testUtil'

afterEach(cleanupTemp)

describe('modAssetIds', () => {
  it('counts id-like literals and weighs declarations far above uses', async () => {
    const mod = tempDir()
    write(path.join(mod, 'Code', 'Registry.cs'), [
      'public static class Ids {',
      '  public const string Tank = "modern_light_tank";',
      '  public static readonly string Jet = "modern_jet";',
      '}',
      'var a = new ActorAsset { id = "modern_heli" };',
      'Log("Spawned a tank at the border!");',
    ].join('\n'))
    write(path.join(mod, 'Code', 'Nested', 'Use.cs'), 'Spawn("modern_light_tank"); Spawn("human");')
    const ids = await modAssetIds(mod)
    expect(ids.get('modern_light_tank')).toBe(DECLARATION_WEIGHT + 1)
    expect(ids.get('modern_jet')).toBe(DECLARATION_WEIGHT)
    expect(ids.get('modern_heli')).toBe(DECLARATION_WEIGHT)
    expect(ids.get('human')).toBe(1)
    // sentences aren't ids
    expect(ids.has('Spawned a tank at the border!')).toBe(false)
  })

  it('is empty for a mod without code', async () => {
    expect((await modAssetIds(tempDir())).size).toBe(0)
  })
})

describe('readUserStrings', () => {
  it('rejects files that are not .NET assemblies', () => {
    expect(() => readUserStrings(Buffer.from('not a dll at all, just some text that is long enough to read'))).toThrow()
  })

  // The real thing, only when WORLDBOX_GAME_DIR names a game folder (read only)
  const game = process.env.WORLDBOX_GAME_DIR ?? ''
  const dll = path.join(game, 'worldbox_Data', 'Managed', 'Assembly-CSharp.dll')
  it.skipIf(!existsSync(dll))("reads the game's own asset ids from Assembly-CSharp.dll", () => {
    const ids = readUserStrings(readFileSync(dll))
    expect(ids.size).toBeGreaterThan(1000)
    for (const id of ['human', 'demon', 'fire_elemental', 'sword', 'boat_trading_human']) expect(ids.has(id)).toBe(true)
    expect(ids.has('modern_light_tank')).toBe(false)
  })
})
