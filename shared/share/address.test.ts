import { describe, it, expect } from 'vitest'
import { splitHostPort, normalizeShareServer } from './address'

describe('join addresses', () => {
  it('splits a tunnel address and keeps its own port', () => {
    expect(splitHostPort('quiet-river.gl.at.ply.gg:41234')).toEqual({ host: 'quiet-river.gl.at.ply.gg', port: 41234 })
    expect(splitHostPort(' 203.0.113.7 ')).toEqual({ host: '203.0.113.7' })
    expect(splitHostPort('https://play.example.net:2456/')).toEqual({ host: 'play.example.net', port: 2456 })
    expect(splitHostPort('[2001:db8::1]:7777')).toEqual({ host: '[2001:db8::1]', port: 7777 })
    expect(splitHostPort('2001:db8::1')).toEqual({ host: '2001:db8::1' })
  })

  it('refuses what is not an address', () => {
    for (const bad of ['', 'two words', 'host:99999', 'host:abc', 'user@host', 'a.example/path', '-x.example-', 'x:1:2']) expect(splitHostPort(bad)).toBeNull()
  })

  it("puts a tunnel's port in the code instead of the server's", () => {
    expect(normalizeShareServer({ address: 'name.ply.gg:41234', port: 8211, password: 'p' })).toEqual({ address: 'name.ply.gg', port: 41234, password: 'p' })
    expect(normalizeShareServer({ address: '203.0.113.7', port: 8211 })).toEqual({ address: '203.0.113.7', port: 8211 })
  })
})
