// Review L11/L12: no Knox Launcher names, folders or user agent left in the inherited updater;
// the release signer is a brand setting (one place to change for this product).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { BRAND } from '../../../shared/brand'
import { RELEASE_SIGNER } from '../platform/winScripts'

describe('the updater speaks for this product', () => {
  it('has no Knox Launcher strings, temp folders or user agent', () => {
    const src = readFileSync(join(__dirname, 'updater.ts'), 'utf-8')
    expect(src).not.toMatch(/knox|pz-manager|KnoxLauncher/i)
    expect(src).toContain('UPDATE_TEMP_FOLDER = `${BRAND.dataFolderName}-update`')
    expect(src).toContain('userAgentFor(getCurrentVersion())')
  })

  it('takes the release signer from the brand', () => {
    expect(RELEASE_SIGNER).toBe(BRAND.releaseSigner)
    expect(readFileSync(join(__dirname, '..', 'platform', 'winScripts.ts'), 'utf-8')).not.toMatch(/RELEASE_SIGNER = '/)
  })
})
