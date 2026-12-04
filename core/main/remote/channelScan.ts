// Finds every IPC channel the main process registers, by reading the source: the core's
// ipcMain.handle/on('...') in core/main, each game's ipc.handle('...') (or PZ's scoped
// ipcMain) in games/<id>/main, and the Thunderstore client games' shared handlers. For the
// remote-channel test (a new channel that isn't classified fails it) and the docs table.
// Test-time only; the app never runs this.

import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative, sep } from 'path'

export interface FoundChannel { channel: string; file: string; kind: 'handle' | 'on' }

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (name === 'node_modules' || name === '__tests__' || name === 'ui' || name === 'scripts') continue
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name) && name !== 'preload.ts') out.push(full)
  }
  return out
}

// comments out, strings kept (a channel name is a string)
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/(^|\s)\/\/.*$/, '$1')).join('\n')
}

const REG = /\b(ipcMain|ipc)\.(handle|on)\(\s*'([^']+)'/g
// a registration whose channel isn't a plain string: the scan can't see it, so it's an error
const DYNAMIC = /\b(ipcMain|ipc)\.(handle|on)\(\s*(?!'|\))[^\s)]/g

export function scanChannels(root: string): { found: FoundChannel[]; problems: string[] } {
  const found: FoundChannel[] = []
  const problems: string[] = []
  const rel = (f: string) => relative(root, f).split(sep).join('/')

  // games that use the shared Thunderstore client game get its channels
  const gamesDir = join(root, 'games')
  const gameIds = readdirSync(gamesDir).filter(d => statSync(join(gamesDir, d)).isDirectory() && (() => { try { return statSync(join(gamesDir, d, 'main')).isDirectory() } catch { return false } })())
  const clientGames = gameIds.filter(id => walk(join(gamesDir, id, 'main')).some(f => readFileSync(f, 'utf-8').includes('makeThunderstoreClientGame(')))

  const scan = (file: string, scope: (ch: string, receiver: string) => string[] | null) => {
    const text = stripComments(readFileSync(file, 'utf-8'))
    for (const m of text.matchAll(REG)) {
      const names = scope(m[3], m[1])
      if (!names) { problems.push(`${rel(file)}: ${m[1]}.${m[2]}('${m[3]}') isn't in a known scope`); continue }
      for (const channel of names) found.push({ channel, file: rel(file), kind: m[2] as 'handle' | 'on' })
    }
    for (const m of text.matchAll(DYNAMIC)) {
      // the core's own wrappers that forward a channel they were given (games.ts scopedIpc, PZ's ipc.ts)
      if (/core\/main\/games\.ts$|games\/pz\/main\/ipc\.ts$/.test(rel(file))) continue
      problems.push(`${rel(file)}: ${m[0]}... registers a channel the scan can't read; use a plain '...' name`)
    }
  }

  for (const f of walk(join(root, 'core', 'main'))) {
    const r = rel(f)
    // headless mode's own plumbing wraps ipcMain (bridge.ts) and registers nothing; the desktop
    // client of remote hosts (clientElectron.ts) registers channels like any other core file
    if (r.startsWith('core/main/remote/') && r !== 'core/main/remote/clientElectron.ts') continue
    if (r === 'core/main/mods/thunderstore/clientGame.ts') {
      scan(f, (ch, recv) => (recv === 'ipc' ? clientGames.map(id => `game:${id}:${ch}`) : null))
      continue
    }
    scan(f, (ch, recv) => (recv === 'ipcMain' ? [ch] : null))
  }
  for (const id of gameIds) {
    for (const f of walk(join(gamesDir, id, 'main'))) scan(f, ch => [`game:${id}:${ch}`])
  }
  const seen = new Set<string>()
  return { found: found.filter(c => (seen.has(c.channel) ? false : (seen.add(c.channel), true))), problems }
}
