import { describe, it, expect } from 'vitest'
import { COOP_HOST_UID, cityHash64, steamPlayerUid } from './playerUid'

describe('steamPlayerUid', () => {
  // pairs printed by the real v1.0.5.102999 server ("steam_<id>(<uid>) banned by REST.")
  const SEEN: Array<[string, string]> = [
    ['76561190000000000', '8B68F076000000000000000000000000'],
    ['76561197960287930', '3E22F785000000000000000000000000'],
    ['76561198012345678', '46CED3EE000000000000000000000000'],
    ['76561199400000001', '949680E6000000000000000000000000'],
  ]

  it('gives the save name the real server used for each Steam id', () => {
    for (const [id, uid] of SEEN) expect(steamPlayerUid(id), id).toBe(uid)
    expect(steamPlayerUid('steam_76561197960287930')).toBe('3E22F785000000000000000000000000')
  })

  it('refuses things that are not SteamID64s', () => {
    expect(() => steamPlayerUid('1234')).toThrow(/17 digits/)
  })

  it('knows the co-op host placeholder', () => {
    expect(COOP_HOST_UID).toBe('00000000000000000000000000000001')
  })
})

describe('cityHash64', () => {
  const bytes = (s: string) => new TextEncoder().encode(s)
  it('matches CityHash v1.1 reference values for short inputs (Steam ids use the 33-64 byte branch, checked above)', () => {
    // reference values from Google's cityhash 1.1 (CityHash64) for these ASCII strings
    expect(cityHash64(bytes('')).toString(16)).toBe('9ae16a3b2f90404f')
    expect(cityHash64(bytes('a')).toString(16)).toBe('b3454265b6df75e3')
    expect(cityHash64(bytes('abc')).toString(16)).toBe('24a5b3a074e7f369')
    expect(cityHash64(bytes('hello world')).toString(16)).toBe('588fb7478bd6b01b')
  })
})
