import { describe, it, expect } from 'vitest'
import { trapIndex, listIndex, pushToast, toastTimeout, stepStates, progressText, humanBytes, humanDuration, nearBottom, TOAST_MAX, type Toast } from './logic'
import { contrast, TEXT, SURFACE, TONE_HEX, over, MOCHA } from '../design/tokens'

describe('focus trap', () => {
  it('wraps forwards and backwards', () => {
    expect(trapIndex(2, 3, false)).toBe(0)
    expect(trapIndex(0, 3, true)).toBe(2)
    expect(trapIndex(1, 3, false)).toBe(2)
  })
  it('enters at the first or last element from outside', () => {
    expect(trapIndex(-1, 4, false)).toBe(0)
    expect(trapIndex(-1, 4, true)).toBe(3)
  })
  it('has nowhere to go with nothing focusable', () => {
    expect(trapIndex(0, 0, false)).toBe(-1)
  })
})

describe('list keys', () => {
  it('moves and wraps vertically', () => {
    expect(listIndex(0, 3, 'ArrowDown')).toBe(1)
    expect(listIndex(2, 3, 'ArrowDown')).toBe(0)
    expect(listIndex(0, 3, 'ArrowUp')).toBe(2)
    expect(listIndex(1, 3, 'ArrowLeft')).toBeNull()
  })
  it('Home and End, and both orientations', () => {
    expect(listIndex(1, 5, 'End')).toBe(4)
    expect(listIndex(3, 5, 'Home')).toBe(0)
    expect(listIndex(1, 5, 'ArrowRight', 'both')).toBe(2)
    expect(listIndex(1, 5, 'ArrowRight', 'horizontal')).toBe(2)
    expect(listIndex(1, 5, 'ArrowDown', 'horizontal')).toBeNull()
  })
  it('starts at the top from nowhere', () => {
    expect(listIndex(-1, 3, 'ArrowDown')).toBe(0)
    expect(listIndex(-1, 3, 'ArrowUp')).toBe(2)
  })
})

describe('toasts', () => {
  it('keeps only the newest few', () => {
    let list: Toast[] = []
    for (let i = 0; i < 5; i++) list = pushToast(list, { title: `t${i}` }, i)
    expect(list.map(t => t.title)).toEqual(['t2', 't3', 't4'])
    expect(list).toHaveLength(TOAST_MAX)
  })
  it("doesn't stack the same message", () => {
    let list = pushToast([], { title: 'Saved', tone: 'success' }, 1)
    list = pushToast(list, { title: 'Saved', tone: 'success' }, 2)
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(2)
  })
  it('a newer word on the same news replaces the old toast (server up, then its join code)', () => {
    let list = pushToast([], { title: 'GH is up', body: 'Friends can join now.', tone: 'success' }, 1)
    list = pushToast(list, { title: 'GH is up', body: 'Join code: 123456.', tone: 'success' }, 2)
    expect(list.map(t => [t.id, t.body])).toEqual([[2, 'Join code: 123456.']])
  })
  it('two different problems with the same title both stay', () => {
    let list = pushToast([], { title: "That didn't work", body: 'A', tone: 'danger' }, 1)
    list = pushToast(list, { title: "That didn't work", body: 'B', tone: 'danger' }, 2)
    expect(list.map(t => t.body)).toEqual(['A', 'B'])
    list = pushToast(list, { title: "That didn't work", body: 'B', tone: 'danger' }, 3)
    expect(list.map(t => t.id)).toEqual([1, 3])
  })
  it('problems stay until closed, the rest go by themselves', () => {
    expect(toastTimeout({ title: 'x', tone: 'danger' })).toBe(0)
    expect(toastTimeout({ title: 'x', tone: 'success' })).toBe(5000)
    expect(toastTimeout({ title: 'x', action: { label: 'Undo', onClick: () => undefined } })).toBe(8000)
    expect(toastTimeout({ title: 'x', tone: 'danger', timeoutMs: 3000 })).toBe(3000)
  })
})

describe('log box', () => {
  it('follows new lines only while it is at (or near) the bottom', () => {
    expect(nearBottom(680, 320, 1000)).toBe(true)
    expect(nearBottom(660, 320, 1000)).toBe(true)
    expect(nearBottom(400, 320, 1000)).toBe(false)
    // shorter than the box: nothing to scroll
    expect(nearBottom(0, 320, 200)).toBe(true)
  })
})

describe('stepper', () => {
  it('marks steps before the current one done', () => {
    expect(stepStates(['a', 'b', 'c'], 'b')).toEqual(['done', 'current', 'todo'])
    expect(stepStates(['a', 'b'], 'zzz')).toEqual(['todo', 'todo'])
  })
})

describe('progress in words', () => {
  it('says what state it is in', () => {
    expect(progressText({ state: 'waiting' })).toBe('Waiting for its turn')
    expect(progressText({ state: 'done' })).toBe('Done')
    expect(progressText({ state: 'failed' })).toBe("That didn't work")
    expect(progressText({ state: 'failed', message: 'No space left on the drive.' })).toBe('No space left on the drive.')
    expect(progressText({ state: 'running' })).toBe('Working on it...')
  })
  it('gives sizes and a time left once it knows enough', () => {
    expect(progressText({ state: 'running', pct: 50, startedAt: 0, now: 1000 })).toBe('50%')
    expect(progressText({ state: 'running', pct: 50, startedAt: 0, now: 120000 })).toBe('50% · about 2 minutes left')
    expect(progressText({ state: 'running', pct: 25, bytesDone: 100 * 1024 ** 2, bytesTotal: 400 * 1024 ** 2, startedAt: 0, now: 10000 }))
      .toBe('100 MB of 400 MB · less than a minute left')
    expect(progressText({ state: 'running', pct: 1, startedAt: 0, now: 60000 })).toBe('1%')
    expect(progressText({ state: 'running', pct: 140 })).toBe('100%')
  })
  it('sizes and durations read like a person wrote them', () => {
    expect(humanBytes(512)).toBe('512 B')
    expect(humanBytes(3 * 1024 ** 2)).toBe('3.0 MB')
    expect(humanBytes(2.5 * 1024 ** 3)).toBe('2.5 GB')
    expect(humanDuration(30_000)).toBe('less than a minute')
    expect(humanDuration(65_000)).toBe('about a minute')
    expect(humanDuration(3 * 3600_000)).toBe('about 3 hours')
  })
})

describe('tokens stay readable', () => {
  it('body and helper text meet 4.5:1 on the page, 4.4:1 on cards', () => {
    for (const fg of [TEXT.primary, TEXT.secondary, TEXT.muted]) {
      expect(contrast(fg, SURFACE.base)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(fg, SURFACE.mantle)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(fg, SURFACE.card)).toBeGreaterThanOrEqual(4.4)
    }
  })
  it('every tone reads on a card and on its own tinted badge', () => {
    for (const hex of Object.values(TONE_HEX)) {
      expect(contrast(hex, SURFACE.card)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(hex, over(hex, 0.1, SURFACE.card))).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('dark text on the accent (primary buttons)', () => {
    expect(contrast(MOCHA.crust, MOCHA.mauve)).toBeGreaterThanOrEqual(7)
  })
})

describe('problemsTone', () => {
  it('looks like the worst problem', async () => {
    const { problemsTone } = await import('./logic')
    expect(problemsTone(['warning', 'error'])).toBe('danger')
    expect(problemsTone(['warning'])).toBe('warn')
    expect(problemsTone([])).toBe('neutral')
  })
})
