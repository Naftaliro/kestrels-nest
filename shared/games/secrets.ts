// Helpers for GameMain.secretValues: every password, admin/RCON password and token a game
// keeps, so headless redaction (core/main/remote/redact.ts) and "Report a problem"
// (shared/report/scrub.ts) both cut them out. Pure: no Node or Electron.

import type { GameSecrets } from './types'

// every value in a game's secret store (a value that can't be decrypted right now is skipped)
export function storeValues(store: GameSecrets | undefined): string[] {
  if (!store) return []
  const out: string[] = []
  for (const k of store.keys()) {
    try { const v = store.get(k); if (v) out.push(v) } catch { /* locked: it can't leak either */ }
  }
  return out
}

// field names whose string values are secrets (adminPassword, RCONPassword, cluster_token,
// a saved login's password), not hasPassword (a boolean) or passwordKey (a store key's name)
const SECRET_FIELD = /(pass(word|wd)?|secret|token|api_?key)$/i

// the string values of password-like fields anywhere in a plain object (a saved friend's
// server, a join record, a profile's ini settings)
export function secretFieldValues(value: unknown, depth = 0): string[] {
  if (!value || typeof value !== 'object' || depth > 16) return []
  const out: string[] = []
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string') { if (v && SECRET_FIELD.test(k)) out.push(v) } else out.push(...secretFieldValues(v, depth + 1))
  }
  return out
}

// what secretValues returns: no empties, nothing too short to be a secret, no repeats
export function secretSet(values: Iterable<string | null | undefined>): string[] {
  return [...new Set([...values].filter((v): v is string => typeof v === 'string' && v.trim().length >= 4))]
}
