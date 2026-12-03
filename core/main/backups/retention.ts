// Which snapshots to keep (pure, so it's tested). The default for game worlds:
//   - the newest `keepLast` (24) automatic ones
//   - plus the newest one of each of the last `dailyDays` (7) days
//   - snapshots made by hand are kept until the user deletes them
//   - "before restore" undo snapshots: the newest `keepUndo` (3)

export interface RetentionPolicy {
  keepLast: number
  dailyDays: number
  keepUndo: number
  keepManual: boolean
}

export const DEFAULT_RETENTION: RetentionPolicy = { keepLast: 24, dailyDays: 7, keepUndo: 3, keepManual: true }

export interface RetentionItem {
  id: string
  // ms
  createdAt: number
  manual?: boolean
  undo?: boolean
}

// the local calendar day of a time, as a key
const dayKey = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` }

export function planRetention(items: RetentionItem[], policy: RetentionPolicy, now: number): { keep: string[]; remove: string[] } {
  const keep = new Set<string>()
  const newest = [...items].sort((a, b) => b.createdAt - a.createdAt)
  const undo = newest.filter(i => i.undo)
  const manual = newest.filter(i => i.manual && !i.undo)
  const auto = newest.filter(i => !i.undo && !i.manual)
  undo.slice(0, Math.max(0, policy.keepUndo)).forEach(i => keep.add(i.id))
  if (policy.keepManual) manual.forEach(i => keep.add(i.id))
  auto.slice(0, Math.max(0, policy.keepLast)).forEach(i => keep.add(i.id))
  // one per day for the last N days (today counts as one of them)
  const days = new Set<string>()
  for (let d = 0; d < policy.dailyDays; d++) days.add(dayKey(now - d * 86_400_000))
  const seenDay = new Set<string>()
  for (const i of auto) {
    const k = dayKey(i.createdAt)
    if (!days.has(k) || seenDay.has(k)) continue
    seenDay.add(k)
    keep.add(i.id)
  }
  return { keep: newest.filter(i => keep.has(i.id)).map(i => i.id), remove: newest.filter(i => !keep.has(i.id)).map(i => i.id) }
}

export function cleanPolicy(p: unknown): RetentionPolicy {
  const x = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
  const int = (v: unknown, d: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : d)
  return {
    keepLast: int(x.keepLast, DEFAULT_RETENTION.keepLast, 500),
    dailyDays: int(x.dailyDays, DEFAULT_RETENTION.dailyDays, 365),
    keepUndo: int(x.keepUndo, DEFAULT_RETENTION.keepUndo, 50),
    keepManual: typeof x.keepManual === 'boolean' ? x.keepManual : DEFAULT_RETENTION.keepManual,
  }
}
