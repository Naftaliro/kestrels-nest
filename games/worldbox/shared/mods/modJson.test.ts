import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { compareVersions, parseModJson, stripLenientJson, toNmlUid } from './modJson'
import { FIXTURES, HAS_REPO, REPO_ROOT } from './testUtil'

describe('toNmlUid', () => {
  it.skipIf(!HAS_REPO)('matches the UIDs NML wrote for the suite (WORLDBOX_SUITE_DIR)', () => {
    const records = JSON.parse(readFileSync(path.join(FIXTURES, 'mod_compile_records.sample.json'), 'utf8')) as Record<string, unknown>
    const repoUids = new Set<string>()
    for (const dir of ['mods', 'expansions']) {
      for (const folder of readdirSync(path.join(REPO_ROOT, dir)).filter(f => !f.includes('.'))) {
        repoUids.add(parseModJson(readFileSync(path.join(REPO_ROOT, dir, folder, 'mod.json'), 'utf8')).uid)
      }
    }
    expect(repoUids.size).toBe(11)
    // every record NML wrote on a real install is one of ours, under the UID we compute
    for (const uid of Object.keys(records)) expect(repoUids.has(uid)).toBe(true)
    expect(toNmlUid('dev.3hz.worldbox.suitehub')).toBe('DEV_3HZ_WORLDBOX_SUITEHUB')
  })

  it('replaces punctuation and spaces, keeps non-Latin letters', () => {
    expect(toNmlUid('Some Author.My-Mod v2')).toBe('SOME_AUTHOR_MY_MOD_V2')
    expect(toNmlUid('作者.模组')).toBe('作者_模组')
    expect(toNmlUid('é.ß')).toBe('É_SS')
  })
})

describe('parseModJson', () => {
  it('falls back to author.name when there is no GUID', () => {
    const d = parseModJson('{"name":"Cool Mod","author":"Bob","version":"1.2"}')
    expect(d.uid).toBe('BOB_COOL_MOD')
    expect(d.guid).toBeUndefined()
  })

  it('accepts comments, trailing commas, a BOM and any key case', () => {
    const d = parseModJson('﻿{\n // note\n "Name": "x", "AUTHOR": "y", /* c */ "dependencies": ["a.b",],\n}')
    expect(d.name).toBe('x')
    expect(d.author).toBe('y')
    expect(d.dependencies).toEqual(['A_B'])
  })

  it('keeps URLs with // inside strings', () => {
    expect(stripLenientJson('{"RepoUrl":"https://x.y/z"}')).toBe('{"RepoUrl":"https://x.y/z"}')
  })

  it('reads ModType as a number or a name', () => {
    expect(parseModJson('{"name":"a","author":"b","ModType":2}').modType).toBe('BEPINEX')
    expect(parseModJson('{"name":"a","author":"b","ModType":"resource_pack"}').modType).toBe('RESOURCE_PACK')
    expect(parseModJson('{"name":"a","author":"b"}').modType).toBe('NEOMOD')
  })

  it('rejects non-objects', () => {
    expect(() => parseModJson('[]')).toThrow()
    expect(() => parseModJson('nope')).toThrow()
  })
})

describe('compareVersions', () => {
  it('compares numerically', () => {
    expect(compareVersions('0.10.0', '0.9.1')).toBe(1)
    expect(compareVersions('v1.2', '1.2.0')).toBe(0)
    expect(compareVersions('1.2.1.1', '1.2.1')).toBe(1)
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1)
  })
})
