import { describe, it, expect } from 'vitest'
import { firstWindowSize, WINDOW } from './windowSize'

describe('the first window size', () => {
  it('is 1280x800 where it fits', () => {
    expect(firstWindowSize({ width: 1707, height: 905 })).toEqual(WINDOW)
  })
  it('fits a small screen (1366x768 laptop minus the taskbar)', () => {
    expect(firstWindowSize({ width: 1366, height: 728 })).toEqual({ width: 1280, height: 728, minWidth: 1024, minHeight: 600 })
  })
  it('never asks for a minimum bigger than the screen', () => {
    expect(firstWindowSize({ width: 960, height: 540 })).toEqual({ width: 960, height: 540, minWidth: 960, minHeight: 540 })
  })
  it('falls back when the screen is unknown', () => {
    expect(firstWindowSize(null)).toEqual(WINDOW)
    expect(firstWindowSize({ width: 0, height: NaN })).toEqual(WINDOW)
  })
})
