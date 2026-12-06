// The parts of the shared components that are logic, not looks, so they can be unit tested
// without a DOM: focus trapping, the toast queue, stepper states, progress messages.

// ── Focus ────────────────────────────────────────────────────────────────────

// what can take keyboard focus inside a dialog or a page
export const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])', 'webview',
].join(',')

// Tab / Shift+Tab inside a trap: where focus goes next, wrapping at both ends. `current` is -1
// when focus is outside the trap (it then goes to the first or last element)
export function trapIndex(current: number, count: number, backwards: boolean): number {
  if (count <= 0) return -1
  if (current < 0) return backwards ? count - 1 : 0
  return backwards ? (current - 1 + count) % count : (current + 1) % count
}

// Arrow keys in a list (library, wizard choices): up/down or left/right, wrapping, Home/End
export function listIndex(current: number, count: number, key: string, orientation: 'vertical' | 'horizontal' | 'both' = 'vertical'): number | null {
  if (count <= 0) return null
  const prev = orientation === 'horizontal' ? ['ArrowLeft'] : orientation === 'vertical' ? ['ArrowUp'] : ['ArrowUp', 'ArrowLeft']
  const next = orientation === 'horizontal' ? ['ArrowRight'] : orientation === 'vertical' ? ['ArrowDown'] : ['ArrowDown', 'ArrowRight']
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (prev.includes(key)) return current <= 0 ? count - 1 : current - 1
  if (next.includes(key)) return current < 0 || current >= count - 1 ? 0 : current + 1
  return null
}

// ── Toasts ───────────────────────────────────────────────────────────────────

export type ToastTone = 'success' | 'info' | 'warn' | 'danger'
export interface ToastInput {
  tone?: ToastTone
  title: string
  body?: string
  action?: { label: string; onClick: () => void }
  // a second, quieter button next to the action ("Report a problem" on a crash)
  secondary?: { label: string; onClick: () => void }
  // ms before it goes by itself; errors stay until closed unless set. 0 = stays
  timeoutMs?: number
}
export interface Toast extends Required<Pick<ToastInput, 'title'>> {
  id: number
  tone: ToastTone
  body?: string
  action?: ToastInput['action']
  secondary?: ToastInput['secondary']
  timeoutMs: number
}

export const TOAST_MAX = 3

export function toastTimeout(t: ToastInput): number {
  if (t.timeoutMs !== undefined) return Math.max(0, t.timeoutMs)
  // problems stay until read; a toast with a button stays long enough to reach it
  if (t.tone === 'danger') return 0
  return t.action ? 8000 : 5000
}

// Adds a toast. The same message twice isn't stacked (it replaces the old one), and only the
// newest TOAST_MAX stay on screen
export function pushToast(list: Toast[], input: ToastInput, id: number, max = TOAST_MAX): Toast[] {
  const toast: Toast = {
    id, tone: input.tone || 'info', title: input.title,
    ...(input.body ? { body: input.body } : {}),
    ...(input.action ? { action: input.action } : {}),
    ...(input.secondary ? { secondary: input.secondary } : {}),
    timeoutMs: toastTimeout(input),
  }
  // the same title and tone is the same news, told again with more in it ("GH is up" and then
  // "GH is up, join code 123456"): the newer one replaces it. Problems only merge when they
  // say exactly the same, so two different errors both stay
  const same = (t: Toast) => t.title === toast.title && t.tone === toast.tone && (toast.tone !== 'danger' || t.body === toast.body)
  const rest = list.filter(t => !same(t))
  return [...rest, toast].slice(-max)
}

// ── Logs ─────────────────────────────────────────────────────────────────────

// A log box follows new lines while it's scrolled to the bottom (or near it); once someone
// scrolls up to read, it stays where they are
export function nearBottom(scrollTop: number, clientHeight: number, scrollHeight: number, slack = 24): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= slack
}

// ── Stepper ──────────────────────────────────────────────────────────────────

export type StepState = 'done' | 'current' | 'todo'
export function stepStates(ids: string[], current: string): StepState[] {
  const at = ids.indexOf(current)
  return ids.map((_, i) => (at < 0 ? 'todo' : i < at ? 'done' : i === at ? 'current' : 'todo'))
}

// ── Progress, in words ───────────────────────────────────────────────────────

export type ProgressState = 'waiting' | 'running' | 'done' | 'failed'
export interface ProgressInfo {
  state: ProgressState
  // 0..100, or null when nobody knows (Steam's download tool often doesn't say)
  pct?: number | null
  bytesDone?: number
  bytesTotal?: number
  // when it started (ms), for "about 2 minutes left"
  startedAt?: number
  now?: number
  // the problem, for failed
  message?: string
}

export function humanBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}

export function humanDuration(ms: number): string {
  const min = ms / 60000
  if (min < 1) return 'less than a minute'
  if (min < 1.5) return 'about a minute'
  if (min < 60) return `about ${Math.round(min)} minutes`
  const h = min / 60
  return h < 1.5 ? 'about an hour' : `about ${Math.round(h)} hours`
}

// The line under a progress bar: what's happening in plain words
export function progressText(p: ProgressInfo): string {
  if (p.state === 'waiting') return 'Waiting for its turn'
  if (p.state === 'done') return 'Done'
  if (p.state === 'failed') return p.message?.trim() || "That didn't work"
  const parts: string[] = []
  const pct = typeof p.pct === 'number' && Number.isFinite(p.pct) ? Math.min(100, Math.max(0, p.pct)) : null
  if (p.bytesTotal && p.bytesTotal > 0 && p.bytesDone !== undefined) parts.push(`${humanBytes(p.bytesDone)} of ${humanBytes(p.bytesTotal)}`)
  else if (pct !== null) parts.push(`${Math.floor(pct)}%`)
  // a time left only once there's enough to go on: 3 seconds in and 2% done
  if (pct !== null && pct >= 2 && pct < 100 && p.startedAt !== undefined && p.now !== undefined) {
    const elapsed = p.now - p.startedAt
    if (elapsed >= 3000) parts.push(`${humanDuration((elapsed / pct) * (100 - pct))} left`)
  }
  return parts.length ? parts.join(' · ') : 'Working on it...'
}

// "Before you start" and other lists of problems: the card looks like its worst problem
// (an error is danger, warnings only are warn, nothing left is neutral)
export function problemsTone(levels: Array<'error' | 'warning' | string>): 'danger' | 'warn' | 'neutral' {
  if (levels.includes('error')) return 'danger'
  return levels.length ? 'warn' : 'neutral'
}
