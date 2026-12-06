// Joining a friend's world: connect with their invite, keep a copy of the world's picture and
// state, and send god powers, the cursor and chat. Pure Node (the tests drive it directly).
// Rebuilt from WorldBox Studio's coopGuest.ts; the invite now comes from a Kestrel's Nest code.

import { EventEmitter } from 'events'
import {
  applyDecoded, connectAny, decodeMapUpdate, HandshakeError, KIND_MAP, parsePayload,
  type MapLayer, type SecureChannel,
} from './wire'
import { cleanCatalog, cleanChat, cleanName, isLevel, LIMITS, type Catalog, type GuestLevel } from '../../shared/coop/rules'
import type { CoopInvite } from '../../shared/coop/invite'
import { errorText } from '../../../../shared/errorText'

export interface GuestStatus {
  state: 'idle' | 'connecting' | 'joined' | 'left'
  host: string
  addr: string
  you: { id: string; name: string; color: string; level: GuestLevel } | null
  world: { name: string; w: number; h: number } | null
  message: string | null
}

export class CoopGuest extends EventEmitter {
  private ch: SecureChannel | null = null
  private seq = 0
  readonly layers: (MapLayer | null)[] = [null, null]
  catalog: Catalog | null = null
  state: Record<string, unknown> | null = null
  status: GuestStatus = { state: 'idle', host: '', addr: '', you: null, world: null, message: null }

  private set(p: Partial<GuestStatus>) {
    this.status = { ...this.status, ...p }
    this.emit('status', this.status)
  }

  async join(invite: CoopInvite, name: string, timeoutMs = 6000): Promise<GuestStatus> {
    if (this.ch) this.leave()
    this.set({ state: 'connecting', host: invite.host, message: null, you: null, world: null, addr: '' })
    try {
      const { channel, addr } = await connectAny(invite.addrs, Buffer.from(invite.key), timeoutMs)
      this.ch = channel
      this.set({ addr })
      channel.on('message', (kind: number, data: Buffer) => this.onMessage(kind, data))
      channel.on('close', () => {
        if (this.ch !== channel) return
        this.ch = null
        this.set({ state: this.status.state === 'joined' ? 'left' : 'idle', message: this.status.message ?? 'The connection to the host was lost.' })
      })
      channel.sendJson({ t: 'join', name: cleanName(name) })
      // the host answers with a welcome (or a "full" goodbye)
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => { this.off('status', ok); reject(new Error("The host didn't answer.")) }, 8000)
        const ok = (s: GuestStatus) => {
          if (s.state === 'joined') { clearTimeout(t); this.off('status', ok); resolve() }
          else if (s.state === 'left' || s.state === 'idle') { clearTimeout(t); this.off('status', ok); reject(new Error(s.message ?? 'The host closed the connection.')) }
        }
        this.on('status', ok)
      })
    } catch (e) {
      const ch = this.ch
      this.ch = null
      ch?.close()
      this.set({ state: 'idle', message: friendly(e) })
    }
    return this.status
  }

  leave() {
    const ch = this.ch
    this.ch = null
    ch?.close()
    this.layers[0] = this.layers[1] = null
    this.catalog = null
    this.state = null
    this.set({ state: 'idle', you: null, world: null, message: null, addr: '' })
  }

  get joined() { return this.status.state === 'joined' && !!this.ch }

  /** Use a power on a tile; `first` marks the start of a stroke (the host's feed shows only those). */
  act(power: string, x: number, y: number, size: number, first: boolean): number {
    const seq = (this.seq = (this.seq + 1) & 0x7fffffff)
    this.ch?.sendJson({ t: 'act', seq, power: String(power).slice(0, 80), x: Math.trunc(x), y: Math.trunc(y), size: Math.max(0, Math.min(LIMITS.brush, Math.trunc(size) || 1)), first })
    return seq
  }

  cursor(x: number, y: number) { if (Number.isFinite(x) && Number.isFinite(y)) this.ch?.sendJson({ t: 'cursor', x, y }) }
  pause(on: boolean) { this.ch?.sendJson({ t: 'pause', on }) }
  chat(text: string) { const t = cleanChat(text); if (t) this.ch?.sendJson({ t: 'chat', text: t }) }

  private onMessage(kind: number, data: Buffer) {
    if (kind === KIND_MAP) {
      try {
        this.emit('map', applyDecoded(this.layers, decodeMapUpdate(data)))
      } catch { this.ch?.sendJson({ t: 'resync' }) }
      return
    }
    let m: Record<string, unknown> | null
    try { m = parsePayload(kind, data) as Record<string, unknown> | null } catch { return }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return
    switch (m.t) {
      case 'welcome':
        this.set({
          state: 'joined', host: cleanName(m.host, 'Host'),
          you: { id: String(m.id).slice(0, 32), name: cleanName(m.name), color: color(m.color), level: isLevel(m.level) ? m.level : 'watch' },
        })
        return
      case 'hello': {
        this.catalog = cleanCatalog(m.catalog)
        const w = m.world as GuestStatus['world'] | undefined
        this.set({ world: w && typeof w === 'object' && Number.isInteger(w.w) && Number.isInteger(w.h) ? { name: cleanName(w.name, '', 64), w: w.w, h: w.h } : null })
        this.emit('hello', this.catalog)
        return
      }
      case 'state':
        this.state = m
        this.emit('state', m)
        return
      case 'level':
        if (this.status.you && isLevel(m.level)) this.set({ you: { ...this.status.you, level: m.level } })
        return
      case 'bye':
        this.status.message = cleanChat(m.reason) || 'The host closed the connection.'
        return
      case 'ack':
        this.emit('ack', { seq: Number(m.seq) || 0, ok: m.ok === true, ...(typeof m.error === 'string' ? { error: cleanChat(m.error) } : {}) })
        return
      case 'chat':
        this.emit('chat', { at: Number(m.at) || Date.now(), from: cleanName(m.from, ''), color: color(m.color), text: cleanChat(m.text), ...(m.system === true ? { system: true } : {}), ...(m.activity === true ? { activity: true } : {}), ...(typeof m.pause === 'boolean' ? { pause: m.pause } : {}) })
        return
      case 'cursors':
        this.emit('cursors', { list: (Array.isArray(m.list) ? m.list.slice(0, 16) : []).map((c: Record<string, unknown>) => ({ id: String(c?.id).slice(0, 32), name: cleanName(c?.name), color: color(c?.color), x: Number(c?.x) || 0, y: Number(c?.y) || 0 })) })
        return
    }
  }
}

const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : '#cdd6f4')

function friendly(e: unknown): string {
  if (e instanceof HandshakeError) {
    if (e.code === 'wrong-code') return "The host didn't take the code: it's old or wrong. Ask them for their latest code."
    if (e.code === 'version') return e.message
    if (e.code === 'not-coop') return "Something answered at that address, but it isn't a WorldBox co-op host."
  }
  const msg = errorText(e)
  if (/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|No answer in time|timed out/i.test(msg)) {
    return "Couldn't reach the host. Check they're hosting and sent their latest code, and that you're on the same network or Tailscale (or they let friends in over the internet)."
  }
  return msg
}
