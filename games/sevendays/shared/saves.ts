// Where a server's world is, inside its data folder (-UserDataFolder), as the V3.4 server lays
// it out (checked on the real server):
//   Saves/<world>/<save name>/   main.ttw (+ .bak), players.xml, Region/, decoration.7dt, ...
//   Saves/serveradmin.xml        admins, bans, whitelist
//   GeneratedWorlds/<world>/     a random (RWG) world the server made
//   serverconfig.xml             the app keeps it here too
// <world> is GameWorld (Navezgane, Pregen06k01...) or, for RWG, the name the server gives the
// generated world; <save name> is GameName. Pure: the main side lists folders through a probe.

import { ADMIN_FILE, GENERATED_WORLDS_DIR, SAVES_DIR, SERVER_CONFIG_FILE } from './constants'

export interface SaveProbe {
  /** Folder names inside a folder ([] when it doesn't exist). */
  dirs(path: string): string[]
  exists(path: string): boolean
  /** ms since epoch, or null. */
  mtime(path: string): number | null
}

export interface SaveLocation {
  world: string
  game: string
  /** Relative to the data folder, forward slashes. */
  saveDir: string
  /** The generated world's folder (RWG only). */
  generatedDir?: string
  modifiedAtMs: number | null
}

const rel = (...p: string[]) => p.join('/')

/**
 * The save the server loads: Saves/<GameWorld>/<GameName>, or for a random world, the newest
 * Saves/<any world>/<GameName> whose world was generated here.
 */
export function findSave(join: (...p: string[]) => string, dataDir: string, values: Record<string, string>, fs: SaveProbe): SaveLocation | null {
  const game = values.GameName || 'MyGame'
  const world = values.GameWorld || 'Navezgane'
  const savesRoot = join(dataDir, SAVES_DIR)
  const located = (w: string): SaveLocation | null => {
    const dir = join(savesRoot, w, game)
    if (!fs.exists(join(dir, 'main.ttw'))) return null
    const gen = fs.exists(join(dataDir, GENERATED_WORLDS_DIR, w)) ? rel(GENERATED_WORLDS_DIR, w) : undefined
    return { world: w, game, saveDir: rel(SAVES_DIR, w, game), ...(gen ? { generatedDir: gen } : {}), modifiedAtMs: fs.mtime(join(dir, 'main.ttw')) }
  }
  if (world.toUpperCase() !== 'RWG') return located(world)
  const generated = new Set(fs.dirs(join(dataDir, GENERATED_WORLDS_DIR)))
  const found = fs.dirs(savesRoot).filter(w => generated.has(w)).map(located).filter((x): x is SaveLocation => !!x)
  return found.sort((a, b) => (b.modifiedAtMs ?? 0) - (a.modifiedAtMs ?? 0))[0] ?? null
}

/** What a snapshot of a server holds, relative to its data folder. */
export function snapshotEntries(loc: SaveLocation | null): string[] {
  return [
    ...(loc ? [loc.saveDir] : []),
    ...(loc?.generatedDir ? [loc.generatedDir] : []),
    rel(SAVES_DIR, ADMIN_FILE),
    SERVER_CONFIG_FILE,
  ]
}

/** Every save in a data folder (world + save name), for the Saves tab. */
export function listSaves(join: (...p: string[]) => string, dataDir: string, fs: SaveProbe): Array<{ world: string; game: string; modifiedAtMs: number | null }> {
  const root = join(dataDir, SAVES_DIR)
  const out: Array<{ world: string; game: string; modifiedAtMs: number | null }> = []
  for (const w of fs.dirs(root)) {
    for (const g of fs.dirs(join(root, w))) {
      if (fs.exists(join(root, w, g, 'main.ttw'))) out.push({ world: w, game: g, modifiedAtMs: fs.mtime(join(root, w, g, 'main.ttw')) })
    }
  }
  return out.sort((a, b) => (b.modifiedAtMs ?? 0) - (a.modifiedAtMs ?? 0))
}
