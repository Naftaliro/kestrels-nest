import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { thunderstoreIconUrl, THUNDERSTORE_ICON_SOURCE } from './images'

describe('Thunderstore icons', () => {
  it('takes icons from the icon folder of the CDN', () => {
    const icon = 'https://ccdn.thunderstore.io/live/repository/icons/denikson-BepInExPack_Valheim-5.4.2333.png'
    expect(thunderstoreIconUrl(icon)).toBe(icon)
  })

  it('refuses anything else', () => {
    for (const bad of [
      'https://ccdn.thunderstore.io/live/repository/packages/a-b-1.0.0.zip', 'https://gcdn.thunderstore.io/live/repository/icons/a.png',
      'http://ccdn.thunderstore.io/live/repository/icons/a.png', 'https://ccdn.thunderstore.io.attacker.example/live/repository/icons/a.png',
      'https://user@ccdn.thunderstore.io/live/repository/icons/a.png', 'https://ccdn.thunderstore.io:444/live/repository/icons/a.png',
      'https://thunderstore.io/live/repository/icons/a.png', 'javascript:alert(1)', '', 7, null,
    ]) expect(thunderstoreIconUrl(bad)).toBeUndefined()
  })

  it("is the only Thunderstore source in the page's Content-Security-Policy, for images only", () => {
    const config = readFileSync(new URL('../../vite.config.mts', import.meta.url), 'utf-8')
    expect(THUNDERSTORE_ICON_SOURCE).toBe('https://ccdn.thunderstore.io/live/repository/icons/')
    expect(config).toMatch(/import \{ THUNDERSTORE_ICON_SOURCE \} from '\.\/shared\/thunderstore\/images'/)
    const imgLine = config.split('\n').find(l => l.includes('img-src'))!
    expect(imgLine).toContain('${THUNDERSTORE_ICON_SOURCE}')
    // nowhere else: scripts, connections and frames stay as they were
    expect(config.split('\n').filter(l => /THUNDERSTORE|thunderstore/.test(l) && !l.startsWith('import'))).toEqual([imgLine])
  })
})
