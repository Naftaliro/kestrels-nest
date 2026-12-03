import { describe, it, expect } from 'vitest'
import { encodeShareCode, decodeShareCode, bundleProblem, validModId, describeBundle, type ShareBundle } from './shareCode'
import { BRAND } from '../brand'

const BUNDLE: ShareBundle = {
  v: 1,
  game: 'pz',
  gameVersion: '42.22.2',
  title: 'Friday night',
  mods: [
    { source: 'workshop', id: '2392709985', side: 'both', name: 'Common Sense' },
    { source: 'workshop', id: '2200148440', side: 'server', version: '1700000000' },
  ],
  configs: { 'server-ini': { PVP: false, Mods: ['CommonSense'] } },
  server: { address: 'example.playit.gg', port: 16261 },
  extra: { mapOrder: ['Muldraugh, KY'] },
}

describe('share codes', () => {
  it('round-trip a bundle', async () => {
    const code = await encodeShareCode(BUNDLE)
    expect(code.startsWith(`${BRAND.shareCodePrefix}.`)).toBe(true)
    expect(code).toMatch(/^[A-Za-z0-9]+\.[A-Za-z0-9_-]+\.[0-9a-f]{12}$/)
    const back = await decodeShareCode(code)
    expect(back).toEqual({ ok: true, bundle: BUNDLE })
  })

  it('survive spaces and line breaks from a chat paste', async () => {
    const code = await encodeShareCode(BUNDLE)
    const pasted = `  ${code.slice(0, 20)}\n${code.slice(20, 40)} ${code.slice(40)}\n`
    expect((await decodeShareCode(pasted)).ok).toBe(true)
  })

  it('catch a code that was cut off or changed', async () => {
    const code = await encodeShareCode(BUNDLE)
    const [prefix, payload, check] = code.split('.')
    expect(await decodeShareCode(`${prefix}.${payload.slice(0, -3)}.${check}`)).toMatchObject({ ok: false, error: expect.stringMatching(/damaged or incomplete/) })
    const flipped = payload[5] === 'A' ? 'B' : 'A'
    expect((await decodeShareCode(`${prefix}.${payload.slice(0, 5)}${flipped}${payload.slice(6)}.${check}`)).ok).toBe(false)
    expect(await decodeShareCode('hello')).toMatchObject({ ok: false })
    expect(await decodeShareCode(42)).toMatchObject({ ok: false })
  })

  it("won't make a code from a bundle that isn't valid", async () => {
    await expect(encodeShareCode({ ...BUNDLE, mods: [{ source: 'workshop', id: '123; +quit', side: 'both' }] })).rejects.toThrow(/mod id/)
  })

  it('refuse a code with a valid checksum but a bad bundle inside (anyone can make one)', async () => {
    // build a code by hand around a bundle the encoder would refuse
    const evil = { ...BUNDLE, mods: [{ source: 'workshop', id: '../../etc', side: 'both' }] }
    const json = new TextEncoder().encode(JSON.stringify(evil))
    const reader = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw')).getReader()
    const parts: number[] = []
    for (;;) { const r = await reader.read(); if (r.done) break; parts.push(...r.value) }
    const b64 = btoa(String.fromCharCode(...parts)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(b64))
    const check = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12)
    expect(await decodeShareCode(`${BRAND.shareCodePrefix}.${b64}.${check}`)).toMatchObject({ ok: false, error: expect.stringMatching(/mod id/) })
  })
})

describe('bundle checks', () => {
  it('only takes ids each source really uses', () => {
    expect(validModId('workshop', '2392709985')).toBe(true)
    expect(validModId('workshop', '2392709985 +quit')).toBe(false)
    expect(validModId('thunderstore', 'denikson-BepInExPack_Valheim')).toBe(true)
    expect(validModId('thunderstore', 'no-dash-ok-but/slash')).toBe(false)
    expect(validModId('local', 'FirearmsLegacyId')).toBe(true)
    expect(validModId('local', '../escape')).toBe(false)
  })

  it('checks the game, addresses, ports and settings', () => {
    expect(bundleProblem(BUNDLE)).toBeNull()
    expect(bundleProblem({ ...BUNDLE, v: 2 })).toMatch(/newer version/)
    expect(bundleProblem({ ...BUNDLE, game: 'PZ!' })).toMatch(/which game/)
    expect(bundleProblem({ ...BUNDLE, server: { address: 'a b; rm -rf' } })).toMatch(/address/)
    expect(bundleProblem({ ...BUNDLE, server: { address: '1.2.3.4', port: 70000 } })).toMatch(/port/)
    expect(bundleProblem({ ...BUNDLE, configs: { 'server-ini': { PVP: { nested: true } } } })).toMatch(/PVP/)
    expect(bundleProblem({ ...BUNDLE, mods: new Array(5000).fill(BUNDLE.mods[0]) })).toMatch(/too many/)
  })

  it('says what a bundle will do in words', () => {
    expect(describeBundle(BUNDLE, 'Project Zomboid')).toEqual([
      'Project Zomboid 42.22.2',
      '2 mods (1 for players, 1 server only, 0 unknown)',
      '2 settings',
      'Server example.playit.gg:16261',
    ])
  })
})
