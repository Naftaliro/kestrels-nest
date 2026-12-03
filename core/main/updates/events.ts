// Typed events from the update watcher and the session tracker, for anything in the main
// process that wants them (the alerts module: Discord / tray notices). Subscribe with
// modEvents.on('game-updated', e => ...); the returned function unsubscribes.

export interface GameUpdatedEvent {
  type: 'game-updated'
  gameId: string
  gameName: string
  // 'client' (the game) or 'server:<id>' (a dedicated server the app manages)
  targetKey: string
  kind: 'client' | 'server'
  label: string
  fromBuild: string
  toBuild: string
  // mods are on there, so the update may break them
  modded: boolean
  at: string
}

export interface SessionEndedEvent {
  type: 'session-ended'
  gameId: string
  targetKey: string
  profileId: string | null
  clean: boolean
  reason: string
  minutes: number
  at: string
}

export interface LastGoodSavedEvent {
  type: 'last-good-saved'
  gameId: string
  targetKey: string
  profileId: string
  buildId?: string
  at: string
}

export type ModEvent = GameUpdatedEvent | SessionEndedEvent | LastGoodSavedEvent
type Of<T extends ModEvent['type']> = Extract<ModEvent, { type: T }>

const listeners = new Map<ModEvent['type'], Set<(e: ModEvent) => void>>()

export const modEvents = {
  on<T extends ModEvent['type']>(type: T, fn: (e: Of<T>) => void): () => void {
    if (!listeners.has(type)) listeners.set(type, new Set())
    const f = fn as (e: ModEvent) => void
    listeners.get(type)!.add(f)
    return () => { listeners.get(type)?.delete(f) }
  },
  emit(e: ModEvent): void {
    for (const fn of listeners.get(e.type) || []) {
      try { fn(e) } catch (err) { console.error(`[mods] ${e.type} listener failed`, err) }
    }
  },
}
