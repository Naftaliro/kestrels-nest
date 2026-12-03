// The alert bus: games and core services publish what happened (shared/notify/events.ts),
// the notification service (and anything else, like the tray) listens. Typed, synchronous,
// and a listener that throws never stops the others or the publisher: an alert must never
// get in the way of the server it's about.
//
// Publish from a game: ctx.notify?.({ kind: 'backup-done', profileId, serverName }) (the core
// fills in the game id), or import { alerts } from here in core code.

import { cleanAlert, type AlertEvent, type AlertKind } from '../../../shared/notify/events'

export type AlertListener = (e: AlertEvent) => void

export class AlertBus {
  private listeners = new Set<{ fn: AlertListener; kinds?: ReadonlySet<AlertKind> }>()
  // a listener that publishes again (a bug) can't loop forever
  private depth = 0
  constructor(private onListenerError: (err: unknown) => void = () => undefined) {}

  // kinds: only these (all when left out). Returns the unsubscribe
  subscribe(fn: AlertListener, kinds?: AlertKind[]): () => void {
    const entry = { fn, ...(kinds ? { kinds: new Set(kinds) } : {}) }
    this.listeners.add(entry)
    return () => { this.listeners.delete(entry) }
  }

  // The event is checked first (cleanAlert): an unknown kind or a bad field is dropped, not
  // passed on. Returns the event as listeners got it, or null when it was dropped
  publish(raw: AlertEvent | unknown): AlertEvent | null {
    const e = cleanAlert(raw)
    if (!e || this.depth > 4) return null
    this.depth++
    try {
      for (const l of [...this.listeners]) {
        if (l.kinds && !l.kinds.has(e.kind)) continue
        try { l.fn(e) } catch (err) { this.onListenerError(err) }
      }
    } finally {
      this.depth--
    }
    return e
  }

  get size(): number { return this.listeners.size }
}

// the app's one bus
export const alerts = new AlertBus(err => console.warn('[alerts] a listener failed:', err instanceof Error ? err.message : err))
