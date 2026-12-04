// What the 7 Days to Die screens get from the main side (games/sevendays/main/index.ts serverView).

import type { ModVerdict } from '../shared/mods'

export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed'

export interface LivePlayer { name: string; id?: string; level?: number; ping?: number }

export interface LiveInfo {
  ready: boolean
  joinable: boolean
  version?: string
  consoleProblem?: string
  players: LivePlayer[]
  mods: Array<{ name: string; version?: string }>
  problems: string[]
}

export interface PortView { port: number; protocol: 'udp' | 'tcp'; purpose: string; public?: boolean; localOnly?: boolean }

export interface WorldView { world: string; game: string; generated: boolean; modifiedAtMs: number | null; sizeBytes: number }

export interface ServerView {
  id: string
  name: string
  installDir: string
  dataDir: string
  createdAt: string
  branch: string
  port: number
  telnetPort: number
  webPort: number
  remoteAdmin: boolean
  webDashboard: boolean
  shutdownWaitS: number
  snapshots: { everyMinutes: number; keepLast: number; dailyDays: number }
  running: boolean
  installed: boolean
  buildId: string | null
  installing: boolean
  sharedWith: string[]
  ports: PortView[]
  live: LiveInfo | null
  settings: {
    world: string
    game: string
    maxPlayers: number
    hasPassword: boolean
    visibility: string
    eacOn: boolean
    crossplay: boolean
    sandboxCode: string
    preset: string | null
    rules: string[]
  }
  world: WorldView | null
  mods: { total: number; playersNeed: number; eac: { tone: 'warn' | 'info'; text: string } | null }
  configExists: boolean
}

export interface ModInfoView { name: string; displayName: string; version?: string; author?: string; description?: string; website?: string; skipWithAntiCheat?: boolean }

export interface ModView {
  folder: string
  enabled: boolean
  info?: ModInfoView
  problem?: string
  contents: { dlls: number; assets: number; xml: number; menu: boolean }
  verdict: ModVerdict
  sizeBytes: number
}

export interface PreStartProblem {
  id: string
  level: 'error' | 'warning'
  title: string
  message: string
  details?: string[]
}
