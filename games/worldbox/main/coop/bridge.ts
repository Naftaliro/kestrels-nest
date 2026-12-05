// The link to the game on this PC: the CoopHost mod (WorldBox Suite 1.2.3, mods/CoopHost,
// Bridge.cs) listens on 127.0.0.1 only, on its `Port` setting (27777 by default), and writes a
// fresh random token to coop_bridge.json in its data folder every time the game starts:
//   <game data>/mods_config/DEV_3HZ_WORLDBOX_COOPHOST/coop_bridge.json
//   { "port": 27777, "token": "<64 hex>", "pid": 1234, "version": "1.2.3", "listening": true }
// We connect, send {"t":"auth","token":...} as the first frame within 5 s (the mod compares it
// in constant time and hangs up otherwise), and from then on frames go both ways:
//   u32 little-endian length, a kind byte (1 JSON, 2 deflated map blocks, game -> app only), payload.
// The mod is unchanged; this is the same protocol WorldBox Studio speaks (coopHost.ts GameBridge).

import net from 'net'
import { EventEmitter } from 'events'
import { promises as fs } from 'fs'
import path from 'path'
import { FrameReader, KIND_JSON, KIND_MAP } from './wire'

export const COOPHOST_UID = 'DEV_3HZ_WORLDBOX_COOPHOST'
export const BRIDGE_FILE = 'coop_bridge.json'
// the mod's own cap on one frame from the game is far smaller; this is ours for what it sends
const MAX_FROM_GAME = 64 * 1024 * 1024

export interface BridgeInfo { port: number; token: string; pid?: number; version?: string; listening?: boolean }

export const bridgeFile = (modsConfigDir: string) => path.join(modsConfigDir, COOPHOST_UID, BRIDGE_FILE)

/** The mod's coop_bridge.json, or null when it's missing, broken or not one the mod wrote. */
export async function readBridgeInfo(file: string): Promise<BridgeInfo | null> {
  try {
    const st = await fs.stat(file)
    if (st.size > 4096) return null
    const j = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^﻿/, '')) as Record<string, unknown>
    if (!Number.isInteger(j.port) || (j.port as number) < 1024 || (j.port as number) > 65535) return null
    if (typeof j.token !== 'string' || !/^[0-9a-f]{32,128}$/i.test(j.token)) return null
    return {
      port: j.port as number, token: j.token,
      ...(Number.isInteger(j.pid) && (j.pid as number) > 0 ? { pid: j.pid as number } : {}),
      ...(typeof j.version === 'string' ? { version: j.version.slice(0, 32) } : {}),
      ...(typeof j.listening === 'boolean' ? { listening: j.listening } : {}),
    }
  } catch { return null }
}

/**
 * Our end of the link to the game (127.0.0.1 only). Emits 'json' (msg), 'map' (deflated
 * bytes), 'up', 'down'.
 */
export class GameBridge extends EventEmitter {
  private socket: net.Socket | null = null
  private connecting = false
  connected = false
  version: string | null = null
  // the token of the last link (kept so a problem report can scrub it)
  token: string | null = null

  async connect(info: BridgeInfo): Promise<boolean> {
    if (this.connected || this.connecting) return this.connected
    this.connecting = true
    try {
      const s = await new Promise<net.Socket>((resolve, reject) => {
        const c = net.connect({ host: '127.0.0.1', port: info.port })
        const t = setTimeout(() => { c.destroy(); reject(new Error('timed out')) }, 3000)
        c.once('connect', () => { clearTimeout(t); resolve(c) })
        c.once('error', e => { clearTimeout(t); reject(e) })
      })
      s.setNoDelay(true)
      const reader = new FrameReader(true, MAX_FROM_GAME)
      s.on('data', d => {
        let frames: Buffer[]
        try { frames = reader.push(d) } catch { s.destroy(); return }
        for (const f of frames) {
          const kind = f[0]
          const body = f.subarray(1)
          if (kind === KIND_JSON) {
            let m: unknown
            try { m = JSON.parse(body.toString('utf8')) } catch { continue }
            if (m && typeof m === 'object' && !Array.isArray(m)) this.emit('json', m)
          } else if (kind === KIND_MAP) this.emit('map', Buffer.from(body))
        }
      })
      s.on('close', () => {
        if (this.socket === s) { this.socket = null; this.connected = false; this.emit('down') }
      })
      s.on('error', () => { /* 'close' follows */ })
      this.socket = s
      this.connected = true
      this.version = info.version ?? null
      this.token = info.token
      this.send({ t: 'auth', token: info.token })
      this.emit('up')
      return true
    } catch {
      return false
    } finally {
      this.connecting = false
    }
  }

  send(msg: unknown) {
    if (!this.socket) return
    const body = Buffer.from(JSON.stringify(msg), 'utf8')
    const head = Buffer.alloc(5)
    head.writeUInt32LE(body.length + 1, 0)
    head[4] = KIND_JSON
    this.socket.write(Buffer.concat([head, body]))
  }

  close() {
    this.socket?.destroy()
    this.socket = null
    if (this.connected) { this.connected = false; this.emit('down') }
  }
}
