// HTTPS to a game server's own admin API that uses a self-signed certificate (Satisfactory's
// HTTPS API on the game port; others later). A self-signed certificate can't be checked against
// a certificate authority, so instead of turning checks off this pins it:
//
//   - the TLS connection is made first and the certificate's fingerprints are worked out
//     (sha256 of the DER, of the public key as DER and as PEM text);
//   - the caller's `checkCert` says whether that's the certificate it expects (a fingerprint the
//     server printed in its own log, or the one stored when the app first talked to it: "trust
//     on first use"). Only then is the request written to the socket, so a password or token
//     never reaches a certificate the caller didn't accept;
//   - only local addresses (this PC, the home network): these APIs aren't for the internet.
//
// Answers are raw bytes (a game's save download is binary), with a size limit and a timeout.
// No Electron in here.

import tls from 'tls'
import http from 'http'
import { createHash, X509Certificate } from 'crypto'
import { isLocalHost } from '../../../shared/net/adminApi'
import { BodyCollector } from './http'

export interface CertInfo {
  /** sha256 of the certificate (DER), base64 */
  derSha256: string
  /** sha256 of the public key as SPKI DER, base64 */
  spkiSha256: string
  /** sha256 of the public key as PEM text (what Satisfactory prints as "SHA256:<base64>") */
  spkiPemSha256: string
  subject: string
  validTo: string
}

export interface PinnedRequest {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: Uint8Array | string
  /** default 30 s */
  timeoutMs?: number
  /** default 64 MB */
  maxBytes?: number
  /** true: this is the certificate expected; a string: why not (the request isn't sent) */
  checkCert: (cert: CertInfo) => true | string
}

export interface PinnedResponse {
  status: number
  /** lowercased names */
  headers: Record<string, string>
  body: Uint8Array
  cert: CertInfo
}

export class PinnedHttpsError extends Error {
  readonly kind: 'not-allowed' | 'offline' | 'timeout' | 'certificate' | 'too-big'
  readonly cert?: CertInfo
  constructor(kind: PinnedHttpsError['kind'], message: string, cert?: CertInfo) {
    super(message)
    this.name = 'PinnedHttpsError'
    this.kind = kind
    this.cert = cert
  }
}

const b64 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('base64')

export function certInfoOf(der: Uint8Array): CertInfo {
  const x = new X509Certificate(der)
  return {
    derSha256: b64(der),
    spkiSha256: b64(x.publicKey.export({ type: 'spki', format: 'der' })),
    spkiPemSha256: b64(String(x.publicKey.export({ type: 'spki', format: 'pem' }))),
    subject: x.subject.replace(/\n/g, ', '),
    validTo: x.validTo,
  }
}

/** Does this certificate match any of the fingerprints (base64 sha256 of DER, SPKI or SPKI PEM)? */
export function certMatches(cert: CertInfo, fingerprint: string): boolean {
  const f = fingerprint.replace(/^SHA256:/i, '').trim()
  return !!f && (f === cert.derSha256 || f === cert.spkiSha256 || f === cert.spkiPemSha256)
}

export function pinnedRequest(url: string, req: PinnedRequest): Promise<PinnedResponse> {
  return new Promise((resolve, reject) => {
    let u: URL
    try { u = new URL(url) } catch { reject(new PinnedHttpsError('not-allowed', `Bad address ${url}`)); return }
    if (u.protocol !== 'https:') { reject(new PinnedHttpsError('not-allowed', 'Only https is allowed.')); return }
    const host = u.hostname.replace(/^\[|\]$/g, '')
    if (!isLocalHost(host)) { reject(new PinnedHttpsError('not-allowed', "The app only talks to a server's admin API on this PC or your home network.")); return }
    const port = Number(u.port) || 443
    const timeoutMs = req.timeoutMs ?? 30_000
    const max = req.maxBytes ?? 64 * 1024 * 1024
    const body = typeof req.body === 'string' ? Buffer.from(req.body, 'utf-8') : req.body ? Buffer.from(req.body) : undefined
    let done = false
    const fail = (e: Error) => { if (!done) { done = true; clearTimeout(timer); socket.destroy(); reject(e) } }
    const timer = setTimeout(() => fail(new PinnedHttpsError('timeout', 'The server took too long to answer. It may be busy saving or starting up.')), timeoutMs)
    // the certificate can't be checked by a CA (self-signed), so the check is ours, below,
    // before anything is written to the socket
    const socket = tls.connect({ host, port, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'], ...(isIp(host) ? {} : { servername: host }) })
    socket.once('error', (e: NodeJS.ErrnoException) => fail(new PinnedHttpsError('offline', `The server isn't answering. It may still be starting, or it has stopped. (${e.code || e.message})`)))
    socket.once('secureConnect', () => {
      let cert: CertInfo
      try {
        const peer = socket.getPeerCertificate(true)
        if (!peer?.raw) throw new Error('no certificate')
        cert = certInfoOf(peer.raw)
      } catch {
        fail(new PinnedHttpsError('certificate', "The server didn't show a certificate the app could read."))
        return
      }
      const ok = req.checkCert(cert)
      if (ok !== true) { fail(new PinnedHttpsError('certificate', ok, cert)); return }
      const r = http.request({
        host, port, path: `${u.pathname}${u.search}`, method: req.method || 'POST',
        // no agent: Node then uses createConnection (agent: false would make a new plain one)
        createConnection: () => socket,
        headers: { Host: u.host, ...(req.headers || {}), ...(body ? { 'Content-Length': String(body.length) } : {}) },
      }, (res) => {
        // a save game can be big: straight into one buffer when the size is known
        const said = Number(res.headers['content-length']) || null
        const collected = new BodyCollector(said && said <= max ? said : null)
        let got = 0
        res.on('data', (c: Buffer) => {
          got += c.length
          if (got > max) { fail(new PinnedHttpsError('too-big', 'The answer is bigger than allowed.')); return }
          collected.add(c)
        })
        res.on('end', () => {
          if (done) return
          done = true
          clearTimeout(timer)
          const headers: Record<string, string> = {}
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
          socket.end()
          resolve({ status: res.statusCode || 0, headers, body: collected.result(), cert })
        })
        res.on('error', e => fail(new PinnedHttpsError('offline', e.message)))
      })
      r.on('error', e => fail(new PinnedHttpsError('offline', `The server closed the connection. (${e.message})`)))
      if (body) r.write(body)
      r.end()
    })
  })
}

const isIp = (h: string) => /^[\d.]+$/.test(h) || h.includes(':')
