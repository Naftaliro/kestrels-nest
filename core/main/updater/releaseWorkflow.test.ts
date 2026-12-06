// The GitHub workflows that build releases: text someone else chooses (a tag name, a branch,
// a manual run's inputs) never goes into a script as ${{ ... }}, where it would be run as
// shell code; it goes through the environment instead (review R2-L2).

import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'

const DIR = join(__dirname, '..', '..', '..', '.github', 'workflows')
const CHOSEN_BY_OTHERS = /\$\{\{[^}]*\b(github\.(ref_name|ref|head_ref|base_ref|event)\b|inputs\.)/

// every line of every run: script, with where it is
function scriptLines(text: string): { line: number; text: string }[] {
  const lines = text.split(/\r?\n/)
  const out: { line: number; text: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i])
    if (!m) continue
    if (m[2] && !/^[|>][-+]?$/.test(m[2])) { out.push({ line: i + 1, text: m[2] }); continue }
    const indent = m[1].length
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() && lines[j].length - lines[j].trimStart().length <= indent) break
      out.push({ line: j + 1, text: lines[j] })
    }
  }
  return out
}

describe('release and CI workflows', () => {
  const files = readdirSync(DIR).filter(f => /\.ya?ml$/.test(f))
  it('finds the workflows', () => {
    expect(files).toContain('release.yml')
  })
  for (const f of files) {
    it(`${f}: no tag, branch or input pasted into a script`, () => {
      const bad = scriptLines(readFileSync(join(DIR, f), 'utf8')).filter(l => CHOSEN_BY_OTHERS.test(l.text))
      expect(bad.map(b => `${f}:${b.line}: ${b.text.trim()}`)).toEqual([])
    })
  }
  it('the check sees one', () => {
    const lines = scriptLines('    steps:\n      - name: x\n        run: |\n          gh release create "${{ github.ref_name }}"\n      - run: echo ${{ inputs.unsigned }}\n')
    expect(lines.filter(l => CHOSEN_BY_OTHERS.test(l.text)).map(l => l.line)).toEqual([4, 5])
  })
})
