// Holding a direction moves again and again, like a held key: once on press, then after a
// pause, then steadily, and faster after a while (long lists). Buttons that click or close
// fire once per press. Pure: the held set and the time in, the actions to run out.

import { DIRECTIONS, type PadAction } from './input'

export const REPEAT_FIRST_MS = 400
export const REPEAT_MS = 120
// held this long, the repeat speeds up to REPEAT_FAST_MS
export const REPEAT_FAST_AFTER_MS = 1600
export const REPEAT_FAST_MS = 60

// the wait before the next repeat, for a direction held `heldMs`
export function repeatInterval(heldMs: number): number {
  if (heldMs < REPEAT_FIRST_MS) return Infinity
  return heldMs >= REPEAT_FAST_AFTER_MS ? REPEAT_FAST_MS : REPEAT_MS
}

export interface PadState { held: Set<PadAction>; since: Map<PadAction, number>; last: Map<PadAction, number> }
export const freshPad = (): PadState => ({ held: new Set(), since: new Map(), last: new Map() })

export function padActions(state: PadState, pressed: Set<PadAction>, now: number): PadAction[] {
  const out: PadAction[] = []
  for (const a of pressed) {
    if (!state.held.has(a)) {
      out.push(a)
      state.since.set(a, now)
      state.last.set(a, now)
    } else if (DIRECTIONS.includes(a)) {
      const since = state.since.get(a) ?? now
      const last = state.last.get(a) ?? now
      const held = now - since
      // the first repeat waits REPEAT_FIRST_MS from the press; later ones count from the last
      const due = last === since ? held >= REPEAT_FIRST_MS : now - last >= repeatInterval(held)
      if (due) { out.push(a); state.last.set(a, now) }
    }
  }
  for (const a of state.held) if (!pressed.has(a)) { state.since.delete(a); state.last.delete(a) }
  state.held = new Set(pressed)
  return out
}
