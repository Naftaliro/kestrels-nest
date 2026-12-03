import { describe, it, expect } from 'vitest'
import { timeAgo, toastTone, unreadLabel, bellLabel } from './notifyLogic'

describe('the bell', () => {
  it('says how long ago, in plain words', () => {
    const now = new Date(2026, 11, 3, 15, 0).getTime()
    expect(timeAgo(now - 10_000, now)).toBe('just now')
    expect(timeAgo(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(timeAgo(now - 3 * 3600_000, now)).toBe('3 h ago')
    expect(timeAgo(new Date(2026, 11, 2, 8, 0).getTime(), now)).toBe('yesterday')
    expect(timeAgo(new Date(2026, 10, 20, 8, 0).getTime(), now)).not.toMatch(/ago|yesterday/)
    // a clock that went backwards isn't "in the future"
    expect(timeAgo(now + 60_000, now)).toBe('just now')
  })
  it('counts new alerts and labels the bell for screen readers', () => {
    expect(unreadLabel(0)).toBe('')
    expect(unreadLabel(3)).toBe('3')
    expect(unreadLabel(12)).toBe('9+')
    expect(bellLabel(0)).toBe('Notifications')
    expect(bellLabel(2)).toBe('Notifications, 2 new')
  })
  it('maps alert tones to toast tones', () => {
    expect(toastTone('neutral')).toBe('info')
    expect(toastTone('danger')).toBe('danger')
  })
})
