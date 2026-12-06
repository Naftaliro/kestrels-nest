// Times for names that sort by when they were made (undo folders, config history): each one is
// later than the last this app handed out, so two made in the same millisecond still sort in
// the order they were made, instead of by a random part or a "-2" that sorts before ".txt"

let last = 0

export function nextStampMs(now = Date.now()): number {
  last = Math.max(now, last + 1)
  return last
}

// 2026-12-06T18-00-00-000Z: sortable as text, and a valid file name everywhere
export function stampText(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, '-')
}
