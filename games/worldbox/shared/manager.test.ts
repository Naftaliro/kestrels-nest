import { describe, it, expect } from 'vitest'
import { decideManager, type ManagerFacts } from './manager'

const base: ManagerFacts = { studioInstalled: false, studioAutoUpdate: null, legacyTask: false, choice: null }

describe('who keeps the suite mods up to date', () => {
  it('is Kestrel\'s Nest when nothing else is on the PC', () => {
    const v = decideManager(base)
    expect(v).toMatchObject({ manager: 'kestrels-nest', weAutoUpdate: true, weMayUpdate: true, canTakeOver: false, canGiveBack: false })
  })

  it('is WorldBox Studio when it is installed with its switch on (the default), until the user hands over', () => {
    const v = decideManager({ ...base, studioInstalled: true, studioAutoUpdate: true })
    expect(v).toMatchObject({ manager: 'studio', weAutoUpdate: false, weMayUpdate: false, canTakeOver: true })
    expect(v.headline).toMatch(/WorldBox Studio keeps/)
  })

  it('waits for Studio\'s switch to go off after the user picks Kestrel\'s Nest, then takes over', () => {
    const pending = decideManager({ ...base, studioInstalled: true, studioAutoUpdate: true, choice: 'kestrels-nest' })
    expect(pending).toMatchObject({ manager: 'studio', handoffPending: true, weAutoUpdate: false, weMayUpdate: false, canGiveBack: true })
    expect(pending.lines[0]).toContain('Keep the WorldBox Suite mods up to date')
    const done = decideManager({ ...base, studioInstalled: true, studioAutoUpdate: false, choice: 'kestrels-nest' })
    expect(done).toMatchObject({ manager: 'kestrels-nest', handoffPending: false, weAutoUpdate: true, canGiveBack: true })
  })

  it('hands back to Studio when the user says so', () => {
    const v = decideManager({ ...base, studioInstalled: true, studioAutoUpdate: true, choice: 'studio' })
    expect(v).toMatchObject({ manager: 'studio', weAutoUpdate: false, canTakeOver: true })
  })

  it('says nobody updates when Studio\'s switch is off and nobody picked Kestrel\'s Nest', () => {
    const v = decideManager({ ...base, studioInstalled: true, studioAutoUpdate: false })
    expect(v).toMatchObject({ weAutoUpdate: false, weMayUpdate: true, canTakeOver: true })
    expect(v.headline).toMatch(/Nobody/)
  })

  it('stands back while the old scheduled task exists, whatever was picked, and when it can\'t be checked', () => {
    for (const choice of [null, 'kestrels-nest', 'studio'] as const) {
      for (const studioInstalled of [true, false]) {
        const v = decideManager({ ...base, legacyTask: true, choice, studioInstalled, studioAutoUpdate: studioInstalled ? false : null })
        expect(v).toMatchObject({ manager: 'legacy', weAutoUpdate: false, weMayUpdate: false, canTakeOver: false })
      }
    }
    expect(decideManager({ ...base, legacyTask: 'unknown' })).toMatchObject({ manager: 'legacy', weAutoUpdate: false })
    expect(decideManager({ ...base, legacyTask: true, studioInstalled: true }).lines.join(' ')).toMatch(/WorldBox Studio/)
  })

  it('takes the job back when Studio was handed it and then uninstalled', () => {
    const v = decideManager({ ...base, choice: 'studio' })
    expect(v).toMatchObject({ manager: 'kestrels-nest', weAutoUpdate: true })
    expect(v.lines.join(' ')).toMatch(/isn't on this PC anymore/)
  })

  it('never lets both apps update at once', () => {
    for (const studioInstalled of [true, false]) {
      for (const studioAutoUpdate of [true, false, null]) {
        for (const legacyTask of [true, false, 'unknown'] as const) {
          for (const choice of [null, 'kestrels-nest', 'studio'] as const) {
            const f: ManagerFacts = { studioInstalled, studioAutoUpdate: studioInstalled ? studioAutoUpdate : null, legacyTask, choice }
            const v = decideManager(f)
            const studioUpdates = studioInstalled && f.studioAutoUpdate !== false && legacyTask === false
            if (studioUpdates || legacyTask !== false) expect(v.weAutoUpdate, JSON.stringify(f)).toBe(false)
          }
        }
      }
    }
  })
})
