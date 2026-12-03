import { describe, it, expect } from 'vitest'
import { quitChoice, quitPlan, quitQuestion, QUIT_BUTTONS } from './quitPlan'

const a = { gameName: 'Valheim', profileId: 'a', label: 'Friday', detachable: true }
const b = { gameName: 'Other', profileId: 'b', detachable: false }

describe('closing the app with servers running', () => {
  it('offers stop (default), keep running and cancel', () => {
    expect(QUIT_BUTTONS).toEqual(['Stop servers', 'Keep running in background', 'Cancel'])
    expect(quitChoice(0)).toBe('stop')
    expect(quitChoice(1)).toBe('keep')
    expect(quitChoice(2)).toBe('cancel')
    // closing the dialog some other way is a cancel
    expect(quitChoice(-1)).toBe('cancel')
  })

  it('stops everything, keeps what can run alone, or does nothing', () => {
    expect(quitPlan([a, b], 'stop')).toEqual({ stop: [a, b], keep: [] })
    expect(quitPlan([a, b], 'keep')).toEqual({ stop: [b], keep: [a] })
    expect(quitPlan([a, b], 'cancel')).toEqual({ stop: [], keep: [] })
  })

  it('names the servers and says which can\'t keep running', () => {
    const q = quitQuestion([a, b])
    expect(q.message).toBe('2 game servers are still running.')
    expect(q.detail).toContain('Valheim: Friday')
    expect(q.detail).toContain("b can't run without the app")
    expect(quitQuestion([a]).message).toBe('A game server is still running.')
    expect(quitQuestion([a]).detail).not.toContain("can't run")
  })
})
