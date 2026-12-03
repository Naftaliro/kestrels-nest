// Palworld 1.0 mods: the official Workshop route, and what the community loaders look like.
//
// Official route (docs.palworldgame.com 1.0.4 "Installing Mods on a Server"; the file below is
// what the real Windows server generated on first start):
//   Mods/PalModSettings.ini
//     [PalModSettings]
//     bGlobalEnableMod=False          master switch
//     WorkshopRootDir=                 optional: load every mod under this folder
//     ConfigVersion=1.0
//     ActiveModList=<PackageName>      one line per enabled mod (added by hand / by us)
//   Mods/Workshop/<any>/Info.json     a Workshop item copied in (or WorkshopRootDir / -workshopdir)
//   On the next start the server deploys each active mod per Info.json InstallRule
//   (Mods/ManagedMods/<PackageName>/InstallManifest.json records it): UE4SS -> Mods/NativeMods/UE4SS,
//   Lua -> .../UE4SS/Mods/<PackageName>, PalSchema -> .../PalSchema/mods/<PackageName>,
//   LogicMods -> Pal/Content/Paks/LogicMods, Paks -> Pal/Content/Paks/~WorkshopMods/<PackageName>.
//   Only rules with "IsServer": true are deployed on a server. Windows server only ("experimental").
//   -NoMods disables everything for one start.

import type { ModSideInfo } from '../../../shared/games/types'
import type { ServerPlatform } from './constants'

// ── PalModSettings.ini ──────────────────────────────────────────────────────

export interface ModSettings {
  enabled: boolean
  activeMods: string[]
  workshopRootDir: string
}

const SECTION = '[PalModSettings]'

export function parseModSettings(text: string): ModSettings {
  const out: ModSettings = { enabled: false, activeMods: [], workshopRootDir: '' }
  let inSection = false
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue
    if (/^\[.*\]$/.test(line)) {
      inSection = line.toLowerCase() === SECTION.toLowerCase()
      continue
    }
    if (!inSection) continue
    const m = line.match(/^([^=]+?)\s*=\s*(.*)$/)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (key === 'bglobalenablemod') out.enabled = /^(true|1)$/i.test(value)
    else if (key === 'activemodlist' && value) out.activeMods.push(value)
    else if (key === 'workshoprootdir') out.workshopRootDir = value
  }
  return out
}

/**
 * The file with these settings, keeping comments, unknown keys (ConfigVersion) and line
 * endings. ActiveModList lines are rewritten as a block where the first one was (or after the
 * switch). A "# WorkshopRootDir=..." comment like the docs' example stays a comment.
 */
export function writeModSettings(text: string, s: ModSettings): string {
  for (const m of s.activeMods) if (!/^[A-Za-z0-9_.-]+$/.test(m)) throw new Error(`Not a mod package name: ${m}`)
  if (/[\r\n]/.test(s.workshopRootDir)) throw new Error('The Workshop folder can\'t contain a line break')
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  const lines = text ? text.split(/\r?\n/) : []
  const trailing = lines.length && lines[lines.length - 1] === '' ? (lines.pop(), true) : !text
  let start = lines.findIndex(l => l.trim().toLowerCase() === SECTION.toLowerCase())
  if (start < 0) {
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('')
    lines.push(SECTION)
    start = lines.length - 1
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) if (/^\s*\[.*\]\s*$/.test(lines[i])) { end = i; break }
  const body = lines.slice(start + 1, end)
  const keyOf = (l: string) => l.match(/^\s*([^=;#]+?)\s*=/)?.[1].toLowerCase()
  const out: string[] = []
  let wroteEnable = false
  let wroteRoot = false
  let wroteList = false
  const list = s.activeMods.map(m => `ActiveModList=${m}`)
  for (const l of body) {
    const k = keyOf(l)
    if (k === 'bglobalenablemod') { out.push(`bGlobalEnableMod=${s.enabled ? 'True' : 'False'}`); wroteEnable = true; continue }
    if (k === 'workshoprootdir') { out.push(`WorkshopRootDir=${s.workshopRootDir}`); wroteRoot = true; continue }
    if (k === 'activemodlist') { if (!wroteList) { out.push(...list); wroteList = true } continue }
    out.push(l)
  }
  // keep blank lines at the end of the section after anything we add
  let tail = out.length
  while (tail > 0 && out[tail - 1].trim() === '') tail--
  const add: string[] = []
  if (!wroteEnable) add.push(`bGlobalEnableMod=${s.enabled ? 'True' : 'False'}`)
  if (!wroteRoot && s.workshopRootDir) add.push(`WorkshopRootDir=${s.workshopRootDir}`)
  if (!wroteList) add.push(...list)
  out.splice(tail, 0, ...add)
  const result = [...lines.slice(0, start + 1), ...out, ...lines.slice(end)]
  return result.join(eol) + (trailing ? eol : '')
}

// ── Info.json (a Workshop item) ─────────────────────────────────────────────

export type InstallRuleType = 'UE4SS' | 'Lua' | 'PalSchema' | 'LogicMods' | 'Paks' | string

export interface InstallRule {
  Type: InstallRuleType
  IsServer?: boolean
  Targets?: string[]
}

export interface ModInfo {
  ModName?: string
  PackageName: string
  Version?: string
  Author?: string
  Description?: string
  Thumbnail?: string
  MinRevision?: number | null
  Dependencies?: string[] | null
  Tags?: string[]
  InstallRule: InstallRule[]
}

export function parseModInfo(text: string): { info?: ModInfo; problem?: string } {
  let o: unknown
  try {
    o = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    return { problem: 'Info.json isn\'t valid JSON.' }
  }
  if (!o || typeof o !== 'object') return { problem: 'Info.json is empty.' }
  const r = o as Record<string, unknown>
  if (typeof r.PackageName !== 'string' || !r.PackageName) return { problem: 'Info.json has no PackageName.' }
  if (!/^[A-Za-z0-9_.-]+$/.test(r.PackageName)) return { problem: `PackageName "${r.PackageName}" has characters the server can't use.` }
  const rules = Array.isArray(r.InstallRule) ? (r.InstallRule as InstallRule[]).filter(x => x && typeof x.Type === 'string') : []
  if (!rules.length) return { problem: 'Info.json has no InstallRule, so the game wouldn\'t install anything.' }
  return { info: { ...(r as unknown as ModInfo), InstallRule: rules } }
}

/** Loader packages mods name in Dependencies (from real Info.json files). */
export const LOADER_PACKAGES = ['UE4SS', 'UE4SSExperimentalPW', 'PalSchema']

/**
 * Who needs the mod. From InstallRule: rules with IsServer are what a server deploys, the
 * others are what the game deploys. Content (Paks, LogicMods, PalSchema) on both sides must
 * match; a server-only Lua mod is invisible to players.
 */
export function modSide(info: ModInfo): ModSideInfo {
  const server = info.InstallRule.filter(r => r.IsServer === true)
  const client = info.InstallRule.filter(r => r.IsServer !== true)
  if (server.length && client.length) return { side: 'both', reason: 'It installs files on the server and in the game; everyone needs the same version.', confidence: 'sure' }
  if (server.length) return { side: 'server', reason: 'It only installs on the server; players don\'t need it.', confidence: 'likely' }
  const content = client.some(r => ['Paks', 'LogicMods', 'PalSchema'].includes(r.Type))
  return content
    ? { side: 'client', reason: 'It only installs in the game. It changes game content, so a server without it may not match; check the mod page.', confidence: 'guess' }
    : { side: 'client', reason: 'It only installs in the game (interface or quality-of-life); the server doesn\'t need it.', confidence: 'likely' }
}

/** Mods named in Dependencies that aren't loaders and aren't in the set. */
export function missingDependencies(info: ModInfo, installed: string[]): string[] {
  const have = new Set(installed.map(s => s.toLowerCase()))
  return (info.Dependencies ?? []).filter(d => !LOADER_PACKAGES.includes(d) && !have.has(d.toLowerCase()))
}

export function needsUe4ss(info: ModInfo): boolean {
  return (info.Dependencies ?? []).some(d => /^UE4SS/i.test(d)) || info.InstallRule.some(r => r.Type === 'Lua' || r.Type === 'UE4SS' || r.Type === 'PalSchema' || r.Type === 'LogicMods')
}

// ── What works where ────────────────────────────────────────────────────────

export interface ServerModSupport {
  workshop: boolean
  reason?: string
}

export function serverModSupport(platform: ServerPlatform): ServerModSupport {
  if (platform === 'win32') return { workshop: true }
  return {
    workshop: false,
    reason: 'Palworld only loads server mods on the Windows dedicated server for now (Pocketpair calls it experimental). Plain .pak mods may still work on Linux, but the app doesn\'t manage them yet.',
  }
}

/** Compare the host's server mods with what a player has, by PackageName and Version. */
export function compareModSets(server: Array<Pick<ModInfo, 'PackageName' | 'Version'> & { side?: ModSideInfo['side'] }>, player: Array<Pick<ModInfo, 'PackageName' | 'Version'>>) {
  const mine = new Map(player.map(m => [m.PackageName.toLowerCase(), m]))
  const missing: string[] = []
  const wrongVersion: Array<{ name: string; server?: string; player?: string }> = []
  for (const m of server) {
    if (m.side === 'server') continue
    const p = mine.get(m.PackageName.toLowerCase())
    if (!p) missing.push(m.PackageName)
    else if ((p.Version ?? '') !== (m.Version ?? '')) wrongVersion.push({ name: m.PackageName, server: m.Version, player: p.Version })
  }
  return { missing, wrongVersion, ok: !missing.length && !wrongVersion.length }
}

/** Plain-language rules shown next to the Mods tab (official-server rule and anti-cheat). */
export const MOD_RULES = [
  'Mods are for private and community servers you run. Pocketpair doesn\'t allow mods on its official servers.',
  'Turn off "Allow players with mods" in the server settings if you want a vanilla server.',
  'Game updates often break UE4SS and Lua mods until their authors update them; keep a snapshot before updating.',
]
