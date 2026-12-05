import { describe, it, expect } from 'vitest'
import { readModInfo, choiceIndex } from './modinfo'
import { readModOverrides, writeModOverrides, readModsSetup, writeModsSetup, modKeyOf, workshopIdOfKey } from './modFiles'
import { parseWorkshopRefs, parseDetails, parseCollection, detailsBody, sideFromTags, steamcmdNote } from './workshop'
import { readLua } from './luaData'

// written the way DST mods write theirs (not copied from any mod)
const TYPICAL = `
name = "Bigger Stacks"
description = [[Items stack higher.
Server side.]]
author = "someone"
version = "2.3"
forumthread = ""
api_version = 10
dst_compatible = true
dont_starve_compatible = false
all_clients_require_mod = true
client_only_mod = false
server_filter_tags = {"stack"}
icon_atlas = "modicon.xml"

local sizes = {}
for i = 1, 5 do sizes[i] = { description = tostring(i * 20), data = i * 20 } end

configuration_options =
{
    {
        name = "",
        label = "Stacks",
        options = { {description = "", data = 0} },
        default = 0,
    },
    {
        name = "STACK_SIZE",
        label = "Stack size",
        hover = "How many fit in one slot.",
        options =
        {
            {description = "40", data = 40},
            {description = "99", data = 99, hover = "The usual max"},
            {description = "Unlimited", data = 999},
        },
        default = 40,
    },
    {
        name = "affect_food",
        label = "Food too",
        options = { {description = "Yes", data = true}, {description = "No", data = false} },
        default = false,
    },
    {
        name = "mode",
        label = "Mode",
        options = { {description = "Easy", data = "easy"}, {description = "Hard", data = "hard"} },
        default = "easy",
    },
}
`

describe('modinfo.lua', () => {
  it('reads the name, who needs it and the options, headings included', () => {
    const i = readModInfo(TYPICAL)
    expect(i.name).toBe('Bigger Stacks')
    expect(i.version).toBe('2.3')
    expect(i.author).toBe('someone')
    expect(i.dstCompatible).toBe(true)
    expect(i.side).toBe('all')
    expect(i.optionsProblem).toBeUndefined()
    expect(i.options.map(o => [o.name, o.heading ?? false])).toEqual([['', true], ['STACK_SIZE', false], ['affect_food', false], ['mode', false]])
    const size = i.options[1]
    expect(size.default).toBe(40)
    expect(size.hover).toBe('How many fit in one slot.')
    expect(size.choices[1]).toEqual({ label: '99', value: 99, hover: 'The usual max' })
    expect(choiceIndex(size, 999)).toBe(2)
    expect(choiceIndex(size, 5)).toBe(-1)
  })

  it('says who needs a mod', () => {
    expect(readModInfo('all_clients_require_mod = false\nclient_only_mod = false').side).toBe('server')
    expect(readModInfo('client_only_mod = true\nall_clients_require_mod = false').side).toBe('client')
    expect(readModInfo('name = "x"').side).toBe('server')
  })

  it('options made in code are reported, never guessed', () => {
    const i = readModInfo(`
      name = "Generated"
      local function opt(n) return { name = n, label = n, options = {}, default = 1 } end
      configuration_options = { opt("a"), opt("b") }
    `)
    expect(i.name).toBe('Generated')
    expect(i.optionsProblem).toMatch(/code/)
    const j = readModInfo(`
      local list = {}
      for i = 1, 10 do list[i] = { description = i, data = i } end
      configuration_options = { { name = "n", label = "N", options = list, default = 1 } }
    `)
    // list stays an empty table (the loop isn't run): the option has no choices to offer
    expect(j.options[0].name).toBe('n')
    expect(j.options[0].choices).toEqual([])
    const k = readModInfo('configuration_options = MakeOptions()')
    expect(k.options).toEqual([])
    expect(k.optionsProblem).toMatch(/code/)
  })

  it('a localized name falls back to the plain one set before the condition', () => {
    const i = readModInfo(`name = "Plain"\nif locale == "zh" or locale == "zhr" then name = "中文" end\ndescription = locale == "ru" and "ру" or "en"`)
    expect(i.name).toBe('Plain')
    expect(i.description).toBeUndefined()
  })

  it('a broken file says so', () => {
    const i = readModInfo('name = "unterminated')
    expect(i.optionsProblem).toMatch(/can't be read/)
    expect(i.options).toEqual([])
  })
})

describe('modoverrides.lua', () => {
  it('reads what is on and its options, and writes it back the same', () => {
    const src = `return {\n  ["workshop-374550642"] = { enabled = true, configuration_options = { STACK_SIZE = 99, affect_food = false, mode = "hard" } },\n  ["workshop-356930882"] = { enabled = false },\n}`
    const r = readModOverrides(src)
    expect(r.problem).toBeNull()
    expect(r.mods).toEqual([
      { key: 'workshop-374550642', enabled: true, options: { STACK_SIZE: 99, affect_food: false, mode: 'hard' } },
      { key: 'workshop-356930882', enabled: false, options: {} },
    ])
    const out = writeModOverrides(r.mods)
    expect(readModOverrides(out)).toEqual(r)
    expect(out).toContain('["workshop-374550642"] = {')
    // the game reads exactly this file: no app-only syntax
    expect(readLua(out).skipped).toEqual([])
  })

  it('a file with code in it is read but flagged, so the app asks before replacing it', () => {
    const r = readModOverrides('local on = GetSomething()\nreturn { ["workshop-1234"] = { enabled = on } }')
    expect(r.problem).toMatch(/made in code/)
    expect(readModOverrides('').problem).toBeNull()
    expect(readModOverrides('return {').problem).toMatch(/can't be read/)
  })

  it('keys', () => {
    expect(modKeyOf('123456')).toBe('workshop-123456')
    expect(workshopIdOfKey('workshop-123456')).toBe('123456')
    expect(workshopIdOfKey('mymod')).toBeNull()
  })
})

describe('dedicated_server_mods_setup.lua', () => {
  const KLEI = `--There are two functions that will install mods, ServerModSetup and ServerModCollectionSetup.
	--ServerModSetup("350811795")
	--ServerModCollectionSetup("379114180")
`
  it('Klei\'s file (all comments) has no mods; the app\'s file lists them, keeping lines a person added', () => {
    expect(readModsSetup(KLEI)).toEqual({ mods: [], collections: [] })
    const ours = writeModsSetup(KLEI, { mods: ['374550642', '356930882'], collections: ['379114180'] })
    expect(ours).not.toContain('There are two functions')
    expect(readModsSetup(ours)).toEqual({ mods: ['374550642', '356930882'], collections: ['379114180'] })
    const withMine = `${ours}\nServerModSetup("1111111")\n-- my own note\nprint("hi")\n`
    const again = writeModsSetup(withMine, { mods: ['374550642'], collections: [] })
    expect(again).toContain('-- my own note')
    expect(again).toContain('print("hi")')
    expect(readModsSetup(again)).toEqual({ mods: ['374550642'], collections: [] })
    expect(writeModsSetup(again, { mods: ['374550642'], collections: [] })).toBe(again)
  })

  it('a file the reader refuses is read line by line', () => {
    expect(readModsSetup('ServerModSetup("123456")\nServerModSetup(\'654321\')\nbroken = "')).toEqual({ mods: ['123456', '654321'], collections: [] })
  })
})

describe('Workshop links and Steam answers', () => {
  it('takes links, steam:// links and ids, several at once', () => {
    expect(parseWorkshopRefs('https://steamcommunity.com/sharedfiles/filedetails/?id=374550642&searchtext=stack\n356930882, steam://url/CommunityFilePage/362175979 https://steamcommunity.com/workshop/filedetails/?id=378160973 nope 12')).toEqual({
      ids: ['374550642', '356930882', '362175979', '378160973'], bad: ['nope', '12'],
    })
    expect(parseWorkshopRefs('https://evil.example/sharedfiles/filedetails/?id=374550642').ids).toEqual([])
  })

  it('reads GetPublishedFileDetails: title, side from tags, collections, missing items', () => {
    const json = { response: { publishedfiledetails: [
      { publishedfileid: '356930882', result: 1, consumer_app_id: 322330, creator_app_id: 245850, filename: 'mod_publish_data_file.zip', file_size: '6589', title: 'Infinite Tent Uses', time_updated: 1593542799, preview_url: 'https://images.steamusercontent.com/ugc/1/x/', tags: [{ tag: 'item' }, { tag: 'server_only_mod' }] },
      { publishedfileid: '379114180', result: 1, consumer_app_id: 322330, creator_app_id: 766, filename: 'steamworkshop/collection/1421877004_collection_bra', title: "Peter's Collection", tags: [{ tag: 'other' }] },
      { publishedfileid: '999999999', result: 9 },
      { publishedfileid: '1234', result: 1, consumer_app_id: 105600, title: 'Terraria thing', preview_url: 'https://evil.example/x.png', tags: [] },
    ] } }
    const items = parseDetails(json)
    expect(items[0]).toMatchObject({ id: '356930882', title: 'Infinite Tent Uses', forDst: true, collection: false, side: 'server', sizeBytes: 6589, previewUrl: 'https://images.steamusercontent.com/ugc/1/x/' })
    expect(items[1]).toMatchObject({ collection: true, forDst: true })
    expect(items[2]).toMatchObject({ id: '999999999', missing: true })
    expect(items[3]).toMatchObject({ forDst: false })
    expect(items[3].previewUrl).toBeUndefined()
    expect(parseDetails({})).toEqual([])
    expect(detailsBody(['1', '2'])).toBe('itemcount=2&publishedfileids[0]=1&publishedfileids[1]=2')
  })

  it('reads GetCollectionDetails (children, not nested collections)', () => {
    const json = { response: { collectiondetails: [{ publishedfileid: '379114180', result: 1, children: [{ publishedfileid: '353875384', filetype: 0 }, { publishedfileid: '336882447', filetype: 0 }, { publishedfileid: '1111111', filetype: 2 }] }] } }
    expect(parseCollection(json, '379114180')).toEqual(['353875384', '336882447'])
    expect(parseCollection({ response: { collectiondetails: [{ publishedfileid: '5', result: 9 }] } }, '5')).toBeNull()
  })

  it('sides from tags', () => {
    expect(sideFromTags(['client_only_mod'])).toBe('client')
    expect(sideFromTags(['all_clients_require_mod'])).toBe('all')
    expect(sideFromTags(['server_only_mod'])).toBe('server')
    expect(sideFromTags(['utility'])).toBeUndefined()
  })
})

describe('SteamCMD lines on the Server tab', () => {
  it('shows item lines and errors, not the Linux locale warning', () => {
    expect(steamcmdNote("WARNING: setlocale('en_US.UTF-8') failed, using locale: 'C'. International characters may not work.")).toBeNull()
    expect(steamcmdNote('Downloading item 356930882 ...')).toBe('Downloading item 356930882 ...')
    expect(steamcmdNote('ERROR! Download item 1 failed (Access Denied).')).toBe('ERROR! Download item 1 failed (Access Denied).')
    expect(steamcmdNote('Loading Steam API...OK')).toBeNull()
  })
})
