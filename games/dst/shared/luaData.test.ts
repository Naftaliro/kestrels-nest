import { describe, it, expect } from 'vitest'
import { readLua, writeLua, tableGet, arrayOf, isUnknown, isTable, toPlain, fromPlain, luaString, tokenize, LuaReadError, fullyKnown, type LuaTable } from './luaData'

describe('the safe Lua reader', () => {
  it('reads literal data: strings with escapes, long strings, numbers, booleans, nil, nested tables', () => {
    const r = readLua(`
      -- a comment
      --[[ a long
           comment ]]
      a = "he said \\"hi\\"\\n\\tok \\65\\x42\\u{263A}"
      b = 'single'
      c = [[long
string]]
      d = [==[with ]] inside]==]
      e = 0x1F
      f = -3.5e2
      g = true; h = false; i = nil
      t = { 1, "two", x = 3, ["y z"] = { deep = true }, [10] = "ten", }
    `)
    const g = r.globals
    expect(g.a).toBe('he said "hi"\n\tok AB☺')
    expect(g.b).toBe('single')
    expect(g.c).toBe('long\nstring')
    expect(g.d).toBe('with ]] inside')
    expect(g.e).toBe(31)
    expect(g.f).toBe(-350)
    expect([g.g, g.h, g.i]).toEqual([true, false, null])
    const t = g.t as LuaTable
    expect(arrayOf(t)).toEqual([1, 'two'])
    expect(tableGet(t, 'x')).toBe(3)
    expect(tableGet(tableGet(t, 'y z') as LuaTable, 'deep')).toBe(true)
    expect(tableGet(t, 10)).toBe('ten')
  })

  it('follows locals, string joins, arithmetic and field lookups it can know', () => {
    const r = readLua(`
      local prefix = "Super"
      local opts = { {description = "On", data = true}, {description = "Off", data = false} }
      local n = 60 * 8
      name = prefix .. " Mod " .. 2
      size = n / 2 + 1
      choices = opts
      first = opts[1].description
      neg = -n
      both = true and "yes" or "no"
    `)
    expect(r.globals.name).toBe('Super Mod 2')
    expect(r.globals.size).toBe(241)
    expect(arrayOf(r.globals.choices as LuaTable)).toHaveLength(2)
    expect(r.globals.first).toBe('On')
    expect(r.globals.neg).toBe(-480)
    expect(r.globals.both).toBe('yes')
  })

  it('never runs anything: calls, functions and the game\'s values are unknown, with a reason', () => {
    const r = readLua(`
      os.execute("rm -rf /")
      name = GetModConfigData("x")
      local function make() return { 1 } end
      opts = make()
      title = locale == "zh" and "中文" or "English"
      f = function() return 1 end
      print("hello")
    `)
    expect(isUnknown(r.globals.name)).toBe(true)
    expect(isUnknown(r.globals.opts)).toBe(true)
    expect(isUnknown(r.globals.title)).toBe(true)
    expect(isUnknown(r.globals.f)).toBe(true)
    // calls to plain names are remembered with their arguments, nothing else happens
    expect(r.calls.map(c => c.name)).toEqual(['print'])
    expect(r.calls[0].args).toEqual(['hello'])
  })

  it('reads past if/for/while/repeat blocks; a value set before a condition stays', () => {
    const r = readLua(`
      description = "English text"
      if locale == "zh" then description = "中文" elseif locale == "ru" then description = "русский" else end
      for i = 1, 10 do local x = i; if x > 5 then break end end
      while false do counter = 1 end
      repeat local y = 1 until true
      do local z = function() if a then return end end end
      after = "still read"
    `)
    expect(r.globals.description).toBe('English text')
    expect(isUnknown(r.globals.counter)).toBe(true)
    expect(r.globals.after).toBe('still read')
    expect(r.skipped.length).toBe(5)
  })

  it('gives what a file returns (modoverrides.lua style)', () => {
    const r = readLua(`return {\n ["workshop-123"] = { enabled = true, configuration_options = { size = 40 } },\n}`)
    expect(isTable(r.returned)).toBe(true)
    expect(toPlain(r.returned!)).toEqual({ 'workshop-123': { enabled: true, configuration_options: { size: 40 } } })
  })

  it('refuses broken or hostile files with a plain reason instead of hanging', () => {
    expect(() => readLua('a = "never ends')).toThrow(LuaReadError)
    expect(() => readLua('a = {')).toThrow(LuaReadError)
    expect(() => readLua('a = [[ no end')).toThrow(LuaReadError)
    expect(() => readLua('a = ' + '{'.repeat(500) + '}'.repeat(500))).toThrow(/too deep/)
    expect(() => readLua('x'.repeat(2 * 1024 * 1024))).toThrow(/too big/)
    expect(() => readLua('if true then')).toThrow(/never ends/)
    expect(() => readLua('a = @')).toThrow(LuaReadError)
    expect(() => tokenize('a = "bad \\q escape"')).toThrow(/escape/)
  })

  it('writes Lua that reads back the same', () => {
    const v = fromPlain({ enabled: true, name: 'quote " and \\ backslash\nnew line', list: [1, 2.5, 'x'], 'odd key': { nested: false } })
    const text = writeLua(v)
    expect(text).toContain('["odd key"] = {')
    expect(readLua(`return ${text}`).returned).toEqual(v)
    expect(luaString('a\u0001b')).toBe('"a\\001b"')
    expect(fullyKnown(v)).toBe(true)
    expect(() => writeLua({ kind: 'unknown', why: 'x' })).toThrow()
  })
})
