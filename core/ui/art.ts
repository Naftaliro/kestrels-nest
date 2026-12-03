// The library's placeholder art: each game's Catppuccin Mocha accent, until there's real art
import { useEffect, useState } from 'react'
import type { GameArt, HostPlatform } from '../../shared/games/types'

export const ACCENT_HEX: Record<GameArt['accent'], string> = {
  mauve: '#cba6f7', red: '#f38ba8', peach: '#fab387', yellow: '#f9e2af', green: '#a6e3a1',
  teal: '#94e2d5', blue: '#89b4fa', pink: '#f5c2e7', lavender: '#b4befe', sky: '#89dceb',
}

// the OS this window runs on, as the descriptors name it
export function hostPlatform(): HostPlatform {
  return window.hub?.platform?.os === 'linux' ? 'linux' : 'win32'
}

export const OS_NAMES: Record<HostPlatform, string> = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }

// Steam's pictures of a game (installed ones only), asked for once per game
const artCache = new Map<string, Promise<{ header?: string; capsule?: string }>>()
export function useSteamArt(gameId: string, installed: boolean | undefined): { header?: string; capsule?: string } {
  const [art, setArt] = useState<{ header?: string; capsule?: string }>({})
  useEffect(() => {
    if (!installed) { setArt({}); return }
    if (!artCache.has(gameId)) artCache.set(gameId, window.hub.art(gameId).catch(() => ({})))
    let alive = true
    artCache.get(gameId)!.then(a => { if (alive) setArt(a || {}) })
    return () => { alive = false }
  }, [gameId, installed])
  return art
}
