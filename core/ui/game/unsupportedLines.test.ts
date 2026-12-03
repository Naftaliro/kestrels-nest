import { describe, it, expect } from 'vitest'
import { UNSUPPORTED_HEADLINES, PLANNED_HEADLINES, pickLine, fillLine, unsupportedText } from './unsupportedLines'

describe('the "not on your OS" lines', () => {
  it('picks the same line for the same game and tab', () => {
    expect(pickLine(UNSUPPORTED_HEADLINES, 'pz:server:Linux')).toBe(pickLine(UNSUPPORTED_HEADLINES, 'pz:server:Linux'))
  })

  it('fills in every placeholder in every line', () => {
    for (const line of [...UNSUPPORTED_HEADLINES, ...PLANNED_HEADLINES]) {
      const out = fillLine(line, { game: 'Valheim', os: 'Linux', what: 'the dedicated server' })
      expect(out).not.toMatch(/[{}]/)
      expect(out[0]).toBe(out[0].toUpperCase())
    }
  })

  it('says plainly what is unsupported and whether it is planned', () => {
    const t = unsupportedText({ game: 'Valheim', os: 'Linux', area: 'server', level: 'via-wine', note: 'Use the Windows server for now.', tab: 'server' })
    expect(t.facts).toBe("The dedicated server for Valheim isn't supported on Linux.")
    expect(t.planned).toBe(true)
    expect(t.explain).toMatch(/Wine or Proton/)
    expect(t.note).toBe('Use the Windows server for now.')
    expect(unsupportedText({ game: 'X', os: 'macOS', area: 'client', level: 'unsupported', tab: 'launch' }).planned).toBe(false)
  })
})
