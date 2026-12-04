// The browser side of headless mode (docs/HEADLESS.md "Transport"). When this page comes from a
// headless Kestrel's Nest instead of the desktop app, there's no preload and no window.hub: this
// makes the same window.hub (shared/hubApi.ts) over HTTP, so not one screen of the app changes.
//   invoke -> POST /api/invoke, send -> POST /api/send (same-origin fetch; the device's
//   cookie is HttpOnly, this code never sees it), events <- GET /api/events (EventSource)
// It does nothing in the desktop app: there window.hub is already the preload's, and the page
// has no kn-remote tag. No Node modules in here (core/ui/windowBundle.test.ts).

import { makeHub, type HubIpcRenderer } from '../../../shared/hubApi'
import { fromWire, toWire } from '../../../shared/remote/wire'
import type { HostOS } from '../../../shared/platform'
import { tellViewOnly } from './viewOnly'

export interface RemoteMeta { os: HostOS; device: string; host: string; role: 'full' | 'view' }

export function readRemoteMeta(doc: Document): RemoteMeta | null {
  const el = doc.querySelector('meta[name="kn-remote"]')
  if (!el) return null
  try {
    const v = JSON.parse(el.getAttribute('content') || '') as Partial<RemoteMeta>
    if (v.os !== 'windows' && v.os !== 'linux') return null
    // anything but "view" is full: the host decides anyway, this is only what the page shows
    return { os: v.os, device: String(v.device || ''), host: String(v.host || ''), role: v.role === 'view' ? 'view' : 'full' }
  } catch { return null }
}

type Listener = (event: unknown, ...args: any[]) => void

export interface TransportDeps {
  fetch: typeof fetch
  EventSource: new (url: string) => EventSource
  // the page goes back to the pairing screen (the device was removed)
  repair: () => void
  // the role this page was made for; when the host says another one, reload
  role?: 'full' | 'view'
  reload?: () => void
  // the host refused something because this device can only look (the Shell shows a toast)
  viewOnly?: () => void
  setTimeout: (fn: () => void, ms: number) => unknown
}

export function remoteTransport(d: TransportDeps): HubIpcRenderer & { close(): void } {
  const listeners = new Map<string, Set<Listener>>()
  let clientId = ''
  let es: EventSource | null = null
  let closed = false

  const emit = (channel: string, args: unknown[]) => {
    const set = listeners.get(channel)
    if (!set) return
    const event = { sender: null, remote: true }
    for (const l of [...set]) { try { l(event, ...args) } catch (e) { console.error(`[remote] listener for ${channel} failed`, e) } }
  }

  const checkSession = async () => {
    try {
      const r = await d.fetch('/api/session', { credentials: 'same-origin' })
      if (r.status === 401) { d.repair(); return }
    } catch { /* the host is away: keep trying */ }
    if (!closed) d.setTimeout(connect, 3000)
  }

  function connect() {
    if (closed) return
    es = new d.EventSource('/api/events')
    es.addEventListener('hello', (e: MessageEvent) => {
      let h: { clientId?: unknown; role?: unknown }
      try { h = JSON.parse(e.data) } catch { return }
      clientId = String(h.clientId || '')
      // the device's role changed while this page was open (the host closed the stream for it)
      if (d.role && (h.role === 'full' || h.role === 'view') && h.role !== d.role) d.reload?.()
    })
    es.onmessage = (e: MessageEvent) => {
      let m: { channel?: unknown; args?: unknown }
      try { m = JSON.parse(e.data) } catch { return }
      if (typeof m.channel !== 'string' || !Array.isArray(m.args)) return
      emit(m.channel, fromWire(m.args) as unknown[])
    }
    es.onerror = () => {
      // EventSource retries by itself while it can; once it gives up, find out why
      if (es && es.readyState === 2) { es = null; void checkSession() }
    }
  }
  connect()

  const post = async (path: string, channel: string, args: unknown[]) => {
    const r = await d.fetch(path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-KN': '1', ...(clientId ? { 'X-KN-Client': clientId } : {}) },
      body: JSON.stringify({ channel, args: toWire(args) }),
    })
    if (r.status === 401) { d.repair(); throw new Error('This browser was removed from the host. Pair it again.') }
    let j: { ok?: boolean; result?: unknown; error?: string; code?: string }
    try { j = await r.json() } catch { j = { ok: false, error: `The host answered ${r.status}.` } }
    // only looking: a plain sentence the screens can show as it is, and a toast
    if (j.code === 'view-only') {
      if (path === '/api/invoke') d.viewOnly?.()
      throw new Error(j.error || 'This device can only look.')
    }
    // the same message shape as Electron's rejected invoke
    if (!r.ok || !j.ok) throw new Error(`Error invoking remote method '${channel}': Error: ${j.error || `the host answered ${r.status}`}`)
    return fromWire(j.result)
  }

  return {
    invoke: (channel, ...args) => post('/api/invoke', channel, args),
    send: (channel, ...args) => { post('/api/send', channel, args).catch(e => console.warn(`[remote] ${channel}:`, e instanceof Error ? e.message : e)) },
    on: (channel, listener) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set())
      listeners.get(channel)!.add(listener)
    },
    removeListener: (channel, listener) => { listeners.get(channel)?.delete(listener as Listener) },
    removeAllListeners: (channel) => { listeners.delete(channel) },
    close: () => { closed = true; es?.close() },
  }
}

// At the very start of the window's bundle (core/ui/main.tsx imports this first)
export function installRemoteHub(): boolean {
  if (typeof window === 'undefined' || (window as { hub?: unknown }).hub) return false
  const meta = readRemoteMeta(document)
  if (!meta) return false
  const transport = remoteTransport({
    fetch: window.fetch.bind(window),
    EventSource: window.EventSource,
    repair: () => window.location.replace('/pair'),
    role: meta.role,
    reload: () => window.location.reload(),
    viewOnly: tellViewOnly,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  })
  ;(window as { hub?: unknown }).hub = makeHub(transport, meta.os, { device: meta.device, host: meta.host, role: meta.role })
  document.documentElement.dataset.remote = meta.role === 'view' ? 'view' : 'true'
  return true
}

installRemoteHub()
