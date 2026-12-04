// The Don't Starve Together screens' shared state: the servers (with live status), the one
// server install, which server is open, and progress lines (install, mods, start notes).

import { create } from 'zustand'
import { call } from './api'
import type { InstallView, PlaystyleView, ServerState, ServerView, WorldSettingView } from './types'

interface DstState {
  servers: ServerView[]
  loaded: boolean
  os: 'win32' | 'linux' | 'darwin'
  install: InstallView
  secretsProtected: boolean
  tokenPage: string
  playstyles: PlaystyleView[]
  worldSettings: WorldSettingView[]
  selected: string | null
  creating: boolean
  states: Record<string, ServerState>
  installing: boolean
  installLines: string[]
  notes: Record<string, string[]>
  refresh(): Promise<void>
  select(id: string | null): void
  openCreate(): void
  closeCreate(): void
  setState(id: string, s: ServerState): void
  installLine(line: string): void
  note(id: string, line: string): void
  setInstalling(on: boolean): void
}

export const useDst = create<DstState>((set, get) => ({
  servers: [], loaded: false, os: 'win32', install: { dir: '', installed: false, buildId: null, installing: false }, secretsProtected: true, tokenPage: '',
  playstyles: [], worldSettings: [], selected: null, creating: false, states: {}, installing: false, installLines: [], notes: {},
  refresh: async () => {
    const r = await call<{ servers: ServerView[]; install: InstallView; os: DstState['os']; secretsProtected: boolean; tokenPage: string; playstyles: PlaystyleView[]; worldSettings: WorldSettingView[] }>('servers:list').catch(() => null)
    if (!r?.success) { set({ loaded: true }); return }
    const sel = get().selected
    set({
      servers: r.servers, loaded: true, os: r.os, install: r.install, secretsProtected: r.secretsProtected, tokenPage: r.tokenPage,
      playstyles: r.playstyles, worldSettings: r.worldSettings, installing: get().installing || r.install.installing,
      selected: sel && r.servers.some(s => s.id === sel) ? sel : r.servers[0]?.id ?? null,
    })
  },
  select: (id) => set({ selected: id }),
  openCreate: () => set({ creating: true }),
  closeCreate: () => set({ creating: false }),
  setState: (id, s) => set({ states: { ...get().states, [id]: s } }),
  installLine: (line) => set({ installLines: [...get().installLines.slice(-200), line] }),
  note: (id, line) => set({ notes: { ...get().notes, [id]: [...(get().notes[id] || []).slice(-30), line] } }),
  setInstalling: (on) => set(on ? { installing: true, installLines: [] } : { installing: false }),
}))

export function stateOf(s: ServerView, states: Record<string, ServerState>): ServerState {
  return states[s.id] || (s.running ? 'running' : 'stopped')
}

// install (or update) the server, with the progress line on screen
export async function installServer(toastFn: (t: { tone: 'success' | 'danger'; title: string; body?: string }) => void, validate?: boolean) {
  const st = useDst.getState()
  st.setInstalling(true)
  const r = await call<{ updated?: boolean }>('servers:install', validate)
  st.setInstalling(false)
  if (r.success) toastFn({ tone: 'success', title: r.updated ? "The Don't Starve Together server is updated" : "The Don't Starve Together server is installed and up to date", body: 'Press Start server when you are ready.' })
  else toastFn({ tone: 'danger', title: "The server didn't install", body: r.message })
  await st.refresh()
  return r.success
}
