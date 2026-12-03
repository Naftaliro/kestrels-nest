// What the main side sends the Valheim screens (see games/valheim/main/index.ts)

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'

export interface LiveInfo {
  ready: boolean
  joinable: boolean
  joinCode?: string
  publicAddress?: string
  version?: string
  players: Array<{ id: string; name?: string; connectedAt: number }>
  playerCount: number
  lastSaveAt?: number
  modded?: boolean
  plugins: Array<{ name: string; version: string }>
  errors: string[]
}

export interface ModEntry { fullName: string; version: string; enabled: boolean; root: boolean; side?: 'client' | 'server' | 'both' | 'unknown'; dirs: string[] }
export interface SetFile { name: string; createdAt: string; loader?: string; mods: ModEntry[] }

export interface ServerView {
  id: string
  name: string
  world: string
  hasPassword: boolean
  crossplay: boolean
  public: boolean
  port: number
  modded: boolean
  installDir: string
  running: boolean
  installed: boolean
  ports: Array<{ port: number; protocol: 'udp'; purpose: string; forwardNeeded: boolean }>
  live: LiveInfo | null
  saveDir: string
  logFile: string
  modSet: SetFile | null
  modifierMode: 'keep' | 'apply'
  preset: string
  snapshots: { everyMinutes: number; keepLast: number; dailyDays: number }
}

export interface ProfileView { id: string; name: string; mods: number; loader: string | null; createdAt: string; join: { address?: string; port?: number; password?: string; joinCode?: string; title?: string } | null }

export interface PackageSummary {
  fullName: string; owner: string; name: string; description: string; latest: string; downloads: number; rating: number
  updated: string; categories: string[]; deprecated: boolean; side: { side: string; reason: string; confidence: string }; website: string
}

export type SetRef = { kind: 'client' | 'server'; id: string }
