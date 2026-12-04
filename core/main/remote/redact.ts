// Secrets stay on the host (docs/HEADLESS.md "Roles"). What the headless server sends to
// browsers goes through here:
//   - every event (server log lines, progress, alerts) for every device, and every answer for
//     view-only devices: each secret value the app keeps (game passwords in its secret stores,
//     passwords in PZ's server profiles, Discord webhook links) is cut out wherever it shows up,
//     and any Discord webhook link is masked
//   - view-only devices also get password-like fields emptied (adminPassword, RCONPassword,
//     token, a webhook link...), whether or not the app knows the value as a secret
// The window never needs a secret to show a screen: the app's own screens get masked values
// already; this is the second line for what a game hands over as it is.
// No Electron in here.

import { scrubWebhooks } from '../../../shared/notify/webhook'

export const HIDDEN = '••••••'

// field names whose string values are secrets: adminPassword, RCONPassword, Password,
// clusterToken, steamWebApiKey, discordWebhook, webhookUrl. Not hasPassword (a boolean),
// not passwordKey (the name of a stored secret, not the secret)
const SECRET_FIELD = /(pass(word|wd)?|secret|token|api_?key|webhook(_?url)?)$/i

// values shorter than this would cut half of every line ("1", "yes")
const MIN_SECRET = 4
const MAX_DEPTH = 64

function cut(text: string, secrets: string[]): string {
  let out = text
  for (const s of secrets) if (out.includes(s)) out = out.split(s).join(HIDDEN)
  return out.includes('discord') ? scrubWebhooks(out) : out
}

// the secrets, longest first (a password that holds another one goes as a whole)
export function secretList(values: Iterable<string>): string[] {
  return [...new Set([...values].filter(v => typeof v === 'string' && v.length >= MIN_SECRET))].sort((a, b) => b.length - a.length)
}

// A copy of value without the secrets; viewOnly: password-like fields emptied too
export function redactForRemote(value: unknown, secrets: string[], viewOnly: boolean): unknown {
  const seen = new WeakMap<object, unknown>()
  const walk = (v: unknown, key: string | null, depth: number): unknown => {
    if (typeof v === 'string') {
      if (viewOnly && key !== null && v && SECRET_FIELD.test(key)) return HIDDEN
      return cut(v, secrets)
    }
    if (!v || typeof v !== 'object' || depth > MAX_DEPTH) return v
    if (seen.has(v)) return seen.get(v)
    if (Array.isArray(v)) {
      const out: unknown[] = []
      seen.set(v, out)
      for (const x of v) out.push(walk(x, null, depth + 1))
      return out
    }
    if (v instanceof Map) {
      const out = new Map()
      seen.set(v, out)
      for (const [k, x] of v) out.set(k, walk(x, typeof k === 'string' ? k : null, depth + 1))
      return out
    }
    if (v instanceof Set) {
      const out = new Set()
      seen.set(v, out)
      for (const x of v) out.add(walk(x, null, depth + 1))
      return out
    }
    const proto = Object.getPrototypeOf(v)
    // Dates, bytes, errors and the like go as they are (the wire format knows them)
    if (proto !== Object.prototype && proto !== null) {
      if (v instanceof Error) {
        const e = new Error(cut(v.message, secrets))
        e.name = v.name
        return e
      }
      return v
    }
    const out: Record<string, unknown> = {}
    seen.set(v, out)
    for (const [k, x] of Object.entries(v)) out[k] = walk(x, k, depth + 1)
    return out
  }
  return walk(value, null, 0)
}
