// Toasts: short news that something finished ("Server added to Play"), bottom right, never
// blocking. Problems stay until closed (and are announced right away); the rest go by
// themselves. Call `toast({ tone, title, body?, action? })` from anywhere.

import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from 'lucide-react'
import { pushToast, type Toast, type ToastInput } from './logic'
import { IconButton } from './Button'
import { usePad } from '../pad/padStore'

interface ToastStore { list: Toast[]; next: number }
const useToasts = create<ToastStore>(() => ({ list: [], next: 1 }))

export function toast(input: ToastInput): number {
  const id = useToasts.getState().next
  useToasts.setState(s => ({ list: pushToast(s.list, input, id), next: id + 1 }))
  return id
}

export function dismissToast(id: number) {
  useToasts.setState(s => ({ list: s.list.filter(t => t.id !== id) }))
}

const ICONS = {
  success: <CheckCircle2 size={18} className="text-hub-success" />,
  info: <Info size={18} className="text-hub-info" />,
  warn: <AlertTriangle size={18} className="text-hub-warn" />,
  danger: <XCircle size={18} className="text-hub-danger" />,
}

function ToastCard({ t }: { t: Toast }) {
  // it waits while a keyboard or controller is on one of its buttons (reading it, about to press)
  const [held, setHeld] = useState(false)
  // with a controller in hand, getting to a toast's button takes a few presses: one with a
  // button stays until it's pressed or closed
  const padWaits = usePad(s => s.input.mode === 'pad') && !!(t.action || t.secondary)
  useEffect(() => {
    if (!t.timeoutMs || held || padWaits) return
    const timer = setTimeout(() => dismissToast(t.id), t.timeoutMs)
    return () => clearTimeout(timer)
  }, [t.id, t.timeoutMs, held, padWaits])
  return (
    <div data-toast data-toast-stays={!t.timeoutMs || undefined} role={t.tone === 'danger' ? 'alert' : 'status'} onFocus={() => setHeld(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setHeld(false) }}
      className="pointer-events-auto w-80 max-w-[calc(100vw-2rem)] flex items-start gap-3 rounded-xl border border-hub-border bg-hub-card shadow-xl p-4 animate-toast-in motion-reduce:animate-none">
      <div className="mt-0.5" aria-hidden>{ICONS[t.tone]}</div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-hub-text">{t.title}</p>
        {t.body && <p className="text-sm text-hub-subtext mt-0.5">{t.body}</p>}
        {(t.action || t.secondary) && (
          <div className="mt-2 flex items-center gap-4 flex-wrap">
            {t.action && (
              <button data-toast-action className="text-sm font-medium text-hub-accent hover:underline underline-offset-2"
                onClick={() => { t.action!.onClick(); dismissToast(t.id) }}>{t.action.label}</button>
            )}
            {t.secondary && (
              <button data-toast-action className="text-sm text-hub-subtext hover:text-hub-text hover:underline underline-offset-2"
                onClick={() => { t.secondary!.onClick(); dismissToast(t.id) }}>{t.secondary.label}</button>
            )}
          </div>
        )}
      </div>
      <IconButton label="Dismiss" size="sm" icon={<X size={16} />} onClick={() => dismissToast(t.id)} className="-mr-2 -mt-2" />
    </div>
  )
}

// mounted once, in the shell
export function Toaster() {
  const list = useToasts(s => s.list)
  return (
    <div aria-live="polite" data-pad-region className="pad-room-toast fixed bottom-4 right-4 z-[60] flex flex-col gap-2 items-end pointer-events-none">
      {list.map(t => <ToastCard key={t.id} t={t} />)}
    </div>
  )
}
