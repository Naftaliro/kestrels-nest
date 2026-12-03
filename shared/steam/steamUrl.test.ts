import { describe, it, expect } from 'vitest'
import { steamClientUrl, steamStoreWebUrl, validAppId } from './steamUrl'

describe('Steam links', () => {
  it('builds client and web links from an app id', () => {
    expect(steamClientUrl('store', 892970)).toBe('steam://store/892970')
    expect(steamClientUrl('install', 892970)).toBe('steam://install/892970')
    expect(steamClientUrl('run', 108600)).toBe('steam://rungameid/108600')
    expect(steamStoreWebUrl(108600)).toBe('https://store.steampowered.com/app/108600/')
  })
  it('only takes real app ids and known actions', () => {
    for (const bad of [0, -1, 1.5, NaN, 2 ** 31, '108600', null]) expect(validAppId(bad)).toBe(false)
    expect(() => steamClientUrl('store', 0)).toThrow()
    expect(() => steamClientUrl('uninstall' as never, 108600)).toThrow()
    expect(() => steamStoreWebUrl(-5)).toThrow()
  })
})
