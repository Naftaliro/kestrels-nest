// Review L3: a server install folder is checked by containment, not by string prefix.
import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext } from '../../../../shared/games/types'

vi.mock('electron', () => ({ shell: { openPath: async () => '' }, app: { getPath: () => tmpdir() } }))

import { checkedInstallDir } from '../installDir'
import { serversInstallRoot } from '../paths'

const OS: 'win32' | 'linux' = process.platform === 'win32' ? 'win32' : 'linux'

function ctxIn() {
  const root = mkdtempSync(join(tmpdir(), 'pal-dir-'))
  return { os: OS, dataDir: join(root, 'data'), steamcmdDir: join(root, 'tools', 'steamcmd'), log: { info() {}, warn() {}, error() {} } } as CoreContext
}

describe('where a Palworld server may be installed', () => {
  it('takes folders inside the servers folder', () => {
    const ctx = ctxIn()
    const inside = join(serversInstallRoot(ctx), 'my-server')
    expect(checkedInstallDir(ctx, inside)).toBe(inside)
  })

  it('refuses a sibling that only starts with the same letters, and a way out with ..', () => {
    const ctx = ctxIn()
    const root = serversInstallRoot(ctx)
    expect(() => checkedInstallDir(ctx, `${root}-evil`)).toThrow(/Choose another folder/)
    const sep = OS === 'win32' ? '\\' : '/'
    expect(() => checkedInstallDir(ctx, `${root}${sep}..${sep}..${sep}..${sep}Desktop`)).toThrow(/Choose another folder/)
  })

  it('refuses something that is not a plain local path', () => {
    const ctx = ctxIn()
    expect(() => checkedInstallDir(ctx, OS === 'win32' ? '\\\\server\\share\\pal' : 'relative/pal')).toThrow(/can't be used/)
  })
})
