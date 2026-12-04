import { describe, it, expect } from 'vitest'
import { dllOverride, loadsNativeFirst, setDllOverride, removeDllOverride, looksLikeUserReg, manualSteps } from './protonFix'

// the shape of a real Proton prefix's user.reg (abridged)
const REG = [
  'WINE REGISTRY Version 2',
  ';; All keys relative to \\\\User\\\\S-1-5-21-0-0-0-1000',
  '',
  '#arch=win64',
  '',
  '[Control Panel\\\\Desktop] 1733250000',
  '#time=1db45b6c0a1b2c3',
  '"FontSmoothing"="2"',
  '',
  '[Software\\\\Wine\\\\DllOverrides] 1733250000',
  '#time=1db45b6c0a1b2c3',
  '"atl100"="native,builtin"',
  '"d3d11"="native"',
  '',
  '[Software\\\\Wine\\\\Fonts] 1733250000',
  '"Codepages"="1252,437"',
  '',
].join('\n')

describe('the Proton mod-loader fix (user.reg)', () => {
  it('adds winhttp after the section header, leaving everything else as it was', () => {
    expect(dllOverride(REG)).toBeUndefined()
    const out = setDllOverride(REG)
    expect(dllOverride(out)).toBe('native,builtin')
    expect(out.split('\n')).toEqual([...REG.split('\n').slice(0, 11), '"winhttp"="native,builtin"', ...REG.split('\n').slice(11)])
    expect(removeDllOverride(out)).toBe(REG)
  })

  it('replaces an existing value, case-insensitively, and keeps CRLF files CRLF', () => {
    const crlf = REG.replace('"d3d11"="native"', '"WinHttp"="builtin"').replace(/\n/g, '\r\n')
    expect(dllOverride(crlf)).toBe('builtin')
    const out = setDllOverride(crlf)
    expect(out).toContain('"winhttp"="native,builtin"\r\n')
    expect(out.split('\r\n').length).toBe(crlf.split('\r\n').length)
    expect(out).not.toMatch(/[^\r]\n/)
  })

  it('adds the section when the prefix has none', () => {
    const bare = 'WINE REGISTRY Version 2\n;; All keys relative to \\\\User\\\\S-1\n\n#arch=win64\n'
    const out = setDllOverride(bare, undefined, undefined, 1_733_250_000_000)
    expect(out.endsWith('[Software\\\\Wine\\\\DllOverrides] 1733250000\n"winhttp"="native,builtin"\n')).toBe(true)
    expect(dllOverride(out)).toBe('native,builtin')
  })

  it("doesn't touch keys with the same name in other sections", () => {
    const other = REG.replace('"Codepages"="1252,437"', '"winhttp"="builtin"')
    expect(dllOverride(other)).toBeUndefined()
    expect(removeDllOverride(other)).toBe(other)
  })

  it('knows native-first values and refuses files that are not a Wine registry', () => {
    expect(loadsNativeFirst('n,b')).toBe(true)
    expect(loadsNativeFirst('native')).toBe(true)
    expect(loadsNativeFirst('builtin,native')).toBe(false)
    expect(loadsNativeFirst(undefined)).toBe(false)
    expect(looksLikeUserReg(REG)).toBe(true)
    expect(() => setDllOverride('hello')).toThrow()
    expect(() => setDllOverride(REG, 'a"b')).toThrow()
  })

  it('gives the manual steps with the exact launch option', () => {
    const s = manualSteps('Lethal Company', 1966720)
    expect(s.join(' ')).toContain('WINEDLLOVERRIDES="winhttp=n,b" %command%')
    expect(s.join(' ')).toContain('protontricks 1966720 winecfg')
  })
})
