import { describe, it, expect } from 'vitest'
import { DEFAULT_VISIBILITY, asVisibility, asksVisibility, isListed, listingProblems, visibilityLabel, visibilityOf } from './listing'

describe('who can find a server', () => {
  it('is "Just friends" unless "everyone" was picked', () => {
    expect(DEFAULT_VISIBILITY).toBe('friends')
    expect(asVisibility('everyone')).toBe('everyone')
    for (const v of [undefined, null, '', 'friends', 'public', 'Everyone', true, 1, {}]) expect(asVisibility(v)).toBe('friends')
    expect(isListed('everyone')).toBe(true)
    expect(isListed('friends')).toBe(false)
    expect(isListed(undefined)).toBe(false)
    expect(visibilityOf(true)).toBe('everyone')
    expect(visibilityOf(false)).toBe('friends')
    expect(visibilityLabel('friends')).toBe('Just friends')
  })

  it('only asks for games with a real choice', () => {
    expect(asksVisibility({ kind: 'choice', setting: 'x', friendsJoin: 'x', everyone: 'x' })).toBe(true)
    expect(asksVisibility({ kind: 'always', friendsJoin: 'x', why: 'x' })).toBe(false)
    expect(asksVisibility({ kind: 'none', friendsJoin: 'x', why: 'x' })).toBe(false)
    expect(asksVisibility(undefined)).toBe(false)
  })

  it('checks a listing says enough', () => {
    expect(listingProblems('g', undefined)).toHaveLength(1)
    expect(listingProblems('g', { kind: 'choice', setting: '-public', friendsJoin: 'Join code.', everyone: 'Listed.' })).toEqual([])
    expect(listingProblems('g', { kind: 'choice', friendsJoin: 'Join code.' })).toHaveLength(1)
    expect(listingProblems('g', { kind: 'always', friendsJoin: 'By name.' })).toHaveLength(1)
    expect(listingProblems('g', { kind: 'sometimes' as never, friendsJoin: 'x', why: 'x' })).toHaveLength(1)
  })
})
