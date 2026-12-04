// "Who can find this server?" for Valheim, through the same IPC the window uses: a new server
// is -public 0 unless "Everyone" was picked, and the server tab's change is -public 1 / 0.

import { describe, it, expect, vi } from 'vitest'
import { tmpdir } from 'os'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0.1.0' }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

import type { CoreContext } from '../../../../shared/games/types'
import { tempCtx } from './fixtures'
import { valheimMain } from '../index'
import { getServer } from '../store'
import { launchFor } from '../server'
import { valheimFriendsJoin, valheimListingProblem, valheimPublic, valheimVisibility, VALHEIM_LISTING } from '../../shared/listing'
import { buildServerArgs, defaultServerProfile } from '../../shared/serverArgs'

function ipcOf(ctx: CoreContext) {
  const h = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
  valheimMain.registerIpc!({ handle: (c, fn) => { h.set(c, fn) }, on() {}, send() {} }, ctx, { server: () => null })
  return async (c: string, ...a: unknown[]) => (await h.get(c)!(null, ...a)) as { success: boolean; server: { id: string; public: boolean } }
}
const publicArg = (args: string[]) => args[args.indexOf('-public') + 1]

describe('Valheim: who can find the server', () => {
  it('maps the choice to -public', () => {
    expect(VALHEIM_LISTING.kind).toBe('choice')
    expect(valheimPublic('friends')).toBe(false)
    expect(valheimPublic('everyone')).toBe(true)
    expect(valheimVisibility({ public: false })).toBe('friends')
    expect(valheimVisibility({ public: true })).toBe('everyone')
    expect(publicArg(buildServerArgs(defaultServerProfile({ password: 'skal-123', public: valheimPublic('friends') })))).toBe('0')
    expect(publicArg(buildServerArgs(defaultServerProfile({ password: 'skal-123', public: valheimPublic('everyone') })))).toBe('1')
  })

  it('a new server is "Just friends" (-public 0) when nothing or anything odd is sent', async () => {
    const ctx = tempCtx('win32')
    const call = ipcOf(ctx)
    for (const visibility of [undefined, 'friends', 'public', true, 1]) {
      const r = await call('servers:create', { name: 'Vikings', password: 'skal-123', ...(visibility === undefined ? {} : { visibility }) })
      expect(r).toMatchObject({ success: true })
      expect(r.server.public).toBe(false)
      expect(publicArg(launchFor(ctx, getServer(ctx, r.server.id), {}).args)).toBe('0')
    }
  })

  it('"Everyone" makes it -public 1, and the server tab can change it back', async () => {
    const ctx = tempCtx('win32')
    const call = ipcOf(ctx)
    const r = await call('servers:create', { name: 'Vikings', password: 'skal-123', visibility: 'everyone' })
    expect(publicArg(launchFor(ctx, getServer(ctx, r.server.id), {}).args)).toBe('1')
    await call('servers:update', r.server.id, { public: valheimPublic('friends') })
    expect(publicArg(launchFor(ctx, getServer(ctx, r.server.id), {}).args)).toBe('0')
  })

  it('a listed server needs a password; friends are told how to get in', () => {
    expect(valheimListingProblem('everyone', '')).toMatch(/password/)
    expect(valheimListingProblem('everyone', 'abcd')).toMatch(/5 characters/)
    expect(valheimListingProblem('everyone', 'skal-123')).toBeUndefined()
    expect(valheimListingProblem('friends', '')).toBeUndefined()
    expect(valheimFriendsJoin(true)).toMatch(/join code/)
    expect(valheimFriendsJoin(false)).toMatch(/address/)
  })
})
