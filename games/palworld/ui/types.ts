// What the Palworld screens get from the main side (games/palworld/main/index.ts serverView).

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'

export interface LivePlayer { name: string; id?: string; level?: number; ping?: number }

export interface LiveInfo {
  ready: boolean
  version?: string
  worldId?: string
  serverName?: string
  apiProblem?: string
  players: LivePlayer[]
  problems: string[]
}

export interface PortView { port: number; protocol: 'udp' | 'tcp'; purpose: string; public?: boolean; localOnly?: boolean }

export interface WorldView { id: string; saved: boolean; players: number; sizeBytes: number; modifiedAtMs: number | null; gameBackups: number; hasWorldOption?: boolean }

export interface ServerView {
  id: string
  name: string
  installDir: string
  createdAt: string
  port: number
  players: number
  consoleFriends: boolean
  restPort: number
  publicIp?: string
  publicPort?: number
  shutdownWaitS: number
  snapshots: { everyMinutes: number; keepLast: number; dailyDays: number }
  running: boolean
  installed: boolean
  buildId: string | null
  installing: boolean
  ports: PortView[]
  live: LiveInfo | null
  world: WorldView | null
  hasJoinPassword: boolean
  keepGameBackups: boolean
  settingsExist: boolean
  // the stored admin password can't be unlocked right now (locked keyring, another PC)
  adminPasswordLocked?: boolean
}

export interface PreStartProblem {
  id: string
  level: 'error' | 'warning'
  title: string
  message: string
  details?: string[]
  fix?: { label: string; explain: string; undoExplain: string }
}

export interface PreStartUndo { id: string; problemId: string; label: string; at: string }
