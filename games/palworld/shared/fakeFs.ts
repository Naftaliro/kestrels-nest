// A fake directory tree for tests (and for previews in the window): an FsProbe over a map
// of path -> contents. Directories exist implicitly when something is inside them.

import type { FsProbe } from './paths'

export function fakeFs(files: Record<string, string | { size?: number; mtimeMs?: number; text?: string }>, sep: '/' | '\\' = '/'): FsProbe {
  const norm = (p: string) => p.replace(/[\\/]+/g, '/').replace(/\/$/, '')
  const entries = new Map<string, { text?: string; size?: number; mtimeMs?: number }>()
  for (const [p, v] of Object.entries(files)) entries.set(norm(p), typeof v === 'string' ? { text: v, size: v.length } : v)
  const isDir = (p: string) => [...entries.keys()].some(k => k.startsWith(p + '/'))
  void sep
  return {
    exists: p => entries.has(norm(p)) || isDir(norm(p)),
    readText: p => entries.get(norm(p))?.text,
    list: dir => {
      const d = norm(dir)
      const seen = new Map<string, { name: string; isDirectory: boolean; size?: number; mtimeMs?: number }>()
      for (const [k, v] of entries) {
        if (!k.startsWith(d + '/')) continue
        const rest = k.slice(d.length + 1)
        const name = rest.split('/')[0]
        const directory = rest.includes('/')
        if (!seen.has(name)) seen.set(name, { name, isDirectory: directory, ...(directory ? {} : { size: v.size, mtimeMs: v.mtimeMs }) })
      }
      return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
    },
  }
}
