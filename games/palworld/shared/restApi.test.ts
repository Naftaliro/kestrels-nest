import { describe, it, expect } from 'vitest'
import { AdminApiError, createJsonAdminClient, createPalworldApi, diffPlayers, gracefulStop, isLocalHost, normalizeUserId, waitForApi, type FetchLike, type PalPlayer } from './restApi'

interface Call { url: string; method: string; headers: Record<string, string>; body?: string }

// Answers recorded from the real v1.0.5.102999 server (docs/PALWORLD.md section 5)
const INFO = '{\n\t"version": "v1.0.5.102999",\n\t"servername": "GHTest Palworld",\n\t"description": "",\n\t"worldguid": "AF7C756741D77582D9596EB965340D25"\n}'
const METRICS = '{\n\t"currentplayernum": 0,\n\t"serverfps": 60,\n\t"serverfpsaverage": 60.609996795654297,\n\t"serverframetime": 16.397642135620117,\n\t"days": 0,\n\t"maxplayernum": 4,\n\t"basecampnum": 0,\n\t"uptime": 52\n}'

function fakeFetch(routes: Record<string, { status: number; body?: string } | Error>, calls: Call[] = []): FetchLike {
  return async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body })
    const path = new URL(url).pathname.replace('/v1/api/', '')
    const r = routes[`${init.method} ${path}`]
    if (!r) return { status: 404, text: async () => '{"errorCode": "errors.com.epicgames.httpserver.route_handler_not_found", "errorMessage": ""}' }
    if (r instanceof Error) throw r
    return { status: r.status, text: async () => r.body ?? '' }
  }
}

const player = (name: string, userId: string): PalPlayer => ({ name, accountName: name.toLowerCase(), playerId: 'AFAFD830000000000000000000000000', userId, ip: '127.0.0.1', ping: 3, location_x: 0, location_y: 0, level: 1, building_count: 0 })

describe('createPalworldApi', () => {
  it('reads info, metrics, players and settings with Basic auth as "admin"', async () => {
    const calls: Call[] = []
    const api = createPalworldApi({
      port: 8212, adminPassword: 'ghtest-admin-1',
      fetch: fakeFetch({
        'GET info': { status: 200, body: INFO },
        'GET metrics': { status: 200, body: METRICS },
        'GET players': { status: 200, body: '{\n\t"players": []\n}' },
        'GET settings': { status: 200, body: '{"ExpRate": 1, "CrossplayPlatforms": ["Steam","Xbox"], "autoSaveSpan": 30}' },
      }, calls),
    })
    expect(await api.info()).toMatchObject({ version: 'v1.0.5.102999', worldguid: 'AF7C756741D77582D9596EB965340D25' })
    expect((await api.metrics()).serverfpsaverage).toBeCloseTo(60.61)
    expect(await api.players()).toEqual([])
    expect((await api.settings()).CrossplayPlatforms).toEqual(['Steam', 'Xbox'])
    expect(calls[0].url).toBe('http://127.0.0.1:8212/v1/api/info')
    expect(calls[0].headers.Authorization).toBe('Basic ' + Buffer.from('admin:ghtest-admin-1').toString('base64'))
    expect(calls[0].body).toBeUndefined()
  })

  it('always sends a JSON body on POST (the server answers 411 without one)', async () => {
    const calls: Call[] = []
    const ok = { status: 200 }
    const api = createPalworldApi({ port: 8212, adminPassword: 'x', fetch: fakeFetch({ 'POST save': ok, 'POST shutdown': ok, 'POST kick': ok, 'POST ban': ok, 'POST unban': ok, 'POST announce': ok, 'POST stop': ok }, calls) })
    await api.save()
    await api.shutdown(5, 'Restarting')
    await api.kick('steam_76561198000000000')
    await api.ban('steam_76561198000000000', 'bye')
    await api.unban('steam_76561198000000000')
    await api.announce('hello')
    await api.forceStop()
    expect(calls.map(c => [c.url.split('/').pop(), c.body])).toEqual([
      ['save', '{}'],
      ['shutdown', '{"waittime":5,"message":"Restarting"}'],
      ['kick', '{"userid":"steam_76561198000000000"}'],
      ['ban', '{"userid":"steam_76561198000000000","message":"bye"}'],
      ['unban', '{"userid":"steam_76561198000000000"}'],
      ['announce', '{"message":"hello"}'],
      ['stop', '{}'],
    ])
    expect(calls.every(c => c.headers['Content-Type'] === 'application/json')).toBe(true)
  })

  it('turns failures into plain messages', async () => {
    const api = createPalworldApi({
      port: 8212, adminPassword: 'wrong',
      fetch: fakeFetch({ 'GET info': { status: 401, body: 'Unauthorized' }, 'POST kick': { status: 400, body: 'Bad Request' }, 'GET metrics': { status: 500 }, 'GET players': { status: 200, body: '<html>' } }),
    })
    await expect(api.info()).rejects.toMatchObject({ kind: 'auth', status: 401, detail: 'Unauthorized' })
    await expect(api.kick('steam_1')).rejects.toMatchObject({ kind: 'bad-request', message: 'That player isn\'t online (or the id is wrong).' })
    await expect(api.gameData()).rejects.toMatchObject({ kind: 'not-found', message: expect.stringContaining('-enable-gamedata-api') })
    await expect(api.metrics()).rejects.toMatchObject({ kind: 'server-error' })
    await expect(api.players()).rejects.toMatchObject({ kind: 'bad-response' })
    await expect(api.announce('  ')).rejects.toMatchObject({ kind: 'bad-request', message: 'Type a message first.' })
    await expect(api.shutdown(0)).rejects.toMatchObject({ message: 'The wait before shutting down must be at least 1 second.' })
  })

  it('explains a server whose admin password was wiped by WorldOption.sav (real answer)', async () => {
    const api = createPalworldApi({ port: 8212, adminPassword: 'ghtest-admin-1', fetch: fakeFetch({ 'GET info': { status: 401, body: 'Unauthorized (AdminPassword is empty)' } }) })
    await expect(api.info()).rejects.toMatchObject({ kind: 'auth', message: expect.stringContaining('WorldOption.sav') })
  })

  it('tells "not answering" from "too slow"', async () => {
    const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:8212' } })
    const api = createPalworldApi({ port: 8212, adminPassword: 'x', fetch: fakeFetch({ 'GET info': refused }) })
    await expect(api.info()).rejects.toMatchObject({ kind: 'offline', detail: 'ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8212' })
    const slow: FetchLike = (_u, init) => new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
    const api2 = createPalworldApi({ port: 8212, adminPassword: 'x', fetch: slow, timeoutMs: 20 })
    await expect(api2.info()).rejects.toMatchObject({ kind: 'timeout' })
  })

  it('only talks to this PC or the home network', () => {
    expect(() => createPalworldApi({ host: '203.0.113.7', port: 8212, adminPassword: 'x', fetch: fakeFetch({}) })).toThrow(/home network/)
    expect(() => createPalworldApi({ host: '192.168.1.20', port: 8212, adminPassword: 'x', fetch: fakeFetch({}) })).not.toThrow()
    expect(() => createJsonAdminClient({ baseUrl: 'ftp://127.0.0.1', fetch: fakeFetch({}) })).toThrow()
    expect(['127.0.0.1', 'localhost', '10.0.0.2', '172.16.5.1', '192.168.0.9', '::1', 'nas.local', 'fd12:3456::1'].every(isLocalHost)).toBe(true)
    expect(['8.8.8.8', '172.32.0.1', 'example.com'].some(isLocalHost)).toBe(false)
  })
})

describe('waitForApi', () => {
  it('polls until the server answers', async () => {
    let n = 0
    const api = { info: async () => { if (++n < 3) throw new AdminApiError('offline', 'x'); return JSON.parse(INFO) } }
    let t = 0
    const info = await waitForApi(api, { timeoutMs: 10000, sleep: async ms => { t += ms }, now: () => t })
    expect(info.servername).toBe('GHTest Palworld')
    expect(n).toBe(3)
  })

  it('gives up at the timeout, and at once on a wrong password', async () => {
    let t = 0
    const down = { info: async () => { throw new AdminApiError('offline', 'down') } }
    await expect(waitForApi(down, { timeoutMs: 3000, sleep: async ms => { t += ms }, now: () => t })).rejects.toMatchObject({ kind: 'offline' })
    expect(t).toBe(3000)
    let calls = 0
    const auth = { info: async () => { calls++; throw new AdminApiError('auth', 'no') } }
    await expect(waitForApi(auth, { timeoutMs: 3000, sleep: async () => {} })).rejects.toMatchObject({ kind: 'auth' })
    expect(calls).toBe(1)
  })
})

describe('gracefulStop', () => {
  it('saves, then shuts down with a countdown message', async () => {
    const log: string[] = []
    const r = await gracefulStop({ save: async () => { log.push('save') }, shutdown: async (w, m) => { log.push(`shutdown ${w} ${m}`) } }, { waitSeconds: 10 })
    expect(r).toEqual({ saved: true, shutdownAccepted: true })
    expect(log).toEqual(['save', 'shutdown 10 Server is shutting down in 10 seconds. The world is saved.'])
  })

  it('still asks for shutdown when the save fails, and reports a refused shutdown', async () => {
    const waits: number[] = []
    const r = await gracefulStop({ save: async () => { throw new Error('busy') }, shutdown: async w => { waits.push(w) } }, { waitSeconds: 0 })
    expect(waits).toEqual([1])
    expect(r).toEqual({ saved: false, shutdownAccepted: true })
    const r2 = await gracefulStop({ save: async () => {}, shutdown: async () => { throw new AdminApiError('offline', 'The server isn\'t answering.') } }, { waitSeconds: 5, message: 'bye' })
    expect(r2).toEqual({ saved: true, shutdownAccepted: false, message: 'The server isn\'t answering.' })
  })
})

describe('players', () => {
  it('turns two lists into joined/left events', () => {
    const a = player('Alice', 'steam_76561198000000001')
    const b = player('Bob', 'steam_76561198000000002')
    expect(diffPlayers([a], [a, b])).toEqual([{ kind: 'player-joined', name: 'Bob', id: 'steam_76561198000000002' }])
    expect(diffPlayers([a, b], [b])).toEqual([{ kind: 'player-left', name: 'Alice', id: 'steam_76561198000000001' }])
    expect(diffPlayers([a], [a])).toEqual([])
  })

  it('normalises what people paste as a player id', () => {
    expect(normalizeUserId(' 76561198000000001 ')).toBe('steam_76561198000000001')
    expect(normalizeUserId('STEAM_76561198000000001')).toBe('steam_76561198000000001')
    expect(normalizeUserId('xbox_2535400000000000')).toBe('xbox_2535400000000000')
    expect(normalizeUserId('not an id')).toBeNull()
  })
})
