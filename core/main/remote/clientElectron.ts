// The desktop app as a client of headless hosts, the Electron side (docs/HEADLESS.md
// section 6). Each host gets:
//   - a session of its own, in memory only (partitionFor), whose certificate check accepts
//     exactly the certificate pinned at pairing for that host's name: no warning page, no
//     "continue anyway", and not even a CA-signed certificate in its place. Plain http only
//     ever for this computer (the address checks in shared/remote/client.ts)
//   - its device key put into that session as the host's cookie, and nowhere else: the
//     window's page can't read it (HttpOnly) and the app's own window never gets it
//   - a window with no preload, sandboxed: the host's page brings its own window.hub (the
//     browser shim, core/ui/remote/install.ts), and nothing of this app's IPC is there. It
//     stays on the host's origin; web links open in the user's browser
// The app's window manages the list through the remote:hosts:* channels (denied for browsers
// on a headless host: channels.ts).

import { app, BrowserWindow, ipcMain, net, safeStorage, session, shell, type IpcMainInvokeEvent, type Session } from 'electron'
import { X509Certificate } from 'crypto'
import { connect as tlsConnect } from 'tls'
import { isIP } from 'net'
import { hostname } from 'os'
import { join } from 'path'
import { BRAND } from '../../../shared/brand'
import { deviceCookieName, HOST_ID, parseOrigin, pinDecision, remoteNavigation, type PairInput, type RemoteHostView, type RemoteStatus } from '../../../shared/remote/client'
import { electronCipher } from '../security/secrets'
import { RemoteHostStore } from './hostStore'
import { openProblem, RemoteClient, type ClientTransport, type HostRef, type HttpOutcome, type PeekResult } from './client'

const MAX_ANSWER = 256 * 1024

// ── sessions ────────────────────────────────────────────────────────────────

interface Pinned { ses: Session; mismatch: { fingerprint: string; at: number } | null }
const sessions = new Map<string, Pinned>()

function fingerprintOf(pem: string): string | null {
  try { return new X509Certificate(pem).fingerprint256 } catch { return null }
}

// What a host's session may ask the PC for: copying text (the page's "Copy" buttons), and
// nothing else (no camera, location, notifications, USB, downloads)
function lockDown(ses: Session) {
  const ok = (permission: string) => permission === 'clipboard-sanitized-write'
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(ok(permission)))
  ses.setPermissionCheckHandler((_wc, permission) => ok(permission))
  ses.setDevicePermissionHandler(() => false)
  ses.on('will-download', e => e.preventDefault())
}

function pinnedSession(ref: HostRef): Pinned {
  const have = sessions.get(ref.partition)
  if (have) return have
  const o = parseOrigin(ref.origin)
  if (!o) throw new Error('bad host address')
  // no "persist:": in memory only
  const ses = session.fromPartition(ref.partition)
  const entry: Pinned = { ses, mismatch: null }
  ses.setCertificateVerifyProc((req, callback) => {
    const v = pinDecision({ expectedHost: o.host, requestHost: req.hostname, pinned: ref.fingerprint, presented: fingerprintOf(req.certificate.data) })
    if (v === 'accept') { entry.mismatch = null; callback(0); return }
    if (v === 'changed') {
      // the host's name with another certificate: refused, and remembered so the app can say so
      entry.mismatch = { fingerprint: fingerprintOf(req.certificate.data) || '', at: Date.now() }
      callback(-2)
      return
    }
    // another site the host's page uses (Steam's and Thunderstore's pictures): the normal checks
    callback(-3)
  })
  lockDown(ses)
  sessions.set(ref.partition, entry)
  return entry
}

async function putKey(ref: HostRef, ses: Session, token: string) {
  const o = parseOrigin(ref.origin)!
  await ses.cookies.set({ url: `${ref.origin}/`, name: deviceCookieName(o.scheme), value: token, path: '/', secure: o.scheme === 'https', httpOnly: true, sameSite: 'strict' })
}

// Chromium's words for "nothing there" (as opposed to a refused certificate)
const UNREACHABLE = /ERR_(CONNECTION_(REFUSED|RESET|CLOSED|TIMED_OUT|FAILED|ABORTED)|NAME_NOT_RESOLVED|ADDRESS_(UNREACHABLE|INVALID)|INTERNET_DISCONNECTED|NETWORK_(CHANGED|ACCESS_DENIED)|TIMED_OUT|EMPTY_RESPONSE|UNSAFE_PORT)/

const transport: ClientTransport = {
  request(ref, r) {
    return new Promise<HttpOutcome>(resolve => {
      let entry: Pinned
      try { entry = pinnedSession(ref) } catch (e) { resolve({ kind: 'offline', detail: e instanceof Error ? e.message : String(e) }); return }
      const o = parseOrigin(ref.origin)!
      const started = Date.now()
      let done = false
      const finish = (x: HttpOutcome) => { if (!done) { done = true; clearTimeout(timer); resolve(x) } }
      const timer = setTimeout(() => { try { req?.abort() } catch { /* gone */ } finish({ kind: 'offline', detail: 'no answer in time' }) }, r.timeoutMs)
      let req: Electron.ClientRequest | null = null
      void (async () => {
        if (r.token) await putKey(ref, entry.ses, r.token)
        req = net.request({ method: r.method, url: `${ref.origin}${r.path}`, session: entry.ses, useSessionCookies: true, redirect: 'error', cache: 'no-store' })
        req.setHeader('Accept', 'application/json')
        if (r.method === 'POST') {
          // what the host asks of every change (server.ts): its own Origin, JSON, X-KN
          req.setHeader('Origin', ref.origin)
          req.setHeader('Content-Type', 'application/json')
          req.setHeader('X-KN', '1')
        }
        req.on('response', res => {
          const chunks: Buffer[] = []
          let size = 0
          res.on('data', c => { size += c.length; if (size <= MAX_ANSWER) chunks.push(c) })
          res.on('end', () => {
            void (async () => {
              let body: Record<string, unknown> | null = null
              try { const j = JSON.parse(Buffer.concat(chunks).toString('utf-8')); if (j && typeof j === 'object' && !Array.isArray(j)) body = j } catch { /* not JSON */ }
              let token: string | undefined
              if (r.path === '/api/pair' && res.statusCode === 200) {
                const c = await entry.ses.cookies.get({ url: `${ref.origin}/`, name: deviceCookieName(o.scheme) }).catch(() => [])
                token = c[0]?.value || undefined
              }
              finish({ kind: 'response', status: res.statusCode, body, ...(token ? { token } : {}) })
            })()
          })
          res.on('error', () => finish({ kind: 'offline', detail: 'the answer broke off' }))
        })
        req.on('error', err => {
          const m = entry.mismatch
          const detail = err instanceof Error ? err.message : String(err)
          if (m && (m.at >= started || !UNREACHABLE.test(detail))) finish({ kind: 'cert-changed', seen: m.fingerprint || null })
          else finish({ kind: 'offline', detail })
        })
        if (r.method === 'POST') req.write(JSON.stringify(r.body ?? {}))
        req.end()
      })().catch(e => finish({ kind: 'offline', detail: e instanceof Error ? e.message : String(e) }))
    })
  },

  peekCertificate(a, timeoutMs) {
    return new Promise<PeekResult>(resolve => {
      let done = false
      const finish = (x: PeekResult) => { if (!done) { done = true; clearTimeout(timer); sock.destroy(); resolve(x) } }
      // only a TLS hello goes out; the connection closes as soon as the certificate is in
      const sock = tlsConnect({ host: a.host, port: a.port, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'], ...(isIP(a.host) ? {} : { servername: a.host }) })
      const timer = setTimeout(() => finish({ ok: false, kind: 'timeout', detail: 'no answer in time' }), timeoutMs)
      sock.once('secureConnect', () => {
        const fp = sock.getPeerCertificate()?.fingerprint256
        finish(fp ? { ok: true, fingerprint: fp } : { ok: false, kind: 'not-tls', detail: 'no certificate' })
      })
      sock.once('error', (e: NodeJS.ErrnoException) => {
        const code = e.code || ''
        finish(code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? { ok: false, kind: 'not-found', detail: code }
          : code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' ? { ok: false, kind: 'offline', detail: code }
          : code === 'ETIMEDOUT' ? { ok: false, kind: 'timeout', detail: code }
          // a plain-http server answering a TLS hello, or no TLS at all
          : { ok: false, kind: 'not-tls', detail: code || e.message })
      })
    })
  },

  async forget(partition) {
    const p = sessions.get(partition)
    sessions.delete(partition)
    const ses = p?.ses ?? session.fromPartition(partition)
    await ses.clearStorageData().catch(() => undefined)
    await ses.closeAllConnections().catch(() => undefined)
  },
}

// ── the windows ─────────────────────────────────────────────────────────────

const windows = new Map<string, BrowserWindow>()
let client: RemoteClient | null = null
let appWindow: () => BrowserWindow | null = () => null
let iconPath = ''

function tellWindow(channel: string, payload: unknown) {
  const w = appWindow()
  if (w && !w.isDestroyed()) w.webContents.send(channel, payload)
}

let changeTimer: ReturnType<typeof setTimeout> | null = null
function changed() {
  // a few changes at once (a check of every host) are one message
  if (changeTimer) return
  changeTimer = setTimeout(() => { changeTimer = null; if (client) tellWindow('remote:hosts:changed', client.views()) }, 50)
}

// the host's window had to close (removed on the host, certificate, gone): the app says why
function problem(id: string, status: RemoteStatus, message?: string) {
  const v = client?.view(id)
  if (!v) return
  client!.markStatus(id, { status, ...(message ? { message } : {}) })
  tellWindow('remote:hosts:problem', { id, name: v.name, status, message: openProblem(v, { status, message }) })
}

async function openHost(id: string): Promise<{ ok: true } | { ok: false; status: RemoteStatus; error: string }> {
  const have = windows.get(id)
  if (have && !have.isDestroyed()) {
    if (have.isMinimized()) have.restore()
    have.show()
    have.focus()
    return { ok: true }
  }
  const prep = await client!.prepareOpen(id)
  if (!prep.ok) return prep
  const { host, ref, token } = prep
  const entry = pinnedSession(ref)
  await putKey(ref, entry.ses, token)

  const w = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 600,
    title: `${host.name} - ${BRAND.name}`,
    backgroundColor: '#1e1e2e', // Catppuccin Mocha Base
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      // the host's own page, with its own window.hub (no preload, no IPC to this app)
      partition: ref.partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  })
  w.setMenu(null)
  windows.set(id, w)
  const wc = w.webContents

  // the title says which host this is, whatever the page calls itself
  w.on('page-title-updated', e => e.preventDefault())

  const guard = (e: Electron.Event, url: string) => {
    const v = remoteNavigation(url, host.origin)
    if (v === 'allow') return
    e.preventDefault()
    if (v === 'external') void shell.openExternal(url)
    else if (v === 'pair') { problem(id, 'removed'); w.close() }
  }
  wc.on('will-navigate', guard)
  wc.on('will-redirect', guard)
  wc.setWindowOpenHandler(({ url }) => {
    if (remoteNavigation(url, host.origin) === 'external') void shell.openExternal(url)
    return { action: 'deny' }
  })
  // the host answered the page with its pairing page (401): it doesn't know this PC any more
  wc.on('did-navigate', (_e, url, code) => {
    if (code === 401 || remoteNavigation(url, host.origin) === 'pair') { problem(id, 'removed'); w.close() }
  })
  wc.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    // -3: a navigation that was stopped (ours, above)
    if (!isMainFrame || code === -3) return
    void client!.probe(id).then(s => { problem(id, s.status === 'online' ? 'offline' : s.status, s.message); if (!w.isDestroyed()) w.close() })
  })
  wc.on('render-process-gone', () => { if (!w.isDestroyed()) w.close() })
  w.on('closed', () => { windows.delete(id); changed() })

  void w.loadURL(`${host.origin}/`)
  changed()
  return { ok: true }
}

export function closeRemoteWindows(): void {
  for (const w of windows.values()) if (!w.isDestroyed()) w.close()
}

// ── IPC ─────────────────────────────────────────────────────────────────────

const id = (v: unknown): string => {
  if (typeof v !== 'string' || !HOST_ID.test(v)) throw new Error('Pick a host.')
  return v
}

export function setupRemoteClient(o: { appWindow: () => BrowserWindow | null; icon: string }): void {
  appWindow = o.appWindow
  iconPath = o.icon
  const store = new RemoteHostStore(join(app.getPath('userData'), 'remote-hosts'), electronCipher(safeStorage))
  client = new RemoteClient(store, transport, {
    deviceName: () => hostname().replace(/[^\w .-]/g, '').slice(0, 40) || 'Desktop',
    isOpen: hid => { const w = windows.get(hid); return !!w && !w.isDestroyed() },
    onChange: changed,
  })
  const c = client
  // only the app's own window manages hosts (a host's window has no IPC at all; this is the
  // second lock on that door)
  const fromApp = (e: IpcMainInvokeEvent) => {
    const w = appWindow()
    if (w && e.sender !== w.webContents) throw new Error('Not from the app\'s window.')
  }
  const handle = <A extends unknown[], R>(fn: (...a: A) => R) => (e: IpcMainInvokeEvent, ...a: A) => { fromApp(e); return fn(...a) }

  ipcMain.handle('remote:hosts:list', handle((): RemoteHostView[] => c.views()))
  ipcMain.handle('remote:hosts:check', handle(() => c.checkAll()))
  ipcMain.handle('remote:hosts:inspect', handle(async (address: unknown) => {
    const r = await c.inspect(address)
    return r.ok ? { ...r, deviceName: hostname().replace(/[^\w .-]/g, '').slice(0, 40) || 'Desktop' } : r
  }))
  ipcMain.handle('remote:hosts:pair', handle((input: unknown) => c.pair(input as PairInput)))
  ipcMain.handle('remote:hosts:rename', handle((hid: unknown, name: unknown) => c.rename(id(hid), name)))
  ipcMain.handle('remote:hosts:remove', handle(async (hid: unknown) => {
    const w = windows.get(id(hid))
    if (w && !w.isDestroyed()) w.close()
    return c.remove(id(hid))
  }))
  ipcMain.handle('remote:hosts:open', handle((hid: unknown) => openHost(id(hid))))
}
