// What the Terraria screens call: window.hub.games.terraria (game:terraria:* channels, see
// games/terraria/main/index.ts) plus the core's own window.hub.

export interface Result { success: boolean; message?: string }

interface TerrariaApi {
  invoke(channel: string, ...args: unknown[]): Promise<any>
  on(channel: string, fn: (...args: any[]) => void): () => void
}

const api = (): TerrariaApi => (window.hub as unknown as { games: Record<string, TerrariaApi> }).games.terraria

export function call<T = Record<string, unknown>>(channel: string, ...args: unknown[]): Promise<T & Result> {
  return api().invoke(channel, ...args)
}

export function listen(channel: string, fn: (...args: any[]) => void): () => void {
  return api().on(channel, fn)
}

export const hub = () => window.hub as any

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

export const FIELD = 'w-full h-10 px-3 rounded-lg bg-hub-base border border-hub-border text-sm text-hub-text placeholder:text-hub-muted focus:outline-none focus:border-hub-accent'
export const LABEL = 'block text-sm font-medium text-hub-text mb-1'
export const HELP = 'text-xs text-hub-subtext mt-1 leading-relaxed'
