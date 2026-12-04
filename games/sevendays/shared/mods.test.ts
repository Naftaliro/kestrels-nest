import { describe, it, expect } from 'vitest'
import { parseModInfo, modContents, modVerdict, modRoots, modFolderName, sideWords, eacLine } from './mods'

const V2 = `<?xml version="1.0" encoding="UTF-8" ?>
<xml>
  <Name value="KN_BiggerStacks" />
  <DisplayName value="Bigger stacks &amp; more" />
  <Version value="1.2.0" />
  <Description value="Wood stacks to 6000." />
  <Author value="Someone" />
  <Website value="https://example.com/mod" />
</xml>`

describe('ModInfo.xml', () => {
  it('reads the V2 layout the game uses', () => {
    const r = parseModInfo(V2)
    expect(r).toEqual({ ok: true, info: { name: 'KN_BiggerStacks', displayName: 'Bigger stacks & more', version: '1.2.0', description: 'Wood stacks to 6000.', author: 'Someone', website: 'https://example.com/mod' } })
  })
  it('refuses the old Alpha 20 layout, names the game would skip, and odd websites', () => {
    expect(parseModInfo('<ModInfo><Name value="Old"/></ModInfo>')).toMatchObject({ ok: false, problem: expect.stringMatching(/old format/) })
    expect(parseModInfo('<xml><Name value="has space"/></xml>')).toMatchObject({ ok: false })
    expect(parseModInfo('<xml><DisplayName value="x"/></xml>')).toMatchObject({ ok: false, problem: expect.stringMatching(/no name/) })
    const r = parseModInfo('<xml><Name value="A"/><Website value="javascript:alert(1)"/><SkipWithAntiCheat value="true"/></xml>')
    expect(r.ok && r.info.website).toBeFalsy()
    expect(r.ok && r.info.skipWithAntiCheat).toBe(true)
    expect(parseModInfo('<!-- <ModInfo> --><xml><Name value="B"/></xml>').ok).toBe(true)
  })
})

describe('who needs a mod', () => {
  it('XML only: the server sends it, players need nothing', () => {
    const v = modVerdict(modContents(['ModInfo.xml', 'Config/items.xml', 'Config/Localization.txt']))
    expect(v).toMatchObject({ side: 'server', playersNeedIt: false, needsEacOff: false })
    expect(sideWords(v)).toBe('Server only')
  })
  it('pictures, models or the main menu: everyone', () => {
    expect(modVerdict(modContents(['ModInfo.xml', 'Config/items.xml', 'UIAtlases/ItemIconAtlas/myIcon.png']))).toMatchObject({ side: 'both', confidence: 'sure', playersNeedIt: true })
    expect(modVerdict(modContents(['ModInfo.xml', 'Resources/guns.unity3d']))).toMatchObject({ playersNeedIt: true })
    expect(modVerdict(modContents(['ModInfo.xml', 'Config/XUi_Menu/windows.xml']))).toMatchObject({ playersNeedIt: true, reason: expect.stringMatching(/main menu/) })
  })
  it('program code: anti-cheat off, and most likely everyone', () => {
    const v = modVerdict(modContents(['ModInfo.xml', 'MyMod.dll', 'Config/items.xml']))
    expect(v).toMatchObject({ side: 'both', confidence: 'likely', needsEacOff: true, playersNeedIt: true })
    expect(sideWords(v)).toBe('Everyone needs it')
  })
  it('nothing recognizable: not sure', () => {
    expect(sideWords(modVerdict(modContents(['ModInfo.xml', 'readme.md'])))).toBe('Not sure')
  })
})

describe('finding mods in a zip or folder', () => {
  it('finds each ModInfo.xml, any case, under any wrapper folder, but not mods inside mods', () => {
    expect(modRoots(['ModInfo.xml', 'Config/items.xml'])).toEqual([''])
    expect(modRoots(['Mods/A/ModInfo.xml', 'Mods/B/modinfo.XML', 'Mods/B/Config/x.xml', 'Mods/B/Inner/ModInfo.xml'])).toEqual(['Mods/A', 'Mods/B'])
    expect(modRoots(['readme.txt'])).toEqual([])
    expect(modRoots(['Pack\\One\\ModInfo.xml'])).toEqual(['Pack/One'])
  })
  it('names the folder after the mod', () => {
    expect(modFolderName({ name: 'KN_BiggerStacks' })).toBe('KN_BiggerStacks')
  })
})

describe('the anti-cheat line', () => {
  it('says plainly what to do, and nothing without program-code mods', () => {
    expect(eacLine({ eacOn: true, dllMods: [] })).toBeNull()
    const on = eacLine({ eacOn: true, dllMods: ['Fancy'] })!
    expect(on.tone).toBe('warn')
    expect(on.text).toMatch(/won't load "Fancy"/)
    expect(on.text).toMatch(/Console players can't join/)
    expect(eacLine({ eacOn: false, dllMods: ['Fancy', 'Other'] })!.tone).toBe('info')
  })
})
