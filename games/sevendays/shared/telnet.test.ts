import { describe, it, expect } from 'vitest'
import { stripTelnet, takeLines, loginState, parseListPlayers, LIST_PLAYERS_END, SAVED_LINE, sayArg, playerArg, COMMANDS } from './telnet'

describe('the admin console (telnet)', () => {
  it('drops telnet negotiation bytes', () => {
    const bytes = new Uint8Array([255, 251, 1, ...new TextEncoder().encode('hi'), 255, 253, 3, 10])
    expect(stripTelnet(bytes)).toBe('hi\n')
  })

  it('splits finished lines from an unfinished prompt', () => {
    expect(takeLines('a\r\nb\nPlease enter password:')).toEqual({ lines: ['a', 'b'], rest: 'Please enter password:' })
  })

  it('knows when it is in, asked for a password, or refused (V3.4.0 banner)', () => {
    expect(loginState(['*** Connected with 7DTD server.', '*** Server version: V 3.4.0 (b10) Compatibility Version: V 3.4.0'], '')).toBe('in')
    expect(loginState([], 'Please enter password:')).toBe('password')
    expect(loginState(['Password incorrect, please enter password:'], '')).toBe('refused')
    expect(loginState(['Logon successful.'], '')).toBe('in')
    expect(loginState([], '')).toBe('waiting')
  })

  it('reads the players from lp and ignores log lines mixed in', () => {
    const lines = [
      '2026-12-04T09:10:00 50.1 INF Executing command \'lp\' by Telnet from 127.0.0.1:50000',
      '1. id=171, Bob, pos=(-1234.5, 61.1, 345.2), rot=(0.0, 90.0, 0.0), remote=True, health=100, deaths=0, zombies=3, players=0, score=3, level=4, pltfmid=Steam_76561190000000001, crossid=EOS_0002aaaabbbbccccdddd, ip=192.168.1.20, ping=12',
      '2. id=172, Ann Lee, pos=(1.0, 2.0, 3.0), rot=(0.0, 0.0, 0.0), remote=True, health=80, deaths=1, zombies=0, players=0, score=0, level=1, pltfmid=EOS_00025555, crossid=EOS_00025555, ip=192.168.1.21, ping=40',
      'Total of 2 in the game',
    ]
    const p = parseListPlayers(lines)
    expect(p).toEqual([
      { entityId: 171, name: 'Bob', platformId: 'Steam_76561190000000001', crossId: 'EOS_0002aaaabbbbccccdddd', level: 4, ping: 12, ip: '192.168.1.20' },
      { entityId: 172, name: 'Ann Lee', platformId: 'EOS_00025555', crossId: 'EOS_00025555', level: 1, ping: 40, ip: '192.168.1.21' },
    ])
    expect(LIST_PLAYERS_END.test('Total of 0 in the game')).toBe(true)
    expect(parseListPlayers(['Total of 0 in the game'])).toEqual([])
  })

  it('sees the save confirmation (V3.4.0 says "World saved")', () => {
    expect(SAVED_LINE.test('World saved')).toBe(true)
    expect(SAVED_LINE.test('2026-12-04T09:05:20 31.2 INF Saving 0 of chunks took 21ms')).toBe(false)
  })

  it('never lets typed text become another command', () => {
    expect(sayArg('hi "there"\nshutdown')).toBe('"hi  there  shutdown"')
    expect(COMMANDS.say('x')).toBe('say "x"')
    expect(COMMANDS.ban('171', 'bye')).toBe('ban add 171 10 years "bye"')
    expect(playerArg('171')).toBe('171')
    expect(playerArg('Steam_76561190000000001')).toBe('Steam_76561190000000001')
    expect(playerArg('171; shutdown')).toBeNull()
    expect(playerArg('Bob')).toBeNull()
  })
})
