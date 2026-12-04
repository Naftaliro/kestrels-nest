// The bell in the title bar: how many alerts are new, and the notification center under it
// (the last 200 alerts, newest first; click one to open that server). Opening it marks
// everything as seen.

import { useEffect, useRef } from 'react'
import { Bell, BellOff, CheckCheck, Trash2, Settings, X, Server, UserPlus, UserMinus, AlertTriangle, Archive, Download, Puzzle, Save, RotateCw, Power, Play } from 'lucide-react'
import { useNotify, openAlertTarget, type AlertItem } from './notifyStore'
import { useFocusTrap, IconButton, Button } from '../ds'
import { useShell } from '../store'
import { gameById } from '../../../games/index'
import { timeAgo, unreadLabel, bellLabel } from './notifyLogic'
import type { AlertKind } from '../../../shared/notify/events'

const TONE_TEXT = { success: 'text-hub-success', info: 'text-hub-info', warn: 'text-hub-warn', danger: 'text-hub-danger', neutral: 'text-hub-subtext' } as const

const ICON: Record<AlertKind, typeof Bell> = {
  'server-started': Play, 'server-ready': Server, 'server-stopped': Power, 'server-crashed': AlertTriangle,
  'server-restarting': RotateCw, 'server-saved': Save, 'player-joined': UserPlus, 'player-left': UserMinus,
  'backup-done': Archive, 'backup-failed': AlertTriangle, 'update-available': Download, 'mod-problem': Puzzle,
}

function Row({ item }: { item: AlertItem }) {
  const Icon = ICON[item.event.kind] || Bell
  const game = gameById(item.event.gameId)
  return (
    <li>
      <button
        className={`w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-hub-border/40 focus-visible:outline-none focus-visible:bg-hub-border/50 ${item.read ? '' : 'bg-hub-accent/5'}`}
        onClick={() => openAlertTarget(item.event.gameId, item.event.profileId)}>
        <Icon size={18} className={`mt-0.5 flex-shrink-0 ${TONE_TEXT[item.tone]}`} aria-hidden />
        <span className="flex-1 min-w-0">
          <span className="block text-sm text-hub-text font-medium leading-snug">{item.title}</span>
          {item.body && <span className="block text-sm text-hub-subtext leading-snug mt-0.5">{item.body}</span>}
          <span className="block text-xs text-hub-muted mt-1">{game?.name || item.event.gameId} · {timeAgo(item.at)}</span>
        </span>
        {!item.read && <span className="mt-1.5 w-2 h-2 rounded-full bg-hub-accent flex-shrink-0" aria-label="new" />}
      </button>
    </li>
  )
}

function Center({ onClose }: { onClose: () => void }) {
  const { items, markAllRead, markSeen, clear } = useNotify()
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, true, '[data-center-first]')

  // seen once opened: the count goes, the new ones stay marked until it's closed
  useEffect(() => { void markSeen(); return () => useNotify.setState(s => ({ items: s.items.map(i => ({ ...i, read: true })) })) }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (ref.current && !ref.current.contains(t) && !(t as HTMLElement).closest?.('[data-bell]')) onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown) }
  }, [onClose])

  const openSettings = () => { onClose(); useShell.getState().openSettings(); setTimeout(() => document.getElementById('alerts')?.scrollIntoView({ block: 'start' }), 50) }

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label="Notifications"
      className="absolute right-0 top-full mt-2 w-[380px] max-w-[calc(100vw-1rem)] max-h-[min(560px,calc(100vh-4rem))] flex flex-col bg-hub-base border border-hub-border rounded-xl shadow-2xl z-[55] fade-in">
      <div className="flex items-center gap-2 px-4 h-12 border-b border-hub-border flex-shrink-0">
        <h2 tabIndex={-1} data-center-first className="flex-1 text-sm font-semibold text-hub-text outline-none">Notifications</h2>
        <IconButton label="Alert settings" size="sm" icon={<Settings size={16} />} onClick={openSettings} />
        {items.length > 0 && <IconButton label="Clear all" size="sm" icon={<Trash2 size={16} />} onClick={() => void clear()} />}
        <IconButton label="Close" size="sm" icon={<X size={16} />} onClick={onClose} />
      </div>
      {items.length === 0 ? (
        <div className="px-6 py-10 text-center">
          <BellOff size={28} className="mx-auto text-hub-muted" aria-hidden />
          <p className="mt-3 text-sm font-medium text-hub-text">Nothing yet</p>
          <p className="mt-1 text-sm text-hub-subtext">When a server starts, crashes or someone joins, it shows up here.</p>
          <Button size="sm" className="mt-4" icon={<Settings size={14} />} onClick={openSettings}>Choose what to hear about</Button>
        </div>
      ) : (
        <>
          <ul className="flex-1 overflow-y-auto divide-y divide-hub-border/60" aria-label="Recent alerts">
            {items.map(item => <Row key={item.id} item={item} />)}
          </ul>
          <div className="flex items-center justify-between px-4 h-11 border-t border-hub-border flex-shrink-0">
            <span className="text-xs text-hub-muted">{items.length === 1 ? '1 alert' : `${items.length} alerts`}</span>
            <Button variant="link" size="sm" act={false} icon={<CheckCheck size={14} />} onClick={() => void markAllRead()}>Mark all as read</Button>
          </div>
        </>
      )}
    </div>
  )
}

export default function NotificationBell() {
  const { unread, centerOpen, setCenterOpen } = useNotify()
  const label = unreadLabel(unread)
  return (
    <div className="relative no-drag">
      <button data-bell
        onClick={() => setCenterOpen(!centerOpen)}
        aria-label={bellLabel(unread)} title={bellLabel(unread)} aria-expanded={centerOpen} aria-haspopup="dialog"
        className={`relative w-10 h-10 flex items-center justify-center transition-colors ${centerOpen ? 'text-hub-text bg-pz-border' : 'text-pz-muted hover:text-pz-text hover:bg-pz-border'}`}>
        <Bell size={16} />
        {label && (
          <span aria-hidden className="absolute top-1.5 right-1 min-w-[16px] h-4 px-1 rounded-full bg-hub-accent text-hub-crust text-[10px] font-bold leading-4 text-center">{label}</span>
        )}
      </button>
      {centerOpen && <Center onClose={() => setCenterOpen(false)} />}
    </div>
  )
}
