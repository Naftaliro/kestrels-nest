// What leaves the host for a browser has no secrets in it (redact.ts)

import { describe, it, expect } from 'vitest'
import { HIDDEN, redactForRemote, secretList } from './redact'

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123'

describe('redacting what goes to browsers', () => {
  const secrets = secretList(['hunter22pw', 'hunter22pw-long', '1', 'abc', 'hunter22pw'])

  it('keeps the useful secrets, longest first, never short ones', () => {
    expect(secrets).toEqual(['hunter22pw-long', 'hunter22pw'])
  })

  it('cuts known secrets and webhook links out of every string, for everyone', () => {
    const v = { lines: ['pw hunter22pw-long', `hook ${HOOK}`], n: 3, ok: true, at: new Date(0), m: new Map([['k', 'hunter22pw']]), s: new Set(['x hunter22pw']) }
    const out = redactForRemote(v, secrets, false) as typeof v
    expect(out.lines).toEqual([`pw ${HIDDEN}`, expect.not.stringContaining('abcdefghijklmnopqrstuvwxyz0123')])
    expect(out.n).toBe(3)
    expect(out.at).toBe(v.at)
    expect(out.m.get('k')).toBe(HIDDEN)
    expect([...out.s]).toEqual([`x ${HIDDEN}`])
    // the original is untouched
    expect(v.lines[0]).toBe('pw hunter22pw-long')
    expect((redactForRemote(new Error('bad hunter22pw'), secrets, false) as Error).message).toBe(`bad ${HIDDEN}`)
  })

  it('empties password-like fields for view-only devices only', () => {
    const v = { adminPassword: 'x1', RCONPassword: 'x2', iniSettings: { Password: 'x3', PublicName: 'Fun' }, clusterToken: 'x4', steamWebApiKey: 'x5', discordWebhook: 'x6',
      hasPassword: true, passwordKey: 'palworld/admin', emptyPassword: '' }
    expect(redactForRemote(v, [], false)).toEqual(v)
    expect(redactForRemote(v, [], true)).toEqual({ adminPassword: HIDDEN, RCONPassword: HIDDEN, iniSettings: { Password: HIDDEN, PublicName: 'Fun' }, clusterToken: HIDDEN, steamWebApiKey: HIDDEN, discordWebhook: HIDDEN,
      hasPassword: true, passwordKey: 'palworld/admin', emptyPassword: '' })
  })

  it('copes with shared and looping objects', () => {
    const shared = { p: 'hunter22pw' }
    const loop: Record<string, unknown> = { a: shared, b: shared }
    loop.self = loop
    const out = redactForRemote(loop, secrets, false) as Record<string, any>
    expect(out.a.p).toBe(HIDDEN)
    expect(out.self).toBe(out)
  })
})
