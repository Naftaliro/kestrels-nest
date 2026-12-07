// The shapes the WorldBox screens get from the main side (kept here so the window bundle never
// imports main-side files).

export type SuiteManager = 'kestrels-nest' | 'studio' | 'legacy'

export interface ManagerView {
  manager: SuiteManager
  weAutoUpdate: boolean
  weMayUpdate: boolean
  handoffPending: boolean
  headline: string
  lines: string[]
  canTakeOver: boolean
  canGiveBack: boolean
}

export interface Overview {
  found: boolean
  gameDir: string | null
  platform: 'win32' | 'linux' | 'darwin'
  proton: boolean
  userDataDir: string
  userDataExists: boolean
  running: boolean
  nmlInstalled: boolean
  mods: { total: number; on: number; suite: number }
  manager: ManagerView
  studio: { installed: boolean; autoUpdate: boolean | null }
  test: boolean
}

export interface SuiteRow {
  folder: string
  uid: string
  name: string
  tier: 'core' | 'expansion'
  bundledVersion: string
  installed: boolean
  enabled: boolean
  outdated: boolean
  legacyDisabled: boolean
  linked: boolean
  workshopOnly: boolean
  hasWorkshopCopy: boolean
}

export interface ModRow {
  uid: string
  name: string
  author: string
  version: string
  description: string
  folder: string
  source: 'mods' | 'native' | 'workshop' | 'legacy-disabled'
  enabled: boolean
  isSuite: boolean
  tier?: 'core' | 'expansion'
  outdated: boolean
  shadowedBy?: string
  error?: string
  workshopId?: string
  problems: string[]
  neededBy: string[]
  hasSettings: boolean
  icon?: string
  sourceLabel: string
  notes: string[]
}

export interface ModsView {
  found: boolean
  gameDir: string | null
  running: boolean
  status: null | {
    nml: { installed: boolean; version?: string; updateState: 'not-installed' | 'up-to-date' | 'update-available' | 'unknown'; latestVersion?: string; checkError?: string; ncmsPresent: boolean; hasBackup?: boolean }
    suite: SuiteRow[]
    coreInstalled: number
    coreTotal: number
    outdated: number
    missingCore: number
    legacyDisabled: string[]
  }
  rows: ModRow[]
  manager: ManagerView
  studio: { installed: boolean; autoUpdate: boolean | null }
  pack: { dir: string; from: 'studio' | 'download'; version: string; tag?: string; checked?: 'signed' | 'sha256' | 'contents' } | null
  packs: Array<{ from: 'studio' | 'download'; version: string }>
  lastAutoUpdate?: number
}

export interface SlotCard {
  slot: number
  name: string
  size: string
  population?: number
  timestamp?: number
  modded?: boolean
  hasPreview: boolean
  bytes: number
  modifiedMs?: number
  metaProblem?: string
  year?: number
  age?: string
  kingdoms?: number
  cities?: number
  units?: number
  modsActive?: string[]
  profile?: string
  savedWhileRunning?: boolean
}

export interface AutosaveInfo { id: string; name: string; timestamp: number; size: string; population?: number; year?: number; age?: string; units?: number; bytes: number; hasPreview: boolean }
export interface SnapshotEntry { id: string; slot: number; created: string; name: string; reason: string; bytes: number; files: number }

export interface SlotsView {
  found: boolean
  savesDir: string
  running: boolean
  likelyOpen: number | null
  slots: SlotCard[]
  autosaves: AutosaveInfo[]
  snapshots: SnapshotEntry[]
  usage: { bytes: number; count: number }
}

export interface ImportItem { key: string; kind: string; title: string; detail?: string; status: 'add' | 'already' | 'skip' }
export interface StudioScan {
  found: boolean
  offer: boolean
  items: ImportItem[]
  studioInstalled: boolean
  imported: { at: string; lastAt: string; snapshots: number; profiles: number } | null
}

// the old WorldBox Suite install's clean-up (main/legacyLink.ts); null on Linux and when it's gone
export interface LegacyView {
  steps: string[]
  hasCode: boolean
  keptLocal: boolean
  task: boolean
  folder: string | null
  last: { at: string; backupDir: string; removed: string[]; failed: string[] } | null
}
