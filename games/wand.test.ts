import { describe, it, expect } from 'vitest'
import { GAMES } from './index'

// Wand links (games' `wand`): checked by hand on 2026-12-07, one page per game. A game Wand
// doesn't support (WorldBox, and Minecraft, Hytale or Rust when they come) has none
describe('Wand links', () => {
  it('are Wand trainer pages over https', () => {
    for (const g of GAMES.filter(x => x.wand)) {
      expect(g.wand, g.id).toMatch(/^https:\/\/www\.wemod\.com\/cheats\/[a-z0-9-]+-trainers$/)
    }
  })
  it('are on the games checked, and only those', () => {
    expect(GAMES.filter(x => x.wand).map(x => x.id).sort()).toEqual(
      ['dst', 'lethalcompany', 'palworld', 'pz', 'repo', 'satisfactory', 'sevendays', 'terraria', 'valheim'])
  })
})
