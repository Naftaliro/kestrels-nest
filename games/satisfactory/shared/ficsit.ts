// ficsit.app (the Satisfactory Mod Repository, smr-api): its GraphQL API for search and
// versions, and where a version's file comes from. Read-only, no account needed. Checked
// 2026-12-04 against https://api.ficsit.app/v2/query:
//   - getMods(filter: {search, limit, offset, order_by, order, hidden}); search must not be empty
//   - getModByReference(modReference) { versions(filter) { version game_version required_on_remote
//     targets { targetName link hash size } dependencies { mod_reference condition optional } } }
//     (asking for sml_version fails on SML's own entry: "could not find SML version")
//   - SML itself is a mod ("SML") that every mod depends on; the game is the ">=520140" range on
//     game_version (the server's Changelist)
//   - targets: Windows (the game), WindowsServer, LinuxServer; a file's sha256 is `hash`
//   - downloads: https://api.ficsit.app<link> -> 302 to https://storage.ficsit.app/... (a zip, ".smod")
// The main side sends the requests (with the app's User-Agent) and passes the JSON here. Pure.

import type { ModTargetName } from './constants'

export const FICSIT_API = 'https://api.ficsit.app/v2/query'
export const FICSIT_SITE = 'https://ficsit.app'
export const FICSIT_HOSTS = /^(api|storage)\.ficsit\.app$/

export interface ModTargetFile { name: ModTargetName; link: string; hash?: string; size?: number }
export interface ModDependency { modReference: string; condition: string; optional: boolean }

export interface ModVersion {
  id: string
  version: string
  /** a range on the game's build number (Changelist), e.g. ">=520140" */
  gameVersion: string
  /** clients and the server must both have it (almost every mod) */
  requiredOnRemote: boolean
  stability: string
  createdAt?: string
  targets: ModTargetFile[]
  dependencies: ModDependency[]
}

export interface ModSummary {
  id: string
  reference: string
  name: string
  summary: string
  downloads: number
  updatedAt?: string
  latest?: { version: string; targets: ModTargetName[]; requiredOnRemote: boolean; size?: number }
}

const TARGETS: ModTargetName[] = ['Windows', 'WindowsServer', 'LinuxServer']
export const MOD_REFERENCE = /^[A-Za-z0-9_]{1,64}$/

export const SEARCH_QUERY = `query($filter: ModFilter) {
  getMods(filter: $filter) { count mods { id mod_reference name short_description downloads last_version_date
    latestVersions { release { version size required_on_remote targets { targetName } } } } }
}`

export const VERSIONS_QUERY = `query($ref: ModReference!) {
  getModByReference(modReference: $ref) { id mod_reference name short_description downloads
    versions(filter: { limit: 100, order_by: created_at, order: desc }) {
      id version game_version required_on_remote stability created_at
      targets { targetName link hash size }
      dependencies { mod_reference condition optional } } }
}`

export function searchVariables(query: string, page: number, pageSize = 20) {
  const q = query.trim().slice(0, 100)
  return {
    filter: {
      limit: pageSize, offset: Math.max(0, page) * pageSize, hidden: false,
      ...(q ? { search: q, order_by: 'search' } : { order_by: 'popularity', order: 'desc' }),
    },
  }
}

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '')

function graphqlData(json: unknown): Record<string, unknown> {
  const j = (json && typeof json === 'object' ? json : {}) as { data?: Record<string, unknown>; errors?: Array<{ message?: string }> }
  if (!j.data && j.errors?.length) throw new Error(`ficsit.app didn't answer: ${str(j.errors[0]?.message, 200)}`)
  return j.data || {}
}

export function parseSearch(json: unknown): { count: number; mods: ModSummary[] } {
  const d = graphqlData(json).getMods as { count?: number; mods?: unknown[] } | null
  const mods: ModSummary[] = []
  for (const raw of d?.mods || []) {
    const m = raw as Record<string, any>
    if (!MOD_REFERENCE.test(m?.mod_reference)) continue
    const rel = m.latestVersions?.release
    mods.push({
      id: str(m.id, 40), reference: m.mod_reference, name: str(m.name, 120) || m.mod_reference, summary: str(m.short_description, 300),
      downloads: Number(m.downloads) || 0, ...(m.last_version_date ? { updatedAt: str(m.last_version_date, 40) } : {}),
      ...(rel ? { latest: { version: str(rel.version, 40), targets: (rel.targets || []).map((t: any) => t?.targetName).filter((t: any) => TARGETS.includes(t)), requiredOnRemote: rel.required_on_remote !== false, ...(Number.isFinite(rel.size) ? { size: rel.size } : {}) } } : {}),
    })
  }
  return { count: Number(d?.count) || mods.length, mods }
}

export function parseVersions(json: unknown): { reference: string; name: string; summary: string; versions: ModVersion[] } | null {
  const m = graphqlData(json).getModByReference as Record<string, any> | null
  if (!m || !MOD_REFERENCE.test(m.mod_reference)) return null
  const versions: ModVersion[] = []
  for (const v of m.versions || []) {
    if (!v || typeof v.version !== 'string') continue
    versions.push({
      id: str(v.id, 40), version: v.version.slice(0, 40), gameVersion: str(v.game_version, 80), requiredOnRemote: v.required_on_remote !== false,
      stability: str(v.stability, 20), ...(v.created_at ? { createdAt: str(v.created_at, 40) } : {}),
      targets: (v.targets || []).filter((t: any) => TARGETS.includes(t?.targetName) && typeof t.link === 'string' && /^\/v1\/version\/[A-Za-z0-9]+\/[A-Za-z]+\/download$/.test(t.link))
        .map((t: any) => ({ name: t.targetName, link: t.link, ...(typeof t.hash === 'string' && /^[0-9a-f]{64}$/.test(t.hash) ? { hash: t.hash } : {}), ...(Number.isFinite(t.size) ? { size: t.size } : {}) })),
      dependencies: (v.dependencies || []).filter((d: any) => MOD_REFERENCE.test(d?.mod_reference)).map((d: any) => ({ modReference: d.mod_reference, condition: str(d.condition, 80) || '*', optional: d.optional === true })),
    })
  }
  return { reference: m.mod_reference, name: str(m.name, 120) || m.mod_reference, summary: str(m.short_description, 300), versions }
}

/** Where a version's file for one target downloads from. */
export function downloadUrl(f: ModTargetFile): string {
  return `https://api.ficsit.app${f.link}`
}

export const modPage = (reference: string) => `${FICSIT_SITE}/mod/${encodeURIComponent(reference)}`

/** The server build (Changelist) from its .version file, null when unreadable. */
export function readGameBuild(versionJson: string | undefined): { changelist: number; gameVersion?: string } | null {
  try {
    const j = JSON.parse(versionJson || '') as { Changelist?: unknown; GameVersion?: unknown }
    if (!Number.isInteger(j.Changelist)) return null
    return { changelist: j.Changelist as number, ...(typeof j.GameVersion === 'string' ? { gameVersion: j.GameVersion } : {}) }
  } catch { return null }
}
