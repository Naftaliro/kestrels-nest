// The window's view of the headless hosts this app is paired with (docs/HEADLESS.md
// section 6): the list with each host's state, kept fresh while the app is open (a check every
// 30 seconds and when the window comes back to the front). Names, addresses, fingerprints and
// states only: a host's key never comes to the window. Nothing at all in a browser on a
// headless host (window.hub.platform.remote): there these calls are refused.

import { create } from 'zustand'
import type { RemoteHostView } from '../../../shared/remote/client'
import { toast } from '../ds'
import { useShell } from '../store'
import { errorText } from '../../../shared/errorText'

interface RemoteHostsState {
  hosts: RemoteHostView[]
  loaded: boolean
  // Settings scrolls to this host and shows what to do (from the sidebar or a problem toast)
  focusId: string | null
  setHosts: (hosts: RemoteHostView[]) => void
  focus: (id: string | null) => void
}

export const useRemoteHosts = create<RemoteHostsState>(set => ({
  hosts: [],
  loaded: false,
  focusId: null,
  setHosts: hosts => set({ hosts, loaded: true }),
  focus: focusId => set({ focusId }),
}))

export const remoteClientAvailable = (): boolean => !window.hub?.platform?.remote && !!window.hub?.remoteHosts

// Settings, at that host's row
export function showHostInSettings(id: string): void {
  useRemoteHosts.getState().focus(id)
  useShell.getState().openSettings()
}

export async function checkHosts(): Promise<void> {
  if (!remoteClientAvailable()) return
  try { useRemoteHosts.getState().setHosts(await window.hub.remoteHosts.check()) } catch { /* next time */ }
}

export async function openHost(id: string): Promise<void> {
  const r = await window.hub.remoteHosts.open(id).catch(e => ({ ok: false as const, status: 'problem' as const, error: errorText(e) }))
  if (r.ok) return
  const name = useRemoteHosts.getState().hosts.find(h => h.id === id)?.name || 'The host'
  const fix = r.status === 'removed' || r.status === 'cert-changed'
  toast({
    tone: r.status === 'cert-changed' ? 'danger' : 'warn',
    title: r.status === 'offline' ? `${name} is offline` : r.status === 'cert-changed' ? `${name}: certificate changed` : r.status === 'removed' ? `${name} needs pairing again` : `Couldn't open ${name}`,
    body: r.error,
    ...(fix ? { action: { label: 'Open Settings', onClick: () => showHostInSettings(id) } } : {}),
  })
}

let started = false

// once, from the shell
export function startRemoteHostsBridge(): () => void {
  if (started || !remoteClientAvailable()) return () => undefined
  started = true
  const api = window.hub.remoteHosts
  const offChanged = api.onChanged(hosts => useRemoteHosts.getState().setHosts(hosts))
  const offProblem = api.onProblem(p => {
    toast({
      tone: p.status === 'cert-changed' ? 'danger' : 'warn',
      title: p.status === 'removed' ? `${p.name} needs pairing again` : p.status === 'cert-changed' ? `${p.name}: certificate changed` : `${p.name} closed`,
      body: p.message,
      action: { label: 'Open Settings', onClick: () => showHostInSettings(p.id) },
    })
  })
  void api.list().then(hosts => {
    useRemoteHosts.getState().setHosts(hosts)
    if (hosts.length) void checkHosts()
  }).catch(() => useRemoteHosts.getState().setHosts([]))
  const timer = window.setInterval(() => { if (useRemoteHosts.getState().hosts.length) void checkHosts() }, 30_000)
  let last = 0
  const onFocus = () => {
    if (!useRemoteHosts.getState().hosts.length || Date.now() - last < 5_000) return
    last = Date.now()
    void checkHosts()
  }
  window.addEventListener('focus', onFocus)
  return () => { started = false; offChanged(); offProblem(); window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
}
