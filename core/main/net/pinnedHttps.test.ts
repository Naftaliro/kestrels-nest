import { describe, it, expect, afterEach } from 'vitest'
import https from 'https'
import type { AddressInfo } from 'net'
import { createHash, X509Certificate } from 'crypto'
import { pinnedRequest, certInfoOf, certMatches, PinnedHttpsError } from './pinnedHttps'
import { TEST_ONLY_CERT, TEST_ONLY_KEY } from './testOnlyCert'

let server: https.Server | null = null
const seen: Array<{ method?: string; url?: string; auth?: string; body: string }> = []

function start(): Promise<number> {
  seen.length = 0
  return new Promise(resolve => {
    server = https.createServer({ cert: TEST_ONLY_CERT, key: TEST_ONLY_KEY }, (req, res) => {
      let body = ''
      req.on('data', c => { body += c })
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body })
        if (req.url?.startsWith('/big')) { res.writeHead(200); res.end(Buffer.alloc(5000)); return }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ data: { echo: body } }))
      })
    })
    server.listen(0, '127.0.0.1', () => resolve((server!.address() as AddressInfo).port))
  })
}
afterEach(() => new Promise<void>(r => { if (server) server.close(() => r()); else r(); server = null }))

const der = new X509Certificate(TEST_ONLY_CERT).raw
const info = certInfoOf(der)

describe('pinned https to a self-signed admin API', () => {
  it('works out the fingerprints, including the one Satisfactory prints (sha256 of the public key PEM)', () => {
    expect(info.derSha256).toBe(createHash('sha256').update(der).digest('base64'))
    const pem = String(new X509Certificate(TEST_ONLY_CERT).publicKey.export({ type: 'spki', format: 'pem' }))
    expect(info.spkiPemSha256).toBe(createHash('sha256').update(pem).digest('base64'))
    expect(certMatches(info, `SHA256:${info.spkiPemSha256}`)).toBe(true)
    expect(certMatches(info, info.derSha256)).toBe(true)
    expect(certMatches(info, 'SHA256:nope')).toBe(false)
    expect(certMatches(info, '')).toBe(false)
  })

  it('sends the request only after the certificate was accepted, and returns raw bytes', async () => {
    const port = await start()
    const r = await pinnedRequest(`https://127.0.0.1:${port}/api/v1`, {
      headers: { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json' }, body: '{"function":"HealthCheck"}',
      checkCert: c => (certMatches(c, info.spkiPemSha256) ? true : 'wrong'),
    })
    expect(r.status).toBe(200)
    expect(JSON.parse(Buffer.from(r.body).toString()).data.echo).toBe('{"function":"HealthCheck"}')
    expect(r.cert.derSha256).toBe(info.derSha256)
    expect(seen).toEqual([{ method: 'POST', url: '/api/v1', auth: 'Bearer secret-token', body: '{"function":"HealthCheck"}' }])
  })

  it('refuses a certificate the caller does not accept, and the server never sees the token', async () => {
    const port = await start()
    const err = await pinnedRequest(`https://127.0.0.1:${port}/api/v1`, {
      headers: { Authorization: 'Bearer secret-token' }, body: 'x', checkCert: () => 'The certificate changed.',
    }).catch(e => e)
    expect(err).toBeInstanceOf(PinnedHttpsError)
    expect(err.kind).toBe('certificate')
    expect(err.message).toBe('The certificate changed.')
    expect(err.cert.derSha256).toBe(info.derSha256)
    await new Promise(r => setTimeout(r, 50))
    expect(seen).toEqual([])
  })

  it('refuses public hosts and plain http before connecting, and says when nothing answers', async () => {
    const ok = () => true as const
    await expect(pinnedRequest('https://example.com/api', { checkCert: ok })).rejects.toMatchObject({ kind: 'not-allowed' })
    await expect(pinnedRequest('http://127.0.0.1:1/api', { checkCert: ok })).rejects.toMatchObject({ kind: 'not-allowed' })
    const port = await start()
    await new Promise<void>(r => server!.close(() => r()))
    server = null
    await expect(pinnedRequest(`https://127.0.0.1:${port}/api`, { checkCert: ok, timeoutMs: 3000 })).rejects.toMatchObject({ kind: 'offline' })
  })

  it('stops reading an answer bigger than allowed', async () => {
    const port = await start()
    await expect(pinnedRequest(`https://127.0.0.1:${port}/big`, { method: 'GET', checkCert: () => true, maxBytes: 1000 })).rejects.toMatchObject({ kind: 'too-big' })
  })
})
