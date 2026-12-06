import { describe, it, expect } from 'vitest'
import { decodeShareCode, encodeShareCode } from '../../../../shared/share/shareCode'
import { joinLink } from '../../../../shared/links'
import { BRAND } from '../../../../shared/brand'
import {
  coopBundle, describeInvite, fromB64Url, inviteCode, inviteFromBundle, inviteFromCode, isCoopBundle, parseAddress, toB64Url, validHost,
  type CoopInvite,
} from './invite'
import { activityWords, cleanCatalog, cleanChat, cleanName, cleanSeq, GUEST_COLORS, HOST_COLOR, isHarmful, mayUse, RateLimit, uniqueName, type PowerInfo } from './rules'
import { listenPlan, localAddresses, type Ifaces } from './reach'

const key = () => { const k = new Uint8Array(32); globalThis.crypto.getRandomValues(k); return k }
const invite = (over: Partial<CoopInvite> = {}): CoopInvite => ({
  key: key(), host: 'Ana', world: 'Testland',
  addrs: [{ host: '192.168.1.20', port: 27780, kind: 'lan' }, { host: '100.88.1.2', port: 27780, kind: 'tailscale' }, { host: 'abc.gl.joinmc.link', port: 41234, kind: 'internet' }],
  ...over,
})

describe('co-op invites are share codes', () => {
  it('round-trip through a Kestrel\'s Nest code: secret, name, world, every address with its port', async () => {
    const inv = invite()
    const code = await inviteCode(inv)
    expect(code.startsWith(`${BRAND.shareCodePrefix}.`)).toBe(true)
    const r = await inviteFromCode(`  ${code}\n`)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect([...r.invite.key]).toEqual([...inv.key])
    expect(r.invite.host).toBe('Ana')
    expect(r.invite.world).toBe('Testland')
    expect(r.invite.addrs).toEqual(inv.addrs)
    expect(r.code).toBe(code)
  })

  it('a join link or the website link works as well as the bare code', async () => {
    const inv = invite()
    const code = await inviteCode(inv)
    for (const text of [joinLink(code), `${joinLink(code)}/`, `  ${joinLink(code)}  `]) {
      const r = await inviteFromCode(text)
      expect(r.ok, text).toBe(true)
    }
  })

  it('is an ordinary bundle: game worldbox, no mods, the invite in extra', async () => {
    const b = coopBundle(invite())
    expect(b.game).toBe('worldbox')
    expect(b.mods).toEqual([])
    expect(isCoopBundle(b)).toBe(true)
    const d = await decodeShareCode(await encodeShareCode(b))
    expect(d.ok && isCoopBundle(d.bundle)).toBe(true)
    expect(describeInvite(invite())[0]).toContain("Ana's WorldBox world")
  })

  it('refuses codes that are damaged, for mods, or carry broken fields', async () => {
    expect((await inviteFromCode('hello')).ok).toBe(false)
    expect((await inviteFromCode('')).ok).toBe(false)
    const mods = await encodeShareCode({ v: 1, game: 'worldbox', mods: [] })
    const r = await inviteFromCode(mods)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/not a co-op invite/)
    const base = coopBundle(invite())
    const withExtra = (x: Record<string, unknown>) => ({ ...base, extra: { ...(base.extra as object), ...x } })
    expect(inviteFromBundle(withExtra({ v: 2 })).ok).toBe(false)
    expect(inviteFromBundle(withExtra({ key: toB64Url(new Uint8Array(16)) })).ok).toBe(false)
    expect(inviteFromBundle(withExtra({ key: 'not base64!' })).ok).toBe(false)
    expect(inviteFromBundle(withExtra({ addrs: [] })).ok).toBe(false)
    expect(inviteFromBundle(withExtra({ addrs: Array(9).fill(['1.2.3.4', 1, 'lan']) })).ok).toBe(false)
    expect(inviteFromBundle(withExtra({ addrs: [['evil host', 27780, 'lan']] })).ok).toBe(false)
    expect(inviteFromBundle(withExtra({ addrs: [['1.2.3.4', 70000, 'lan']] })).ok).toBe(false)
    expect(inviteFromBundle(withExtra({ addrs: [['1.2.3.4', 0, 'lan']] })).ok).toBe(false)
    expect(inviteFromBundle({ ...base, game: 'valheim' }).ok).toBe(false)
    // a name with control and direction characters is cleaned, not refused
    const odd = inviteFromBundle(withExtra({ host: '\u202eAna\u0007<b>' }))
    expect(odd.ok && odd.invite.host).toBe('Anab')
  })

  it('base64url round-trips', () => {
    const k = key()
    expect([...fromB64Url(toB64Url(k))!]).toEqual([...k])
    expect(fromB64Url('a')).toBeNull()
    expect(fromB64Url('a+b/')).toBeNull()
  })
})

describe('addresses', () => {
  it('knows IPv4, IPv6 and host names, nothing else', () => {
    for (const h of ['192.168.1.2', '8.8.8.8', 'fe80::1', '2001:db8::2', 'abc.gl.joinmc.link', 'my-pc']) expect(validHost(h), h).toBe(true)
    for (const h of ['', '1.2.3', '256.1.1.1', 'a b', 'x'.repeat(300), 'host/path', '::1::2', '-bad.example', 'http://x']) expect(validHost(h), h).toBe(false)
  })

  it('reads what people type for "my own address"', () => {
    expect(parseAddress('Abc.GL.joinmc.link:41234', 27780)).toEqual({ host: 'abc.gl.joinmc.link', port: 41234 })
    expect(parseAddress('203.0.113.7', 27780)).toEqual({ host: '203.0.113.7', port: 27780 })
    expect(parseAddress('tcp://203.0.113.7:5000/', 27780)).toEqual({ host: '203.0.113.7', port: 5000 })
    expect(parseAddress('[2001:db8::2]:6000', 27780)).toEqual({ host: '2001:db8::2', port: 6000 })
    expect('error' in parseAddress('', 1)).toBe(true)
    expect('error' in parseAddress('host:abc', 1)).toBe(true)
    expect('error' in parseAddress('host:99999', 1)).toBe(true)
    expect('error' in parseAddress('not an address', 1)).toBe(true)
  })
})

describe('where the listener listens', () => {
  const ifaces: Ifaces = {
    Ethernet: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
    Tailscale: [{ address: '100.88.1.2', family: 'IPv4', internal: false }],
    'vEthernet (WSL)': [{ address: '172.20.0.1', family: 'IPv4', internal: false }],
    'ZeroTier One': [{ address: '10.147.17.5', family: 'IPv4', internal: false }],
    Wifi: [{ address: '169.254.3.3', family: 'IPv4', internal: false }],
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    Public: [{ address: '203.0.113.9', family: 'IPv4', internal: false }],
  }

  it('home network: this PC\'s private and Tailscale addresses plus 127.0.0.1, never every adapter', () => {
    const p = listenPlan('lan', ifaces)
    expect(p.bind).toEqual(['192.168.1.20', '100.88.1.2', '127.0.0.1'])
    expect(p.bind).not.toContain('0.0.0.0')
    expect(p.addrs).toEqual([{ host: '192.168.1.20', kind: 'lan' }, { host: '100.88.1.2', kind: 'tailscale' }])
    expect(p.noNetwork).toBe(false)
  })

  it('only this PC: 127.0.0.1 alone', () => {
    expect(listenPlan('pc', ifaces)).toEqual({ bind: ['127.0.0.1'], addrs: [{ host: '127.0.0.1', kind: 'pc' }], noNetwork: false })
  })

  it('every adapter only when picked, and then VPN adapters go into the invite too', () => {
    const p = listenPlan('all', ifaces)
    expect(p.bind).toEqual(['0.0.0.0'])
    expect(p.addrs.map(a => a.host)).toEqual(['192.168.1.20', '100.88.1.2', '172.20.0.1', '10.147.17.5', '203.0.113.9'])
  })

  it('no network: only this PC, and says so', () => {
    const p = listenPlan('lan', { lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] })
    expect(p).toEqual({ bind: ['127.0.0.1'], addrs: [{ host: '127.0.0.1', kind: 'pc' }], noNetwork: true })
  })

  it('skips virtual adapters and link-local addresses', () => {
    expect(localAddresses(ifaces)).toEqual({ tailscale: ['100.88.1.2'], lan: ['192.168.1.20'], other: ['172.20.0.1', '10.147.17.5', '203.0.113.9'] })
  })
})

describe('what a guest may do', () => {
  const sheep: PowerInfo = { id: 'sheep', name: 'Sheep', icon: '', hold: true, interval: 0.1, sizes: false, harm: false, kind: 'PowerSpawnActor' }
  const bomb: PowerInfo = { ...sheep, id: 'atomic_bomb', name: 'Atomic bomb', harm: true }

  it('watchers nothing, builders nothing harmful, everything means everything', () => {
    expect(mayUse('watch', sheep)).toBe(false)
    expect(mayUse('build', sheep)).toBe(true)
    expect(mayUse('build', bomb)).toBe(false)
    expect(mayUse('all', bomb)).toBe(true)
    expect(mayUse('all', undefined)).toBe(false)
  })

  it('rate limit allows a burst then the steady rate', () => {
    const t = 1_000_000
    const r = new RateLimit(10, 3, t)
    expect([r.take(t), r.take(t), r.take(t), r.take(t)]).toEqual([true, true, true, false])
    expect(r.take(t + 150)).toBe(true)
    expect(r.idle(t + 150)).toBe(false)
    expect(r.idle(t + 10_000)).toBe(true)
  })

  it('names, chat and sequence numbers are cleaned', () => {
    expect(cleanName('  <b>Ana</b>\u0007 ')).toBe('bAna/b')
    expect(cleanName('\u202egnp.exe')).toBe('gnp.exe')
    expect(cleanName('')).toBe('Guest')
    expect([...cleanName('x'.repeat(50))].length).toBe(24)
    expect(cleanChat('hi\nthere\u0000')).toBe('hi there')
    expect(cleanChat('y'.repeat(1000)).length).toBe(300)
    expect(cleanChat(42)).toBe('')
    expect(cleanSeq(7)).toBe(7)
    for (const bad of [-1, 1.5, 2 ** 40, '7', { a: 1 }, null]) expect(cleanSeq(bad)).toBe(0)
  })

  it('activity lines read the same on the host and guest screens', () => {
    expect(activityWords({ text: 'Rain' })).toBe('used Rain')
    expect(activityWords({ text: 'paused the world', pause: true })).toBe('paused the world')
    expect(activityWords({ text: 'anything a host sent', pause: false })).toBe('resumed the world')
  })

  it('a host\'s power list is cut down to what the screens use', () => {
    const c = cleanCatalog({
      brushes: [1, 2, 999, 'x'],
      tabs: [{ id: 't', name: 'Creatures', powers: [
        { id: 'sheep', name: 'Sheep', icon: 'iVBORw0KGgo=', harm: false },
        { id: 'bad id!', name: 'x' },
        { id: 'img', name: 'Img', icon: '"><script>', harm: false },
        { id: 'noharm', name: 'Unknown' },
      ] }],
    })!
    expect(c.brushes).toEqual([1, 2])
    expect(c.tabs[0].powers.map(p => p.id)).toEqual(['sheep', 'img', 'noharm'])
    expect(c.tabs[0].powers[1].icon).toBe('')
    // a power that doesn't say counts as harmful
    expect(c.tabs[0].powers[2].harm).toBe(true)
    expect(cleanCatalog('nope')).toBeNull()
  })

  it('explosives the mod calls harmless count as harmful (game check 10)', () => {
    const c = cleanCatalog({ tabs: [{ id: 'destruction', name: 'Destruction', powers: ['tnt', 'tnt_timed', 'grenade', 'landmine', 'crabzilla', 'demolish', 'water_bomb', 'sheep'].map(id => ({ id, name: id, harm: id === 'water_bomb' })) }] })!
    const harm = Object.fromEntries(c.tabs[0].powers.map(p => [p.id, p.harm]))
    expect(harm).toEqual({ tnt: true, tnt_timed: true, grenade: true, landmine: true, crabzilla: true, demolish: true, water_bomb: true, sheep: false })
    expect(mayUse('build', c.tabs[0].powers[0])).toBe(false)
    expect(isHarmful('tile_mountains', false)).toBe(false)
  })
})

describe("nobody's chat passes for the host's", () => {
  it('no guest gets the host colour', () => {
    expect(GUEST_COLORS).not.toContain(HOST_COLOR)
    expect(new Set(GUEST_COLORS).size).toBe(GUEST_COLORS.length)
  })

  it('a name the host or another guest has gets a number', () => {
    expect(uniqueName('Sam', ['Alex'])).toBe('Sam')
    expect(uniqueName('Alex', ['Alex'])).toBe('Alex (2)')
    expect(uniqueName('alex', ['Alex '])).toBe('alex (2)')
    expect(uniqueName('ALEX', ['Alex', 'alex (2)'])).toBe('ALEX (3)')
  })

  it('a numbered name stays within the name limit', () => {
    const long = 'x'.repeat(24)
    const n = uniqueName(long, [long], 24)
    expect([...n].length).toBeLessThanOrEqual(24)
    expect(n.endsWith(' (2)')).toBe(true)
  })
})
