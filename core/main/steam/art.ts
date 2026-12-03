// Steam's own pictures of a game, from its library cache on this PC, so the library shows the
// real header and capsule art for installed games (and a Mocha placeholder for the rest).
// Steam keeps them in <steam>/appcache/librarycache: older clients as <appid>_header.jpg,
// newer ones in a folder per app (<appid>/header.jpg, sometimes one folder deeper).

import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import type { FsLike } from './locations'

export interface GameArtFiles {
  header?: string
  capsule?: string
  hero?: string
}

const NAMES: Record<keyof GameArtFiles, string[]> = {
  header: ['header.jpg', 'library_header.jpg'],
  capsule: ['library_600x900.jpg', 'library_capsule.jpg'],
  hero: ['library_hero.jpg'],
}

export function findLibraryArt(steamRoots: string[], appId: number, fs: FsLike, listDir: (p: string) => string[] = safeList): GameArtFiles {
  const out: GameArtFiles = {}
  for (const root of steamRoots) {
    const cache = join(root, 'appcache', 'librarycache')
    for (const kind of Object.keys(NAMES) as Array<keyof GameArtFiles>) {
      if (out[kind]) continue
      for (const name of NAMES[kind]) {
        const flat = join(cache, `${appId}_${name}`)
        if (fs.exists(flat)) { out[kind] = flat; break }
        const dir = join(cache, String(appId))
        if (fs.exists(join(dir, name))) { out[kind] = join(dir, name); break }
        // one level deeper (a hash-named folder)
        const sub = listDir(dir).map(d => join(dir, d, name)).find(p => fs.exists(p))
        if (sub) { out[kind] = sub; break }
      }
    }
  }
  return out
}

function safeList(p: string): string[] {
  try { return readdirSync(p).filter(n => { try { return statSync(join(p, n)).isDirectory() } catch { return false } }) } catch { return [] }
}

// a picture as a data: URL the window can show (the page's CSP allows data: images). Small
// files only: these are a few hundred KB at most
export function imageDataUrl(path: string | undefined): string | undefined {
  if (!path) return undefined
  try {
    if (statSync(path).size > 4 * 1024 * 1024) return undefined
    const type = path.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'
    return `data:${type};base64,${readFileSync(path).toString('base64')}`
  } catch { return undefined }
}
