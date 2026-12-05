// What the Terraria screens get from the main side (games/terraria/main/index.ts serverView).

import type { NewWorldOptions } from '../shared/worldGen'
import type { Variant } from '../shared/constants'

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'

export interface LiveInfo {
  ready: boolean
  version?: string
  port?: number
  players: Array<{ name: string; since: number }>
  problems: string[]
  lastConnecting?: string
}

export interface PortView { port: number; protocol: 'udp' | 'tcp'; purpose: string; public?: boolean; localOnly?: boolean }

export interface WorldView {
  file: string
  name: string
  sizeBytes: number
  modifiedAtMs: number
  version?: number
  versionLabel?: string
  size?: string
  difficulty?: string
  seed?: string
  modded: boolean
  active?: boolean
  tooNew?: boolean
}

export interface ServerView {
  id: string
  name: string
  variant: Variant
  installDir: string
  createdAt: string
  port: number
  players: number
  worldFile: string
  newWorld: (NewWorldOptions & { seedCode?: string }) | null
  portable: boolean
  noIcu?: boolean
  pinnedVersion: string | null
  extraArgs: string[]
  snapshots: { everyMinutes: number; keepLast: number; dailyDays: number }
  running: boolean
  installed: boolean
  missing: string[]
  version: string | null
  dotnet: string | null
  installing: boolean
  ports: PortView[]
  live: LiveInfo | null
  world: WorldView | null
  worlds: WorldView[]
}

export interface WorldSourceView { index: number; from: 'terraria' | 'tmodloader' | 'server'; label: string; serverId: string | null; worlds: WorldView[] }

export type { PreStartProblem, PreStartUndo } from '../../../shared/games/types'
