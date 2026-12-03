// Mod profile helpers every game shares: names, share codes for a profile, and ranking the
// suspects a game's log heuristics found. Pure (runs in main, the window and tests).

import type { ShareBundle } from '../share/shareCode'
import { validModId, SHARE_LIMITS } from '../share/shareCode'
import type { ProfileSpec, Suspect } from './types'
import { VANILLA } from './types'

export const MAX_PROFILE_NAME = 80

// a profile name as the user typed it, or why it can't be one
export function cleanProfileName(name: unknown): { name: string } | { error: string } {
  if (typeof name !== 'string') return { error: 'Give it a name.' }
  // control characters and line breaks never belong in a name
  const n = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!n) return { error: 'Give it a name.' }
  if (n.length > MAX_PROFILE_NAME) return { error: `Keep it under ${MAX_PROFILE_NAME} characters.` }
  if (n.toLowerCase() === VANILLA || n.toLowerCase() === 'no mods') return { error: '"Vanilla" is always there already; pick another name.' }
  return { name: n }
}

// "Base", "Base (2)", "Base (3)"... the first that isn't taken (case doesn't matter)
export function uniqueName(base: string, taken: string[]): string {
  const used = new Set(taken.map(t => t.toLowerCase()))
  const b = base.slice(0, MAX_PROFILE_NAME - 5)
  if (!used.has(b.toLowerCase())) return b
  for (let i = 2; i < 1000; i++) {
    const n = `${b} (${i})`
    if (!used.has(n.toLowerCase())) return n
  }
  return `${b} (${Date.now()})`
}

export function copyName(of: string, taken: string[]): string {
  return uniqueName(`${of} copy`, taken)
}

// ── share codes for a profile ────────────────────────────────────────────────

export interface ProfileBundleExtra {
  kind: 'profile'
}

export function isProfileBundle(b: ShareBundle): boolean {
  const x = b.extra as Partial<ProfileBundleExtra> | undefined
  return !!x && typeof x === 'object' && x.kind === 'profile'
}

export function specToBundle(gameId: string, spec: ProfileSpec): ShareBundle {
  return {
    v: 1,
    game: gameId,
    title: spec.name,
    mods: spec.mods.map(m => ({
      source: m.source, id: m.source === 'workshop' && m.workshopId ? m.workshopId : m.id, side: 'client' as const,
      ...(m.version ? { version: m.version } : {}),
      // the mod's own id goes in the name slot for Workshop items (one item can hold several mods)
      name: m.source === 'workshop' ? `${m.id}${m.enabled ? '' : ' (off)'}` : `${m.name || m.id}${m.enabled ? '' : ' (off)'}`,
    })),
    ...(spec.configs && Object.keys(spec.configs).length ? { configs: spec.configs } : {}),
    extra: { kind: 'profile' } satisfies ProfileBundleExtra,
    createdAt: new Date().toISOString(),
  }
}

// a bundle back into a spec (the bundle was checked by decodeShareCode already; this checks
// what the profile part needs)
export function bundleToSpec(b: ShareBundle): { spec: ProfileSpec } | { error: string } {
  if (!isProfileBundle(b)) return { error: "That code isn't a mod profile." }
  if (b.mods.length > SHARE_LIMITS.maxMods) return { error: 'That profile has too many mods.' }
  const mods: ProfileSpec['mods'] = []
  for (const m of b.mods) {
    if (!validModId(m.source, m.id)) return { error: `"${String(m.id).slice(0, 60)}" isn't a valid mod id.` }
    const raw = m.name || ''
    const enabled = !raw.endsWith(' (off)')
    const name = enabled ? raw : raw.slice(0, -6)
    if (m.source === 'workshop') {
      // id = the Workshop item, name = the mod id inside it
      if (!name || !/^[A-Za-z0-9_.\- +'&()\[\]]{1,120}$/.test(name)) return { error: 'A Workshop mod in the code has no mod id.' }
      mods.push({ id: name, workshopId: m.id, enabled, source: 'workshop', ...(m.version ? { version: m.version } : {}) })
    } else {
      mods.push({ id: m.id, name: name || m.id, enabled, source: m.source, ...(m.version ? { version: m.version } : {}) })
    }
  }
  const named = cleanProfileName(b.title || 'Shared profile')
  const configs: Record<string, Record<string, string>> = {}
  for (const [file, values] of Object.entries(b.configs || {})) {
    configs[file] = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]))
  }
  return { spec: { name: 'name' in named ? named.name : 'Shared profile', mods, ...(Object.keys(configs).length ? { configs } : {}) } }
}

// ── suspects ────────────────────────────────────────────────────────────────

// the same mod found by several rules: one entry, scores added, reasons and evidence merged
export function mergeSuspects(list: Suspect[], maxEvidence = 5): Suspect[] {
  const by = new Map<string, Suspect>()
  for (const s of list) {
    const k = s.modId.toLowerCase()
    const cur = by.get(k)
    if (!cur) { by.set(k, { ...s, reasons: [...new Set(s.reasons)], evidence: s.evidence.slice(0, maxEvidence) }); continue }
    cur.score += s.score
    cur.reasons = [...new Set([...cur.reasons, ...s.reasons])]
    cur.evidence = [...new Set([...cur.evidence, ...s.evidence])].slice(0, maxEvidence)
  }
  return [...by.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
}
