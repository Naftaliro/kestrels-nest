// Steam Deck and Steam's Game Mode: is the app running there, and how to ask Steam for its
// on-screen keyboard. Pure (the environment in, a decision out), so it's tested without a Deck.
//
// What Steam tells a program it starts, as far as is publicly known:
//   SteamDeck=1           set by Steam on a Steam Deck (Game Mode and desktop mode alike)
//   SteamGamepadUI=1      started from Steam's controller interface (Game Mode, Big Picture)
//   SteamTenfoot=1        the older name for Big Picture
//   gamescope             Game Mode's compositor: XDG_CURRENT_DESKTOP / XDG_SESSION_DESKTOP say
//                         "gamescope", or GAMESCOPE_WAYLAND_DISPLAY is set
//   KESTRELS_NEST_GAME_MODE=1  our own switch, for a TV PC or Steam Big Picture where Steam
//                         doesn't say (and for testing)
// Game Mode means: no desktop around the window (full screen, no tray), a controller in hand.
// On a Deck in desktop mode (SteamDeck=1 alone) the window is still a window, made as big as
// the screen.

export interface GameModeInfo {
  // a Steam Deck
  deck: boolean
  // Steam's Game Mode or Big Picture: full screen, controller first
  gameMode: boolean
  // which of the signs above were seen, for the diagnostics report
  why: string[]
}

type Env = Record<string, string | undefined>

const on = (v: string | undefined) => !!v && v !== '0' && v.toLowerCase() !== 'false'

export function detectGameMode(env: Env, platform: NodeJS.Platform | string): GameModeInfo {
  const why: string[] = []
  const deck = env.SteamDeck === '1'
  if (deck) why.push('SteamDeck=1')
  let gameMode = false
  if (on(env.SteamGamepadUI)) { gameMode = true; why.push('SteamGamepadUI') }
  if (on(env.SteamTenfoot)) { gameMode = true; why.push('SteamTenfoot') }
  if (platform === 'linux') {
    const desktops = `${env.XDG_CURRENT_DESKTOP || ''}:${env.XDG_SESSION_DESKTOP || ''}`.toLowerCase().split(':')
    if (desktops.includes('gamescope') || !!env.GAMESCOPE_WAYLAND_DISPLAY) { gameMode = true; why.push('gamescope') }
  }
  if (on(env.KESTRELS_NEST_GAME_MODE)) { gameMode = true; why.push('KESTRELS_NEST_GAME_MODE') }
  return { deck, gameMode, why }
}

// How to ask Steam for its on-screen keyboard, or null when the app shouldn't (no Steam
// around it, or no way that's safe). `steam -ifrunning <url>` hands the URL to the Steam that's
// already running and does nothing when there's none, so it never starts Steam. On Windows
// there's only the URL, which would start Steam if it weren't running: used only when Steam's
// Big Picture started the app (then it's running).
// steam://open/keyboard is the URL Steam Deck users run from desktop shortcuts to open the
// keyboard; Valve doesn't document it, so the app always says STEAM + X too.
export type KeyboardRequest = { command: string; args: string[] } | { url: string } | null

export const KEYBOARD_URL = 'steam://open/keyboard'

export function keyboardRequest(info: GameModeInfo, platform: NodeJS.Platform | string): KeyboardRequest {
  if (platform === 'linux' && (info.deck || info.gameMode)) return { command: 'steam', args: ['-ifrunning', KEYBOARD_URL] }
  if (platform === 'win32' && info.gameMode && !info.why.every(w => w === 'KESTRELS_NEST_GAME_MODE')) return { url: KEYBOARD_URL }
  return null
}

// asked again this soon after the last time, the request is dropped (A pressed twice on a field)
export const KEYBOARD_GAP_MS = 1500
