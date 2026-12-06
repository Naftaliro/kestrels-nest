// Which control the d-pad goes to next: the nearest one in that direction, by position on
// screen. Pure (boxes in, an index out), so it's tested without a page.
//
// A candidate counts as "that way" when its centre is further that way and it overlaps the
// one we're on by less than half the smaller of the two along that axis (a 1 px overlap from
// borders still counts; a button next to us on the same row doesn't count for up or down).
// Among those, the closest wins, where being in line with us (overlapping on the other axis)
// counts for a lot more than being near sideways: like a TV remote, down goes straight down
// when there's something there.

export type Dir = 'up' | 'down' | 'left' | 'right'

export interface Box { left: number; top: number; right: number; bottom: number }

export const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height })

const vertical = (d: Dir) => d === 'up' || d === 'down'
const cx = (b: Box) => (b.left + b.right) / 2
const cy = (b: Box) => (b.top + b.bottom) / 2

export const REVERSE: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' }

// how far past our far edge the candidate starts (negative: they overlap that much)
export function gapAlong(o: Box, c: Box, d: Dir): number {
  switch (d) {
    case 'down': return c.top - o.bottom
    case 'up': return o.top - c.bottom
    case 'right': return c.left - o.right
    case 'left': return o.left - c.right
  }
}

// the space between the two on the other axis (0 when they overlap there: "in line")
export function gapAcross(o: Box, c: Box, d: Dir): number {
  return vertical(d)
    ? Math.max(0, c.left - o.right, o.left - c.right)
    : Math.max(0, c.top - o.bottom, o.top - c.bottom)
}

export function isAhead(o: Box, c: Box, d: Dir): boolean {
  const size = (b: Box) => (vertical(d) ? b.bottom - b.top : b.right - b.left)
  const further = d === 'down' ? cy(c) > cy(o) : d === 'up' ? cy(c) < cy(o) : d === 'right' ? cx(c) > cx(o) : cx(c) < cx(o)
  return further && gapAlong(o, c, d) >= -Math.min(size(o), size(c)) / 2
}

// lower is better. Along the direction weighs 13 times more than across (squared), the
// weighting TV and phone focus finders use; ties go to the one whose centre is closest across
export function score(o: Box, c: Box, d: Dir): number {
  const along = Math.max(0, gapAlong(o, c, d))
  const across = gapAcross(o, c, d)
  return 13 * along * along + across * across
}

// how far away the candidate's far edge is, along the direction
function farEdge(o: Box, c: Box, d: Dir): number {
  switch (d) {
    case 'down': return c.bottom - o.bottom
    case 'up': return o.top - c.top
    case 'right': return c.right - o.right
    case 'left': return o.left - c.left
  }
}

// The candidate to move to, or -1 when there's nothing that way. `candidates` may include the
// origin itself (it's skipped by identity of index `self`).
// Something in line with us wins over something off to the side, unless (up and down only) the
// one off to the side is entirely nearer: down from the last tab on the right still lands on
// the page's first row, not on whatever happens to sit far below that tab
export function pickNeighbour(origin: Box, candidates: Box[], d: Dir, self = -1): number {
  type Best = { i: number; s: number; tie: number }
  let inLine: Best | null = null
  let aside: Best | null = null
  const better = (b: Best | null, i: number, s: number, tie: number) => !b || s < b.s || (s === b.s && tie < b.tie)
  candidates.forEach((c, i) => {
    if (i === self || (c.right - c.left <= 0 && c.bottom - c.top <= 0)) return
    if (!isAhead(origin, c, d)) return
    const s = score(origin, c, d)
    const tie = vertical(d) ? Math.abs(cx(c) - cx(origin)) : Math.abs(cy(c) - cy(origin))
    if (gapAcross(origin, c, d) === 0) { if (better(inLine, i, s, tie)) inLine = { i, s, tie } }
    else if (better(aside, i, s, tie)) aside = { i, s, tie }
  })
  const a = inLine as Best | null
  const b = aside as Best | null
  if (!a) return b ? b.i : -1
  if (!b || !vertical(d)) return a.i
  const lineGap = Math.max(0, gapAlong(origin, candidates[a.i], d))
  // and only when it's nearer sideways than the one in line is ahead: up from a card goes to
  // the card above, not across into the sidebar because the sidebar's row starts a bit higher
  if (lineGap < farEdge(origin, candidates[b.i], d) || gapAcross(origin, candidates[b.i], d) >= lineGap) return a.i
  return a.s <= b.s ? a.i : b.i
}

// Where to start from when the focused control has scrolled out of sight (the triggers scroll
// the page without moving focus): a thin line along the edge of the visible area that the
// move comes from, at the focused control's position across. Down from off screen then lands
// on the first thing at the top of what's visible, not back where the page was
export function edgeOrigin(view: Box, focused: Box | null, d: Dir): Box {
  const x = focused ? Math.min(Math.max(cx(focused), view.left), view.right) : (view.left + view.right) / 2
  const y = focused ? Math.min(Math.max(cy(focused), view.top), view.bottom) : (view.top + view.bottom) / 2
  switch (d) {
    case 'down': return { left: x - 1, right: x + 1, top: view.top - 2, bottom: view.top - 1 }
    case 'up': return { left: x - 1, right: x + 1, top: view.bottom + 1, bottom: view.bottom + 2 }
    case 'right': return { left: view.left - 2, right: view.left - 1, top: y - 1, bottom: y + 1 }
    case 'left': return { left: view.right + 1, right: view.right + 2, top: y - 1, bottom: y + 1 }
  }
}

// is any part of `b` inside `view`
export function intersects(b: Box, view: Box): boolean {
  return b.right > view.left && b.left < view.right && b.bottom > view.top && b.top < view.bottom
}
