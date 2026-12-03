import { describe, it, expect } from 'vitest'
import { guideFor } from '../../../core/ui/wizard/wizardLogic'
import { pzGame } from '../module'
import { pzUiOnboarding } from './onboarding'

describe('Project Zomboid in the setup guide', () => {
  it("its own steps are used (they point at tabs it has)", () => {
    for (const goal of ['play', 'host', 'join'] as const) expect(guideFor(goal, pzGame, pzUiOnboarding)).toEqual(pzUiOnboarding[goal])
  })
})
