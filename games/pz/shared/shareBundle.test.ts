import { describe, it, expect } from 'vitest'
import { packToBundle, bundleToPack } from './shareBundle'
import { PACK_FORMAT, PACK_VERSION, type ServerPack } from './serverPack'
import { encodeShareCode, decodeShareCode } from '../../../shared/share/shareCode'

const pack: ServerPack = {
  format: PACK_FORMAT,
  version: PACK_VERSION,
  createdAt: '2026-12-01T10:00:00.000Z',
  server: { name: 'Friday', address: 'example.joinmc.link', port: 16261, password: 'hunter22', build: 'b42', game: { branch: 'unstable', buildId: '20811870', version: '42.13.1' } },
  workshopItems: [{ workshopId: '2169435993', name: 'Mod Options' }, { workshopId: '2392709985', name: 'Tsar Common Library' }],
  mods: ['modoptions', 'tsarlib'],
  maps: ['Muldraugh, KY'],
  localMods: [],
}

describe('PZ server packs as share codes', () => {
  it('goes pack -> code -> pack and keeps what a player needs', async () => {
    const code = await encodeShareCode(packToBundle(pack))
    const decoded = await decodeShareCode(code)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    const back = bundleToPack(decoded.bundle)
    expect(back).toEqual({ pack, fixMods: [] })
  })

  it('says which fix mods a code leaves behind', () => {
    const withFix = { ...pack, localMods: [{ id: 'fix', folder: 'MyFix', name: 'My fix', fingerprint: 'x', files: [] }] } as unknown as ServerPack
    const back = bundleToPack(packToBundle(withFix))
    expect('fixMods' in back && back.fixMods).toEqual(['My fix'])
  })

  it("refuses codes for another game, without an address, or with mods PZ can't get", () => {
    const b = packToBundle(pack)
    expect(bundleToPack({ ...b, game: 'valheim' })).toEqual({ error: expect.stringMatching(/another game/) })
    expect(bundleToPack({ ...b, server: undefined })).toEqual({ error: expect.stringMatching(/address/) })
    expect(bundleToPack({ ...b, mods: [{ source: 'thunderstore', id: 'a-b', side: 'both' }] })).toEqual({ error: expect.stringMatching(/Workshop/) })
  })
})
