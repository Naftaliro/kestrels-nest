// What the Don't Starve Together screens get from the main side (games/dst/main/index.ts
// serverView and friends).

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'
export type Access = 'internet' | 'home'

export interface LiveInfo {
  ready: { master: boolean; caves: boolean | null }
  linked: boolean
  players: Array<{ name: string; id?: string }>
  lastSaveAt?: string
  problems: string[]
  notes: string[]
}

export interface PortView { port: number; protocol: 'udp' | 'tcp'; purpose: string; public?: boolean; localOnly?: boolean }

export interface WorldChoice { playstyle: string; settings: Record<string, string> }

export interface ServerView {
  id: string
  name: string
  createdAt: string
  caves: boolean
  access: Access
  localOnly: boolean
  ports: { master: number; caves: number; shard: number; steamMaster: number; steamCaves: number; authMaster: number; authCaves: number }
  portList: PortView[]
  world: WorldChoice
  worldNow: WorldChoice | null
  worldExists: boolean
  maxPlayers: number
  pvp: boolean
  hasPassword: boolean
  running: boolean
  installed: boolean
  buildId: string | null
  installing: boolean
  token: null | { state: 'set'; masked: string } | { state: 'missing' } | { state: 'locked' }
  mods: { count: number; clientCount: number }
  snapshots: { everyMinutes: number; keepLast: number; dailyDays: number }
  live: LiveInfo | null
}

export interface PlaystyleView { id: string; label: string; help: string }
export interface WorldSettingView { key: string; label: string; help?: string; kind: 'worldgen' | 'settings'; default: string; choices: Array<{ value: string; label: string }> }

export interface InstallView { dir: string; installed: boolean; buildId: string | null; installing: boolean }

export interface PreStartProblem { id: string; level: 'error' | 'warning'; title: string; message: string; details?: string[]; command?: string }

export interface ModChoice { label: string; value: string | number | boolean | null; hover?: string }
export interface ModOption { name: string; label: string; hover?: string; default?: string | number | boolean | null; choices: ModChoice[]; heading?: boolean }
export interface ModView {
  id: string
  title: string
  side?: 'server' | 'all' | 'client'
  collection?: string
  enabled: boolean
  installed: boolean
  version?: string
  author?: string
  description?: string
  options: ModOption[]
  values: Record<string, unknown>
  optionsProblem?: string
}
export interface ModsState { mods: ModView[]; clientMods: Array<{ id: string; title?: string }>; problem: string | null; unknownKeys: string[]; running: boolean }
