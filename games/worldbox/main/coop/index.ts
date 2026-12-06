// WorldBox co-op in the app: hosting (the CoopHost mod in the game + our listener) and joining a
// friend. The window talks to it on game:worldbox:coop:* (registerCoopIpc). Invites are
// ordinary Kestrel's Nest share codes (shared/coop/invite.ts), so a pasted code or a clicked
// join link goes through the core's Join dialog and lands here (setPendingInvite).
//
// Design and security review: docs/WORLDBOX.md, "Co-op".

import { app } from 'electron'
import type { CoreContext, GameIpcMain } from '../../../../shared/games/types'
import { BRAND } from '../../../../shared/brand'
import { closeTcpPort, openTcpPort } from '../../../../core/main/net/upnp'
import { inviteCode, inviteFromCode, parseAddress, type CoopInvite } from '../../shared/coop/invite'
import { cleanName, isLevel, type GuestLevel } from '../../shared/coop/rules'
import type { WbHost } from '../host'
import { bridgeFile, readBridgeInfo } from './bridge'
import { CoopHost, type HostStatus } from './host'
import { CoopGuest, type GuestStatus } from './guest'
import { loadCoopSettings, saveCoopSettings, type CoopSettings } from './settings'
import type { MapLayer, MapUpdate } from './wire'
import { errorText } from '../../../../shared/errorText'

export type CoopWho = 'host' | 'guest'
export interface MapPush { who: CoopWho; layer: number; w: number; h: number; blocks: { x: number; y: number; w: number; h: number; rgba: Uint8Array }[] }
export interface PendingInvite { code: string; host: string; world?: string }

export interface CoopDeps {
  wb: WbHost
  // whether the CoopHost mod is installed and switched on
  modState(): Promise<{ installed: boolean; on: boolean }>
}

let host: CoopHost | null = null
const guest = new CoopGuest()
let pending: PendingInvite | null = null
// the invite of the friend we last joined (its secret, for scrubbing problem reports)
let joinedInvite: { code: string; key: Uint8Array } | null = null
let ipcOut: GameIpcMain | null = null
let ctxRef: CoreContext | null = null
let watching = false
let linkTimer: ReturnType<typeof setInterval> | null = null

const settings = (): CoopSettings => (ctxRef ? loadCoopSettings(ctxRef.dataDir) : loadCoopSettings(''))
const send = (channel: string, ...args: unknown[]) => ipcOut?.send(channel, ...args)

function layersPush(who: CoopWho, layers: (MapLayer | null)[]): MapPush[] {
  return layers.flatMap((L, i) => (L ? [{ who, layer: i, w: L.w, h: L.h, blocks: [{ x: 0, y: 0, w: L.w, h: L.h, rgba: new Uint8Array(L.rgba) }] }] : []))
}

function toPush(who: CoopWho, u: MapUpdate): MapPush {
  return { who, layer: u.layer, w: u.w, h: u.h, blocks: u.blocks.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, rgba: new Uint8Array(b.rgba) })) }
}

// ── the code that came through the Join dialog ──────────────────────────────

export { inviteCode, inviteFromCode }

/** The Join dialog used a co-op code: the co-op screen opens with it, ready to join. */
export function setPendingInvite(code: string, inv: CoopInvite) {
  pending = { code, host: inv.host, ...(inv.world ? { world: inv.world } : {}) }
  send('coop:pending', pending)
}

// ── the link to the game ────────────────────────────────────────────────────

/** Keep the link to the game up while it runs (the game writes a fresh token every start). */
async function linkGame(wb: WbHost) {
  if (!host || host.bridge.connected) return
  if (!(await wb.isGameRunning().catch(() => false))) return
  const ud = await wb.userData().catch(() => null)
  if (!ud) return
  const info = await readBridgeInfo(bridgeFile(ud.modsConfigDir))
  if (!info || info.listening === false) return
  // the file of a game that's still running (an old file stays behind after the game closes)
  if (info.pid) { try { process.kill(info.pid, 0) } catch { return } }
  await host.bridge.connect(info)
}

function followGame(wb: WbHost) {
  const need = watching || !!host?.getStatus().hosting
  if (need && !linkTimer) {
    linkTimer = setInterval(() => void linkGame(wb), 3000)
    linkTimer.unref?.()
    void linkGame(wb)
  } else if (!need && linkTimer) {
    clearInterval(linkTimer)
    linkTimer = null
  }
}

// ── starting and stopping ───────────────────────────────────────────────────

async function startHosting(wb: WbHost, patch?: Partial<CoopSettings>): Promise<HostStatus> {
  const h = host!
  const s = ctxRef && patch ? saveCoopSettings(ctxRef.dataDir, patch) : settings()
  await linkGame(wb)
  if (!h.bridge.connected) {
    const st = h.getStatus()
    return { ...st, error: 'Start WorldBox with the CoopHost mod on first: guests see and change the world in your game.' }
  }
  const publicAddress = s.internet === 'address' ? parseAddress(s.publicAddress, s.port) : undefined
  if (publicAddress && 'error' in publicAddress) return { ...h.getStatus(), error: publicAddress.error }
  const st = await h.start({ port: s.port, reach: s.reach, defaultLevel: s.level, internet: s.internet, ...(publicAddress ? { publicAddress } : {}) })
  followGame(wb)
  return st
}

async function stopHosting(wb: WbHost): Promise<HostStatus> {
  await host?.stop()
  followGame(wb)
  return host!.getStatus()
}

/** Leave and stop hosting when the app quits (the router's port is closed again too). */
async function shutdown() {
  try { guest.leave() } catch { /* closing anyway */ }
  try { await host?.stop() } catch { /* closing anyway */ }
  host?.bridge.close()
}

let quitHooked = false
function hookQuit() {
  if (quitHooked) return
  quitHooked = true
  let cleaned = false
  app.on('will-quit', (e) => {
    if (cleaned) return
    cleaned = true
    if (!host?.getStatus().hosting && !guest.joined) return
    // a few seconds at most, then quit anyway (the router's forward has a lease and ends by itself)
    e.preventDefault()
    void Promise.race([shutdown(), new Promise(r => setTimeout(r, 3000))]).finally(() => app.quit())
  })
}

// ── IPC ─────────────────────────────────────────────────────────────────────

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const fail = (e: unknown) => ({ success: false, message: errorText(e) })

export function registerCoopIpc(ipc: GameIpcMain, ctx: CoreContext, deps: CoopDeps) {
  ipcOut = ipc
  ctxRef = ctx
  const { wb } = deps
  const s0 = settings()
  host = new CoopHost({
    port: s0.port, defaultLevel: s0.level,
    hostName: () => settings().name || 'Host',
    makeCode: inviteCode,
    portOpener: { open: port => openTcpPort(port, `${BRAND.shortName} WorldBox co-op`), close: port => closeTcpPort(port) },
  })
  const h = host
  hookQuit()

  h.on('status', (st: HostStatus) => send('coop:host', st))
  h.on('map', (u: MapUpdate) => { if (watching) send('coop:map', toPush('host', u)) })
  let lastHostState = 0
  h.on('state', st => { const now = Date.now(); if (watching && now - lastHostState > 300) { lastHostState = now; send('coop:state', { who: 'host', state: st }) } })
  h.on('hello', () => send('coop:hello', { who: 'host', catalog: h.getCatalog() }))
  h.on('chat', line => send('coop:chat', { who: 'host', line }))
  h.on('request', (what: 'start' | 'stop') => void (what === 'start' ? startHosting(wb) : stopHosting(wb)))

  guest.on('status', (st: GuestStatus) => send('coop:guest', st))
  guest.on('map', (u: MapUpdate) => { if (watching) send('coop:map', toPush('guest', u)) })
  let lastGuestState = 0
  guest.on('state', st => { const now = Date.now(); if (watching && now - lastGuestState > 200) { lastGuestState = now; send('coop:state', { who: 'guest', state: st }) } })
  guest.on('hello', () => send('coop:hello', { who: 'guest', catalog: guest.catalog }))
  guest.on('chat', line => send('coop:chat', { who: 'guest', line }))
  guest.on('cursors', m => send('coop:cursors', m))
  guest.on('ack', m => send('coop:ack', m))

  const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
    try { const r = await fn(...a); return ok((r ?? {}) as object) } catch (e) { return fail(e) }
  }

  ipc.handle('coop:view', wrap(async () => {
    // the slow part first, so the status below is the latest (events sent meanwhile come before this answer)
    const mod = await deps.modState().catch(() => ({ installed: false, on: false }))
    return { host: h.getStatus(), guest: guest.status, settings: settings(), pending, mod }
  }))
  // the co-op screen is open: follow the game and send the live map (off again when it closes)
  ipc.handle('coop:watch', wrap(async (on: unknown) => {
    watching = on === true
    h.setWatching(watching)
    followGame(wb)
    return {}
  }))
  // the whole picture and the latest state, for a screen that just opened
  ipc.handle('coop:world', wrap(async (who: unknown) => {
    if (who === 'guest') return { maps: layersPush('guest', guest.layers), state: guest.state, catalog: guest.catalog }
    return { maps: layersPush('host', h.getLayers()), state: h.getState(), catalog: h.getCatalog() }
  }))
  ipc.handle('coop:settings', wrap(async (patch: unknown) => {
    const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
    const out: Partial<CoopSettings> = {}
    if (typeof p.name === 'string') out.name = cleanName(p.name, '')
    if (p.port !== undefined) {
      const n = Number(p.port)
      if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error('The port has to be a number from 1024 to 65535.')
      out.port = n
    }
    if (p.reach === 'lan' || p.reach === 'pc' || p.reach === 'all') out.reach = p.reach
    if (p.internet === 'off' || p.internet === 'upnp' || p.internet === 'address') out.internet = p.internet
    if (typeof p.publicAddress === 'string') {
      const t = p.publicAddress.trim()
      if (t) { const a = parseAddress(t, out.port ?? settings().port); if ('error' in a) throw new Error(a.error) }
      out.publicAddress = t
    }
    if (isLevel(p.level)) { out.level = p.level; h.setDefaultLevel(p.level) }
    return { settings: saveCoopSettings(ctx.dataDir, out) }
  }))

  ipc.handle('coop:host:start', wrap(async () => {
    const st = await startHosting(wb)
    if (!st.hosting) throw new Error(st.error || "Hosting didn't start.")
    return { host: st }
  }))
  ipc.handle('coop:host:stop', wrap(async () => ({ host: await stopHosting(wb) })))
  ipc.handle('coop:host:newCode', wrap(async () => { await h.newCode(); return { host: h.getStatus() } }))
  ipc.handle('coop:host:setLevel', wrap(async (id: unknown, lv: unknown) => {
    if (typeof id === 'string' && isLevel(lv)) h.setLevel(id, lv)
    return { host: h.getStatus() }
  }))
  ipc.handle('coop:host:setDefaultLevel', wrap(async (lv: unknown) => {
    if (isLevel(lv)) { h.setDefaultLevel(lv as GuestLevel); saveCoopSettings(ctx.dataDir, { level: lv }) }
    return { host: h.getStatus() }
  }))
  ipc.handle('coop:host:kick', wrap(async (id: unknown) => { if (typeof id === 'string') h.kick(id); return { host: h.getStatus() } }))
  ipc.handle('coop:host:chat', wrap(async (text: unknown) => { h.chat(text); return {} }))

  ipc.handle('coop:guest:join', wrap(async (code: unknown, name: unknown) => {
    const r = await inviteFromCode(String(code ?? ''))
    if (!r.ok) throw new Error(r.error)
    const n = cleanName(name, '')
    // remembered for next time; not while hosting, where the same name is the host's own
    if (n && !h.getStatus().hosting) saveCoopSettings(ctx.dataDir, { name: n })
    if (pending?.code === r.code) { pending = null; send('coop:pending', null) }
    joinedInvite = { code: r.code, key: r.invite.key }
    const st = await guest.join(r.invite, n || settings().name || 'Guest')
    if (st.state !== 'joined') throw new Error(st.message || "Couldn't join.")
    return { guest: st }
  }))
  ipc.handle('coop:guest:leave', wrap(async () => { guest.leave(); return { guest: guest.status } }))
  // a power on a tile, the cursor, pause: many a second while someone plays, answered at once
  // (the host's answer to a power comes back as a coop:ack event)
  ipc.handle('coop:guest:act', (_e, power: unknown, x: unknown, y: unknown, size: unknown, first: unknown) => {
    if (typeof power === 'string') guest.act(power, Number(x), Number(y), Number(size), first !== false)
  })
  ipc.handle('coop:guest:cursor', (_e, x: unknown, y: unknown) => { guest.cursor(Number(x), Number(y)) })
  ipc.handle('coop:guest:pause', (_e, on: unknown) => { guest.pause(on === true) })
  ipc.handle('coop:guest:chat', wrap(async (text: unknown) => { guest.chat(String(text ?? '')); return {} }))
  ipc.handle('coop:pending:clear', wrap(async () => { pending = null; return {} }))
}

/** For diagnostics: one line, no code, no addresses. */
export function coopDiagnostics(): string {
  const st = host?.getStatus()
  if (!st) return 'Co-op: not started'
  return `Co-op: game link ${st.game}${st.gameVersion ? ` (CoopHost ${st.gameVersion})` : ''}; hosting ${st.hosting ? `yes, ${st.guests.length} guest(s), reach ${st.reach}, internet ${st.internet.mode}/${st.internet.state}` : 'no'}; joined ${guest.joined ? 'yes' : 'no'}`
}

/**
 * Every co-op secret this run knows: invite keys, the game link's token and (codes: true, for a
 * problem report) the invite codes. Headless redaction gets them without the codes: the host's
 * own screen shows its code to share it (and any share code is scrubbed from reports anyway).
 */
export function coopSecrets(o: { codes?: boolean } = { codes: true }): string[] {
  const out: string[] = []
  const key = (k: Uint8Array) => { const b = Buffer.from(k); out.push(b.toString('base64url'), b.toString('base64'), b.toString('hex')) }
  const inv = host?.invite()
  if (inv) key(inv.key)
  const code = host?.getStatus().code
  if (code && o.codes) out.push(code)
  if (pending?.code && o.codes) out.push(pending.code)
  if (joinedInvite) { if (o.codes) out.push(joinedInvite.code); key(joinedInvite.key) }
  if (host?.bridge.token) out.push(host.bridge.token)
  return out
}

/** The port co-op listens on (the firewall rule). */
export const coopPort = (dataDir: string) => loadCoopSettings(dataDir).port
