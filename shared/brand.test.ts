// package.json and the build script repeat some of shared/brand.ts (electron-builder reads
// them before any app code runs). These keep them from drifting apart after a rename.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { BRAND, userAgentFor } from './brand'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))
const buildScript = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf-8')

describe('brand and package.json', () => {
  it('names the app the same everywhere', () => {
    expect(pkg.build.productName).toBe(BRAND.name)
    expect(pkg.build.linux.desktop.entry.Name).toBe(BRAND.name)
    expect(pkg.build.appId).toBe(BRAND.appId)
    expect(pkg.build.executableName).toBe(BRAND.exeName)
    expect(pkg.build.linux.executableName).toBe(BRAND.exeName)
    expect(pkg.desktopName).toBe(BRAND.desktopFile)
  })

  it('builds Linux packages with a name xdg-open can read unquoted', () => {
    const m = buildScript.match(/const LINUX_PRODUCT_NAME = '([^']+)'/)
    expect(m?.[1]).toBe(BRAND.exeName)
    expect(BRAND.exeName).toMatch(/^[0-9A-Za-z._-]+$/)
    // every build script goes through the wrapper, or a Linux build gets the quoted path
    for (const name of ['build', 'build:win', 'build:linux']) expect(pkg.scripts[name]).toContain('scripts/build.mjs')
  })

  it('keeps identity values safe for paths, URLs and headers', () => {
    expect(BRAND.protocol).toMatch(/^[a-z][a-z0-9+.-]*$/)
    expect(BRAND.dataFolderName).toMatch(/^[a-z0-9-]+$/)
    expect(BRAND.fileTag).toMatch(/^[a-z0-9-]+$/)
    expect(BRAND.shareCodePrefix).toMatch(/^[A-Z0-9]+$/)
    expect(userAgentFor('1.2.3')).toMatch(/^[A-Za-z0-9]+\/1\.2\.3 \(\+https:\/\/\S+\)$/)
  })
})
