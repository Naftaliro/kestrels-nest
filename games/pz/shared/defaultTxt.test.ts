import { describe, it, expect } from 'vitest'
import { parseDefaultTxt, writeDefaultTxt } from './defaultTxt'

const B41 = 'VERSION = 1,\r\n\r\nmods\r\n{\r\n    mod = Hydrocraft,\r\n    mod = tsarslib,\r\n}\r\n\r\nmaps\r\n{\r\n    map = Muldraugh, KY,\r\n}\r\n'
const B42 = 'VERSION = 1,\n\nmods\n{\n    mod = \\ModManager,\n    mod = \\tsarslib,\n    mod = \\Authentic Z - Current,\n}\n\nmaps\n{\n}\n'

describe('Zomboid/mods/default.txt', () => {
  it('reads both builds\' styles', () => {
    expect(parseDefaultTxt(B41)).toEqual({ mods: ['Hydrocraft', 'tsarslib'], backslash: false })
    expect(parseDefaultTxt(B42)).toEqual({ mods: ['ModManager', 'tsarslib', 'Authentic Z - Current'], backslash: true })
    expect(parseDefaultTxt('')).toEqual({ mods: [], backslash: null })
    expect(parseDefaultTxt('VERSION = 1,\n\nmods\n{\n}\n')).toEqual({ mods: [], backslash: null })
  })

  it('writes a new mod list in the file\'s own style and keeps everything else', () => {
    const out = writeDefaultTxt(B41, ['tsarslib', 'Brita'])
    expect(out).toBe('VERSION = 1,\r\n\r\nmods\r\n{\r\n    mod = tsarslib,\r\n    mod = Brita,\r\n}\r\n\r\nmaps\r\n{\r\n    map = Muldraugh, KY,\r\n}\r\n')
    expect(parseDefaultTxt(writeDefaultTxt(B42, ['A'])).mods).toEqual(['A'])
    expect(writeDefaultTxt(B42, ['A'])).toContain('mod = \\A,')
  })

  it('writes Vanilla as an empty mods block', () => {
    const out = writeDefaultTxt(B42, [])
    expect(out).toBe('VERSION = 1,\n\nmods\n{\n}\n\nmaps\n{\n}\n')
    // and back again: an empty file says nothing about the style, so the build decides
    expect(writeDefaultTxt(out, ['A'], { build: 'b41' })).toContain('    mod = A,')
    expect(writeDefaultTxt(out, ['A'], { build: 'b42' })).toContain('    mod = \\A,')
  })

  it('makes the file when there is none, and never doubles an id or a backslash', () => {
    expect(writeDefaultTxt(null, ['\\A', 'B'], { build: 'b42' })).toBe('VERSION = 1,\n\nmods\n{\n    mod = \\A,\n    mod = \\B,\n}\n\nmaps\n{\n}\n')
    expect(parseDefaultTxt('mods\n{\n mod = A,\n mod = A,\n}\n').mods).toEqual(['A'])
  })
})
