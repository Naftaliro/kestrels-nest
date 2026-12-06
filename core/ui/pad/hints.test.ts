import { describe, it, expect } from 'vitest'
import { hintsFor, shortName, HINT_NAME_MAX, type HintContext } from './hints'

const base: HintContext = { focus: 'button', modal: false, back: null, x: null, y: null, tabs: false, scroll: false, view: 'library', steamKeyboard: false }
const say = (c: Partial<HintContext>) => hintsFor({ ...base, ...c }).map(h => `${h.glyphs.join(h.joiner || '/')} ${h.label}`)

describe('controller hints', () => {
  it('always says how to move and select, and how to get to Settings', () => {
    expect(say({})).toEqual(['dpad Move', 'A Select', 'menu Settings'])
  })

  it('names what A does to the control in front of you', () => {
    expect(say({ focus: 'text' })).toContain('A Type')
    expect(say({ focus: 'select' })).toContain('A Choose')
    expect(say({ focus: 'toggle' })).toContain('A Turn on or off')
    expect(say({ focus: 'none' })).toContain('A Select')
  })

  it('says left and right adjust a slider instead of A', () => {
    const h = say({ focus: 'range' })
    expect(h).toContain('dpadX Adjust')
    expect(h.some(x => x.startsWith('A '))).toBe(false)
  })

  it('says B closes a dialog, and keeps Start and View out of dialogs', () => {
    expect(say({ modal: true, view: 'game' })).toEqual(['dpad Move', 'A Select', 'B Close'])
  })

  it('says where B goes back to on a page', () => {
    expect(say({ back: 'back', view: 'game' })).toContain('B Back')
    expect(say({ back: 'library', view: 'settings' })).toContain('B Library')
    expect(say({ back: null }).some(x => x.startsWith('B '))).toBe(false)
  })

  it('names X and Y by the buttons they press, once each', () => {
    expect(say({ x: 'Play', y: 'Share' })).toEqual(expect.arrayContaining(['X Play', 'Y Share']))
    expect(say({ x: 'Play', y: 'Play' }).filter(h => h.endsWith('Play'))).toEqual(['X Play'])
  })

  it('shows tabs and scrolling only when there are some', () => {
    expect(say({ tabs: true, scroll: true })).toEqual(expect.arrayContaining(['LB/RB Tabs', 'LT/RT Scroll']))
    expect(say({}).some(h => h.includes('Tabs') || h.includes('Scroll'))).toBe(false)
  })

  it("points at Steam's keyboard in a text field under Steam", () => {
    expect(say({ focus: 'text', steamKeyboard: true })).toContain('steam+X Keyboard')
    expect(say({ focus: 'text', steamKeyboard: false }).some(h => h.includes('Keyboard'))).toBe(false)
    expect(say({ focus: 'button', steamKeyboard: true }).some(h => h.includes('Keyboard'))).toBe(false)
  })

  it('offers a message with a button under View, before the library', () => {
    expect(say({ view: 'game', message: true })).toContain('view Go to message')
    expect(say({ view: 'game', message: true })).not.toContain('view Library')
    expect(say({ view: 'library', message: true })).toContain('view Go to message')
    expect(say({ modal: true, message: true }).some(h => h.includes('message'))).toBe(false)
  })

  it('offers the library outside it, and Start closes Settings in Settings', () => {
    expect(say({ view: 'game' })).toContain('view Library')
    expect(say({ view: 'library' }).some(h => h.includes('view'))).toBe(false)
    expect(say({ view: 'settings' })).toContain('menu Close settings')
  })

  it('keeps names short and tidy', () => {
    expect(shortName('  Get it\n on   Steam ')).toBe('Get it on Steam')
    expect(shortName('')).toBeNull()
    expect(shortName(null)).toBeNull()
    const long = shortName("Let Kestrel's Nest manage the suite mods")!
    expect(long.length).toBeLessThanOrEqual(HINT_NAME_MAX)
    expect(long.endsWith('…')).toBe(true)
  })
})
