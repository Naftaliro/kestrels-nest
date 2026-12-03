import { describe, it, expect } from 'vitest'
import { stickDirection, padActions, freshPad, pressedOf, isController, REPEAT_FIRST_MS, REPEAT_MS, type PadAction } from './gamepad'

const set = (...a: PadAction[]) => new Set(a)

describe('controller', () => {
  it('reads the stick as a direction outside the dead zone', () => {
    expect(stickDirection(0.1, -0.2)).toBeNull()
    expect(stickDirection(0.9, 0.2)).toBe('right')
    expect(stickDirection(-0.7, 0.65)).toBe('left')
    expect(stickDirection(0.2, -0.95)).toBe('up')
    expect(stickDirection(0, 0.8)).toBe('down')
  })

  it('maps the standard layout: A, B, shoulders, d-pad and stick', () => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false }))
    buttons[0].pressed = true
    buttons[5].pressed = true
    buttons[12].pressed = true
    expect(pressedOf({ mapping: 'standard', buttons, axes: [0, 0] })).toEqual(set('activate', 'nextTab', 'up'))
    expect(pressedOf({ mapping: 'standard', buttons: buttons.map(() => ({ pressed: false })), axes: [-1, 0] })).toEqual(set('left'))
  })

  it('leaves wheels, pedals and flight sticks alone', () => {
    // a racing wheel base as Chromium reports it: no mapping, an axis resting at -1
    const wheel = { mapping: '', buttons: [{ pressed: false }], axes: [0.23, -0.99997, -1, -0.99997] }
    expect(isController(wheel)).toBe(false)
    expect(pressedOf(wheel)).toEqual(set())
  })

  it('ignores the stick until it has been at rest once', () => {
    const armed = { stick: false }
    const pad = (y: number) => ({ mapping: 'standard', buttons: [], axes: [0, y] })
    expect(pressedOf(pad(-1), armed)).toEqual(set())
    expect(pressedOf(pad(0), armed)).toEqual(set())
    expect(pressedOf(pad(-1), armed)).toEqual(set('up'))
  })

  it('fires once per press for A and B', () => {
    const s = freshPad()
    expect(padActions(s, set('activate'), 0)).toEqual(['activate'])
    expect(padActions(s, set('activate'), 1000)).toEqual([])
    expect(padActions(s, set(), 1100)).toEqual([])
    expect(padActions(s, set('activate'), 1200)).toEqual(['activate'])
  })

  it('repeats a held direction like a held key', () => {
    const s = freshPad()
    expect(padActions(s, set('down'), 0)).toEqual(['down'])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS - 1)).toEqual([])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS)).toEqual(['down'])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS + REPEAT_MS - 1)).toEqual([])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS + REPEAT_MS)).toEqual(['down'])
  })
})

describe('controller switch', () => {
  it('is on unless turned off', async () => {
    const { controllerOn, setControllerSupport, controllerSupport } = await import('./gamepad')
    expect(controllerOn(null)).toBe(true)
    expect(controllerOn({})).toBe(true)
    expect(controllerOn({ controllerSupport: true })).toBe(true)
    expect(controllerOn({ controllerSupport: false })).toBe(false)
    setControllerSupport(false)
    expect(controllerSupport()).toBe(false)
    setControllerSupport(true)
    expect(controllerSupport()).toBe(true)
  })
})
