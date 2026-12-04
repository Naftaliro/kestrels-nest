// The size limits on each community's index cache and the package download cache.
import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, readdirSync, utimesSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { trimFolder, fileCache, INDEX_CACHE_MAX_BYTES } from './indexHost'
import { PACKAGE_CACHE_MAX_BYTES } from './download'

function folder(files: Array<[string, number, number]>) {
  const dir = mkdtempSync(join(tmpdir(), 'gh-cache-'))
  for (const [name, size, ageMin] of files) {
    writeFileSync(join(dir, name), Buffer.alloc(size))
    const t = new Date(Date.now() - ageMin * 60_000)
    utimesSync(join(dir, name), t, t)
  }
  return dir
}

describe('cache limits', () => {
  it('trims the least recently used files first, down to the limit', () => {
    const dir = folder([['a.zip', 400, 30], ['b.zip', 400, 20], ['c.zip', 400, 10], ['keep.json', 400, 40]])
    const removed = trimFolder(dir, 800, n => n.endsWith('.zip'))
    expect(removed).toEqual(['a.zip'])
    expect(readdirSync(dir).sort()).toEqual(['b.zip', 'c.zip', 'keep.json'])
    expect(trimFolder(dir, 800, n => n.endsWith('.zip'))).toEqual([])
    expect(trimFolder(join(dir, 'nope'), 1)).toEqual([])
  })

  it("keeps the newest index chunks within the community's budget", async () => {
    const dir = folder([])
    const cache = fileCache(dir, 1000)
    for (const [k, age] of [['ts-chunk-old', 30], ['ts-chunk-mid', 20], ['ts-chunk-new', 10]] as const) {
      await cache.set(k, new Uint8Array(400))
      const t = new Date(Date.now() - age * 60_000)
      utimesSync(join(dir, k), t, t)
    }
    await cache.set('ts-chunk-huge', new Uint8Array(2000)) // over the whole budget: not kept at all
    expect(await cache.get('ts-chunk-huge')).toBeUndefined()
    // a chunk the index no longer lists goes; then the oldest until it fits
    await cache.prune!(new Set(['ts-chunk-old', 'ts-chunk-mid']))
    expect(existsSync(join(dir, 'ts-chunk-new'))).toBe(false)
    expect(readdirSync(dir).sort()).toEqual(['ts-chunk-mid', 'ts-chunk-old'])
    await cache.set('ts-chunk-next', new Uint8Array(400))
    await cache.prune!(new Set(['ts-chunk-old', 'ts-chunk-mid', 'ts-chunk-next']))
    expect(readdirSync(dir).sort()).toEqual(['ts-chunk-mid', 'ts-chunk-next'])
    // sensible defaults: the biggest community index (Lethal Company, ~35 MB of chunks) fits
    expect(INDEX_CACHE_MAX_BYTES).toBeGreaterThanOrEqual(64 * 1024 * 1024)
    expect(PACKAGE_CACHE_MAX_BYTES).toBeGreaterThan(INDEX_CACHE_MAX_BYTES)
  })
})
