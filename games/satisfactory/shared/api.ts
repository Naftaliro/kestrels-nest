// Client for the dedicated server's HTTPS API (checked against a real 1.2.5 server, and the
// community spec at satisfactory-oas.github.io/spec; docs/SATISFACTORY.md section 4).
//
//   POST https://<host>:<game port>/api/v1  {"function": "<Name>", "data": {...}}
//   Authorization: Bearer <token>. Answers: 200 {"data": ...}, 204/201/202 with no body, or an
//   error {"errorCode", "errorMessage", "errorData"} (some with status 200, like a wrong password).
//   Tokens: PasswordlessLogin (InitialAdmin while unclaimed, Client while there's no join
//   password), PasswordLogin (Administrator/Client), ClaimServer (gives an Administrator token).
//   Tokens don't expire; they stop working when a password changes.
//
// The transport is injected: the main side gives one that pins the server's self-signed
// certificate (core/main/net/pinnedHttps.ts); tests give a fake. Pure.

export interface SfHttpRequest {
  body: Uint8Array | string
  headers: Record<string, string>
  timeoutMs?: number
}
export interface SfHttpResponse { status: number; headers: Record<string, string>; body: Uint8Array }
export type SfTransport = (req: SfHttpRequest) => Promise<SfHttpResponse>

export type SfErrorKind = 'offline' | 'timeout' | 'certificate' | 'auth' | 'wrong-password' | 'not-claimable' | 'bad-request' | 'server-error' | 'bad-response'

export class SfApiError extends Error {
  readonly kind: SfErrorKind
  readonly code?: string
  readonly status?: number
  readonly detail?: string
  constructor(kind: SfErrorKind, message: string, o: { code?: string; status?: number; detail?: string } = {}) {
    super(message)
    this.name = 'SfApiError'
    this.kind = kind
    this.code = o.code
    this.status = o.status
    this.detail = o.detail
  }
}

export type Privilege = 'NotAuthenticated' | 'Client' | 'Administrator' | 'InitialAdmin' | 'APIToken'

export interface ServerGameState {
  activeSessionName: string
  numConnectedPlayers: number
  playerLimit: number
  techTier: number
  activeSchematic: string
  gamePhase: string
  isGameRunning: boolean
  totalGameDuration: number
  isGamePaused: boolean
  averageTickRate: number
  autoLoadSessionName: string
}

export interface SaveHeaderInfo {
  saveVersion: number
  buildVersion: number
  saveName: string
  saveLocationInfo?: string
  mapName: string
  mapOptions: string
  sessionName: string
  playDurationSeconds: number
  /** "2026.12.04-15.00.05" (UTC) */
  saveDateTime: string
  isModdedSave: boolean
  isEditedSave: boolean
  isCreativeModeEnabled: boolean
}

export interface SessionInfo { sessionName: string; saveHeaders: SaveHeaderInfo[] }

export interface NewGameData {
  sessionName: string
  mapName?: string
  startingLocation?: string
  skipOnboarding?: boolean
  advancedGameSettings?: Record<string, string>
}

/** Plain words for the error codes a real server sends. Anything else: its own message. */
export const SF_ERROR_MESSAGES: Record<string, { kind: SfErrorKind; message: string }> = {
  wrong_password: { kind: 'wrong-password', message: "The server turned down the admin password the app has for it. If someone changed it in the game's Server Manager, type the new one on the Server tab (Admin password)." },
  invalid_token: { kind: 'auth', message: 'The server no longer accepts the app\'s sign-in. The app signs in again by itself.' },
  token_expired: { kind: 'auth', message: 'The app\'s sign-in to the server ran out. The app signs in again by itself.' },
  insufficient_scope: { kind: 'auth', message: "The app isn't signed in to the server as admin." },
  passwordless_login_not_possible: { kind: 'not-claimable', message: 'The server already has an admin password.' },
  server_claimed: { kind: 'not-claimable', message: 'Someone already set this server up (claimed it) with another admin password.' },
  missing_params: { kind: 'bad-request', message: "The server didn't accept the request (this server version may need something else)." },
  invalid_params: { kind: 'bad-request', message: "The server didn't accept those values." },
  file_not_found: { kind: 'bad-request', message: "That save isn't on the server." },
  save_game_load_failed: { kind: 'bad-request', message: "The server couldn't load that save." },
  unknown_function: { kind: 'bad-request', message: "This server version doesn't have that feature." },
}

const text = (b: Uint8Array) => new TextDecoder().decode(b)

function errorFrom(status: number, body: Uint8Array, headers: Record<string, string>): SfApiError | null {
  let j: { errorCode?: string; errorMessage?: string } | null = null
  if ((headers['content-type'] || '').includes('json') || status >= 400) {
    try { j = JSON.parse(text(body)) } catch { j = null }
  }
  if (j?.errorCode) {
    const known = SF_ERROR_MESSAGES[j.errorCode]
    return new SfApiError(known?.kind ?? (status >= 500 ? 'server-error' : 'bad-request'), known?.message ?? (j.errorMessage || `The server said no (${j.errorCode}).`), { code: j.errorCode, status, detail: (j.errorMessage || '').slice(0, 300) })
  }
  if (status === 401 || status === 403) return new SfApiError('auth', "The app isn't signed in to the server as admin.", { status, detail: headers['www-authenticate'] })
  if (status >= 500) return new SfApiError('server-error', 'The server had a problem answering. Try again in a moment.', { status })
  if (status >= 400) return new SfApiError('bad-request', `The server didn't accept that (${status}).`, { status, detail: text(body).slice(0, 300) })
  return null
}

/** Build a multipart/form-data body (UploadSaveGame: a "data" JSON part and the "saveGameFile"). */
export function multipartBody(parts: Array<{ name: string; filename?: string; contentType: string; data: Uint8Array | string }>, boundary: string): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  for (const p of parts) {
    const disp = `form-data; name="${p.name}"${p.filename ? `; filename="${p.filename.replace(/["\r\n]/g, '')}"` : ''}`
    chunks.push(enc.encode(`--${boundary}\r\nContent-Disposition: ${disp}\r\nContent-Type: ${p.contentType}\r\n\r\n`))
    chunks.push(typeof p.data === 'string' ? enc.encode(p.data) : p.data)
    chunks.push(enc.encode('\r\n'))
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`))
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}

export interface SatisfactoryApi {
  call<T = unknown>(fn: string, data?: Record<string, unknown>, o?: { timeoutMs?: number }): Promise<T | undefined>
  healthCheck(): Promise<{ health: string }>
  passwordlessLogin(level: Privilege): Promise<string>
  passwordLogin(level: Privilege, password: string): Promise<string>
  verifyToken(): Promise<boolean>
  claimServer(serverName: string, adminPassword: string): Promise<string>
  renameServer(name: string): Promise<void>
  setClientPassword(password: string): Promise<void>
  setAdminPassword(password: string): Promise<string | undefined>
  setAutoLoadSessionName(name: string): Promise<void>
  queryServerState(): Promise<ServerGameState>
  getServerOptions(): Promise<{ serverOptions: Record<string, string>; pendingServerOptions: Record<string, string> }>
  applyServerOptions(options: Record<string, string>): Promise<void>
  getAdvancedGameSettings(): Promise<{ creativeModeEnabled: boolean; advancedGameSettings: Record<string, string> }>
  applyAdvancedGameSettings(settings: Record<string, string>): Promise<void>
  createNewGame(g: NewGameData): Promise<void>
  saveGame(saveName: string): Promise<void>
  deleteSaveFile(saveName: string): Promise<void>
  enumerateSessions(): Promise<{ sessions: SessionInfo[]; currentSessionIndex: number }>
  loadGame(saveName: string, enableAdvancedGameSettings?: boolean): Promise<void>
  uploadSaveGame(saveName: string, file: Uint8Array, o?: { load?: boolean; enableAdvancedGameSettings?: boolean }): Promise<void>
  downloadSaveGame(saveName: string): Promise<Uint8Array>
  runCommand(command: string): Promise<{ commandResult: string; returnValue: boolean }>
  shutdown(): Promise<void>
}

export function createSatisfactoryApi(o: { transport: SfTransport; token?: () => string | undefined; timeoutMs?: number; boundary?: () => string }): SatisfactoryApi {
  const auth = (): Record<string, string> => { const t = o.token?.(); return t ? { Authorization: `Bearer ${t}` } : {} }

  async function send(req: SfHttpRequest): Promise<SfHttpResponse> {
    const r = await o.transport({ ...req, timeoutMs: req.timeoutMs ?? o.timeoutMs ?? 10_000 })
    const err = errorFrom(r.status, r.body, r.headers)
    if (err) throw err
    return r
  }

  async function call<T>(fn: string, data?: Record<string, unknown>, co: { timeoutMs?: number } = {}): Promise<T | undefined> {
    const r = await send({
      body: JSON.stringify(data ? { function: fn, data } : { function: fn }),
      headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json', ...auth() },
      ...(co.timeoutMs ? { timeoutMs: co.timeoutMs } : {}),
    })
    if (!r.body.length) return undefined
    try {
      return (JSON.parse(text(r.body)) as { data?: T }).data
    } catch {
      throw new SfApiError('bad-response', "The server sent an answer the app couldn't read.", { status: r.status, detail: text(r.body).slice(0, 200) })
    }
  }

  const need = <T>(v: T | undefined, what: string): T => {
    if (v === undefined || v === null) throw new SfApiError('bad-response', `The server didn't send ${what}.`)
    return v
  }
  const tokenOf = (d: { authenticationToken?: string } | undefined) => need(d?.authenticationToken, 'a sign-in token')

  return {
    call,
    healthCheck: async () => need(await call<{ health: string }>('HealthCheck', { clientCustomData: '' }), 'its health'),
    passwordlessLogin: async (level) => tokenOf(await call('PasswordlessLogin', { minimumPrivilegeLevel: level })),
    passwordLogin: async (level, password) => tokenOf(await call('PasswordLogin', { minimumPrivilegeLevel: level, password })),
    verifyToken: async () => {
      try { await call('VerifyAuthenticationToken'); return true } catch (e) {
        if (e instanceof SfApiError && e.kind === 'auth') return false
        if (!(e instanceof SfApiError && e.code === 'missing_params')) throw e
      }
      // 1.2.5 answers VerifyAuthenticationToken with missing_params: an admin-only read instead
      try { await call('GetServerOptions'); return true } catch (e) {
        if (e instanceof SfApiError && e.kind === 'auth') return false
        throw e
      }
    },
    claimServer: async (serverName, adminPassword) => tokenOf(await call('ClaimServer', { serverName, adminPassword })),
    renameServer: async (serverName) => { await call('RenameServer', { serverName }) },
    setClientPassword: async (password) => { await call('SetClientPassword', { password }) },
    setAdminPassword: async (password) => (await call<{ authenticationToken?: string }>('SetAdminPassword', { password }))?.authenticationToken,
    setAutoLoadSessionName: async (sessionName) => { await call('SetAutoLoadSessionName', { sessionName }) },
    queryServerState: async () => need((await call<{ serverGameState: ServerGameState }>('QueryServerState'))?.serverGameState, 'its state'),
    getServerOptions: async () => {
      const d = need(await call<{ serverOptions: Record<string, string>; pendingServerOptions: Record<string, string> }>('GetServerOptions'), 'its options')
      return { serverOptions: d.serverOptions || {}, pendingServerOptions: d.pendingServerOptions || {} }
    },
    applyServerOptions: async (updatedServerOptions) => { await call('ApplyServerOptions', { updatedServerOptions }) },
    getAdvancedGameSettings: async () => {
      // the real server sends "advancedGameSettings" (the spec says appliedAdvancedGameSettings)
      const d = need(await call<{ creativeModeEnabled?: boolean; advancedGameSettings?: Record<string, string>; appliedAdvancedGameSettings?: Record<string, string> }>('GetAdvancedGameSettings'), 'its game settings')
      return { creativeModeEnabled: !!d.creativeModeEnabled, advancedGameSettings: d.advancedGameSettings || d.appliedAdvancedGameSettings || {} }
    },
    applyAdvancedGameSettings: async (appliedAdvancedGameSettings) => { await call('ApplyAdvancedGameSettings', { appliedAdvancedGameSettings }) },
    createNewGame: async (g) => {
      // a real 1.2.5 server refuses newGameData without gameModeSettings (missing_params)
      await call('CreateNewGame', {
        newGameData: {
          sessionName: g.sessionName,
          mapName: g.mapName ?? '/Game/FactoryGame/Map/GameLevel01/Persistent_Level',
          startingLocation: g.startingLocation ?? 'Grass Fields',
          bSkipOnboarding: !!g.skipOnboarding,
          advancedGameSettings: g.advancedGameSettings ?? {},
          gameModeSettings: {},
          customOptionsOnlyForModding: {},
        },
      }, { timeoutMs: 60_000 })
    },
    saveGame: async (saveName) => { await call('SaveGame', { saveName }, { timeoutMs: 60_000 }) },
    deleteSaveFile: async (saveName) => { await call('DeleteSaveFile', { saveName }) },
    enumerateSessions: async () => {
      const d = need(await call<{ sessions: SessionInfo[]; currentSessionIndex: number }>('EnumerateSessions'), 'its saves')
      return { sessions: Array.isArray(d.sessions) ? d.sessions : [], currentSessionIndex: d.currentSessionIndex ?? -1 }
    },
    loadGame: async (saveName, enableAdvancedGameSettings = false) => { await call('LoadGame', { saveName, enableAdvancedGameSettings }, { timeoutMs: 60_000 }) },
    uploadSaveGame: async (saveName, file, uo = {}) => {
      const boundary = o.boundary?.() ?? `----KestrelsNest${Math.random().toString(36).slice(2)}${Date.now()}`
      const data = JSON.stringify({ function: 'UploadSaveGame', data: { saveName, loadSaveGame: !!uo.load, enableAdvancedGameSettings: !!uo.enableAdvancedGameSettings } })
      await send({
        body: multipartBody([
          { name: 'data', contentType: 'application/json; charset=utf-8', data },
          { name: 'saveGameFile', filename: `${saveName}.sav`, contentType: 'application/octet-stream', data: file },
        ], boundary),
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, ...auth() },
        timeoutMs: 120_000,
      })
    },
    downloadSaveGame: async (saveName) => {
      const r = await send({
        body: JSON.stringify({ function: 'DownloadSaveGame', data: { saveName } }),
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...auth() },
        timeoutMs: 120_000,
      })
      if ((r.headers['content-type'] || '').includes('json')) throw new SfApiError('bad-response', "The server sent something that isn't a save.")
      return r.body
    },
    runCommand: async (command) => need(await call<{ commandResult: string; returnValue: boolean }>('RunCommand', { command }), 'the result'),
    shutdown: async () => { await call('Shutdown') },
  }
}

// ── Built on top ────────────────────────────────────────────────────────────

/**
 * Signs the app in as admin, claiming the server first if nobody has (the in-game Server
 * Manager step, done by the app): with a stored token that still works nothing happens; else
 * PasswordLogin with the app's admin password; an unclaimed server is claimed with the server
 * name and that password, then gets the join password when there is one.
 */
export async function ensureAdmin(
  make: (token: string | undefined) => SatisfactoryApi,
  o: { storedToken?: string; adminPassword: string; serverName: string; joinPassword?: string },
): Promise<{ token: string; claimedNow: boolean }> {
  if (o.storedToken) {
    if (await make(o.storedToken).verifyToken()) return { token: o.storedToken, claimedNow: false }
  }
  const anon = make(undefined)
  let initial: string | null = null
  try {
    initial = await anon.passwordlessLogin('InitialAdmin')
  } catch (e) {
    if (!(e instanceof SfApiError && e.kind === 'not-claimable')) throw e
  }
  if (initial) {
    const token = await make(initial).claimServer(o.serverName, o.adminPassword)
    const admin = make(token)
    if (o.joinPassword) await admin.setClientPassword(o.joinPassword)
    return { token, claimedNow: true }
  }
  return { token: await anon.passwordLogin('Administrator', o.adminPassword), claimedNow: false }
}

/** Ask until the API answers its health check (the server is up). */
export async function waitForHealth(api: Pick<SatisfactoryApi, 'healthCheck'>, o: { timeoutMs: number; intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number; signal?: AbortSignal }): Promise<void> {
  const sleep = o.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const now = o.now ?? Date.now
  const end = now() + o.timeoutMs
  let last: unknown
  for (;;) {
    if (o.signal?.aborted) throw new SfApiError('offline', 'Stopped waiting for the server.')
    try { await api.healthCheck(); return } catch (e) {
      last = e
      if (e instanceof SfApiError && e.kind === 'certificate') throw e
    }
    if (now() >= end) throw last instanceof SfApiError ? last : new SfApiError('timeout', "The server didn't come up in time.")
    await sleep(o.intervalMs ?? 1000)
  }
}

/** The normal stop: save the world (named after the session), then shut down. */
export async function gracefulStop(api: Pick<SatisfactoryApi, 'saveGame' | 'shutdown' | 'queryServerState'>, fallbackSession: string): Promise<{ saved: boolean; shutdownAccepted: boolean; message?: string }> {
  let saved = false
  let message: string | undefined
  try {
    const st = await api.queryServerState().catch(() => null)
    // no world loaded: nothing to save
    if (st && !st.isGameRunning) saved = true
    else { await api.saveGame(stopSaveName(st?.activeSessionName || fallbackSession)); saved = true }
  } catch (e) {
    message = e instanceof Error ? e.message : String(e)
  }
  try {
    await api.shutdown()
    return { saved, shutdownAccepted: true, ...(message ? { message } : {}) }
  } catch (e) {
    return { saved, shutdownAccepted: false, message: e instanceof Error ? e.message : String(e) }
  }
}

/** The save a stop writes: one per session, written over each time (the newest save is what loads). */
export const stopSaveName = (session: string) => `${session}_stop`

/** "2026.12.04-15.00.05" (the API's save time, UTC) as ms, NaN when it isn't one. */
export function parseSaveDateTime(s: string): number {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2})$/.exec(s || '')
  if (!m) return NaN
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
}
