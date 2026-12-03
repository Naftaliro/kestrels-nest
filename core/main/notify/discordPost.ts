// The one place a Discord webhook gets an https POST. Only links that pass the webhook check
// are posted to (https, Discord's own hosts, /api/webhooks/<id>/<token>), the answer is read
// up to a few KB, and the link never shows up in an error or a log line.

import https from 'https'
import { parseWebhookUrl } from '../../../shared/notify/webhook'
import { BRAND } from '../../../shared/brand'
import type { PostFn, PostResult } from './discordQueue'

// Discord says how long to wait in seconds (header) or in the JSON body (retry_after, seconds)
export function retryAfterOf(header: string | string[] | undefined, body: string): number | undefined {
  const h = Array.isArray(header) ? header[0] : header
  const fromHeader = h !== undefined ? Number(h) : NaN
  if (Number.isFinite(fromHeader) && fromHeader >= 0) return Math.min(fromHeader * 1000, 10 * 60_000)
  try {
    const j = JSON.parse(body) as { retry_after?: unknown }
    if (typeof j.retry_after === 'number' && j.retry_after >= 0) return Math.min(j.retry_after * 1000, 10 * 60_000)
  } catch { /* not JSON */ }
  return undefined
}

export const httpsWebhookPost: PostFn = (url, body) => {
  const parsed = parseWebhookUrl(url)
  if (!parsed) return Promise.resolve({ status: 400, error: 'not a webhook link' })
  return new Promise<PostResult>(resolve => {
    let done = false
    const finish = (r: PostResult) => { if (!done) { done = true; resolve(r) } }
    const req = https.request(parsed.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': BRAND.userAgent },
    }, res => {
      let data = ''
      res.setEncoding('utf8')
      res.on('data', (c: string) => { if (data.length < 4096) data += c })
      res.on('end', () => finish({ status: res.statusCode || 0, ...(res.statusCode === 429 ? { retryAfterMs: retryAfterOf(res.headers['retry-after'], data) } : {}) }))
      res.on('error', () => finish({ status: 0, error: 'the answer broke off' }))
    })
    // the error text can't contain the link: only its code is kept
    req.on('error', (e: NodeJS.ErrnoException) => finish({ status: 0, error: e.code || 'network error' }))
    req.setTimeout(10_000, () => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })))
    req.end(body)
  })
}
