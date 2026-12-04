// Talking to a server's HTTPS API from the main side: the core's pinned HTTPS (the server's
// certificate is self-signed, so it's pinned instead of trusted blindly), the app's token and
// passwords from the secret store, and signing in (claiming the server the first time).
//
// Which certificate is the right one: the fingerprint the server printed in its own log this
// run (the app started it and reads its output, so that's first-hand), else the one stored the
// last time ("trust on first use"). A certificate that matches neither is refused before
// anything (a password, the token) is sent, and the Server tab says so.

import type { CoreContext } from '../../../shared/games/types'
import { certMatches, pinnedRequest, PinnedHttpsError } from '../../../core/main/net/pinnedHttps'
import { createSatisfactoryApi, ensureAdmin, SfApiError, type SatisfactoryApi, type SfTransport } from '../shared/api'
import { adminKeyOf, joinKeyOf, tokenKeyOf, type StoredServer } from '../shared/storedServer'
import { isIpv4 } from '../shared/launch'
import { getServer, saveServer } from './store'

/** Fingerprints the running servers printed this run (server.ts fills it in). */
export const logFingerprints = new Map<string, string>()

/** The address the app reaches the API on: this PC, or the one address the server listens on. */
export function apiHost(s: Pick<StoredServer, 'bindAddress'>): string {
  return s.bindAddress && isIpv4(s.bindAddress) && s.bindAddress !== '0.0.0.0' ? s.bindAddress : '127.0.0.1'
}

const CERT_CHANGED = "The server answered with a security certificate the app doesn't know, so the app didn't send it anything. If you reinstalled or reset the server, press \"Trust the server's new certificate\" on the Server tab while it runs."

function pinnedTransport(ctx: CoreContext, id: string, maxBytes: number): SfTransport {
  return async (req) => {
    const s = getServer(ctx, id)
    try {
      const r = await pinnedRequest(`https://${apiHost(s)}:${s.port}/api/v1`, {
        method: 'POST', headers: req.headers, body: req.body, timeoutMs: req.timeoutMs ?? 10_000, maxBytes,
        checkCert: (cert) => {
          const fromLog = logFingerprints.get(id)
          const expected = fromLog || s.certPin
          if (expected && !certMatches(cert, expected)) return CERT_CHANGED
          // first contact, or the server made a new certificate and said so in its log
          if (s.certPin !== cert.spkiPemSha256) saveServer(ctx, { ...getServer(ctx, id), certPin: cert.spkiPemSha256 })
          return true
        },
      })
      return { status: r.status, headers: r.headers, body: r.body }
    } catch (e) {
      if (e instanceof PinnedHttpsError) {
        const kind = e.kind === 'certificate' ? 'certificate' : e.kind === 'timeout' ? 'timeout' : e.kind === 'too-big' ? 'bad-response' : 'offline'
        throw new SfApiError(kind, kind === 'offline' ? "The server's API isn't answering (it may still be starting)." : e.message)
      }
      throw e
    }
  }
}

/** The API of one server with the given token (undefined: none; default: the stored one). */
export function apiFor(ctx: CoreContext, id: string, o: { token?: string | null; timeoutMs?: number; maxBytes?: number } = {}): SatisfactoryApi {
  const stored = () => { try { return ctx.secrets?.get(tokenKeyOf(id)) } catch { return undefined } }
  return createSatisfactoryApi({
    transport: pinnedTransport(ctx, id, o.maxBytes ?? 16 * 1024 * 1024),
    token: () => (o.token === null ? undefined : o.token ?? stored()),
    ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
  })
}

export function adminPasswordOf(ctx: CoreContext, id: string): string {
  if (!ctx.secrets) throw new Error("The app can't keep passwords on this PC, so it can't set up the server.")
  return ctx.secrets.getOrCreate(adminKeyOf(id), 20)
}

export function joinPasswordOf(ctx: CoreContext, id: string): string {
  try { return ctx.secrets?.get(joinKeyOf(id)) || '' } catch { return '' }
}

/**
 * Signed in as admin: the stored token, else the admin password, else (a server nobody has
 * claimed yet) the server is claimed with its name, the admin password and the join password.
 */
export async function connectAdmin(ctx: CoreContext, id: string): Promise<{ api: SatisfactoryApi; claimedNow: boolean }> {
  const s = getServer(ctx, id)
  const storedToken = (() => { try { return ctx.secrets?.get(tokenKeyOf(id)) } catch { return undefined } })()
  const join = joinPasswordOf(ctx, id)
  const r = await ensureAdmin(t => apiFor(ctx, id, { token: t ?? null }), {
    ...(storedToken ? { storedToken } : {}), adminPassword: adminPasswordOf(ctx, id), serverName: s.name, ...(join ? { joinPassword: join } : {}),
  })
  if (r.token !== storedToken) ctx.secrets?.set(tokenKeyOf(id), r.token)
  if (r.claimedNow || !s.claimed) {
    const now = getServer(ctx, id)
    const pending = { ...(now.pending || {}) }
    // a claim sets the name and the join password already
    if (r.claimedNow) { delete pending.rename; delete pending.joinPassword }
    saveServer(ctx, { ...now, claimed: true, pending: Object.keys(pending).length ? pending : undefined } as StoredServer)
  }
  return { api: apiFor(ctx, id, { token: r.token }), claimedNow: r.claimedNow }
}
