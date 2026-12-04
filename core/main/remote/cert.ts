// The self-signed certificate headless mode uses when it listens on the LAN (--lan): an ECDSA
// P-256 key and an X.509 v3 certificate for this machine's names and addresses, made with
// Node's crypto (no OpenSSL needed on the box). Kept in <userData>/remote/tls (key 0600) and
// made again when it's close to expiring or the names changed. Its SHA-256 fingerprint is
// printed in the terminal at start and with every pairing code, so the user can check that the
// certificate the browser shows is this one (and not someone's in between). No Electron.

import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { isIP } from 'net'
import { join } from 'path'

// ── a little DER ────────────────────────────────────────────────────────────

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  for (let x = n; x > 0; x >>= 8) bytes.unshift(x & 0xff)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag]), len(body.length), body])
const seq = (...parts: Buffer[]) => tlv(0x30, Buffer.concat(parts))
const set = (...parts: Buffer[]) => tlv(0x31, Buffer.concat(parts))
const ctx = (n: number, body: Buffer, constructed = true) => tlv((constructed ? 0xa0 : 0x80) | n, body)
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0x00]))
const octets = (b: Buffer) => tlv(0x04, b)
const bits = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]))
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'))

function integer(b: Buffer): Buffer {
  let i = 0
  while (i < b.length - 1 && b[i] === 0) i++
  const v = b.subarray(i)
  return tlv(0x02, v[0] & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v)
}

function oid(dotted: string): Buffer {
  const p = dotted.split('.').map(Number)
  const out = [40 * p[0] + p[1]]
  for (const n of p.slice(2)) {
    const chunk: number[] = [n & 0x7f]
    for (let x = n >> 7; x > 0; x >>= 7) chunk.unshift((x & 0x7f) | 0x80)
    out.push(...chunk)
  }
  return tlv(0x06, Buffer.from(out))
}

function time(d: Date): Buffer {
  const y = d.getUTCFullYear()
  const p = (n: number) => String(n).padStart(2, '0')
  const s = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
  // UTCTime until 2049, GeneralizedTime after (RFC 5280)
  return y < 2050 ? tlv(0x17, Buffer.from(`${String(y).slice(2)}${s}`)) : tlv(0x18, Buffer.from(`${y}${s}`))
}

function ipBytes(ip: string): Buffer | null {
  const v = isIP(ip)
  if (v === 4) return Buffer.from(ip.split('.').map(Number))
  if (v !== 6) return null
  const [head, tail] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = tail !== undefined && tail ? tail.split(':') : []
  const fill = ip.includes('::') ? Array(8 - h.length - t.length).fill('0') : []
  const groups = [...h, ...fill, ...t]
  if (groups.length !== 8) return null
  return Buffer.concat(groups.map(g => { const b = Buffer.alloc(2); b.writeUInt16BE(parseInt(g || '0', 16)); return b }))
}

// ── the certificate ─────────────────────────────────────────────────────────

export interface CertOptions {
  commonName: string
  dnsNames: string[]
  ips: string[]
  days?: number
  now?: Date
}

export interface Cert {
  keyPem: string
  certPem: string
  fingerprint: string
}

export function makeSelfSigned(o: CertOptions): Cert {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return certFor(privateKey, publicKey.export({ type: 'spki', format: 'der' }) as Buffer, o)
}

function certFor(privateKey: KeyObject, spki: Buffer, o: CertOptions): Cert {
  const now = o.now || new Date()
  const notBefore = new Date(now.getTime() - 5 * 60_000)
  const notAfter = new Date(now.getTime() + (o.days ?? 397) * 24 * 3600_000)
  const ecdsaSha256 = seq(oid('1.2.840.10045.4.3.2'))
  const name = seq(set(seq(oid('2.5.4.3'), utf8(o.commonName.slice(0, 64)))), set(seq(oid('2.5.4.10'), utf8("Kestrel's Nest headless"))))
  const san = [
    ...[...new Set(o.dnsNames.map(d => d.toLowerCase()))].filter(d => /^[a-z0-9.-]{1,253}$/.test(d)).map(d => ctx(2, Buffer.from(d, 'ascii'), false)),
    ...[...new Set(o.ips)].map(ipBytes).filter((b): b is Buffer => !!b).map(b => ctx(7, b, false)),
  ]
  const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value))
  const extensions = seq(
    ext('2.5.29.19', true, seq()), // basicConstraints: not a CA
    ext('2.5.29.15', true, tlv(0x03, Buffer.from([0x07, 0x80]))), // keyUsage: digitalSignature
    ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))), // extKeyUsage: serverAuth
    ext('2.5.29.17', false, seq(...san)), // subjectAltName
    ext('2.5.29.14', false, octets(createHash('sha1').update(spki).digest())), // subjectKeyIdentifier
  )
  const serial = randomBytes(16)
  serial[0] &= 0x7f
  const tbs = seq(ctx(0, integer(Buffer.from([2]))), integer(serial), ecdsaSha256, name, seq(time(notBefore), time(notAfter)), name, spki, ctx(3, extensions))
  const signature = sign('sha256', tbs, privateKey)
  const der = seq(tbs, ecdsaSha256, bits(signature))
  const certPem = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  return { keyPem, certPem, fingerprint: new X509Certificate(certPem).fingerprint256 }
}

// The stored certificate when it still covers these names and has 30+ days left, else a new
// one (with a new key). `fresh` says which happened, so the start can say "new certificate"
export function loadOrMakeCert(dir: string, o: CertOptions): Cert & { fresh: boolean } {
  const keyFile = join(dir, 'key.pem')
  const certFile = join(dir, 'cert.pem')
  const now = o.now || new Date()
  if (existsSync(keyFile) && existsSync(certFile)) {
    try {
      const certPem = readFileSync(certFile, 'utf-8')
      const keyPem = readFileSync(keyFile, 'utf-8')
      const x = new X509Certificate(certPem)
      const left = new Date(x.validTo).getTime() - now.getTime()
      const covers = [...o.dnsNames.map(d => `DNS:${d.toLowerCase()}`), ...o.ips.filter(i => isIP(i)).map(i => `IP Address:${i}`)]
      const san = (x.subjectAltName || '').toLowerCase()
      const ipSan = (x.subjectAltName || '').split(', ').filter(s => s.startsWith('IP Address:')).map(s => s.toLowerCase())
      const ok = covers.every(c => c.startsWith('IP Address:') ? ipSan.some(s => sameIp(s.slice(11), c.slice(11))) : san.includes(c.toLowerCase()))
      if (left > 30 * 24 * 3600_000 && ok && x.checkPrivateKey(createPrivateKey(keyPem))) return { keyPem, certPem, fingerprint: x.fingerprint256, fresh: false }
    } catch { /* unreadable: make a new one */ }
  }
  const c = makeSelfSigned(o)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(`${keyFile}.tmp`, c.keyPem, { mode: 0o600 })
  renameSync(`${keyFile}.tmp`, keyFile)
  writeFileSync(`${certFile}.tmp`, c.certPem, { mode: 0o644 })
  renameSync(`${certFile}.tmp`, certFile)
  return { ...c, fresh: true }
}

function sameIp(a: string, b: string): boolean {
  const x = ipBytes(a.trim())
  const y = ipBytes(b.trim())
  return !!x && !!y && x.equals(y)
}
