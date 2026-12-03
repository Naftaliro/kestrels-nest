// Share codes for Terraria: the address (and the join password only when the host says so),
// which kind of server it is, the version, and for a modded server the exact mod list
// (Workshop ids with versions), so friends can have everything before they join. Pure.

import type { ShareBundle, ShareMod } from '../../../shared/share/shareCode'
import { TERRARIA_GAME_ID, VARIANT_LABEL, type Variant } from './constants'

export interface TerrariaShareExtra {
  variant: Variant
  /** tModLoader release ("2026.10.3.1") */
  tml?: string
  world?: { name: string; difficulty?: string; size?: string }
}

export function buildShareBundle(o: {
  title: string
  variant: Variant
  version?: string
  tml?: string
  address?: string
  port: number
  password?: string
  motd?: string
  mods: ShareMod[]
  world?: TerrariaShareExtra['world']
}): ShareBundle {
  const extra: TerrariaShareExtra = { variant: o.variant, ...(o.tml ? { tml: o.tml } : {}), ...(o.world ? { world: o.world } : {}) }
  return {
    v: 1,
    game: TERRARIA_GAME_ID,
    ...(o.version ? { gameVersion: o.version } : {}),
    title: o.title.slice(0, 80),
    mods: o.variant === 'tmodloader' ? o.mods : [],
    ...(o.motd ? { configs: { serverconfig: { motd: o.motd.slice(0, 200) } } } : {}),
    ...(o.address ? { server: { address: o.address, port: o.port, ...(o.password ? { password: o.password } : {}) } } : {}),
    extra,
    createdAt: new Date().toISOString(),
  }
}

/** The extra part of a code, checked (anyone can make a code). */
export function readExtra(b: ShareBundle): TerrariaShareExtra {
  const e = (b.extra && typeof b.extra === 'object' ? b.extra : {}) as Record<string, unknown>
  const w = e.world && typeof e.world === 'object' ? e.world as Record<string, unknown> : null
  return {
    variant: e.variant === 'tmodloader' ? 'tmodloader' : 'vanilla',
    ...(typeof e.tml === 'string' && /^\d{4}\.\d{1,2}\.\d{1,3}\.\d{1,3}$/.test(e.tml) ? { tml: e.tml } : {}),
    ...(w && typeof w.name === 'string' ? { world: { name: w.name.slice(0, 40), ...(typeof w.difficulty === 'string' ? { difficulty: w.difficulty.slice(0, 20) } : {}), ...(typeof w.size === 'string' ? { size: w.size.slice(0, 20) } : {}) } } : {}),
  }
}

/** Mod names a code would turn on in the player's tModLoader (the ones it has a name for). */
export function enabledNamesFrom(b: ShareBundle, nameOfWorkshopId: (id: string) => string | undefined): { names: string[]; unknown: ShareMod[] } {
  const names: string[] = []
  const unknown: ShareMod[] = []
  for (const m of b.mods) {
    const n = m.source === 'workshop' ? nameOfWorkshopId(m.id) : (/^[A-Za-z0-9_]{1,64}$/.test(m.id) ? m.id : undefined)
    if (n) names.push(n)
    else unknown.push(m)
  }
  return { names: [...new Set(names)], unknown }
}

/** What a friend sees before using a code, in plain words. */
export function previewLines(b: ShareBundle, o: { haveTml?: boolean } = {}): string[] {
  const x = readExtra(b)
  const lines: string[] = []
  lines.push(`${VARIANT_LABEL[x.variant]} Terraria${b.gameVersion ? ` ${b.gameVersion}` : ''}${x.tml ? ` (tModLoader ${x.tml})` : ''}.`)
  if (b.server?.address) lines.push(`Server: ${b.server.address}${b.server.port ? `:${b.server.port}` : ''}${b.server.password ? ' (the join password is included)' : ''}`)
  if (x.world) lines.push(`World: ${x.world.name}${x.world.size ? `, ${x.world.size}` : ''}${x.world.difficulty ? `, ${x.world.difficulty}` : ''}.`)
  const motd = (b.configs?.serverconfig as Record<string, unknown> | undefined)?.motd
  if (typeof motd === 'string' && motd) lines.push(`Message of the day: ${motd}`)
  if (x.variant === 'tmodloader') {
    if (b.mods.length) {
      lines.push(`Mods (${b.mods.length}): ${b.mods.slice(0, 12).map(m => `${m.name || m.id}${m.version ? ` ${m.version}` : ''}`).join(', ')}${b.mods.length > 12 ? '...' : ''}.`)
      lines.push('Your tModLoader gets the same list turned on (your own list is backed up first). Mods you don\'t have yet download when you join the server.')
    } else lines.push('No mods: the server runs tModLoader without any.')
    if (o.haveTml === false) lines.push('You need tModLoader (free on Steam) to join this server.')
    lines.push('Join in tModLoader: Multiplayer, Join via IP.')
  } else {
    lines.push('Join in Terraria: Multiplayer, Join via IP.')
  }
  return lines
}
