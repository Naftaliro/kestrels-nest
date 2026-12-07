import { describe, it, expect } from 'vitest'
import { firstWindowSize, startMaximized, WINDOW } from './windowSize'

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

describe('starting maximized', () => {
  it('on a screen with no room around the window (1280x800 on Wayland, where panels are not counted)', () => {
    expect(startMaximized({ width: 1280, height: 800 })).toBe(true)
  })
  it('on a laptop where the window had to be cut down', () => {
    expect(startMaximized({ width: 1366, height: 728 })).toBe(true)
  })
  it('not where the window fits with room to spare', () => {
    expect(startMaximized({ width: 1707, height: 905 })).toBe(false)
    expect(startMaximized({ width: 1920, height: 1080 })).toBe(false)
  })
  it('not when the screen is unknown', () => {
    expect(startMaximized(null)).toBe(false)
    expect(startMaximized({ width: 0, height: NaN })).toBe(false)
  })
})
