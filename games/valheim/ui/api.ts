// What the Valheim screens call: window.hub.games.valheim (game:valheim:* channels, see
// games/valheim/main/index.ts) plus the core's own window.hub.

export interface Result { success: boolean; message?: string }

interface VhApi {
  invoke(channel: string, ...args: unknown[]): Promise<any>
  on(channel: string, fn: (...args: any[]) => void): () => void
}

const vh = (): VhApi => (window.hub as unknown as { games: Record<string, VhApi> }).games.valheim

export function call<T = Record<string, unknown>>(channel: string, ...args: unknown[]): Promise<T & Result> {
  return vh().invoke(channel, ...args)
}

export function listen(channel: string, fn: (...args: any[]) => void): () => void {
  return vh().on(channel, fn)
}

export const hub = () => window.hub as any

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// shared field look for inputs and selects on the Valheim screens
export const FIELD = 'w-full h-10 px-3 rounded-lg bg-hub-base border border-hub-border text-sm text-hub-text placeholder:text-hub-muted focus:outline-none focus:border-hub-accent'
export const LABEL = 'block text-sm font-medium text-hub-text mb-1'
export const HELP = 'text-xs text-hub-subtext mt-1 leading-relaxed'
