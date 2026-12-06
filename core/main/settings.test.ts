import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, app: { getPath: () => '' } }))

describe('core settings from the window', () => {
  it('keeps the controller switch only as a true/false', async () => {
    const { cleanCorePatch, CORE_SETTING_KEYS } = await import('./settings')
    expect(cleanCorePatch({ controllerSupport: false })).toEqual({ controllerSupport: false })
    expect(cleanCorePatch({ controllerSupport: true })).toEqual({ controllerSupport: true })
    expect(cleanCorePatch({ controllerSupport: 'no' })).toEqual({})
    expect(CORE_SETTING_KEYS).toContain('controllerSupport')
    expect(cleanCorePatch({ controllerHints: false })).toEqual({ controllerHints: false })
    expect(cleanCorePatch({ controllerHints: 1 })).toEqual({})
    expect(CORE_SETTING_KEYS).toContain('controllerHints')
  })
})
