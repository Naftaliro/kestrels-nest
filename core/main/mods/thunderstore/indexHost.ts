// One community's Thunderstore package list, and the questions a Mods tab asks it. The list is
// big (Lethal Company: 52,000 packages, each with every version), so it lives in a worker
// thread (indexWorker.ts) and only answers cross over; this file is what both sides share, and
// it also runs in-process (tests, or when the worker file is missing). Moved from the Valheim
// module and parameterized by community.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, renameSync } from 'fs'
import { join } from 'path'
import { httpRequest } from '../../net/http'
import {
  PackageIndex, ThunderstoreClient, inferSide, resolveDependencies, compareVersions, checkInstalled,
  type InstalledMod, type InstalledIssue,
  type ByteCache, type HttpFetch, type ResolveRequest, type ResolveResult, type SearchQuery, type SideHint, type SlimPackage,
} from '../../../../shared/mods/thunderstore/packages'
import { hiddenFromSearch, loaderAliasMap, type ThunderstoreCommunity } from '../../../../shared/mods/thunderstore/community'
import { errorText } from '../../../../shared/errorText'

export const THUNDERSTORE_HOSTS = /(^|\.)thunderstore\.io$/i

// Thunderstore's API terms ask clients to say who they are and to go easy on it: the
// User-Agent names the app (shared/brand.ts userAgentFor), the index is downloaded per chunk
// only when a chunk changed (content addressed), the chunk list is re-checked at most hourly
// with If-Modified-Since, and nothing is uploaded unless the user clicks a button that says so.
export const thunderstoreFetch: HttpFetch = async (url, init) => {
  const r = await httpRequest(url, { headers: init?.headers, maxBytes: init?.maxBytes, allowHosts: THUNDERSTORE_HOSTS, timeoutMs: 120_000 })
  return { status: r.status, headers: r.headers, body: r.body, url: r.url }
}

// A community's index cache: the slim chunks (gzip JSON) and the chunk list. A slim chunk is
// ~1-2 MB (Lethal Company: 8 MB for all 26), so the cap is only a guard against a runaway
// folder: past it, the oldest files go and download again when needed
export const INDEX_CACHE_MAX_BYTES = 128 * 1024 * 1024

export function fileCache(dir: string, maxBytes = INDEX_CACHE_MAX_BYTES): ByteCache {
  const safe = (k: string) => k.replace(/[^A-Za-z0-9._-]/g, '_')
  return {
    get: async (k) => { try { return new Uint8Array(readFileSync(join(dir, safe(k)))) } catch { return undefined } },
    set: async (k, data) => {
      if (data.length > maxBytes) return
      mkdirSync(dir, { recursive: true })
      const tmp = join(dir, `${safe(k)}.tmp`)
      writeFileSync(tmp, data)
      renameSync(tmp, join(dir, safe(k)))
    },
    prune: async (keep) => {
      if (!existsSync(dir)) return
      const kept = new Set([...keep].map(safe))
      for (const f of readdirSync(dir)) if ((f.startsWith('ts-chunk-') && !kept.has(f)) || f.endsWith('.tmp')) rmSync(join(dir, f), { force: true })
      trimFolder(dir, maxBytes, f => f.startsWith('ts-chunk-'))
    },
  }
}

// Removes the least recently used files (by modified time) until the folder fits. Returns what went
export function trimFolder(dir: string, maxBytes: number, which: (name: string) => boolean = () => true): string[] {
  if (!existsSync(dir)) return []
  const files = readdirSync(dir).filter(which).map(name => {
    try { const s = statSync(join(dir, name)); return s.isFile() ? { name, size: s.size, at: s.mtimeMs } : null } catch { return null }
  }).filter((x): x is { name: string; size: number; at: number } => !!x)
  let total = files.reduce((a, f) => a + f.size, 0)
  const gone: string[] = []
  for (const f of files.sort((a, b) => a.at - b.at)) {
    if (total <= maxBytes) break
    rmSync(join(dir, f.name), { force: true })
    total -= f.size
    gone.push(f.name)
  }
  return gone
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

export function summary(c: ThunderstoreCommunity, p: SlimPackage): PackageSummary {
  const v = p.versions[0]
  return {
    fullName: p.fullName, owner: p.owner, name: p.name, description: p.description, latest: v?.version || '',
    downloads: p.versions.reduce((a, x) => a + x.downloads, 0), rating: p.rating, updated: p.updated,
    categories: p.categories, deprecated: p.deprecated, side: inferSide(c, p, v?.dependencies), website: p.website,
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

// What the worker gets at start (all plain data)
export interface IndexHostDeps {
  community: ThunderstoreCommunity
  cacheDir: string
  userAgent: string
  fetch?: HttpFetch
  maxCacheBytes?: number
}

// The index and its answers
export class IndexHost {
  private index: PackageIndex | null = null
  private loading: Promise<PackageIndex> | null = null
  private loadedAt = 0
  private error: string | undefined
  private readonly client: ThunderstoreClient
  private readonly community: ThunderstoreCommunity
  private readonly aliases: Record<string, string>

  constructor(deps: IndexHostDeps) {
    this.community = deps.community
    this.aliases = loaderAliasMap(deps.community)
    this.client = new ThunderstoreClient({ community: deps.community.id, fetch: deps.fetch || thunderstoreFetch, cache: fileCache(deps.cacheDir, deps.maxCacheBytes), userAgent: deps.userAgent })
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
        this.error = errorText(e)
        if (this.index) return this.index
        throw e
      }).finally(() => { this.loading = null })
    }
    return this.loading
  }

  async handle(r: IndexRequest): Promise<unknown> {
    if (r.kind === 'status') return this.status()
    const index = await this.ensure(r.kind === 'load' && !!r.force)
    const c = this.community
    switch (r.kind) {
      case 'load': return this.status()
      case 'search': {
        const res = index.search({ pageSize: 30, ...(c.sideCategories ? { sideCategories: c.sideCategories } : {}), excludeNames: hiddenFromSearch(c), ...r.query })
        return { total: res.total, items: res.items.map(p => summary(c, p)) }
      }
      case 'package': {
        const p = index.get(r.fullName)
        return p ? { ...summary(c, p), versions: p.versions.slice(0, 40).map(v => ({ version: v.version, created: v.created, downloads: v.downloads, dependencies: v.dependencies })) } : null
      }
      case 'resolve': {
        const req: ResolveRequest = Object.keys(this.aliases).length ? { ...r.req, aliases: { ...this.aliases, ...r.req.aliases } } : r.req
        // modpacks keep no dependency lists in the slim index: load the ones asked for
        let res: ResolveResult = resolveDependencies(index, req)
        for (let i = 0; i < 3 && res.issues.some(x => x.kind === 'needsHydrate'); i++) {
          for (const x of res.issues) if (x.kind === 'needsHydrate') await this.client.hydrate(index, x.fullName, x.version)
          res = resolveDependencies(index, req)
        }
        return res
      }
      case 'latest': {
        const out: Record<string, string> = {}
        for (const n of r.fullNames) { const v = index.latest(n); if (v) out[n] = v.version }
        return out
      }
      case 'check': return checkInstalled(index, r.installed, c.loader.fullName, this.aliases) as InstalledIssue[]
      case 'sides': {
        const out: Record<string, SideHint> = {}
        for (const m of r.mods) {
          const p = index.get(m.fullName)
          if (p) out[m.fullName] = inferSide(c, p, (m.version ? index.getVersion(m.fullName, m.version) : p.versions[0])?.dependencies)
        }
        return out
      }
    }
  }
}

export { compareVersions }
