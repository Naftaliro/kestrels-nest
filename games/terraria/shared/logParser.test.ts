import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { parseLine, cleanLine, TerrariaLogTracker, READY_PATTERN, CRASH_PATTERNS, playingCount, keepProgressLine } from './logParser'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf-8').split(/\r?\n/)

describe('Terraria server output (real transcripts)', () => {
  it('vanilla 1.4.6.2: version, port, ready, saves', () => {
    const t = new TerrariaLogTracker()
    const kinds = fixture('vanilla-1462-stdout.log').flatMap(l => t.feed(l)).map(e => e.kind)
    expect(kinds).toEqual(['ready', 'joinable', 'saved', 'saved'])
    expect(t.version).toBe('1.4.6.2')
    expect(t.port).toBe(17777)
    expect(t.ready).toBe(true)
  })
  it('tModLoader v2026.10.3.1 stdout: ready after the mods load, prompt glued to answers', () => {
    const t = new TerrariaLogTracker()
    const lines = fixture('tml-2026.10.3.1-stdout.log')
    const kinds = lines.flatMap(l => t.feed(l)).map(e => e.kind)
    expect(kinds).toEqual(['ready', 'joinable', 'saved', 'saved'])
    expect(t.version).toBe('1.4.4.9')
    expect(lines.map(playingCount).filter(n => n !== null)).toEqual([0])
    // the Console.Clear complaint is noise, not a problem
    expect(t.problems).toEqual([])
  })
  it("tModLoader's own server.log lines (time and source in front) read the same", () => {
    const lines = fixture('tml-server-log-excerpt.log')
    expect(lines.some(l => READY_PATTERN.test(l))).toBe(true)
    expect(cleanLine('[17:19:20.304] [Main Thread/INFO] [StatusText]: Server started')).toBe('Server started')
    expect(parseLine('[17:19:20.304] [Main Thread/INFO] [StatusText]: Server started').map(e => e.kind)).toEqual(['ready', 'joinable'])
  })
  it('the ready pattern matches with and without the prompt in front', () => {
    expect(READY_PATTERN.test('Server started')).toBe(true)
    expect(READY_PATTERN.test(': Server started')).toBe(true)
    expect(READY_PATTERN.test('<Bob> Server started')).toBe(false)
  })
})

describe('players and problems (the game\'s own text)', () => {
  it('joins and leaves, once each; chat that looks like one is not', () => {
    const t = new TerrariaLogTracker()
    const ev = [
      '127.0.0.1:50123 is connecting...',
      'Sam has joined.',
      ': Kim the Brave has joined.',
      '<Sam> Kim has joined.',
      'Sam has joined.',
      'Sam has left.',
      'Nobody has left.',
    ].flatMap(l => t.feed(l))
    expect(ev).toEqual([
      { kind: 'player-joined', name: 'Sam' },
      { kind: 'player-joined', name: 'Kim the Brave' },
      { kind: 'player-left', name: 'Sam' },
    ])
    expect(t.lastConnecting).toBe('127.0.0.1:50123')
    expect([...t.players.keys()]).toEqual(['Kim the Brave'])
    expect(t.allLeft()).toEqual([{ kind: 'player-left', name: 'Kim the Brave' }])
  })
  it('an interactive question means something is wrong (the app answers everything up front)', () => {
    for (const q of ['Choose World: ', 'Server port (press enter for 7777): ', 'Max players (press enter for 16): ', 'Server password (press enter for none): ', 'Choose world evil: ']) {
      const e = parseLine(q)
      expect(e[0]).toMatchObject({ kind: 'problem', fatal: true })
    }
  })
  it('crashes, a missing XNA, a missing native library, a taken port', () => {
    expect(CRASH_PATTERNS.some(p => p.test('Server crash: 12/3/2026 5:01:54 PM'))).toBe(true)
    expect(parseLine('System.IO.FileNotFoundException: Could not load file or assembly \'Microsoft.Xna.Framework, Version=4.0.0.0, Culture=neutral\'')[0]).toMatchObject({ kind: 'problem', message: expect.stringMatching(/XNA/) })
    expect(parseLine("System.DllNotFoundException: Unable to load DLL 'GNS_Wrapper': The specified module could not be found.")[0]).toMatchObject({ kind: 'problem', message: expect.stringMatching(/GNS_Wrapper/) })
    expect(parseLine('System.Net.Sockets.SocketException (10048): Only one usage of each socket address (protocol/network address/port) is normally permitted.')[0]).toMatchObject({ kind: 'problem', fatal: true })
    expect(parseLine('Console input not connected, ignoring...')[0]).toMatchObject({ kind: 'problem' })
    // .NET on Linux without libicu (seen on a minimal Ubuntu 26.04, tModLoader v2026.10.3.1)
    const icu = "Process terminated. Couldn't find a valid ICU package installed on the system. Please install libicu (or icu-libs) using your package manager and try again."
    expect(parseLine(icu)).toEqual([expect.objectContaining({ kind: 'problem', fatal: true, message: expect.stringMatching(/ICU library/) })])
    expect(CRASH_PATTERNS.some(p => p.test(icu))).toBe(true)
  })
  it('kicks, playing counts, world generation', () => {
    expect(parseLine('Sam was booted: Kicked from server.')).toEqual([{ kind: 'booted', who: 'Sam', reason: 'Kicked from server.' }])
    expect(playingCount('3 players connected.')).toBe(3)
    expect(playingCount('1 player connected.')).toBe(1)
    expect(parseLine('Generation of 4200x1200 Corruption world with seed 941248769 completed in 0m 10s 285ms')).toEqual([{ kind: 'world-generated', summary: '4200x1200 Corruption world with seed 941248769' }])
  })
})

describe('world generation progress', () => {
  it('keeps a line per step and per 10%, not per 0.1%', () => {
    const last = {}
    const lines = ['0.0% -  - 0.0%', ...Array.from({ length: 300 }, (_, i) => `${(i / 10).toFixed(1)}% - Generating world terrain - ${(i / 3).toFixed(1)}%`), '30.0% - Adding sand - 0.0%']
    const kept = lines.filter(l => keepProgressLine(l, last))
    expect(kept).toEqual(['0.0% -  - 0.0%', '0.0% - Generating world terrain - 0.0%', '10.0% - Generating world terrain - 33.3%', '20.0% - Generating world terrain - 66.7%', '30.0% - Adding sand - 0.0%'])
    expect(keepProgressLine('Server started', last)).toBeNull()
  })
})
