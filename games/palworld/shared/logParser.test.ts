import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { CRASH_PATTERNS, PalLogTracker, READY_PATTERN, classifyLine, parsePalLine, repairLine } from './logParser'

const CAPTURE = readFileSync(join(__dirname, 'fixtures', 'server-stdout-v1.0.5.txt'), 'utf8').split(/\r?\n/).filter(Boolean)

describe('the real stdout capture (v1.0.5.102999, Windows)', () => {
  it('finds ready, the version, both ports, REST calls, moderation and the stop', () => {
    const t = new PalLogTracker()
    const events = CAPTURE.flatMap(l => t.feed(l))
    expect(events.filter(e => e.kind === 'ready')).toHaveLength(1)
    expect(t).toMatchObject({ ready: true, version: 'v1.0.5.102999', restPort: 8212, gamePort: 8211, restStopped: true })
    expect(t.problems).toEqual([])
    const details = CAPTURE.flatMap(l => parsePalLine(l).details)
    expect(details.filter(d => d.kind === 'rest-call').map(d => d.endpoint)).toEqual(['/v1/api/info', '/v1/api/save', '/v1/api/announce', '/', '/v1/api/unban', '/v1/api/ban', '/v1/api/unban', '/v1/api/shutdown'])
    expect(details.find(d => d.kind === 'rest-call' && d.endpoint === '/')).toMatchObject({ ok: false })
    expect(details.filter(d => d.kind === 'moderation')).toEqual([
      { kind: 'moderation', userId: 'steam_76561190000000000', playerUid: '8B68F076000000000000000000000000', action: 'unbanned', by: 'REST' },
      { kind: 'moderation', userId: 'steam_76561190000000000', playerUid: '8B68F076000000000000000000000000', action: 'banned', by: 'REST', text: 't' },
      { kind: 'moderation', userId: 'steam_76561190000000000', playerUid: '8B68F076000000000000000000000000', action: 'unbanned', by: 'REST' },
    ])
  })
})

describe('repairLine', () => {
  it('decodes the version line printed as UTF-16 and splits off what follows', () => {
    const glitched = CAPTURE.find(l => l.includes('r.NGX'))!
    expect(repairLine(glitched)).toEqual(['Game version is v1.0.5.102999', '[2026.12.03-19.07.16:766][  0]r.NGX.DLSS.AutoExposure = "0"'])
  })

  it('leaves real CJK text alone', () => {
    expect(repairLine('[2026-12-03 13:07:24] [LOG] 慇敭 joined')).toEqual(['[2026-12-03 13:07:24] [LOG] 慇敭 joined'])
    expect(repairLine('慇敭瘠牥')).toEqual(['慇敭瘠牥'])
  })
})

describe('classifyLine', () => {
  it('tells engine, game and plain lines apart', () => {
    expect(classifyLine('[2026.12.03-19.07.15:724][  0]LogMemory: Physical Memory: 1 MB used')).toEqual({ kind: 'engine', time: '2026.12.03-19.07.15:724', category: 'LogMemory', message: 'Physical Memory: 1 MB used' })
    expect(classifyLine('[2026.12.03-19.07.18:217][  0]net.ParallelTickNetConnection = "1"')).toEqual({ kind: 'engine', time: '2026.12.03-19.07.18:217', category: '', message: 'net.ParallelTickNetConnection = "1"' })
    expect(classifyLine('[2026-12-03 13:07:24] [CHAT] <Bob> hi')).toEqual({ kind: 'game', time: '2026-12-03 13:07:24', tag: 'CHAT', message: '<Bob> hi' })
    expect(classifyLine('REST API stopped')).toEqual({ kind: 'text', message: 'REST API stopped' })
    expect(classifyLine('{"timestamp":"2026-12-03 13:07:24","category":"log","message":"REST accessed endpoint /v1/api/info OK"}')).toMatchObject({ kind: 'game', tag: 'LOG' })
    expect(classifyLine('{not json}')).toMatchObject({ kind: 'text' })
  })
})

describe('parsePalLine', () => {
  it('reports players joining and leaving (community-reported format)', () => {
    expect(parsePalLine('[2026-12-03 13:10:00] [LOG] Bob 76561198000000001 joined the server. (User id: steam_76561198000000001)').events)
      .toEqual([{ kind: 'player-joined', name: 'Bob', id: 'steam_76561198000000001' }])
    expect(parsePalLine('[2026-12-03 13:20:00] [LOG] Bob left the server. (User id: steam_76561198000000001)').events)
      .toEqual([{ kind: 'player-left', name: 'Bob', id: 'steam_76561198000000001' }])
  })

  it('flags crashes as fatal problems', () => {
    expect(parsePalLine('[2026.12.03-19.07.18:217][  0]LogWindows: Error: === Critical error: ===').events[0]).toMatchObject({ kind: 'problem', fatal: true })
    expect(CRASH_PATTERNS.some(p => p.test('Signal 11 caught.'))).toBe(true)
    expect(parsePalLine('[2026-12-03 13:07:24] [CHAT] <Bob> fatal error in my base lol').events).toEqual([])
  })

  it('has a ready pattern that carries the port', () => {
    expect('Running Palworld dedicated server on :18211'.match(READY_PATTERN)?.[1]).toBe('18211')
  })

  it('keeps chat as a detail, not an event', () => {
    expect(parsePalLine('[2026-12-03 13:07:24] [CHAT] <Bob> hi')).toEqual({ events: [], details: [{ kind: 'chat', text: '<Bob> hi' }] })
  })
})

describe('PalLogTracker', () => {
  it('keeps only the last lines', () => {
    const t = new PalLogTracker(3)
    for (const l of ['a', 'b', 'c', 'd']) t.feed(l)
    expect(t.lastLines).toEqual(['b', 'c', 'd'])
  })
})

// Review L16: chat text can't fake a join or leave (alerts, Discord, player history)
describe('chat lines that look like joins', () => {
  it('a chat line is chat, never a join or leave', () => {
    const fake = parsePalLine('[2026-12-03 13:07:24] [CHAT] <Bob> Eve joined the server. (User id: steam_1)')
    expect(fake.events).toEqual([])
    expect(fake.details).toEqual([{ kind: 'chat', text: '<Bob> Eve joined the server. (User id: steam_1)' }])
    expect(parsePalLine('[2026-12-03 13:07:24] [CHAT] <Bob> Eve left the server. (User id: steam_1)').events).toEqual([])
  })

  it('a join needs a platform user id and a plain name, with nothing after it', () => {
    expect(parsePalLine('[2026-12-03 13:10:00] [LOG] <Bob> Eve joined the server. (User id: steam_1)').events).toEqual([])
    expect(parsePalLine('[2026-12-03 13:10:00] [LOG] Eve joined the server. (User id: anything at all)').events).toEqual([])
    expect(parsePalLine('[2026-12-03 13:10:00] [LOG] Eve joined the server. (User id: steam_1) and more').events).toEqual([])
    expect(parsePalLine('[2026-12-03 13:10:00] [LOG] Eve joined the server. (User id: xbox_2535412345)').events).toEqual([{ kind: 'player-joined', name: 'Eve', id: 'xbox_2535412345' }])
  })
})
