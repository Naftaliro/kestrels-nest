import { describe, it, expect } from 'vitest'
import { nextMode, MOUSE_SLOP, type ModeState } from './mode'

const pad: ModeState = { mode: 'pad' }

describe('controller, mouse or keyboard', () => {
  it('turns to the controller when it is used', () => {
    expect(nextMode({ mode: 'pointer' }, { kind: 'pad' })).toEqual({ mode: 'pad' })
    expect(nextMode({ mode: 'keys' }, { kind: 'pad' })).toEqual({ mode: 'pad' })
  })

  it('keeps the same object when nothing changes (no needless redraws)', () => {
    expect(nextMode(pad, { kind: 'pad' })).toBe(pad)
    const pointer: ModeState = { mode: 'pointer' }
    expect(nextMode(pointer, { kind: 'mousedown' })).toBe(pointer)
    expect(nextMode(pointer, { kind: 'mousemove', x: 5, y: 5 })).toBe(pointer)
  })

  it('needs the mouse to really move before it takes over', () => {
    let s = nextMode(pad, { kind: 'mousemove', x: 100, y: 100 })
    expect(s.mode).toBe('pad')
    s = nextMode(s, { kind: 'mousemove', x: 103, y: 102 })
    expect(s.mode).toBe('pad')
    s = nextMode(s, { kind: 'mousemove', x: 100 + MOUSE_SLOP, y: 100 })
    expect(s.mode).toBe('pointer')
  })

  it('forgets where the mouse was each time the controller is used again', () => {
    let s = nextMode(pad, { kind: 'mousemove', x: 100, y: 100 })
    s = nextMode(s, { kind: 'pad' })
    expect(s.anchor).toBeUndefined()
    // first sight of the mouse after that only marks where it is
    expect(nextMode(s, { kind: 'mousemove', x: 500, y: 500 }).mode).toBe('pad')
  })

  it('hands over at once on a click, wheel or touch', () => {
    expect(nextMode(pad, { kind: 'mousedown' }).mode).toBe('pointer')
    expect(nextMode(pad, { kind: 'wheel' }).mode).toBe('pointer')
    expect(nextMode(pad, { kind: 'touch' }).mode).toBe('pointer')
  })

  it('hands over to the keyboard on a real key', () => {
    expect(nextMode(pad, { kind: 'key', key: 'Tab', trusted: true, inTextField: false }).mode).toBe('keys')
    expect(nextMode(pad, { kind: 'key', key: 'ArrowDown', trusted: true, inTextField: false }).mode).toBe('keys')
    expect(nextMode(pad, { kind: 'key', key: 'a', trusted: true, inTextField: false }).mode).toBe('keys')
  })

  it('ignores the keys the app sends itself, and Shift or Ctrl alone', () => {
    expect(nextMode(pad, { kind: 'key', key: 'Escape', trusted: false, inTextField: false })).toBe(pad)
    expect(nextMode(pad, { kind: 'key', key: 'Shift', trusted: true, inTextField: false })).toBe(pad)
    expect(nextMode(pad, { kind: 'key', key: 'Control', trusted: true, inTextField: false })).toBe(pad)
  })

  it("keeps the controller while typing in a field (Steam's on-screen keyboard types real keys)", () => {
    for (const key of ['a', 'Z', '7', ' ', 'Backspace', 'Enter']) {
      expect(nextMode(pad, { kind: 'key', key, trusted: true, inTextField: true }), key).toBe(pad)
    }
    // leaving the field with Tab is the keyboard again
    expect(nextMode(pad, { kind: 'key', key: 'Tab', trusted: true, inTextField: true }).mode).toBe('keys')
  })
})
