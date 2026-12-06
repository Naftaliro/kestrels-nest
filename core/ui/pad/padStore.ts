// The controller layer's state the screens show: how the app is being used (controller, mouse,
// keyboard), whether Steam's Game Mode was detected, the hints switch, and the drop-down list
// a controller is choosing from.

import { create } from 'zustand'
import { nextMode, type ModeEvent, type ModeState } from './mode'
import type { HintContext } from './hints'

// what the main process found out about where the app runs (core/main/platform/gameMode.ts)
export interface GameModeInfo { deck: boolean; gameMode: boolean; why: string[] }

interface PadStore {
  input: ModeState
  gameMode: GameModeInfo
  // Settings > Controller > "Show the controller's buttons on screen" (missing = on)
  hintsOn: boolean
  // a <select> a controller pressed A on: its options show in a list made for the pad
  choosing: HTMLSelectElement | null
  context: HintContext | null
  feed: (ev: ModeEvent) => void
}

export const usePad = create<PadStore>((set, get) => ({
  input: { mode: 'pointer' },
  gameMode: { deck: false, gameMode: false, why: [] },
  hintsOn: true,
  choosing: null,
  context: null,
  feed: ev => {
    const was = get().input
    const next = nextMode(was, ev)
    if (next !== was) set({ input: next })
  },
}))

// Settings > Controller: the hints are on unless turned off
export function hintsOn(settings: { controllerHints?: boolean } | null | undefined): boolean {
  return settings?.controllerHints !== false
}
