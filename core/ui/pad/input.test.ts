import { describe, it, expect } from 'vitest'
import { stickDirection, pressedOf, scrollSpeed, scrollDelta, isController, BUTTONS, STICK_PRESS, STICK_RELEASE, SCROLL_MAX, type PadAction, type StickMemory } from './input'

const set = (...a: PadAction[]) => new Set(a)
const pad = (pressed: number[] = [], axes: number[] = [0, 0, 0, 0], values: Record<number, number> = {}) => ({
  mapping: 'standard',
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: values[i] ?? (pressed.includes(i) ? 1 : 0) })),
  axes,
})

describe('controller buttons', () => {
  it('maps every button of the standard layout the app uses', () => {
    expect(pressedOf(pad([0]))).toEqual(set('activate'))
    expect(pressedOf(pad([1]))).toEqual(set('back'))
    expect(pressedOf(pad([2]))).toEqual(set('primary'))
    expect(pressedOf(pad([3]))).toEqual(set('secondary'))
    expect(pressedOf(pad([4, 5]))).toEqual(set('prevTab', 'nextTab'))
    expect(pressedOf(pad([8]))).toEqual(set('home'))
    expect(pressedOf(pad([9]))).toEqual(set('menu'))
    expect(pressedOf(pad([12, 13, 14, 15]))).toEqual(set('up', 'down', 'left', 'right'))
  })

  it('leaves the triggers, stick clicks and the guide button out of the button map', () => {
    for (const i of [6, 7, 10, 11, 16]) expect(BUTTONS[i]).toBeUndefined()
    expect(pressedOf(pad([6, 7, 10, 11, 16]))).toEqual(set())
  })

  it('only listens to pads with the standard layout', () => {
    expect(isController({ mapping: 'standard', buttons: [], axes: [] })).toBe(true)
    expect(isController({ mapping: '', buttons: [], axes: [] })).toBe(false)
    expect(pressedOf({ mapping: '', buttons: [{ pressed: true }], axes: [-1, -1] })).toEqual(set())
    expect(scrollDelta({ mapping: '', buttons: [], axes: [0, 0, 0, 1] }, 16)).toBe(0)
  })
})

describe('left stick', () => {
  it('has a round dead zone', () => {
    expect(stickDirection(0.3, 0.3)).toBeNull()
    // past the line diagonally as well as straight
    expect(stickDirection(0.4, 0.4)).toBe('down')
    expect(stickDirection(STICK_PRESS, 0)).toBe('right')
    expect(stickDirection(STICK_PRESS - 0.01, 0)).toBeNull()
  })

  it('picks the axis pushed most', () => {
    expect(stickDirection(-0.9, 0.3)).toBe('left')
    expect(stickDirection(0.2, -0.95)).toBe('up')
  })

  it('stays pushed until it comes back past the lower line (no flicker)', () => {
    expect(stickDirection(0.45, 0, false)).toBeNull()
    expect(stickDirection(0.45, 0, true)).toBe('right')
    expect(stickDirection(STICK_RELEASE - 0.01, 0, true)).toBeNull()
  })

  it('holds a stick that is pushed at start until it has been let go once', () => {
    const mem: StickMemory = { stick: false }
    expect(pressedOf(pad([], [0, 1]), mem)).toEqual(set())
    expect(pressedOf(pad([], [0, 0.1]), mem)).toEqual(set())
    expect(pressedOf(pad([], [0, 1]), mem)).toEqual(set('down'))
    // and the release line applies from the remembered push
    expect(pressedOf(pad([], [0, 0.4]), mem)).toEqual(set('down'))
    expect(pressedOf(pad([], [0, 0.2]), mem)).toEqual(set())
  })
})

describe('scrolling with the triggers and right stick', () => {
  it('does nothing in the dead zone and goes faster the further it is pressed', () => {
    expect(scrollSpeed(0)).toBe(0)
    expect(scrollSpeed(0.1)).toBe(0)
    const light = scrollSpeed(0.3)
    const half = scrollSpeed(0.6)
    expect(light).toBeGreaterThan(0)
    expect(half).toBeGreaterThan(light)
    expect(scrollSpeed(1)).toBe(SCROLL_MAX)
    expect(scrollSpeed(2)).toBe(SCROLL_MAX)
  })

  it('scrolls down with RT, up with LT, either way with the right stick', () => {
    expect(scrollDelta(pad([7], undefined, { 7: 1 }), 100)).toBeCloseTo(SCROLL_MAX / 10)
    expect(scrollDelta(pad([6], undefined, { 6: 1 }), 100)).toBeCloseTo(-SCROLL_MAX / 10)
    expect(scrollDelta(pad([], [0, 0, 0, 1]), 100)).toBeCloseTo(SCROLL_MAX / 10)
    expect(scrollDelta(pad([], [0, 0, 0, -1]), 100)).toBeCloseTo(-SCROLL_MAX / 10)
    expect(scrollDelta(pad([], [0, 0, 0, 0.2]), 100)).toBe(0)
    // both triggers cancel out
    expect(scrollDelta(pad([6, 7], undefined, { 6: 1, 7: 1 }), 100)).toBe(0)
  })

  it("doesn't jump after a long frame (the window was in the background)", () => {
    expect(scrollDelta(pad([7], undefined, { 7: 1 }), 5000)).toBeCloseTo(SCROLL_MAX / 10)
  })

  it('reads a trigger with no analog value as fully pressed', () => {
    const p = { mapping: 'standard', buttons: Array.from({ length: 8 }, (_, i) => ({ pressed: i === 7 })), axes: [0, 0] }
    expect(scrollDelta(p, 100)).toBeCloseTo(SCROLL_MAX / 10)
  })
})
