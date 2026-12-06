// The app's own https requests for game services (mod sites' APIs and downloads): https
// only, redirects only to hosts the caller allows, a size limit on every answer, and a
// time limit. Response header names come back lowercased. No Electron in here.

import https from 'https'
import { redirectTarget } from '../security/httpsOnly'

export interface HttpRequest {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: Uint8Array | string
  // the answer may not be bigger than this (default 64 MB)
  maxBytes?: number
  timeoutMs?: number
  // hosts a redirect may go to (default: anything https)
  allowHosts?: RegExp
  // called as the body arrives (downloads)
  onProgress?: (received: number, total: number | null) => void
  // the slowest a body may arrive (default STALL); false: no floor
  stall?: Stall | false
}

// timeoutMs only catches a connection that sends nothing at all: a site sending a byte every
// few seconds would keep a download going for ever. So a body has to keep up at least this
// much: under 60 KB in a minute (1 KB/s), which any working connection beats, and it stops
export interface Stall { windowMs: number; minBytes: number }
export const STALL: Stall = { windowMs: 60_000, minBytes: 60 * 1024 }

export function stallWatch(onStall: () => void, o: Stall = STALL) {
  let start = Date.now()
  let bytes = 0
  const t = setInterval(() => {
    if (Date.now() - start < o.windowMs) return
    if (bytes < o.minBytes) { clearInterval(t); onStall(); return }
    start = Date.now(); bytes = 0
  }, Math.max(1, Math.min(o.windowMs / 4, 15_000)))
  t.unref?.()
  return { add: (n: number) => { bytes += n }, stop: () => clearInterval(t) }
}

export interface HttpResult {
  status: number
  headers: Record<string, string>
  body: Uint8Array
  // after redirects
  url: string
}

export class HttpError extends Error {}

export function httpRequest(url: string, req: HttpRequest = {}, redirects = 0): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    let u: URL
    try { u = new URL(url) } catch { reject(new HttpError(`Bad address ${url}`)); return }
    if (u.protocol !== 'https:') { reject(new HttpError('Only https is allowed.')); return }
    if (req.allowHosts && !req.allowHosts.test(u.hostname)) { reject(new HttpError(`${u.hostname} isn't a site this may talk to.`)); return }
    const max = req.maxBytes ?? 64 * 1024 * 1024
    const body = typeof req.body === 'string' ? Buffer.from(req.body, 'utf-8') : req.body ? Buffer.from(req.body) : undefined
    const r = https.request(u, {
      method: req.method || 'GET',
      headers: { ...(req.headers || {}), ...(body ? { 'Content-Length': String(body.length) } : {}) },
      timeout: req.timeoutMs ?? 60_000,
    }, (res) => {
      const status = res.statusCode || 0
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume()
        const next = redirectTarget(url, res.headers.location)
        if (!next || redirects >= 8) { reject(new HttpError('The download went somewhere unexpected.')); return }
        // a 303 (and 301/302 after a POST) continues as a GET
        const again = status === 307 || status === 308 ? req : { ...req, method: 'GET' as const, body: undefined }
        httpRequest(next, again, redirects + 1).then(resolve, reject)
        return
      }
      const total = Number(res.headers['content-length']) || null
      if (total && total > max) { res.destroy(); reject(new HttpError('The answer is bigger than allowed.')); return }
      const chunks: Buffer[] = []
      let got = 0
      const watch = req.stall === false ? null : stallWatch(() => {
        res.destroy()
        reject(new HttpError('The download almost stopped: hardly anything arrived for a minute. Check the internet connection, then try again.'))
      }, req.stall)
      res.on('close', () => watch?.stop())
      res.on('data', (c: Buffer) => {
        got += c.length
        watch?.add(c.length)
        if (got > max) { res.destroy(); reject(new HttpError('The answer is bigger than allowed.')); return }
        chunks.push(c)
        req.onProgress?.(got, total)
      })
      res.on('end', () => {
        watch?.stop()
        const headers: Record<string, string> = {}
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
        resolve({ status, headers, body: new Uint8Array(Buffer.concat(chunks)), url })
      })
      res.on('error', reject)
    })
    r.on('timeout', () => r.destroy(new HttpError('The site took too long to answer.')))
    r.on('error', reject)
    if (body) r.write(body)
    r.end()
  })
}
