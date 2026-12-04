// Nothing the window bundle reaches from core/ui/main.tsx may import Node or Electron main
// modules (fs, path, child_process, node:*...): game descriptors (games/<id>/module.ts) and
// shared code are bundled into the window, and one stray import blanks the page.
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, statSync } from 'fs'
import { builtinModules } from 'module'
import { dirname, join, relative, resolve } from 'path'

const ROOT = resolve(__dirname, '..', '..')
const NODE = new Set([...builtinModules, ...builtinModules.map(m => `node:${m}`), 'electron', 'original-fs'])

function resolveImport(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec)
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(c) && statSync(c).isFile()) return c
  }
  return null
}

// static imports and exports, and dynamic import('...'); type-only imports are erased
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf-8')
  const out: string[] = []
  const re = /(?:^|\n)\s*(import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[2]) continue
    out.push(m[3] || m[4] || m[5])
  }
  return out
}

describe('the window bundle', () => {
  it('reaches no Node or Electron main module from core/ui/main.tsx', () => {
    const start = join(ROOT, 'core', 'ui', 'main.tsx')
    const seen = new Set<string>()
    const bad: string[] = []
    const stack = [start]
    while (stack.length) {
      const f = stack.pop()!
      if (seen.has(f)) continue
      seen.add(f)
      for (const spec of importsOf(f)) {
        if (NODE.has(spec) || NODE.has(spec.split('/')[0])) { bad.push(`${relative(ROOT, f)} imports ${spec}`); continue }
        if (!spec.startsWith('.')) continue
        const r = resolveImport(f, spec)
        if (r && /\.(ts|tsx)$/.test(r)) stack.push(r)
      }
    }
    expect(seen.size).toBeGreaterThan(50)
    // headless mode's browser shim is part of the window bundle, under the same rule
    expect(seen.has(join(ROOT, 'core', 'ui', 'remote', 'install.ts'))).toBe(true)
    expect(bad).toEqual([])
  })
})
