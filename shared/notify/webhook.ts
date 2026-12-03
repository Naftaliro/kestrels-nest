// Discord webhook links: which ones we accept, and how they're shown. A webhook link is a
// secret (anyone with it can post in the channel), so it is never logged, never put in a share
// code and only ever shown masked. Pure: no Node, Electron or DOM.

const HOSTS = ['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com', 'canary.discordapp.com', 'ptb.discordapp.com']

// https://discord.com/api/webhooks/<id>/<token>, optionally /api/v10/webhooks/..., nothing else
// (no query: ?wait or ?thread_id would change what we post; no user:pass@, no port)
const PATH = /^\/api(?:\/v\d{1,2})?\/webhooks\/(\d{15,25})\/([\w-]{20,100})\/?$/

export interface ParsedWebhook {
  id: string
  token: string
  // the link as we store and use it: https://discord.com/api/webhooks/<id>/<token>
  url: string
}

export function parseWebhookUrl(raw: unknown): ParsedWebhook | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text || text.length > 300 || /\s/.test(text)) return null
  let u: URL
  try { u = new URL(text) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return null
  if (!HOSTS.includes(u.hostname.toLowerCase())) return null
  const m = PATH.exec(u.pathname)
  if (!m) return null
  return { id: m[1], token: m[2], url: `https://${u.hostname.toLowerCase()}/api/webhooks/${m[1]}/${m[2]}` }
}

export function isWebhookUrl(raw: unknown): boolean {
  return parseWebhookUrl(raw) !== null
}

// What the window shows instead of the link: the channel's webhook number cut short and the
// last 4 characters of the token, enough to tell two apart
export function maskWebhook(raw: string): string {
  const p = parseWebhookUrl(raw)
  if (!p) return 'discord.com/api/webhooks/…'
  return `discord.com/api/webhooks/${p.id.slice(0, 4)}…/••••${p.token.slice(-4)}`
}

// Why a pasted link isn't accepted, in plain words (null: it's fine)
export function webhookProblem(raw: string): string | null {
  const text = raw.trim()
  if (!text) return 'Paste the webhook link from Discord.'
  if (parseWebhookUrl(text)) return null
  if (/^http:\/\//i.test(text)) return 'The link has to start with https://'
  if (!/discord(app)?\.com/i.test(text)) return "That isn't a Discord link. It should start with https://discord.com/api/webhooks/"
  if (/\?|#/.test(text)) return 'Paste the link without anything after it (no ? or #).'
  return "That doesn't look like a webhook link. In Discord: channel settings, Integrations, Webhooks, Copy Webhook URL."
}

// Every webhook-looking link in a text replaced by its masked form (logs, error messages,
// diagnostics), so a token can't leak through them
export function scrubWebhooks(text: string): string {
  return text.replace(/https?:\/\/[\w.-]*discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/[^\s"'<>)]+/gi, m => maskWebhook(m))
}
