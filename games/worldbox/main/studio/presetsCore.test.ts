// Against the real suite mods: needs WORLDBOX_SUITE_DIR (a worldbox-suite checkout, read only)
import { existsSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { HAS_REPO, cleanupTemp, makeGame, REPO_ROOT, tempDir } from '../../shared/mods/testUtil'
import type { GameInstall } from '../../shared/mods'
import { installFromBundle, type ModsDeps } from './modsCore'
import { applyPreset, listPresetBackups, listPresets, previewPreset, undoLastPreset } from './presetsCore'

afterEach(cleanupTemp)

function deps(install: GameInstall, running = false): ModsDeps {
  return { install, resourcesDir: REPO_ROOT, archiveDir: path.join(tempDir('wbarch-'), 'archive'), isGameRunning: async () => running }
}

async function gameWith(folders: string[]): Promise<GameInstall> {
  const g = makeGame(tempDir())
  await installFromBundle(deps(g), folders)
  return g
}

const gwConfig = (g: GameInstall) => path.join(g.modsDir, 'GrandWarfare', 'grandwarfare_config.json')

describe.skipIf(!HAS_REPO)('presets', () => {
  it('lists the presets', () => {
    expect(listPresets().map(p => p.id)).toContain('peaceful-sandbox')
  })

  it('previews what changes and skips mods that are not installed', async () => {
    const g = await gameWith(['GrandWarfare', 'ApexFactions'])
    const pv = (await previewPreset(deps(g), 'peaceful-sandbox'))!
    expect(pv.skipped.sort()).toEqual(['LivingWorld', 'ModernAge'])
    const keys = pv.changes.map(c => `${c.folder}.${c.key}`)
    expect(keys).toContain('GrandWarfare.EnableEspionage')
    expect(keys).toContain('ApexFactions.MaxLivingKingdoms')
    // already-default values aren't listed as changes
    expect(keys).not.toContain('GrandWarfare.EnableAutoEspionage')
    expect(await previewPreset(deps(g), 'nope')).toBeNull()
  })

  it('applies, keeps other settings, and undo puts the files back exactly', async () => {
    const g = await gameWith(['GrandWarfare', 'ApexFactions'])
    // the player has their own value for a setting the preset doesn't touch, and an unknown key
    writeFileSync(gwConfig(g), JSON.stringify({ NavalAttackRangeTiles: 30.5, EnableEspionage: true, SomethingNew: 7 }, null, 2))
    const before = readFileSync(gwConfig(g), 'utf8')
    const apexFile = path.join(g.modsDir, 'ApexFactions', 'apexfactions_config.json')
    const apexExisted = existsSync(apexFile)
    const backups = tempDir('wbpre-')

    const res = await applyPreset(deps(g), 'peaceful-sandbox', backups)
    expect(res.success).toBe(true)
    expect(res.skipped?.sort()).toEqual(['LivingWorld', 'ModernAge'])
    const after = JSON.parse(readFileSync(gwConfig(g), 'utf8'))
    expect(after.EnableEspionage).toBe(false)
    expect(after.EnableNavalCombat).toBe(false)
    expect(after.NavalAttackRangeTiles).toBe(30.5)
    expect(after.SomethingNew).toBe(7)
    expect(readFileSync(gwConfig(g), 'utf8')).toMatch(/"NavalAttackRangeTiles": 30\.5/)
    expect(JSON.parse(readFileSync(apexFile, 'utf8')).MaxLivingKingdoms).toBe(20)
    expect((await listPresetBackups(backups)).map(b => b.presetId)).toEqual(['peaceful-sandbox'])

    const undo = await undoLastPreset(deps(g), backups)
    expect(undo.success).toBe(true)
    expect(readFileSync(gwConfig(g), 'utf8')).toBe(before)
    expect(existsSync(apexFile)).toBe(apexExisted)
    expect(await listPresetBackups(backups)).toEqual([])
    expect((await undoLastPreset(deps(g), backups)).success).toBe(false)
  })

  it('refuses while WorldBox is running', async () => {
    const g = await gameWith(['GrandWarfare'])
    const backups = tempDir('wbpre-')
    const res = await applyPreset(deps(g, true), 'chaos', backups)
    expect(res.success).toBe(false)
    expect(res.message).toMatch(/running/)
    expect(await listPresetBackups(backups)).toEqual([])
  })

  it('says so when none of the preset mods are installed', async () => {
    const g = makeGame(tempDir())
    const res = await applyPreset(deps(g), 'classic', tempDir('wbpre-'))
    expect(res.success).toBe(false)
  })
})
