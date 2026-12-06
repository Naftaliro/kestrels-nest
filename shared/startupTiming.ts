// How long the app took to start, as one log line ("[startup] ..."), so a slow start shows up
// in "Report a problem" and a change can be measured (docs/PERFORMANCE.md). The main process
// keeps its own marks (ms since it started); the window sends its own as wall-clock times,
// turned into the main process's clock here. No Electron in here.

// the main process's marks, in the order they happen
export const MAIN_MARKS = ['code', 'ready', 'window', 'setup', 'loaded'] as const
export type MainMark = typeof MAIN_MARKS[number]

// what the window sends (wall-clock ms, Date.now() / performance.timeOrigin based)
export interface WindowTiming {
  // first paint with content in it (the browser's first-contentful-paint)
  firstPaint?: number
  // the shell's first render is on screen (sidebar and library, before detection answers)
  shell?: number
  // detection answered and the library shows it (installed badges, the order)
  library?: number
}

const LABELS: Record<MainMark | keyof WindowTiming, string> = {
  code: 'main code',
  ready: 'ready',
  window: 'window',
  setup: 'handlers',
  loaded: 'page loaded',
  firstPaint: 'first paint',
  shell: 'shell',
  library: 'library ready',
}

const ms = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 3_600_000 ? Math.round(v) : null)

// the window's wall-clock times on the main process's clock (origin: its wall-clock start).
// Anything that isn't a sane number (or comes from before the start) is left out
export function windowMarks(t: unknown, origin: number): Partial<Record<keyof WindowTiming, number>> {
  if (!t || typeof t !== 'object') return {}
  const out: Partial<Record<keyof WindowTiming, number>> = {}
  for (const k of ['firstPaint', 'shell', 'library'] as const) {
    const v = (t as Record<string, unknown>)[k]
    if (typeof v !== 'number') continue
    const rel = ms(v - origin)
    if (rel !== null) out[k] = rel
  }
  return out
}

// "[startup] main code 210 ms, ready 340 ms, ..." in the order things happened
export function startupLine(main: Partial<Record<MainMark, number>>, win: Partial<Record<keyof WindowTiming, number>>): string {
  const parts: Array<[string, number]> = []
  for (const k of MAIN_MARKS) { const v = ms(main[k]); if (v !== null) parts.push([LABELS[k], v]) }
  for (const k of ['firstPaint', 'shell', 'library'] as const) { const v = ms(win[k]); if (v !== null) parts.push([LABELS[k], v]) }
  parts.sort((a, b) => a[1] - b[1])
  return `[startup] ${parts.map(([l, v]) => `${l} ${v} ms`).join(', ')}`
}
