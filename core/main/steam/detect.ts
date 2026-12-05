// Finding a game from its descriptor alone: Steam's library list, the app's manifest (which
// folder, which build, which branch) and the game's marker files. Every game gets this for
// free; a game's own detect() can do more (a folder the user picked, Proton prefixes).

import { join } from 'path'
import { existsSync, readFileSync } from 'fs'
import type { GameDescriptor, GameInstall, HostPlatform } from '../../../shared/games/types'
import { parseAcf } from '../../../shared/steam/acf'
import { steamLibraries } from './steamcmd'
import { findProtonPrefix, type FsLike } from './locations'
import { realFs } from './realFs'

export function hasMarker(dir: string, markers: string[] | undefined): boolean {
  if (!markers?.length) return existsSync(dir)
  return markers.some(m => existsSync(join(dir, m)))
}

// The install of one Steam app in these libraries, checked against the markers
export function findSteamApp(libraries: string[], appId: number, fallbackFolder: string | undefined, markers: string[] | undefined): GameInstall | null {
  for (const lib of libraries) {
    const manifestPath = join(lib, 'steamapps', `appmanifest_${appId}.acf`)
    let folder = fallbackFolder
    let buildId: string | undefined
    if (existsSync(manifestPath)) {
      try {
        const m = parseAcf(readFileSync(manifestPath, 'utf-8'))
        if (m?.installDir) folder = m.installDir
        buildId = m?.buildId
      } catch { /* an unreadable manifest: try the usual folder */ }
    }
    if (!folder) continue
    const dir = join(lib, 'steamapps', 'common', folder)
    if (hasMarker(dir, markers)) return { dir, library: lib, ...(buildId ? { buildId } : {}) }
  }
  return null
}

export async function detectFromDescriptor(game: GameDescriptor, os: HostPlatform, libraries?: string[], fs: FsLike = realFs): Promise<GameInstall | null> {
  const libs = libraries ?? await steamLibraries().catch(() => [])
  const client = game.steamAppId ? findSteamApp(libs, game.steamAppId, game.detect?.steamFolder, game.detect?.markers?.[os]) : null
  const server = game.serverSteamAppId ? findSteamApp(libs, game.serverSteamAppId, undefined, game.detect?.serverMarkers?.[os]) : null
  if (!client && !server) return null
  if (!client) return { dir: server!.dir, library: server!.library, serverDir: server!.dir, serverOnly: true }
  // Linux: a Windows build played through Proton keeps its saves and configs in its prefix
  const proton = os === 'linux' && game.steamAppId ? findProtonPrefix(libs, game.steamAppId, fs, client.library) : null
  return { ...client, ...(server ? { serverDir: server.dir } : {}), ...(proton ? { proton } : {}) }
}
