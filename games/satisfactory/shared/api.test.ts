import { describe, it, expect } from 'vitest'
import { createSatisfactoryApi, ensureAdmin, gracefulStop, multipartBody, parseSaveDateTime, SfApiError, stopSaveName, waitForHealth, type SfHttpRequest, type SfHttpResponse } from './api'

const enc = (s: string) => new TextEncoder().encode(s)
const json = (status: number, body: unknown): SfHttpResponse => ({ status, headers: { 'content-type': 'application/json;charset=utf-8' }, body: enc(JSON.stringify(body)) })
const empty = (status = 204): SfHttpResponse => ({ status, headers: {}, body: new Uint8Array() })

/** A fake server: answers by function name, records what was sent. */
function fake(answer: (fn: string, data: any, auth?: string) => SfHttpResponse) {
  const sent: Array<{ fn: string; data: any; auth?: string; req: SfHttpRequest }> = []
  const transport = async (req: SfHttpRequest) => {
    const text = typeof req.body === 'string' ? req.body : new TextDecoder().decode(req.body)
    const auth = req.headers.Authorization?.replace(/^Bearer /, '')
    let fn = 'multipart'
    let data: any
    try { const j = JSON.parse(text); fn = j.function; data = j.data } catch { /* multipart */ }
    sent.push({ fn, data, auth, req })
    return answer(fn, data, auth)
  }
  return { sent, transport }
}

describe('the API envelope (as a real 1.2.5 server answers)', () => {
  it('sends {function, data} with the token, reads {data}', async () => {
    const f = fake(() => json(200, { data: { serverGameState: { activeSessionName: 'KN', numConnectedPlayers: 0, playerLimit: 4, isGameRunning: true } } }))
    const api = createSatisfactoryApi({ transport: f.transport, token: () => 'tok' })
    const st = await api.queryServerState()
    expect(st).toMatchObject({ activeSessionName: 'KN', playerLimit: 4 })
    expect(f.sent[0]).toMatchObject({ fn: 'QueryServerState', auth: 'tok' })
  })

  it('maps error codes, including the ones sent with status 200', async () => {
    const api = createSatisfactoryApi({ transport: async () => json(200, { errorCode: 'wrong_password', errorMessage: 'Wrong password' }) })
    await expect(api.passwordLogin('Administrator', 'x')).rejects.toMatchObject({ kind: 'wrong-password', code: 'wrong_password' })
    const api2 = createSatisfactoryApi({ transport: async () => ({ status: 403, headers: { 'www-authenticate': 'Bearer error="insufficient_scope"' }, body: enc('') }) })
    await expect(api2.shutdown()).rejects.toMatchObject({ kind: 'auth', status: 403 })
    const api3 = createSatisfactoryApi({ transport: async () => json(400, { errorCode: 'something_new', errorMessage: 'New thing' }) })
    await expect(api3.saveGame('a')).rejects.toMatchObject({ kind: 'bad-request', message: 'New thing' })
  })

  it('CreateNewGame always sends gameModeSettings (a real server refuses it without)', async () => {
    const f = fake(() => empty(202))
    await createSatisfactoryApi({ transport: f.transport }).createNewGame({ sessionName: 'Base', startingLocation: 'Rocky Desert', skipOnboarding: true })
    expect(f.sent[0].data.newGameData).toEqual({
      sessionName: 'Base', mapName: '/Game/FactoryGame/Map/GameLevel01/Persistent_Level', startingLocation: 'Rocky Desert',
      bSkipOnboarding: true, advancedGameSettings: {}, gameModeSettings: {}, customOptionsOnlyForModding: {},
    })
  })

  it('reads advanced settings under either name', async () => {
    const api = createSatisfactoryApi({ transport: async () => json(200, { data: { creativeModeEnabled: false, advancedGameSettings: { 'FG.PlayerRules.GodMode': 'False' } } }) })
    expect(await api.getAdvancedGameSettings()).toEqual({ creativeModeEnabled: false, advancedGameSettings: { 'FG.PlayerRules.GodMode': 'False' } })
  })

  it('uploads a save as multipart (data + saveGameFile) and downloads one as bytes', async () => {
    const f = fake((fn) => fn === 'DownloadSaveGame' ? { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array([1, 2, 3]) } : empty(201))
    const api = createSatisfactoryApi({ transport: f.transport, token: () => 't', boundary: () => 'BOUND' })
    await api.uploadSaveGame('World', new Uint8Array([9, 9]), { load: true })
    const up = f.sent[0].req
    expect(up.headers['Content-Type']).toBe('multipart/form-data; boundary=BOUND')
    const text = new TextDecoder('latin1').decode(up.body as Uint8Array)
    expect(text).toContain('name="data"')
    expect(text).toContain('"loadSaveGame":true')
    expect(text).toContain('name="saveGameFile"; filename="World.sav"')
    expect(text.endsWith('--BOUND--\r\n')).toBe(true)
    expect([...await api.downloadSaveGame('World')]).toEqual([1, 2, 3])
  })

  it('multipartBody keeps binary bytes as they are', () => {
    const b = multipartBody([{ name: 'f', filename: 'a"b.sav', contentType: 'application/octet-stream', data: new Uint8Array([0, 255]) }], 'X')
    const s = new TextDecoder('latin1').decode(b)
    expect(s).toContain('filename="ab.sav"')
    expect(s).toContain('\r\n\r\n\u0000\u00ff\r\n--X--')
  })
})

describe('ensureAdmin: claim on first start, then sign in', () => {
  const tok = (fnLevel: string) => json(200, { data: { authenticationToken: fnLevel } })

  it('claims an unclaimed server and sets the join password', async () => {
    const f = fake((fn) => fn === 'PasswordlessLogin' ? tok('initial') : fn === 'ClaimServer' ? tok('admin') : empty())
    const r = await ensureAdmin(t => createSatisfactoryApi({ transport: f.transport, token: () => t }), { adminPassword: 'pw', serverName: 'Friends', joinPassword: 'join' })
    expect(r).toEqual({ token: 'admin', claimedNow: true })
    expect(f.sent.map(s => [s.fn, s.auth])).toEqual([['PasswordlessLogin', undefined], ['ClaimServer', 'initial'], ['SetClientPassword', 'admin']])
    expect(f.sent[0].data).toEqual({ minimumPrivilegeLevel: 'InitialAdmin' })
    expect(f.sent[1].data).toEqual({ serverName: 'Friends', adminPassword: 'pw' })
  })

  it('keeps a stored token that still works', async () => {
    const f = fake(() => empty())
    const r = await ensureAdmin(t => createSatisfactoryApi({ transport: f.transport, token: () => t }), { storedToken: 'old', adminPassword: 'pw', serverName: 'x' })
    expect(r).toEqual({ token: 'old', claimedNow: false })
    expect(f.sent.map(s => s.fn)).toEqual(['VerifyAuthenticationToken'])
  })

  it('1.2.5 answers VerifyAuthenticationToken with missing_params: an admin-only read decides', async () => {
    const ok = fake((fn) => fn === 'VerifyAuthenticationToken' ? json(400, { errorCode: 'missing_params' }) : json(200, { data: { serverOptions: {}, pendingServerOptions: {} } }))
    expect(await createSatisfactoryApi({ transport: ok.transport, token: () => 't' }).verifyToken()).toBe(true)
    expect(ok.sent.map(x => x.fn)).toEqual(['VerifyAuthenticationToken', 'GetServerOptions'])
    const no = fake((fn) => fn === 'VerifyAuthenticationToken' ? json(400, { errorCode: 'missing_params' }) : json(403, { errorCode: 'insufficient_scope' }))
    expect(await createSatisfactoryApi({ transport: no.transport, token: () => 't' }).verifyToken()).toBe(false)
  })

  it('signs in with the password when the token stopped working and the server is claimed', async () => {
    const f = fake((fn) => fn === 'VerifyAuthenticationToken' ? json(401, { errorCode: 'invalid_token' })
      : fn === 'PasswordlessLogin' ? json(200, { errorCode: 'passwordless_login_not_possible' })
      : fn === 'PasswordLogin' ? tok('fresh') : empty())
    const r = await ensureAdmin(t => createSatisfactoryApi({ transport: f.transport, token: () => t }), { storedToken: 'old', adminPassword: 'pw', serverName: 'x' })
    expect(r).toEqual({ token: 'fresh', claimedNow: false })
    expect(f.sent.at(-1)!.data).toEqual({ minimumPrivilegeLevel: 'Administrator', password: 'pw' })
  })

  it('a wrong password stays an error the user can act on', async () => {
    const f = fake((fn) => fn === 'PasswordlessLogin' ? json(200, { errorCode: 'passwordless_login_not_possible' }) : json(200, { errorCode: 'wrong_password' }))
    await expect(ensureAdmin(t => createSatisfactoryApi({ transport: f.transport, token: () => t }), { adminPassword: 'bad', serverName: 'x' })).rejects.toMatchObject({ kind: 'wrong-password' })
  })
})

describe('stopping and waiting', () => {
  it('saves under the session name, then shuts down', async () => {
    const calls: string[] = []
    const r = await gracefulStop({
      queryServerState: async () => ({ activeSessionName: 'Base', isGameRunning: true } as any),
      saveGame: async (n) => { calls.push(`save ${n}`) },
      shutdown: async () => { calls.push('shutdown') },
    }, 'fallback')
    expect(calls).toEqual([`save ${stopSaveName('Base')}`, 'shutdown'])
    expect(r).toEqual({ saved: true, shutdownAccepted: true })
  })

  it('still shuts down when the save fails, and says so', async () => {
    const r = await gracefulStop({
      queryServerState: async () => { throw new Error('x') },
      saveGame: async () => { throw new SfApiError('server-error', 'disk full') },
      shutdown: async () => {},
    }, 'Base')
    expect(r).toMatchObject({ saved: false, shutdownAccepted: true, message: 'disk full' })
  })

  it('no world yet: nothing to save', async () => {
    const calls: string[] = []
    await gracefulStop({ queryServerState: async () => ({ isGameRunning: false } as any), saveGame: async () => { calls.push('save') }, shutdown: async () => { calls.push('shutdown') } }, 'x')
    expect(calls).toEqual(['shutdown'])
  })

  it('waitForHealth retries until up, but gives up at once on a certificate problem', async () => {
    let n = 0
    let t = 0
    await waitForHealth({ healthCheck: async () => { if (++n < 3) throw new SfApiError('offline', 'no'); return { health: 'healthy' } } }, { timeoutMs: 10_000, sleep: async ms => { t += ms }, now: () => t })
    expect(n).toBe(3)
    await expect(waitForHealth({ healthCheck: async () => { throw new SfApiError('certificate', 'bad cert') } }, { timeoutMs: 10_000, sleep: async () => {} })).rejects.toMatchObject({ kind: 'certificate' })
    t = 0
    await expect(waitForHealth({ healthCheck: async () => { throw new SfApiError('offline', 'no') } }, { timeoutMs: 3000, sleep: async ms => { t += ms }, now: () => t })).rejects.toMatchObject({ kind: 'offline' })
  })

  it('parses the API save time', () => {
    expect(new Date(parseSaveDateTime('2026.12.04-15.00.05')).toISOString()).toBe('2026-12-04T15:00:05.000Z')
    expect(parseSaveDateTime('nope')).toBeNaN()
  })
})
