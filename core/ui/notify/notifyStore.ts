// The window's side of server alerts: the bell's list and unread count, the alert settings,
// and what happens when an alert arrives (a pop-up) or is clicked (open that server).

import { create } from 'zustand'
import type { NotifySettings } from '../../../shared/notify/settings'
import type { AlertEvent, AlertTone } from '../../../shared/notify/events'
import { toast } from '../ds'
import { useShell } from '../store'
import { gameUi } from '../../../games/ui'
import { gameById } from '../../../games/index'
import { toastTone } from './notifyLogic'
import { isViewOnly } from '../remote/viewOnly'

export interface AlertItem {
  id: number
  at: number
  event: AlertEvent
  title: string
  body: string
  tone: AlertTone
  read: boolean
}

export interface NotifyView {
  settings: NotifySettings
  unread: number
  encrypted: boolean
  desktopSupported: boolean
}

interface NotifyState {
  items: AlertItem[]
  unread: number
  view: NotifyView | null
  centerOpen: boolean
  load: () => Promise<void>
  loadView: () => Promise<void>
  setView: (v: NotifyView) => void
  setCenterOpen: (open: boolean) => void
  markAllRead: () => Promise<void>
  // the count goes (the center is open), the items keep their "new" dot until it closes
  markSeen: () => Promise<void>
  clear: () => Promise<void>
  patch: (p: Record<string, unknown>) => Promise<void>
}

export const useNotify = create<NotifyState>((set, get) => ({
  items: [],
  unread: 0,
  view: null,
  centerOpen: false,
  load: async () => {
    const r = await window.hub.notify.history() as { items: AlertItem[]; unread: number }
    set({ items: r.items, unread: r.unread })
  },
  loadView: async () => { get().setView(await window.hub.notify.get() as NotifyView) },
  setView: (view) => set({ view, unread: view.unread }),
  setCenterOpen: (centerOpen) => set({ centerOpen }),
  // a view-only browser can't mark the host's alerts as read: it only clears its own count
  markAllRead: async () => {
    const r = isViewOnly() ? { unread: 0 } : await window.hub.notify.markRead() as { unread: number }
    set(s => ({ unread: r.unread, items: s.items.map(i => ({ ...i, read: true })) }))
  },
  markSeen: async () => {
    const r = isViewOnly() ? { unread: 0 } : await window.hub.notify.markRead() as { unread: number }
    set({ unread: r.unread })
  },
  clear: async () => {
    await window.hub.notify.clear()
    set({ items: [], unread: 0 })
  },
  patch: async (p) => { get().setView(await window.hub.notify.set(p) as NotifyView) },
}))

// Opens what an alert is about: the game, on its server when there is one
export function openAlertTarget(gameId: string, profileId?: string) {
  if (!gameById(gameId)) return
  const shell = useShell.getState()
  if (profileId) {
    gameUi(gameId)?.actions?.openServer?.(profileId)
    shell.openGame(gameId, 'server')
  } else {
    shell.openGame(gameId)
  }
  useNotify.getState().setCenterOpen(false)
}

// Mounted once by the shell: listens for alerts from the main process
export function startNotifyBridge(): () => void {
  void useNotify.getState().load().catch(() => undefined)
  void useNotify.getState().loadView().catch(() => undefined)
  const offNew = window.hub.notify.on('new', (d: { item: AlertItem; toast: boolean; unread: number }) => {
    useNotify.setState(s => ({ items: [d.item, ...s.items.filter(i => i.id !== d.item.id)].slice(0, 200), unread: d.unread }))
    if (d.toast) {
      const e = d.item.event
      toast({
        tone: toastTone(d.item.tone),
        title: d.item.title,
        ...(d.item.body ? { body: d.item.body } : {}),
        ...(gameById(e.gameId) ? { action: { label: e.profileId ? 'Open server' : 'Open', onClick: () => openAlertTarget(e.gameId, e.profileId) } } : {}),
        // a crash: the report form, about this server, one click away
        ...(e.kind === 'server-crashed' && gameById(e.gameId) && !isViewOnly()
          ? { secondary: { label: 'Report a problem', onClick: () => useShell.getState().openReport({ gameId: e.gameId, serverId: e.profileId ?? null }) } }
          : {}),
      })
    }
  })
  // a desktop notification or the tray asked for a server
  const offOpen = window.hub.notify.on('open', (t: { gameId: string; profileId?: string }) => openAlertTarget(t.gameId, t.profileId))
  const offSettings = window.hub.notify.on('settings', (settings: NotifySettings) => {
    const v = useNotify.getState().view
    if (v) useNotify.setState({ view: { ...v, settings } })
  })
  return () => { offNew(); offOpen(); offSettings() }
}
