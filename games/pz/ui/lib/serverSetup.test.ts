import { describe, it, expect } from 'vitest'
import { needsServerSetup } from './serverSetup'

describe('needsServerSetup', () => {
  it('asks for the server files until setup is done', () => {
    expect(needsServerSetup(null, 0)).toBe(true)
    expect(needsServerSetup({ setupComplete: false }, 3)).toBe(true)
  })
  it('goes straight to the servers once a host has the files', () => {
    expect(needsServerSetup({ setupComplete: true, role: 'host' }, 0)).toBe(false)
    expect(needsServerSetup({ setupComplete: true }, 0)).toBe(false)
  })
  it('sends someone who only played so far through the files first, once', () => {
    expect(needsServerSetup({ setupComplete: true, role: 'player' }, 0)).toBe(true)
    expect(needsServerSetup({ setupComplete: true, role: 'player' }, 1)).toBe(false)
  })
})
