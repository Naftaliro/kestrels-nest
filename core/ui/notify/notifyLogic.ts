// Pure helpers for the bell and the alert settings (tested in notifyLogic.test.ts).

import type { AlertTone } from '../../../shared/notify/events'
import type { Tone } from '../design/tokens'

// "just now", "5 min ago", "2 h ago", "yesterday", "3 Dec"
export function timeAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  const d = new Date(at), today = new Date(now)
  const sameDay = d.toDateString() === today.toDateString()
  if (sameDay || h < 6) return `${h} h ago`
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'yesterday'
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

// the toast's tone for an alert's (toasts have no neutral)
export function toastTone(t: AlertTone): 'success' | 'info' | 'warn' | 'danger' {
  return t === 'neutral' ? 'info' : t
}

export function badgeTone(t: AlertTone): Tone {
  return t
}

// "9+" past nine, nothing at zero
export function unreadLabel(n: number): string {
  return n <= 0 ? '' : n > 9 ? '9+' : String(n)
}

// the bell's aria-label
export function bellLabel(n: number): string {
  return n === 0 ? 'Notifications' : `Notifications, ${n} new`
}
