// Server alerts: what can happen that someone may want to hear about. Games and core services
// publish these to the alert bus (core/main/notify/bus.ts); the bus hands them to the
// notification center, desktop notifications and Discord webhooks.
//
// No Node, Electron or DOM in this file: main, preload, window and tests import it.

export type AlertKind =
  | 'server-started'
  | 'server-ready'
  | 'server-stopped'
  | 'server-crashed'
  | 'server-restarting'
  | 'server-saved'
  | 'player-joined'
  | 'player-left'
  | 'backup-done'
  | 'backup-failed'
  | 'update-available'
  | 'mod-problem'

// Where an alert came from. serverName is what people call it ("Friday night"); profileId is
// what the app calls it (clicking an alert opens that server)
export interface AlertSource {
  gameId: string
  profileId?: string
  serverName?: string
}

export type AlertEvent = AlertSource & (
  | { kind: 'server-started' }
  // address: where friends connect (ip:port, a playit address); joinCode: a game's own code
  // (Valheim); back: it came back after a restart
  | { kind: 'server-ready'; address?: string; joinCode?: string; back?: boolean }
  | { kind: 'server-stopped' }
  // crashed: it died. restarting: and is being started again. gave-up: kept dying, left off.
  // start-failed: it never came up
  | { kind: 'server-crashed'; how?: 'crashed' | 'restarting' | 'gave-up' | 'start-failed'; detail?: string }
  // a planned restart: in `minutes`, `reason` reads after "restarts in 5 minutes" ("to update mods")
  | { kind: 'server-restarting'; minutes: number; reason?: string }
  | { kind: 'server-saved' }
  | { kind: 'player-joined'; player: string; online?: number }
  | { kind: 'player-left'; player: string; online?: number }
  | { kind: 'backup-done'; detail?: string }
  | { kind: 'backup-failed'; detail?: string }
  // what: the game, its dedicated server, or mods (names). version: the new one, when known
  | { kind: 'update-available'; what: 'game' | 'server' | 'mods'; names?: string[]; version?: string }
  | { kind: 'mod-problem'; detail: string; mod?: string }
)

// what a game hands the core (the core fills in gameId for it)
type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type AlertInput = OmitEach<AlertEvent, 'gameId'> & { gameId?: string }

export type AlertTone = 'success' | 'info' | 'warn' | 'danger' | 'neutral'

export interface AlertKindInfo {
  kind: AlertKind
  // the settings row, plain words
  label: string
  hint?: string
  tone: AlertTone
  // on for a new install: in the app (bell, pop-ups, desktop)
  app: boolean
  // on for a new Discord webhook
  discord: boolean
}

// In the order the settings list them. Defaults: crashes, "ready", player joins on; saves off
export const ALERT_KINDS: readonly AlertKindInfo[] = [
  { kind: 'server-ready', label: 'A server is up and friends can join', tone: 'success', app: true, discord: true },
  { kind: 'server-crashed', label: "A server crashed or couldn't start", tone: 'danger', app: true, discord: true },
  { kind: 'server-stopped', label: 'A server was stopped', tone: 'neutral', app: false, discord: true },
  { kind: 'server-started', label: 'A server is starting', hint: 'Before it is ready for players.', tone: 'info', app: false, discord: false },
  { kind: 'server-restarting', label: 'A server will restart soon', hint: 'Planned restarts, like for mod updates.', tone: 'warn', app: true, discord: true },
  { kind: 'player-joined', label: 'Someone joined', tone: 'info', app: true, discord: true },
  { kind: 'player-left', label: 'Someone left', tone: 'neutral', app: false, discord: true },
  { kind: 'server-saved', label: 'The world was saved', hint: 'Servers save often, so this is off at first.', tone: 'neutral', app: false, discord: false },
  { kind: 'backup-done', label: 'A backup was made', tone: 'success', app: false, discord: false },
  { kind: 'backup-failed', label: "A backup didn't work", tone: 'danger', app: true, discord: false },
  { kind: 'update-available', label: 'An update is out (game, server or mods)', tone: 'warn', app: true, discord: false },
  { kind: 'mod-problem', label: 'A mod has a problem', tone: 'warn', app: true, discord: false },
] as const

export const ALERT_KIND_IDS: readonly AlertKind[] = ALERT_KINDS.map(k => k.kind)

export function kindInfo(kind: AlertKind): AlertKindInfo {
  return ALERT_KINDS.find(k => k.kind === kind)!
}

export function isAlertKind(v: unknown): v is AlertKind {
  return typeof v === 'string' && (ALERT_KIND_IDS as readonly string[]).includes(v)
}

// players coming and going: Discord gets these batched (a crowd joining is one message)
export const isPlayerAlert = (e: AlertEvent): e is Extract<AlertEvent, { kind: 'player-joined' | 'player-left' }> =>
  e.kind === 'player-joined' || e.kind === 'player-left'

const str = (v: unknown, max = 200): string | undefined => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined

// An alert from anywhere (a game's code, another process) made safe: known kind, known fields
// of the right type, lengths capped. null when it isn't an alert
export function cleanAlert(raw: unknown): AlertEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!isAlertKind(r.kind)) return null
  const gameId = str(r.gameId, 32)
  if (!gameId || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(gameId)) return null
  const base: AlertSource = { gameId, ...(str(r.profileId, 64) ? { profileId: str(r.profileId, 64) } : {}), ...(str(r.serverName, 100) ? { serverName: str(r.serverName, 100) } : {}) }
  switch (r.kind) {
    case 'server-ready': return { ...base, kind: r.kind, ...(str(r.address) ? { address: str(r.address) } : {}), ...(str(r.joinCode, 40) ? { joinCode: str(r.joinCode, 40) } : {}), ...(r.back === true ? { back: true } : {}) }
    case 'server-crashed': {
      const how = ['crashed', 'restarting', 'gave-up', 'start-failed'].includes(r.how as string) ? r.how as 'crashed' : undefined
      return { ...base, kind: r.kind, ...(how ? { how } : {}), ...(str(r.detail, 500) ? { detail: str(r.detail, 500) } : {}) }
    }
    case 'server-restarting': return { ...base, kind: r.kind, minutes: Math.max(0, Math.round(num(r.minutes) ?? 0)), ...(str(r.reason) ? { reason: str(r.reason) } : {}) }
    case 'player-joined': case 'player-left': {
      const player = str(r.player, 64)
      if (!player) return null
      const online = num(r.online)
      return { ...base, kind: r.kind, player, ...(online !== undefined && online >= 0 ? { online: Math.round(online) } : {}) }
    }
    case 'backup-done': case 'backup-failed': return { ...base, kind: r.kind, ...(str(r.detail, 500) ? { detail: str(r.detail, 500) } : {}) }
    case 'update-available': {
      const what = r.what === 'server' || r.what === 'mods' ? r.what : 'game'
      const names = Array.isArray(r.names) ? r.names.map(n => str(n, 100)).filter((n): n is string => !!n).slice(0, 25) : undefined
      return { ...base, kind: r.kind, what, ...(names?.length ? { names } : {}), ...(str(r.version, 60) ? { version: str(r.version, 60) } : {}) }
    }
    case 'mod-problem': {
      const detail = str(r.detail, 500)
      if (!detail) return null
      return { ...base, kind: r.kind, detail, ...(str(r.mod, 100) ? { mod: str(r.mod, 100) } : {}) }
    }
    default: return { ...base, kind: r.kind } as AlertEvent
  }
}
