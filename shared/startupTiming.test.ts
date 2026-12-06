import { describe, it, expect } from 'vitest'
import { startupLine, windowMarks } from './startupTiming'

describe('startup timing line', () => {
  it('puts the window\'s wall-clock times on the main process\'s clock', () => {
    expect(windowMarks({ firstPaint: 1_000_900.4, shell: 1_001_000, library: 1_001_250 }, 1_000_000)).toEqual({ firstPaint: 900, shell: 1000, library: 1250 })
  })

  it('leaves out what isn\'t a sane time', () => {
    expect(windowMarks(null, 0)).toEqual({})
    expect(windowMarks('x', 0)).toEqual({})
    // before the start, not a number, hours later
    expect(windowMarks({ firstPaint: 999, shell: 'soon', library: 1000 + 4_000_000 }, 1000)).toEqual({})
  })

  it('lists the marks in the order they happened', () => {
    const line = startupLine({ code: 180.2, ready: 300, window: 320, setup: 410, loaded: 700 }, { firstPaint: 650, shell: 720, library: 900 })
    expect(line).toBe('[startup] main code 180 ms, ready 300 ms, window 320 ms, handlers 410 ms, first paint 650 ms, page loaded 700 ms, shell 720 ms, library ready 900 ms')
  })

  it('works with only some marks', () => {
    expect(startupLine({ ready: 10 }, {})).toBe('[startup] ready 10 ms')
    expect(startupLine({}, {})).toBe('[startup] ')
  })
})
