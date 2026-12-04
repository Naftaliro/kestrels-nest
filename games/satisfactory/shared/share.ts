// Share codes for Satisfactory: the server address (and the join password only when the host
// says so), the game build, and the server's mods with versions, so friends install the same
// ones (players and the server must have the same mods, or the game won't let them in). Never
// the admin password or the API token: they live in the secret store, and the core checks every
// code against it as well. Mods go as source "custom" with their ficsit.app mod reference. Pure.

import type { ShareBundle } from '../../../shared/share/shareCode'
import { SATISFACTORY_GAME_ID } from './constants'
import { MOD_REFERENCE } from './ficsit'

export interface SharedMod { reference: string; version: string; name?: string; requiredOnRemote: boolean }

export function buildShareBundle(o: {
  title?: string
  gameVersion?: string
  address?: string
  port: number
  password?: string
  maxPlayers?: number
  mods: SharedMod[]
}): ShareBundle {
  return {
    v: 1,
    game: SATISFACTORY_GAME_ID,
    ...(o.gameVersion ? { gameVersion: o.gameVersion } : {}),
    ...(o.title ? { title: o.title.slice(0, 80) } : {}),
    mods: o.mods.filter(m => MOD_REFERENCE.test(m.reference)).map(m => ({
      source: 'custom' as const, id: m.reference, version: m.version, side: m.requiredOnRemote ? 'both' as const : 'server' as const, ...(m.name ? { name: m.name.slice(0, 120) } : {}),
    })),
    ...(o.maxPlayers ? { configs: { server: { maxPlayers: o.maxPlayers } } } : {}),
    ...(o.address ? { server: { address: o.address, port: o.port, ...(o.password ? { password: o.password } : {}) } } : {}),
    createdAt: new Date().toISOString(),
  }
}

/** The mods a code asks players to have: reference -> version. */
export function modsFromBundle(b: ShareBundle): Array<{ reference: string; version?: string; name?: string; side: string }> {
  return b.mods.filter(m => m.source === 'custom' && MOD_REFERENCE.test(m.id)).map(m => ({ reference: m.id, ...(m.version ? { version: m.version } : {}), ...(m.name ? { name: m.name } : {}), side: m.side }))
}

export interface ModMatch {
  reference: string
  name?: string
  want?: string
  have?: string
  state: 'ok' | 'missing' | 'different' | 'extra'
}

/** A player's installed mods against a code's: what to add, change or take out to join. */
export function compareMods(want: Array<{ reference: string; version?: string; name?: string; side: string }>, have: Record<string, string>): ModMatch[] {
  const out: ModMatch[] = []
  const wanted = new Set<string>()
  for (const w of want) {
    if (w.side === 'server') continue
    wanted.add(w.reference)
    const h = have[w.reference]
    out.push({ reference: w.reference, ...(w.name ? { name: w.name } : {}), ...(w.version ? { want: w.version } : {}), ...(h ? { have: h } : {}), state: !h ? 'missing' : w.version && h !== w.version ? 'different' : 'ok' })
  }
  for (const [ref, v] of Object.entries(have)) if (!wanted.has(ref) && !want.some(w => w.reference === ref)) out.push({ reference: ref, have: v, state: 'extra' })
  return out
}

/** What a friend sees before using a code, in plain words. */
export function previewLines(b: ShareBundle): string[] {
  const lines: string[] = []
  if (b.server?.address) lines.push(`Server: ${b.server.address}${b.server.port ? `:${b.server.port}` : ''}${b.server.password ? ' (the join password is included)' : ''}`)
  if (b.gameVersion) lines.push(`Game version: ${b.gameVersion}`)
  const mods = modsFromBundle(b)
  const forPlayers = mods.filter(m => m.side !== 'server')
  if (forPlayers.length) lines.push(`Mods every player needs (same versions): ${forPlayers.map(m => `${m.name || m.reference} ${m.version || ''}`.trim()).join(', ')}.`)
  else lines.push('No mods: the plain game joins.')
  lines.push("Join in Satisfactory: Server Manager, Add Server, type the address and port, then the join password if it asks.")
  return lines
}
