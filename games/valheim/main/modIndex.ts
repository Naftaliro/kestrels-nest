// The Thunderstore package list for Valheim, and the questions the Mods tab asks it. The list
// is big (thousands of packages, each with every version), so it lives in a worker thread
// (indexWorker.ts) and only answers cross over; this file is what both sides share, and it
// also runs in-process (tests, or when the worker file is missing).

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from 'fs'
import { join } from 'path'
import { httpRequest } from '../../../core/main/net/http'
import {
  PackageIndex, ThunderstoreClient, inferSide, resolveDependencies, compareVersions, checkInstalled,
  type InstalledMod, type InstalledIssue,
  type ByteCache, type HttpFetch, type ResolveRequest, type ResolveResult, type SearchQuery, type SideHint, type SlimPackage,
} from '../shared/thunderstore'

export const THUNDERSTORE_HOSTS = /(^|\.)thunderstore\.io$/i

export const thunderstoreFetch: HttpFetch = async (url, init) => {
  const r = await httpRequest(url, { headers: init?.headers, maxBytes: init?.maxBytes, allowHosts: THUNDERSTORE_HOSTS, timeoutMs: 120_000 })
  return { status: r.status, headers: r.headers, body: r.body, url: r.url }
}

export function fileCache(dir: string): ByteCache {
  const safe = (k: string) => k.replace(/[^A-Za-z0-9._-]/g, '_')
  return {
    get: async (k) => { try { return new Uint8Array(readFileSync(join(dir, safe(k)))) } catch { return undefined } },
    set: async (k, data) => {
      mkdirSync(dir, { recursive: true })
      const tmp = join(dir, `${safe(k)}.tmp`)
      writeFileSync(tmp, data)
      renameSync(tmp, join(dir, safe(k)))
    },
    prune: async (keep) => {
      if (!existsSync(dir)) return
      const kept = new Set([...keep].map(safe))
      for (const f of readdirSync(dir)) if (f.startsWith('ts-chunk-') && !kept.has(f)) rmSync(join(dir, f), { force: true })
    },
  }
}

// One package as a search result: no version list (just the newest), so answers stay small
export interface PackageSummary {
  fullName: string
  owner: string
  name: string
  description: string
  latest: string
  downloads: number
  rating: number
  updated: string
  categories: string[]
  deprecated: boolean
  side: SideHint
  website: string
}

export function summary(p: SlimPackage): PackageSummary {
  const v = p.versions[0]
  return {
    fullName: p.fullName, owner: p.owner, name: p.name, description: p.description, latest: v?.version || '',
    downloads: p.versions.reduce((a, x) => a + x.downloads, 0), rating: p.rating, updated: p.updated,
    categories: p.categories, deprecated: p.deprecated, side: inferSide(p, v?.dependencies), website: p.website,
  }
}

export type IndexRequest =
  | { kind: 'load'; force?: boolean }
  | { kind: 'search'; query: SearchQuery }
  | { kind: 'package'; fullName: string }
  | { kind: 'resolve'; req: ResolveRequest }
  | { kind: 'latest'; fullNames: string[] }
  | { kind: 'sides'; mods: Array<{ fullName: string; version?: string }> }
  | { kind: 'status' }
  | { kind: 'check'; installed: InstalledMod[] }

export interface IndexStatus { loaded: boolean; packages: number; loadedAt?: number; loading: boolean; error?: string }

// The index and its answers. `deps` are what the worker gets at start (cache folder, User-Agent)
export class IndexHost {
  private index: PackageIndex | null = null
  private loading: Promise<PackageIndex> | null = null
  private loadedAt = 0
  private error: string | undefined
  private readonly client: ThunderstoreClient

  constructor(deps: { cacheDir: string; userAgent: string; fetch?: HttpFetch }) {
    this.client = new ThunderstoreClient({ fetch: deps.fetch || thunderstoreFetch, cache: fileCache(deps.cacheDir), userAgent: deps.userAgent })
  }

  status(): IndexStatus {
    return { loaded: !!this.index, packages: this.index?.size || 0, ...(this.loadedAt ? { loadedAt: this.loadedAt } : {}), loading: !!this.loading, ...(this.error ? { error: this.error } : {}) }
  }

  // loaded once, refreshed when asked or after an hour (only changed chunks download)
  async ensure(force = false): Promise<PackageIndex> {
    if (this.index && !force && Date.now() - this.loadedAt < 3_600_000) return this.index
    if (!this.loading) {
      this.loading = this.client.loadIndex().then(i => {
        this.index = i; this.loadedAt = Date.now(); this.error = undefined; return i
      }, e => {
        this.error = e instanceof Error ? e.message : String(e)
        if (this.index) return this.index
        throw e
      }).finally(() => { this.loading = null })
    }
    return this.loading
  }

  async handle(r: IndexRequest): Promise<unknown> {
    if (r.kind === 'status') return this.status()
    const index = await this.ensure(r.kind === 'load' && !!r.force)
    switch (r.kind) {
      case 'load': return this.status()
      case 'search': {
        const res = index.search({ pageSize: 30, ...r.query })
        return { total: res.total, items: res.items.map(summary) }
      }
      case 'package': {
        const p = index.get(r.fullName)
        return p ? { ...summary(p), versions: p.versions.slice(0, 40).map(v => ({ version: v.version, created: v.created, downloads: v.downloads, dependencies: v.dependencies })) } : null
      }
      case 'resolve': {
        // modpacks keep no dependency lists in the slim index: load the ones asked for
        let res: ResolveResult = resolveDependencies(index, r.req)
        for (let i = 0; i < 3 && res.issues.some(x => x.kind === 'needsHydrate'); i++) {
          for (const x of res.issues) if (x.kind === 'needsHydrate') await this.client.hydrate(index, x.fullName, x.version)
          res = resolveDependencies(index, r.req)
        }
        return res
      }
      case 'latest': {
        const out: Record<string, string> = {}
        for (const n of r.fullNames) { const v = index.latest(n); if (v) out[n] = v.version }
        return out
      }
      case 'check': return checkInstalled(index, r.installed) as InstalledIssue[]
      case 'sides': {
        const out: Record<string, SideHint> = {}
        for (const m of r.mods) {
          const p = index.get(m.fullName)
          if (p) out[m.fullName] = inferSide(p, (m.version ? index.getVersion(m.fullName, m.version) : p.versions[0])?.dependencies)
        }
        return out
      }
    }
  }
}

export { compareVersions }
