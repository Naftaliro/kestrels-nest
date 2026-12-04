// The Terraria screens' shared state: the servers (with live status), which one is open, and
// the install progress line.

import { create } from 'zustand'
import { call } from './api'
import type { ServerState, ServerView } from './types'

interface TState {
  servers: ServerView[]
  loaded: boolean
  os: 'win32' | 'linux' | 'darwin'
  defaultInstallRoot: string
  selected: string | null
  creating: boolean
  states: Record<string, ServerState>
  installing: string | null
  installLines: string[]
  refresh(): Promise<void>
  select(id: string | null): void
  openCreate(): void
  closeCreate(): void
  setState(id: string, s: ServerState): void
  installLine(id: string, line: string): void
  setInstalling(id: string | null): void
}

export const useTerraria = create<TState>((set, get) => ({
  servers: [], loaded: false, os: 'win32', defaultInstallRoot: '', selected: null, creating: false, states: {},
  installing: null, installLines: [],
  refresh: async () => {
    const r = await call<{ servers: ServerView[]; defaultInstallRoot: string; installing: string | null; os: TState['os'] }>('servers:list').catch(() => null)
    if (!r?.success) { set({ loaded: true }); return }
    const sel = get().selected
    set({
      servers: r.servers, loaded: true, os: r.os, defaultInstallRoot: r.defaultInstallRoot,
      installing: get().installing || r.installing,
      selected: sel && r.servers.some(s => s.id === sel) ? sel : r.servers[0]?.id ?? null,
    })
  },
  select: (id) => set({ selected: id }),
  openCreate: () => set({ creating: true }),
  closeCreate: () => set({ creating: false }),
  setState: (id, s) => set({ states: { ...get().states, [id]: s } }),
  installLine: (_id, line) => set({ installLines: [...get().installLines.slice(-200), line] }),
  setInstalling: (id) => set(id ? { installing: id, installLines: [] } : { installing: null }),
}))

export function stateOf(s: ServerView, states: Record<string, ServerState>): ServerState {
  return states[s.id] || (s.running ? 'running' : 'stopped')
}

export async function installServer(id: string, toastFn: (t: { tone: 'success' | 'danger'; title: string; body?: string }) => void, force = false) {
  const st = useTerraria.getState()
  st.setInstalling(id)
  const r = await call<{ updated?: boolean; upToDate?: boolean; version?: string }>('servers:install', id, force)
  st.setInstalling(null)
  if (r.success) toastFn({ tone: 'success', title: r.upToDate ? `Up to date (${r.version})` : r.updated ? `Updated to ${r.version}` : `Installed ${r.version}`, body: 'Press Start server when you are ready.' })
  else toastFn({ tone: 'danger', title: "The server didn't install", body: r.message })
  await st.refresh()
  return r.success
}
