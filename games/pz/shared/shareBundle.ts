// Project Zomboid server packs as share codes. A Knox server pack (.pzpack) can carry fix mods
// (files) and the host's full settings, so it stays a file; a share code is the part a player
// needs to join: Workshop items, the Mods= and Map= order, the address and the build. The
// code's bundle turns back into a pack without fix mods or host settings, which the player
// side (client.ts) already knows how to use, so nothing downstream changes.

import type { ShareBundle } from '../../../shared/share/shareCode'
import { PACK_FORMAT, PACK_VERSION, validatePack, type ServerPack } from './serverPack'

interface PzExtra {
  // Mods= (mod ids, load order) and Map= as the host's server uses them
  mods: string[]
  maps: string[]
  build: 'b41' | 'b42'
  branch?: string
  buildId?: string
  // fix mods the host's pack had: a code can't carry them, the player is told to get the pack
  fixMods?: string[]
}

export function packToBundle(pack: ServerPack, title?: string): ShareBundle {
  const extra: PzExtra = {
    mods: pack.mods,
    maps: pack.maps,
    build: pack.server.build,
    ...(pack.server.game?.branch ? { branch: pack.server.game.branch } : {}),
    ...(pack.server.game?.buildId ? { buildId: pack.server.game.buildId } : {}),
    ...(pack.localMods.length ? { fixMods: pack.localMods.map(m => m.name || m.folder) } : {}),
  }
  return {
    v: 1,
    game: 'pz',
    ...(pack.server.game?.version ? { gameVersion: pack.server.game.version } : {}),
    title: title || pack.server.name,
    mods: pack.workshopItems.map(w => ({ source: 'workshop' as const, id: w.workshopId, side: 'both' as const, name: w.name })),
    server: {
      address: pack.server.address || '',
      port: pack.server.port,
      ...(pack.server.password ? { password: pack.server.password } : {}),
    },
    extra,
    createdAt: pack.createdAt,
  }
}

// null + why when the bundle can't be a PZ pack
export function bundleToPack(bundle: ShareBundle): { pack: ServerPack; fixMods: string[] } | { error: string } {
  if (bundle.game !== 'pz') return { error: "That code is for another game." }
  const extra = (bundle.extra || {}) as Partial<PzExtra>
  if (!bundle.server?.address) return { error: "That code has no server address in it." }
  if (bundle.mods.some(m => m.source !== 'workshop')) return { error: "That code has mods Project Zomboid can't get from the Workshop." }
  const strings = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string') ? v as string[] : []
  const pack: ServerPack = {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    createdAt: bundle.createdAt || new Date().toISOString(),
    server: {
      name: (bundle.title || 'Shared server').slice(0, 100),
      address: bundle.server.address,
      port: bundle.server.port ?? 16261,
      ...(bundle.server.password ? { password: bundle.server.password } : {}),
      build: extra.build === 'b41' ? 'b41' : 'b42',
      ...((extra.branch || extra.buildId || bundle.gameVersion) ? {
        game: {
          ...(extra.branch ? { branch: extra.branch } : {}),
          ...(extra.buildId ? { buildId: extra.buildId } : {}),
          ...(bundle.gameVersion ? { version: bundle.gameVersion } : {}),
        },
      } : {}),
    },
    workshopItems: bundle.mods.map(m => ({ workshopId: m.id, name: m.name || m.id })),
    mods: strings(extra.mods),
    maps: strings(extra.maps),
    localMods: [],
  }
  const errors = validatePack(pack)
  if (errors.length) return { error: errors.join(' ') }
  return { pack, fixMods: strings(extra.fixMods) }
}
