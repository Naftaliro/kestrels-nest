import { describe, it, expect } from 'vitest'
import { detectGameMode, keyboardRequest, KEYBOARD_URL } from './gameMode'

describe('Steam Deck and Game Mode', () => {
  it('finds nothing on an ordinary desktop', () => {
    expect(detectGameMode({}, 'win32')).toEqual({ deck: false, gameMode: false, why: [] })
    expect(detectGameMode({ XDG_CURRENT_DESKTOP: 'KDE', SteamDeck: '0' }, 'linux')).toEqual({ deck: false, gameMode: false, why: [] })
  })

  it('knows a Deck in desktop mode: a Deck, not Game Mode', () => {
    expect(detectGameMode({ SteamDeck: '1', XDG_CURRENT_DESKTOP: 'KDE' }, 'linux')).toEqual({ deck: true, gameMode: false, why: ['SteamDeck=1'] })
  })

  it('knows Game Mode from Steam or from gamescope', () => {
    expect(detectGameMode({ SteamDeck: '1', SteamGamepadUI: '1' }, 'linux')).toMatchObject({ deck: true, gameMode: true })
    expect(detectGameMode({ XDG_CURRENT_DESKTOP: 'gamescope' }, 'linux').gameMode).toBe(true)
    expect(detectGameMode({ XDG_SESSION_DESKTOP: 'gamescope' }, 'linux').gameMode).toBe(true)
    expect(detectGameMode({ GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0' }, 'linux').why).toEqual(['gamescope'])
    expect(detectGameMode({ SteamTenfoot: '1' }, 'win32').gameMode).toBe(true)
    expect(detectGameMode({ SteamGamepadUI: '0' }, 'win32').gameMode).toBe(false)
  })

  it('only trusts the gamescope signs on Linux', () => {
    expect(detectGameMode({ XDG_CURRENT_DESKTOP: 'gamescope' }, 'win32').gameMode).toBe(false)
  })

  it('has a switch of its own for Big Picture on a TV PC', () => {
    expect(detectGameMode({ KESTRELS_NEST_GAME_MODE: '1' }, 'win32')).toEqual({ deck: false, gameMode: true, why: ['KESTRELS_NEST_GAME_MODE'] })
  })

  it('asks a running Steam for its keyboard on Linux, never starting Steam', () => {
    const deck = detectGameMode({ SteamDeck: '1' }, 'linux')
    expect(keyboardRequest(deck, 'linux')).toEqual({ command: 'steam', args: ['-ifrunning', KEYBOARD_URL] })
    expect(keyboardRequest(detectGameMode({ XDG_CURRENT_DESKTOP: 'gamescope' }, 'linux'), 'linux')).toEqual({ command: 'steam', args: ['-ifrunning', KEYBOARD_URL] })
  })

  it("uses the steam:// link on Windows only when Steam's Big Picture started the app", () => {
    expect(keyboardRequest(detectGameMode({ SteamGamepadUI: '1' }, 'win32'), 'win32')).toEqual({ url: KEYBOARD_URL })
    // our own switch alone doesn't prove Steam is running: the link could start it
    expect(keyboardRequest(detectGameMode({ KESTRELS_NEST_GAME_MODE: '1' }, 'win32'), 'win32')).toBeNull()
    expect(keyboardRequest(detectGameMode({ SteamDeck: '1' }, 'win32'), 'win32')).toBeNull()
  })

  it('does nothing off Steam', () => {
    expect(keyboardRequest(detectGameMode({}, 'linux'), 'linux')).toBeNull()
    expect(keyboardRequest(detectGameMode({}, 'win32'), 'win32')).toBeNull()
    expect(keyboardRequest(detectGameMode({ SteamDeck: '1' }, 'darwin'), 'darwin')).toBeNull()
  })
})
