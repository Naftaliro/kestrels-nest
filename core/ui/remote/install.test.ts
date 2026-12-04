// The browser shim: the same window.hub as the preload makes, over fetch and EventSource.

import { describe, it, expect } from 'vitest'
import { remoteTransport, readRemoteMeta } from './install'
import { makeHub, type HubIpcRenderer } from '../../../shared/hubApi'
import { toWire } from '../../../shared/remote/wire'

class FakeES {
  static last: FakeES | null = null
  readyState = 1
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: (() => void) | null = null
  hello: ((e: MessageEvent) => void) | null = null
  constructor(public url: string) { FakeES.last = this }
  addEventListener(name: string, fn: (e: MessageEvent) => void) { if (name === 'hello') this.hello = fn }
  close() { this.readyState = 2 }
  push(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent) }
}

function setup(answer: (path: string, body: { channel: string; args: unknown[] }) => { status: number; body: unknown }, role?: 'full' | 'view') {
  const sent: Array<{ path: string; headers: Record<string, string>; body: { channel: string; args: unknown[] } }> = []
  let repaired = 0
  let reloaded = 0
  let told = 0
  const fakeFetch = (async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : { channel: '', args: [] }
    sent.push({ path, headers: (init?.headers || {}) as Record<string, string>, body })
    const a = answer(path, body)
    return { status: a.status, ok: a.status >= 200 && a.status < 300, json: async () => a.body } as Response
  }) as typeof fetch
  const t = remoteTransport({ fetch: fakeFetch, EventSource: FakeES as unknown as new (u: string) => EventSource, repair: () => { repaired++ }, setTimeout: () => 0,
    ...(role ? { role, reload: () => { reloaded++ }, viewOnly: () => { told++ } } : {}) })
  return { t, sent, repaired: () => repaired, reloaded: () => reloaded, told: () => told }
}

describe('remote transport', () => {
  it('invokes over POST with the custom header and decodes results', async () => {
    const { t, sent } = setup((_p, b) => ({ status: 200, body: { ok: true, result: toWire({ at: new Date(0), channel: b.channel }) } }))
    FakeES.last!.hello?.({ data: JSON.stringify({ clientId: 'c1' }) } as MessageEvent)
    const r = await t.invoke('hub:games:cached', 1, undefined) as { at: Date; channel: string }
    expect(r.at).toBeInstanceOf(Date)
    expect(sent[0].path).toBe('/api/invoke')
    expect(sent[0].headers).toMatchObject({ 'Content-Type': 'application/json', 'X-KN': '1', 'X-KN-Client': 'c1' })
    expect(sent[0].body.channel).toBe('hub:games:cached')
    expect(sent[0].body.args).toEqual([1, { $kn: 'undef' }])
  })

  it('rejects like Electron when the host refuses or the handler throws', async () => {
    const { t } = setup((_p, b) => (b.channel === 'dialog:openFolder' ? { status: 403, body: { ok: false, error: 'That only works in the app on the host' } } : { status: 200, body: { ok: false, error: 'boom' } }))
    await expect(t.invoke('dialog:openFolder')).rejects.toThrow("Error invoking remote method 'dialog:openFolder': Error: That only works in the app on the host")
    await expect(t.invoke('x:y')).rejects.toThrow('boom')
  })

  it('says "this device can only look" plainly, once per refused call', async () => {
    const s = setup(() => ({ status: 403, body: { ok: false, code: 'view-only', error: 'This device can only look. Changes need a device with full access.' } }), 'view')
    await expect(s.t.invoke('hub:servers:start', 'valheim', 'a')).rejects.toThrow(/^This device can only look/)
    expect(s.told()).toBe(1)
    // a send (diagnostics in the background) is refused quietly
    s.t.send('diagnostics:reportError', 'x', 'y')
    await new Promise(r => setTimeout(r, 10))
    expect(s.told()).toBe(1)
  })

  it('reloads when the host says the device has another role now', () => {
    const s = setup(() => ({ status: 200, body: { ok: true } }), 'view')
    FakeES.last!.hello?.({ data: JSON.stringify({ clientId: 'c1', role: 'view' }) } as MessageEvent)
    expect(s.reloaded()).toBe(0)
    FakeES.last!.hello?.({ data: JSON.stringify({ clientId: 'c2', role: 'full' }) } as MessageEvent)
    expect(s.reloaded()).toBe(1)
  })

  it('goes back to pairing when the device was removed', async () => {
    const s = setup(() => ({ status: 401, body: { ok: false } }))
    await expect(s.t.invoke('hub:games:cached')).rejects.toThrow(/removed/)
    expect(s.repaired()).toBe(1)
  })

  it('delivers events to the listeners of their channel', () => {
    const { t } = setup(() => ({ status: 200, body: { ok: true } }))
    const got: unknown[] = []
    const l = (_e: unknown, ...a: unknown[]) => got.push(a)
    t.on('game:valheim:server:line', l)
    FakeES.last!.push({ channel: 'game:valheim:server:line', args: ['a', 'line'] })
    FakeES.last!.push({ channel: 'other', args: [1] })
    t.removeListener('game:valheim:server:line', l)
    FakeES.last!.push({ channel: 'game:valheim:server:line', args: ['b'] })
    expect(got).toEqual([['a', 'line']])
  })

  it('builds the same window.hub as the preload', async () => {
    const { t, sent } = setup(() => ({ status: 200, body: { ok: true, result: null } }))
    const hub = makeHub(t, 'linux', { device: 'Phone', host: 'box:7979', role: 'full' })
    const desktop = makeHub({ invoke: async () => null, send: () => undefined, on: () => undefined, removeListener: () => undefined, removeAllListeners: () => undefined } as HubIpcRenderer, 'linux')
    const shape = (o: unknown): unknown => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'function' ? 'fn' : shape(v)])) : typeof o)
    expect(shape({ ...hub, platform: null })).toEqual(shape({ ...desktop, platform: null }))
    expect(hub.platform).toEqual({ os: 'linux', remote: { device: 'Phone', host: 'box:7979', role: 'full' } })
    expect(desktop.platform.remote).toBeNull()
    await hub.servers.start('valheim', 's1')
    await (hub.games as Record<string, { invoke: (c: string, ...a: unknown[]) => Promise<unknown> }>).valheim.invoke('servers:list')
    expect(sent.map(s => s.body.channel)).toEqual(['hub:servers:start', 'game:valheim:servers:list'])
  })

  it('reads the page\'s kn-remote tag', () => {
    const doc = (content: string | null) => ({ querySelector: () => (content === null ? null : { getAttribute: () => content }) }) as unknown as Document
    expect(readRemoteMeta(doc(null))).toBeNull()
    expect(readRemoteMeta(doc('{"os":"linux","device":"P","host":"h:1"}'))).toEqual({ os: 'linux', device: 'P', host: 'h:1', role: 'full' })
    expect(readRemoteMeta(doc('{"os":"linux","device":"P","host":"h:1","role":"view"}'))?.role).toBe('view')
    expect(readRemoteMeta(doc('{"os":"linux","device":"P","host":"h:1","role":"root"}'))?.role).toBe('full')
    expect(readRemoteMeta(doc('{"os":"mac"}'))).toBeNull()
    expect(readRemoteMeta(doc('nope'))).toBeNull()
  })
})
