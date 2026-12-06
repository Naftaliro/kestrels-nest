import { describe, it, expect } from 'vitest'
import { box, pickNeighbour, isAhead, gapAlong, gapAcross, edgeOrigin, intersects, REVERSE, type Box } from './spatial'

// a 4-column card grid like the library (each card: a title, and an Open button under it)
function grid(cols: number, rows: number) {
  const out: Array<{ name: string; b: Box }> = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = 280 + c * 260
      const y = 100 + r * 300
      out.push({ name: `title${r}${c}`, b: box(x + 16, y + 200, 200, 24) })
      out.push({ name: `open${r}${c}`, b: box(x + 16, y + 236, 60, 32) })
    }
  }
  return out
}

const pick = (items: Array<{ name: string; b: Box }>, from: string, d: 'up' | 'down' | 'left' | 'right') => {
  const i = items.findIndex(x => x.name === from)
  const j = pickNeighbour(items[i].b, items.map(x => x.b), d, i)
  return j < 0 ? null : items[j].name
}

describe('spatial focus: which control is that way', () => {
  it('measures along and across', () => {
    const a = box(0, 0, 100, 40)
    expect(gapAlong(a, box(0, 50, 100, 40), 'down')).toBe(10)
    expect(gapAlong(a, box(0, -60, 100, 40), 'up')).toBe(20)
    expect(gapAlong(a, box(130, 0, 10, 10), 'right')).toBe(30)
    expect(gapAlong(a, box(-50, 0, 10, 10), 'left')).toBe(40)
    expect(gapAcross(a, box(50, 100, 100, 40), 'down')).toBe(0)
    expect(gapAcross(a, box(150, 100, 100, 40), 'down')).toBe(50)
    expect(gapAcross(a, box(200, 60, 10, 10), 'right')).toBe(20)
  })

  it('never counts the control next to us on the same row as up or down', () => {
    const here = box(0, 0, 100, 40)
    const nextOnRow = box(110, 4, 32, 32)
    expect(isAhead(here, nextOnRow, 'down')).toBe(false)
    expect(isAhead(here, nextOnRow, 'up')).toBe(false)
    expect(isAhead(here, nextOnRow, 'right')).toBe(true)
    expect(isAhead(here, nextOnRow, 'left')).toBe(false)
  })

  it('lets a pixel of overlap through (borders, tab bars pulled down by 1px)', () => {
    expect(isAhead(box(0, 0, 100, 44), box(0, 43, 100, 40), 'down')).toBe(true)
  })

  it('goes down a list and stops at the end', () => {
    const list = [0, 1, 2, 3].map(i => ({ name: `g${i}`, b: box(12, 100 + i * 60, 232, 56) }))
    expect(pick(list, 'g0', 'down')).toBe('g1')
    expect(pick(list, 'g2', 'up')).toBe('g1')
    expect(pick(list, 'g3', 'down')).toBeNull()
    expect(pick(list, 'g0', 'up')).toBeNull()
  })

  it('moves across a tab bar', () => {
    const tabs = ['Overview', 'Play', 'Server', 'Mods'].map((t, i) => ({ name: t, b: box(280 + i * 100, 80, 96, 44) }))
    expect(pick(tabs, 'Play', 'right')).toBe('Server')
    expect(pick(tabs, 'Play', 'left')).toBe('Overview')
    expect(pick(tabs, 'Mods', 'right')).toBeNull()
    expect(pick(tabs, 'Play', 'down')).toBeNull()
  })

  it('goes straight down a card grid: title, its own button, then the card below', () => {
    const g = grid(4, 2)
    expect(pick(g, 'title01', 'down')).toBe('open01')
    expect(pick(g, 'open01', 'down')).toBe('title11')
    expect(pick(g, 'title11', 'up')).toBe('open01')
    expect(pick(g, 'open01', 'up')).toBe('title01')
  })

  it('goes sideways to the next card in the row', () => {
    const g = grid(4, 2)
    expect(pick(g, 'title01', 'right')).toBe('title02')
    expect(pick(g, 'title02', 'left')).toBe('title01')
    expect(pick(g, 'title03', 'right')).toBeNull()
  })

  it('prefers what is in line over what is merely close', () => {
    const here = box(100, 100, 80, 40)
    const inLine = box(110, 190, 60, 40)
    // nearer by distance, but it reaches as far down as the one in line
    const offToTheSide = box(200, 160, 80, 60)
    expect(pickNeighbour(here, [offToTheSide, inLine], 'down')).toBe(1)
    // sideways, in line always wins
    expect(pickNeighbour(here, [box(400, 100, 40, 40), box(200, 150, 40, 40)], 'right')).toBe(0)
  })

  it("doesn't leave a card grid sideways for something nearer in another column", () => {
    // up from a card's title (second row): the button of the card above, not the sidebar row
    // that starts a little higher but sits far off to the left
    const title = box(625, 570, 185, 22)
    const buttonAbove = box(625, 343, 109, 30)
    const sidebarRow = box(12, 493, 224, 54)
    expect(pickNeighbour(title, [sidebarRow, buttonAbove], 'up')).toBe(1)
  })

  it('takes the one off to the side when it is entirely nearer (down from the last tab)', () => {
    const lastTab = box(700, 80, 90, 44)
    const firstRow = box(280, 150, 200, 40)
    const farBelow = box(690, 600, 120, 40)
    expect(pickNeighbour(lastTab, [farBelow, firstRow], 'down')).toBe(1)
  })

  it('crosses from the sidebar into the page and back at about the same height', () => {
    const sidebar = [0, 1, 2, 3, 4].map(i => ({ name: `game${i}`, b: box(12, 120 + i * 60, 232, 56) }))
    const page = [
      { name: 'play', b: box(300, 330, 120, 48) },
      { name: 'header', b: box(300, 60, 160, 40) },
    ]
    const all = [...sidebar, ...page]
    expect(pick(all, 'game3', 'right')).toBe('play')
    expect(pick(all, 'play', 'left')).toBe('game3')
  })

  it('skips empty boxes and the control itself', () => {
    const here = box(0, 0, 100, 40)
    expect(pickNeighbour(here, [here, box(0, 100, 0, 0)], 'down', 0)).toBe(-1)
  })

  it('breaks a tie by the nearer centre', () => {
    const here = box(100, 0, 100, 40)
    // both overlap us across and are as far down; the second is centred under us
    const a = box(0, 100, 150, 40)
    const b = box(110, 100, 80, 40)
    expect(pickNeighbour(here, [a, b], 'down')).toBe(1)
  })

  it('starts from the edge of the view when focus has scrolled away', () => {
    const view = box(256, 100, 1024, 600)
    const off = box(300, -400, 100, 40)
    expect(intersects(off, view)).toBe(false)
    const origin = edgeOrigin(view, off, 'down')
    expect(origin.bottom).toBeLessThan(view.top)
    const first = box(300, 120, 100, 40)
    const second = box(300, 400, 100, 40)
    const above = box(300, 20, 100, 40)
    expect(pickNeighbour(origin, [second, above, first], 'down')).toBe(2)
    const up = edgeOrigin(view, box(300, 2000, 100, 40), 'up')
    expect(up.top).toBeGreaterThan(view.bottom)
    expect(pickNeighbour(up, [first, second], 'up')).toBe(1)
    expect(edgeOrigin(view, null, 'right').right).toBeLessThan(view.left)
    expect(edgeOrigin(view, null, 'left').left).toBeGreaterThan(view.right)
  })

  it('knows the way back', () => {
    expect(REVERSE.up).toBe('down')
    expect(REVERSE.left).toBe('right')
  })
})
