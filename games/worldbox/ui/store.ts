// The WorldBox screens' shared state: the overview (game found, who updates the suite), the
// Mods tab's view and the Saves tab's view. Root reloads them when the main side says so.

import { create } from 'zustand'
import { call } from './api'
import type { ModsView, Overview, SlotsView } from './types'

interface WbState {
  overview: Overview | null
  mods: ModsView | null
  slots: SlotsView | null
  keep: number
  error: string | null
  refreshOverview(): Promise<void>
  refreshMods(checkNml?: boolean): Promise<void>
  refreshSlots(): Promise<void>
}

export const useWb = create<WbState>((set) => ({
  overview: null,
  mods: null,
  slots: null,
  keep: 20,
  error: null,
  refreshOverview: async () => {
    const r = await call<Overview>('overview').catch(() => null)
    if (r?.success) set({ overview: r, error: null })
    else set({ error: r?.message || "WorldBox's state couldn't be read." })
  },
  refreshMods: async (checkNml) => {
    const r = await call<{ view: ModsView }>('mods:view', checkNml === true).catch(() => null)
    if (r?.success) set({ mods: r.view })
  },
  refreshSlots: async () => {
    const r = await call<{ view: SlotsView; keep: number }>('saves:view').catch(() => null)
    if (r?.success) set({ slots: r.view, keep: r.keep })
  },
}))

// what a call came back with, as a toast
export function resultToast(r: { success: boolean; message?: string }, ok: string, fail = "That didn't work") {
  return r.success ? { tone: 'success' as const, title: ok, ...(r.message ? { body: r.message } : {}) } : { tone: 'danger' as const, title: fail, body: r.message }
}
