import { describe, it, expect } from 'vitest'
import { padActions, freshPad, repeatInterval, REPEAT_FIRST_MS, REPEAT_MS, REPEAT_FAST_AFTER_MS, REPEAT_FAST_MS } from './repeat'
import type { PadAction } from './input'

const set = (...a: PadAction[]) => new Set(a)

describe('held buttons', () => {
  it('fires A, B, X, Y, the shoulders and Start once per press', () => {
    for (const a of ['activate', 'back', 'primary', 'secondary', 'prevTab', 'nextTab', 'menu', 'home'] as PadAction[]) {
      const s = freshPad()
      expect(padActions(s, set(a), 0)).toEqual([a])
      expect(padActions(s, set(a), 5000)).toEqual([])
      expect(padActions(s, set(), 5100)).toEqual([])
      expect(padActions(s, set(a), 5200)).toEqual([a])
    }
  })

  it('repeats a held direction: a pause, then steadily', () => {
    const s = freshPad()
    expect(padActions(s, set('down'), 0)).toEqual(['down'])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS - 1)).toEqual([])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS)).toEqual(['down'])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS + REPEAT_MS - 1)).toEqual([])
    expect(padActions(s, set('down'), REPEAT_FIRST_MS + REPEAT_MS)).toEqual(['down'])
  })

  it('speeds up when held a long time (long lists)', () => {
    expect(repeatInterval(100)).toBe(Infinity)
    expect(repeatInterval(REPEAT_FIRST_MS)).toBe(REPEAT_MS)
    expect(repeatInterval(REPEAT_FAST_AFTER_MS)).toBe(REPEAT_FAST_MS)
    const s = freshPad()
    let fired = 0
    for (let t = 0; t <= 3000; t += 10) fired += padActions(s, set('down'), t).length
    // 1 + repeats every 120 ms from 400 to 1600, then every 60 ms to 3000
    expect(fired).toBeGreaterThan(30)
    expect(fired).toBeLessThan(40)
  })

  it('starts over after letting go', () => {
    const s = freshPad()
    padActions(s, set('left'), 0)
    padActions(s, set('left'), 2000)
    expect(padActions(s, set(), 2010)).toEqual([])
    expect(padActions(s, set('left'), 2020)).toEqual(['left'])
    expect(padActions(s, set('left'), 2100)).toEqual([])
  })

  it('handles two directions at once, each on its own clock', () => {
    const s = freshPad()
    expect(padActions(s, set('down'), 0)).toEqual(['down'])
    expect(padActions(s, set('down', 'right'), 200)).toEqual(['right'])
    expect(padActions(s, set('down', 'right'), REPEAT_FIRST_MS)).toEqual(['down'])
    // down is repeating by now too; right's first repeat comes 400 ms after its own press
    expect(padActions(s, set('down', 'right'), 200 + REPEAT_FIRST_MS - 1)).toEqual(['down'])
    expect(padActions(s, set('down', 'right'), 200 + REPEAT_FIRST_MS)).toEqual(['right'])
  })
})
