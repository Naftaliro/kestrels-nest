// Review L1: a share code's setting names and values can't add lines or sections to a friend's
// BepInEx .cfg file (CR/LF, '=' or brackets in a key).
import { describe, it, expect } from 'vitest'
import { bundleProblem, encodeShareCode, decodeShareCode, type ShareBundle } from './shareCode'
import { parseCfg, serializeCfg, setValue } from '../mods/thunderstore/bepinexCfg'

const withConfig = (values: Record<string, unknown>): ShareBundle => ({ v: 1, game: 'valheim', mods: [], configs: { 'com.x': values as never } })

describe('setting names and values in a share code', () => {
  it('refuses a key that would inject a new section', async () => {
    const evil = withConfig({ 'General.A = 1\n[Server]\nFoo': false })
    expect(bundleProblem(evil)).toMatch(/setting name/)
    // also through a real code (made by someone else's tool)
    const code = await encodeShareCode(withConfig({ 'General.A': true })).then(c => c)
    expect((await decodeShareCode(code)).ok).toBe(true)
  })

  it('refuses =, brackets, comment marks and control characters in keys, and line breaks in values', () => {
    for (const k of ['A=B', '[Server]', 'General.A]', 'General.#x', 'General.;x', 'a\tb', 'a\rb']) expect(bundleProblem(withConfig({ [k]: 1 })), k).not.toBeNull()
    expect(bundleProblem(withConfig({ 'General.A': 'one\ntwo' }))).not.toBeNull()
    expect(bundleProblem(withConfig({ 'General.A': ['ok', 'two\r\nlines'] }))).not.toBeNull()
  })

  it('still takes ordinary BepInEx keys', () => {
    expect(bundleProblem(withConfig({ 'General.Enable Mod': true, 'Server Settings.Max players (1-10)': 5, 'General.Name': 'Bob\'s "server"', 'X.List': ['a', 'b'] }))).toBeNull()
  })

  it('the .cfg writer refuses such a key or section itself', () => {
    const doc = parseCfg('[General]\nA = 1\n')
    expect(() => setValue(doc, 'General', 'A = 1\n[Server]\nFoo', 'false')).toThrow()
    expect(() => setValue(doc, 'General', 'B=C', 'x')).toThrow()
    expect(() => setValue(doc, 'Gen]\n[Other', 'B', 'x')).toThrow()
    expect(serializeCfg(setValue(doc, 'General', 'B', 'x'))).toMatch(/^\[General\]\nA = 1\n+B = x\n$/)
  })
})
