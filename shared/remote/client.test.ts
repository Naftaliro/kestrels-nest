// The desktop app as a client of headless hosts: what counts as a host address, the
// certificate pinning decision, session names, and where a host's window may go.

import { describe, it, expect } from 'vitest'
import { DEFAULT_REMOTE_PORT, deviceCookieName, isLoopbackHost, normalizeFingerprint, originOf, parseHostAddress, parseOrigin,
  partitionFor, pinDecision, remoteNavigation, statusTone, needsPairing, cleanHostName } from './client'

const ok = (input: string) => {
  const r = parseHostAddress(input)
  if (!r.ok) throw new Error(`${input}: ${r.error}`)
  return r.address
}
const bad = (input: unknown) => {
  const r = parseHostAddress(input)
  expect(r.ok, String(input)).toBe(false)
  return r.ok ? '' : r.error
}

const FP_A = 'AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89'
const FP_B = 'BB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89'

describe('host addresses', () => {
  it('takes the usual ways of writing one', () => {
    expect(ok('https://box:7979')).toEqual({ scheme: 'https', host: 'box', port: 7979 })
    expect(ok('box')).toEqual({ scheme: null, host: 'box', port: DEFAULT_REMOTE_PORT })
    expect(ok('Box.Local:8000/')).toEqual({ scheme: null, host: 'box.local', port: 8000 })
    expect(ok('  HTTPS://192.168.1.20  ')).toEqual({ scheme: 'https', host: '192.168.1.20', port: 7979 })
    expect(ok('http://127.0.0.1:7979')).toEqual({ scheme: 'http', host: '127.0.0.1', port: 7979 })
    expect(ok('http://localhost:7979')).toEqual({ scheme: 'http', host: 'localhost', port: 7979 })
    expect(ok('[::1]:7979')).toEqual({ scheme: null, host: '::1', port: 7979 })
    expect(ok('http://[::1]:7979')).toEqual({ scheme: 'http', host: '::1', port: 7979 })
    expect(ok('https://[fd7a:115c:a1e0::1]')).toEqual({ scheme: 'https', host: 'fd7a:115c:a1e0::1', port: 7979 })
    expect(ok('fd7a:115c:a1e0::1')).toEqual({ scheme: null, host: 'fd7a:115c:a1e0::1', port: 7979 })
    expect(ok('my-box.tail1234.ts.net:7979').host).toBe('my-box.tail1234.ts.net')
  })

  it('allows plain http only for this computer', () => {
    expect(bad('http://192.168.1.20:7979')).toMatch(/only works on this computer/)
    expect(bad('http://box:7979')).toMatch(/only works on this computer/)
    expect(bad('http://[fd7a::1]:7979')).toMatch(/only works on this computer/)
    expect(ok('http://127.8.9.10:7979').host).toBe('127.8.9.10')
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('::1')).toBe(true)
    expect(isLoopbackHost('[::1]')).toBe(true)
    expect(isLoopbackHost('localhost')).toBe(true)
    expect(isLoopbackHost('128.0.0.1')).toBe(false)
    expect(isLoopbackHost('localhost.evil.example')).toBe(false)
    expect(isLoopbackHost('127.0.0.1.nip.io')).toBe(false)
  })

  it('refuses everything else', () => {
    bad('')
    bad('   ')
    bad(42)
    bad(null)
    expect(bad('ftp://box')).toMatch(/https:\/\//)
    expect(bad('file:///etc/passwd')).toMatch(/https:\/\//)
    expect(bad('javascript://alert(1)')).toMatch(/https:\/\//)
    expect(bad('https://box:7979/api/devices')).toMatch(/without a page/)
    expect(bad('https://box:7979/?x=1')).toMatch(/without a page/)
    expect(bad('https://box:7979#x')).toMatch(/without a page/)
    expect(bad('https://user:pass@box:7979')).toMatch(/user name/)
    expect(bad('https://box:0')).toMatch(/port/)
    expect(bad('https://box:65536')).toMatch(/port/)
    expect(bad('https://box:79x')).toMatch(/port/)
    expect(bad('https://bo x:7979')).toBeTruthy()
    expect(bad('https://box_name:7979')).toMatch(/characters/)
    expect(bad('https://-box:7979')).toMatch(/characters/)
    expect(bad('https://0.0.0.0:7979')).toMatch(/not an address/)
    expect(bad('https://[::]:7979')).toMatch(/not an address/)
    expect(bad('https://999.1.1.1')).toMatch(/IP address/)
    // a URL parser would read these as other IP addresses (octal, shorthand, hex)
    expect(bad('https://127.0.0.010')).toMatch(/IP address/)
    expect(bad('https://1.2.3')).toMatch(/IP address/)
    expect(bad('https://0x7f.1')).toMatch(/IP address/)
    expect(bad('http://2130706433:7979')).toMatch(/IP address/)
    expect(bad('[::1')).toMatch(/\]/)
    expect(bad('[zz::1]:7979')).toMatch(/IPv6/)
    expect(bad('a'.repeat(301))).toBeTruthy()
  })

  it('writes and reads back one origin form', () => {
    expect(originOf({ host: 'box', port: 7979 }, 'https')).toBe('https://box:7979')
    expect(originOf({ host: '::1', port: 7979 }, 'http')).toBe('http://[::1]:7979')
    expect(parseOrigin('https://box:7979')).toEqual({ scheme: 'https', host: 'box', port: 7979 })
    expect(parseOrigin('http://[::1]:7979')).toEqual({ scheme: 'http', host: '::1', port: 7979 })
    // only the exact form: no default port, no path, no plain http to the network
    expect(parseOrigin('https://box')).toBeNull()
    expect(parseOrigin('https://box:7979/')).toBeNull()
    expect(parseOrigin('https://BOX:7979')).toBeNull()
    expect(parseOrigin('http://box:7979')).toBeNull()
    expect(parseOrigin('box:7979')).toBeNull()
    expect(parseOrigin(undefined)).toBeNull()
  })
})

describe('certificate pinning', () => {
  it('reads fingerprints however they were pasted', () => {
    expect(normalizeFingerprint(FP_A)).toBe(FP_A)
    expect(normalizeFingerprint(FP_A.toLowerCase())).toBe(FP_A)
    expect(normalizeFingerprint(FP_A.replace(/:/g, ''))).toBe(FP_A)
    expect(normalizeFingerprint(FP_A.replace(/:/g, ' '))).toBe(FP_A)
    expect(normalizeFingerprint(FP_A.slice(3))).toBeNull()
    expect(normalizeFingerprint(`${FP_A}:00`)).toBeNull()
    expect(normalizeFingerprint('sha256/sdAnjHvczUKodDd+lAYGc3lXQrarFkKAPVeLuNy1Omw=')).toBeNull()
    expect(normalizeFingerprint(null)).toBeNull()
  })

  it('accepts only the pinned certificate for the host\'s own name', () => {
    expect(pinDecision({ expectedHost: 'box', requestHost: 'box', pinned: FP_A, presented: FP_A })).toBe('accept')
    expect(pinDecision({ expectedHost: 'box', requestHost: 'BOX', pinned: FP_A, presented: FP_A.toLowerCase() })).toBe('accept')
    expect(pinDecision({ expectedHost: '::1', requestHost: '[::1]', pinned: FP_A, presented: FP_A })).toBe('accept')
    // another certificate for the same name: never accepted, and said out loud
    expect(pinDecision({ expectedHost: 'box', requestHost: 'box', pinned: FP_A, presented: FP_B })).toBe('changed')
    expect(pinDecision({ expectedHost: 'box', requestHost: 'box', pinned: FP_A, presented: null })).toBe('changed')
    // no pin (an http host): no certificate is ever good for it
    expect(pinDecision({ expectedHost: '127.0.0.1', requestHost: '127.0.0.1', pinned: null, presented: FP_A })).toBe('changed')
    expect(pinDecision({ expectedHost: 'box', requestHost: 'box', pinned: 'garbage', presented: 'garbage' })).toBe('changed')
    // other sites the page loads pictures from: not this pin's business
    expect(pinDecision({ expectedHost: 'box', requestHost: 'steamcdn-a.akamaihd.net', pinned: FP_A, presented: FP_A })).toBe('other-host')
    expect(pinDecision({ expectedHost: 'box', requestHost: 'box.evil.example', pinned: FP_A, presented: FP_A })).toBe('other-host')
  })
})

describe('sessions and cookies', () => {
  it('gives each host and pinned certificate its own in-memory session', () => {
    const a = partitionFor('h_0123456789ab', FP_A)
    expect(a).toBe('kn-remote-h_0123456789ab-abcdef0123456789')
    expect(a.startsWith('persist:')).toBe(false)
    expect(partitionFor('h_0123456789ab', FP_A.toLowerCase())).toBe(a)
    expect(partitionFor('h_0123456789ab', FP_B)).not.toBe(a)
    expect(partitionFor('h_0123456789ac', FP_A)).not.toBe(a)
    expect(partitionFor('h_0123456789ab', null)).toBe('kn-remote-h_0123456789ab-http')
    expect(partitionFor('h_0123456789ab', null)).not.toBe('persist:workshop')
    expect(() => partitionFor('../x', FP_A)).toThrow()
    expect(() => partitionFor('persist:workshop', FP_A)).toThrow()
  })

  it('names the device cookie the way the host does', () => {
    expect(deviceCookieName('https')).toBe('__Host-kn_device')
    expect(deviceCookieName('http')).toBe('kn_device')
  })
})

describe('the host\'s window', () => {
  const home = 'https://box:7979'
  it('stays on the host\'s origin', () => {
    expect(remoteNavigation('https://box:7979/', home)).toBe('allow')
    expect(remoteNavigation('https://box:7979/index.html#/x', home)).toBe('allow')
    expect(remoteNavigation('https://BOX:7979/assets/a.js', home)).toBe('allow')
    // the pairing page: the host no longer knows this PC, the app takes over
    expect(remoteNavigation('https://box:7979/pair', home)).toBe('pair')
    // web links: the user's browser
    expect(remoteNavigation('https://thunderstore.io/c/valheim/', home)).toBe('external')
    expect(remoteNavigation('http://box:7979/', home)).toBe('external')
    expect(remoteNavigation('https://box:7980/', home)).toBe('external')
    // nothing else
    expect(remoteNavigation('file:///C:/Windows/win.ini', home)).toBe('block')
    expect(remoteNavigation('javascript:alert(1)', home)).toBe('block')
    expect(remoteNavigation('data:text/html,hi', home)).toBe('block')
    expect(remoteNavigation('kestrelsnest://join/abc', home)).toBe('block')
    expect(remoteNavigation('https://user:pw@box:7979/', home)).toBe('block')
    expect(remoteNavigation('not a url', home)).toBe('block')
  })
})

describe('what the window shows', () => {
  it('has a tone and a call to action for each state', () => {
    expect(statusTone('online')).toBe('success')
    expect(statusTone('offline')).toBe('neutral')
    expect(statusTone('cert-changed')).toBe('danger')
    expect(statusTone('removed')).toBe('warn')
    expect(needsPairing('removed')).toBe(true)
    expect(needsPairing('cert-changed')).toBe(true)
    expect(needsPairing('offline')).toBe(false)
    expect(cleanHostName('  <b>Closet box</b>\u0000 ')).toBe('bCloset box/b')
    expect(cleanHostName('', 'Host')).toBe('Host')
  })
})
