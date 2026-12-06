import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writeFileAtomic, writeJsonAtomic } from './fsAtomic'

let root = ''
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }) })

describe('writeFileAtomic', () => {
  it('writes, making the folder, and replaces what was there', () => {
    root = mkdtempSync(join(tmpdir(), 'kn-atomic-'))
    const p = join(root, 'a', 'b', 'settings.ini')
    writeFileAtomic(p, 'one')
    writeFileAtomic(p, 'two')
    expect(readFileSync(p, 'utf-8')).toBe('two')
    expect(readdirSync(join(root, 'a', 'b'))).toEqual(['settings.ini'])
    writeJsonAtomic(join(root, 'x.json'), { a: 1 })
    expect(readFileSync(join(root, 'x.json'), 'utf-8')).toBe('{\n  "a": 1\n}')
  })

  it('leaves nothing next to it when the swap fails', () => {
    root = mkdtempSync(join(tmpdir(), 'kn-atomic-'))
    // a folder where the file goes: the rename onto it fails on every system
    mkdirSync(join(root, 'ServerSettings.ini'))
    expect(() => writeFileAtomic(join(root, 'ServerSettings.ini'), 'x')).toThrow()
    expect(readdirSync(root)).toEqual(['ServerSettings.ini'])
    expect(statSync(join(root, 'ServerSettings.ini')).isDirectory()).toBe(true)
  })

  it('the mode is there from the start (Linux)', () => {
    if (process.platform === 'win32') return
    root = mkdtempSync(join(tmpdir(), 'kn-atomic-'))
    writeFileAtomic(join(root, 'token'), 'secret', { mode: 0o600 })
    expect(statSync(join(root, 'token')).mode & 0o777).toBe(0o600)
  })
})
