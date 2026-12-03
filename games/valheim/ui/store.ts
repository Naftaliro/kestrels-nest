// The Valheim screens' shared state: the servers (with live status from the log), which one
// is open, the install and mod-job progress lines.

import { create } from 'zustand'
import { call } from './api'
import type { ServerState, ServerView } from './types'

interface VhState {
  servers: ServerView[]
  loaded: boolean
  os: 'win32' | 'linux' | 'darwin'
  defaultInstallDir: string
  selected: string | null
  creating: boolean
  states: Record<string, ServerState>
  installing: boolean
  installLines: string[]
  modProgress: string | null
  refresh(): Promise<void>
  select(id: string | null): void
  openCreate(): void
  closeCreate(): void
  setState(id: string, s: ServerState): void
  installLine(line: string): void
  setInstalling(on: boolean): void
  setModProgress(msg: string | null): void
}

export const useVh = create<VhState>((set, get) => ({
  servers: [], loaded: false, os: 'win32', defaultInstallDir: '', selected: null, creating: false, states: {},
  installing: false, installLines: [], modProgress: null,
  refresh: async () => {
    const r = await call<{ servers: ServerView[]; defaultInstallDir: string; installing: boolean; os: VhState['os'] }>('servers:list').catch(() => null)
    if (!r?.success) { set({ loaded: true }); return }
    const sel = get().selected
    set({
      servers: r.servers, loaded: true, os: r.os, defaultInstallDir: r.defaultInstallDir, installing: get().installing || r.installing,
      selected: sel && r.servers.some(s => s.id === sel) ? sel : r.servers[0]?.id ?? null,
    })
  },
  select: (id) => set({ selected: id }),
  openCreate: () => set({ creating: true }),
  closeCreate: () => set({ creating: false }),
  setState: (id, s) => set({ states: { ...get().states, [id]: s } }),
  installLine: (line) => set({ installLines: [...get().installLines.slice(-200), line] }),
  setInstalling: (on) => set(on ? { installing: true, installLines: [] } : { installing: false }),
  setModProgress: (msg) => set({ modProgress: msg }),
}))

export function stateOf(s: ServerView, states: Record<string, ServerState>): ServerState {
  return states[s.id] || (s.running ? 'running' : 'stopped')
}
