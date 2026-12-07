// The GitHub workflows that build releases: text someone else chooses (a tag name, a branch,
// a manual run's inputs) never goes into a script as ${{ ... }}, where it would be run as
// shell code; it goes through the environment instead (review R2-L2).

import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { BRAND } from '../../../shared/brand'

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
  // release.yml reads shared/brand.ts with grep/sed; a change to how a line there is written
  // (say, a type note after the value) must not make the release think a value is missing
  it('release.yml reads the signer, the release key and the releases setting out of brand.ts as they are', () => {
    const yml = readFileSync(join(DIR, 'release.yml'), 'utf8')
    const brand = readFileSync(join(__dirname, '..', '..', '..', 'shared', 'brand.ts'), 'utf8').split(/\r?\n/)
    // a POSIX ERE as used here (\s, groups, {n}) reads the same as a JS regex
    const sedValue = (field: string) => {
      const m = new RegExp(`sed -nE "s/(\\^\\\\s\\*${field}: [^"]+?)/\\\\1/p" shared/brand\\.ts`).exec(yml)
      expect(m, `release.yml reads ${field} with sed`).toBeTruthy()
      const re = new RegExp(m![1])
      return brand.map(l => re.exec(l)).find(Boolean)?.[1]
    }
    const grepMatches = (field: string) => {
      const m = new RegExp(`grep -qE "(\\^\\\\s\\*${field}:[^"]*)" shared/brand\\.ts`).exec(yml)
      expect(m, `release.yml checks ${field} with grep`).toBeTruthy()
      const re = new RegExp(m![1])
      return brand.some(l => re.test(l))
    }
    expect(sedValue('releaseSigner')).toBe(BRAND.releaseSigner)
    expect(sedValue('checksumsKey')).toBe(BRAND.checksumsKey)
    expect(grepMatches('checksumsKey')).toBe(BRAND.checksumsKey !== null)
    expect(grepMatches('releases')).toBe(BRAND.releases === null)
  })

  it('the check sees one', () => {
    const lines = scriptLines('    steps:\n      - name: x\n        run: |\n          gh release create "${{ github.ref_name }}"\n      - run: echo ${{ inputs.unsigned }}\n')
    expect(lines.filter(l => CHOSEN_BY_OTHERS.test(l.text)).map(l => l.line)).toEqual([4, 5])
  })
})
