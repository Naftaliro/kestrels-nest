import { describe, it, expect, vi } from 'vitest'
import { RouterPorts, portsToOpen, type RouterPortsDeps } from './routerPorts'

function fake(over: Partial<RouterPortsDeps> = {}) {
  const calls: string[] = []
  let on = true
  const deps: RouterPortsDeps = {
    enabled: () => on,
    portsOf: async () => [
      { port: 2456, protocol: 'udp', public: true }, { port: 2457, protocol: 'udp', public: true },
      { port: 7777, protocol: 'tcp', public: true }, { port: 8212, protocol: 'tcp', localOnly: true }, { port: 9999, protocol: 'udp' },
    ],
    open: async (port, protocol) => { calls.push(`open ${port}/${protocol}`); return { externalIp: '203.0.113.7' } },
    close: async (port, protocol) => { calls.push(`close ${port}/${protocol}`) },
    nameOf: () => 'Valheim',
    ...over,
  }
  return { deps, calls, setOn: (v: boolean) => { on = v } }
}

describe('router ports', () => {
  it('lists each public port once, never a local-only one', () => {
    expect(portsToOpen([
      { port: 2457, protocol: 'udp', public: true }, { port: 2456, protocol: 'udp', public: true }, { port: 2456, protocol: 'udp', public: true },
      { port: 0, protocol: 'udp', public: true }, { port: 70000, protocol: 'udp', public: true }, { port: 2456, protocol: 'tcp', public: true },
      { port: 8212, protocol: 'tcp', public: true, localOnly: true }, { port: 27016, protocol: 'udp' },
    ])).toEqual([
      { port: 2456, protocol: 'TCP' }, { port: 2456, protocol: 'UDP' }, { port: 2457, protocol: 'UDP' },
    ])
  })

  it('opens while a server runs, and keeps a port another running server uses', async () => {
    const f = fake()
    const r = new RouterPorts(f.deps)
    await r.serverStarted('valheim', 'a')
    expect(f.calls).toEqual(['open 2456/UDP', 'open 2457/UDP', 'open 7777/TCP'])
    expect(r.state('valheim')).toMatchObject({ state: 'open', externalIp: '203.0.113.7' })
    // the same server reported twice (started, then ready) opens once
    await r.serverStarted('valheim', 'a')
    expect(f.calls).toHaveLength(3)
    await r.serverStarted('valheim', 'b')
    await r.serverStopped('valheim', 'a')
    expect(f.calls.filter(c => c.startsWith('close'))).toEqual([])
    await r.serverStopped('valheim', 'b')
    expect(f.calls.filter(c => c.startsWith('close'))).toEqual(['close 2456/UDP', 'close 2457/UDP', 'close 7777/TCP'])
    expect(r.state('valheim').state).toBe('idle')
    // a stop for a server it never saw changes nothing
    const n = f.calls.length
    await r.serverStopped('valheim', 'x')
    expect(f.calls).toHaveLength(n)
  })

  it('shows a failure on the game even when another server worked', async () => {
    const f = fake({ portsOf: async (_g, id) => [{ port: id === 'a' ? 2456 : 2458, protocol: 'udp', public: true }] })
    f.deps.open = async port => { if (port === 2458) throw Object.assign(new Error('refused'), { reason: 'refused' }); return { externalIp: null } }
    const r = new RouterPorts(f.deps)
    await r.serverStarted('valheim', 'a')
    await r.serverStarted('valheim', 'b')
    expect(r.state('valheim')).toMatchObject({ state: 'failed', reason: 'refused' })
    await r.serverStopped('valheim', 'b')
    expect(r.state('valheim')).toMatchObject({ state: 'open', ports: [{ port: 2456, protocol: 'UDP' }] })
  })

  it('does nothing while the setting is off, and acts when it is turned on or off', async () => {
    const f = fake()
    f.setOn(false)
    const r = new RouterPorts(f.deps)
    await r.serverStarted('valheim', 'a')
    expect(f.calls).toEqual([])
    expect(r.state('valheim').state).toBe('off')
    f.setOn(true)
    await r.settingChanged()
    expect(f.calls).toHaveLength(3)
    f.setOn(false)
    await r.settingChanged()
    expect(f.calls.slice(3)).toEqual(['close 2456/UDP', 'close 2457/UDP', 'close 7777/TCP'])
  })

  it('undoes a half-open set and says why the router refused', async () => {
    const f = fake({
      open: async (port, protocol) => {
        if (port === 7777) throw Object.assign(new Error('Your router is behind another network'), { reason: 'cgnat' })
        return { externalIp: null }
      },
    })
    const close = vi.fn(async () => undefined)
    f.deps.close = close
    const r = new RouterPorts(f.deps)
    await r.serverStarted('valheim', 'a')
    expect(close).toHaveBeenCalledTimes(2)
    expect(r.state('valheim')).toMatchObject({ state: 'failed', reason: 'cgnat', error: 'Your router is behind another network' })
  })

})
