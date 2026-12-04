// What the Satisfactory screens get from the main side (games/satisfactory/main/index.ts serverView).

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'

export type Phase = 'starting' | 'signing-in' | 'making-world' | 'loading-world' | 'ready' | 'problem'

export interface LiveInfo {
  phase: Phase
  session?: string
  players: number
  playerLimit?: number
  techTier?: number
  tickRate?: number
  paused?: boolean
  claimedNow?: boolean
  apiProblem?: string
  certProblem?: boolean
  problems: string[]
}

export interface PortView { port: number; protocol: 'udp' | 'tcp'; purpose: string; public?: boolean; localOnly?: boolean }

export interface WorldView { session: string; saves: number; sizeBytes: number; newestAtMs: number; playSeconds: number }

export interface ServerView {
  id: string
  name: string
  installDir: string
  createdAt: string
  port: number
  reliablePort: number
  maxPlayers: number
  sessionName: string
  newGame: { startingLocation: string; skipTutorial: boolean }
  bindAddress?: string
  seasonalEvents: boolean
  extraArgs: string[]
  claimed: boolean
  certPin?: string
  pending?: { options?: Record<string, string>; advanced?: Record<string, string>; joinPassword?: boolean; rename?: boolean }
  snapshots: { everyMinutes: number; keepLast: number; dailyDays: number }
  running: boolean
  installed: boolean
  buildId: string | null
  installing: boolean
  ports: PortView[]
  live: LiveInfo | null
  world: WorldView | null
  hasJoinPassword: boolean
  adminPasswordLocked?: boolean
  saveRoot: string | null
}

export interface PreStartProblem {
  id: string
  level: 'error' | 'warning'
  title: string
  message: string
  details?: string[]
}

export interface InstalledMod { reference: string; location: string; version?: string; name?: string; hash?: string }
export interface ModSummary { id: string; reference: string; name: string; summary: string; downloads: number; latest?: { version: string; targets: string[]; requiredOnRemote: boolean; size?: number } }
export interface ModMatch { reference: string; name?: string; want?: string; have?: string; state: 'ok' | 'missing' | 'different' | 'extra' }
