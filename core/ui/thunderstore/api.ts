// What the screens of a Thunderstore client game (core/main/mods/thunderstore/clientGame.ts)
// call: window.hub.games.<id> (game:<id>:* channels) plus the core's own window.hub.

import { create } from 'zustand'

export interface Result { success: boolean; message?: string }

interface GameApi {
  invoke(channel: string, ...args: unknown[]): Promise<any>
  on(channel: string, fn: (...args: any[]) => void): () => void
}

const api = (gameId: string): GameApi => (window.hub as unknown as { games: Record<string, GameApi> }).games[gameId]

export function call<T = Record<string, unknown>>(gameId: string, channel: string, ...args: unknown[]): Promise<T & Result> {
  return api(gameId).invoke(channel, ...args)
}

export function listen(gameId: string, channel: string, fn: (...args: any[]) => void): () => void {
  return api(gameId).on(channel, fn)
}

export const hub = () => window.hub as any

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// the line the main side sends while it downloads and installs mods, per game
export const useModProgress = create<{ byGame: Record<string, string | null>; set(gameId: string, msg: string | null): void }>(set => ({
  byGame: {},
  set: (gameId, msg) => set(s => ({ byGame: { ...s.byGame, [gameId]: msg } })),
}))

export const FIELD = 'w-full h-10 px-3 rounded-lg bg-hub-base border border-hub-border text-sm text-hub-text placeholder:text-hub-muted focus:outline-none focus:border-hub-accent'
export const LABEL = 'block text-sm font-medium text-hub-text mb-1'
export const HELP = 'text-xs text-hub-subtext mt-1 leading-relaxed'

export interface ProfileView { id: string; name: string; mods: number; enabledMods: number; loader: string | null; createdAt: string }
export interface ModEntry { fullName: string; version: string; enabled: boolean; root: boolean; side?: string; dirs: string[] }
export interface SetFile { name: string; createdAt: string; loader?: string; mods: ModEntry[] }
export interface PackageSummary {
  fullName: string; owner: string; name: string; description: string; latest: string; downloads: number; rating: number
  categories: string[]; deprecated: boolean; updated: string; side: { side: string; reason: string }; website: string
}
