// The main process's handle on a community's Thunderstore index: a worker thread when the built worker
// file is there (the app), the same code in-process otherwise (tests). The worker is started
// on first use and stopped after 10 idle minutes, which frees its memory.

import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { IndexHost, type IndexHostDeps, type IndexRequest, type IndexStatus, type PackageSummary } from './indexHost'
import type { ResolveRequest, ResolveResult, SearchQuery, SideHint, InstalledMod, InstalledIssue } from '../../../../shared/mods/thunderstore/packages'
import type { ThunderstoreCommunity } from '../../../../shared/mods/thunderstore/community'

export interface IndexService {
  status(): Promise<IndexStatus>
  load(force?: boolean): Promise<IndexStatus>
  search(q: SearchQuery): Promise<{ total: number; items: PackageSummary[] }>
  package(fullName: string): Promise<(PackageSummary & { versions: Array<{ version: string; created: string; downloads: number; dependencies: string[] }> }) | null>
  resolve(req: ResolveRequest): Promise<ResolveResult>
  latest(fullNames: string[]): Promise<Record<string, string>>
  sides(mods: Array<{ fullName: string; version?: string }>): Promise<Record<string, SideHint>>
  check(installed: InstalledMod[]): Promise<InstalledIssue[]>
  dispose(): void
}

function api(ask: (r: IndexRequest) => Promise<unknown>, dispose: () => void): IndexService {
  return {
    status: () => ask({ kind: 'status' }) as Promise<IndexStatus>,
    load: (force) => ask({ kind: 'load', force }) as Promise<IndexStatus>,
    search: (query) => ask({ kind: 'search', query }) as never,
    package: (fullName) => ask({ kind: 'package', fullName }) as never,
    resolve: (req) => ask({ kind: 'resolve', req }) as Promise<ResolveResult>,
    latest: (fullNames) => ask({ kind: 'latest', fullNames }) as Promise<Record<string, string>>,
    sides: (mods) => ask({ kind: 'sides', mods }) as Promise<Record<string, SideHint>>,
    check: (installed) => ask({ kind: 'check', installed }) as Promise<InstalledIssue[]>,
    dispose,
  }
}

export function inProcessIndex(host: IndexHost): IndexService {
  return api(r => host.handle(r), () => undefined)
}

export function workerIndex(workerFile: string, data: Omit<IndexHostDeps, 'fetch'> | { cacheDir: string; userAgent: string }, idleMs = 600_000): IndexService {
  let worker: Worker | null = null
  let seq = 0
  let idle: ReturnType<typeof setTimeout> | null = null
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const stop = () => { if (worker) { void worker.terminate(); worker = null } }
  const start = () => {
    // the code is read here and handed over as text: inside the packaged app the file is in
    // app.asar, which a worker can't load from by path
    const w = new Worker(readFileSync(workerFile, 'utf-8'), { eval: true, workerData: data, resourceLimits: { maxOldGenerationSizeMb: 1024 } })
    w.on('message', (m: { id: number; ok: boolean; value?: unknown; error?: string }) => {
      const p = pending.get(m.id)
      if (!p) return
      pending.delete(m.id)
      if (m.ok) p.resolve(m.value); else p.reject(new Error(m.error))
    })
    const fail = (e: Error) => {
      for (const p of pending.values()) p.reject(e)
      pending.clear()
      if (worker === w) worker = null
    }
    w.on('error', fail)
    w.on('exit', code => fail(new Error(`The mod list stopped (${code}).`)))
    w.unref()
    return w
  }
  const ask = (req: IndexRequest) => new Promise<unknown>((resolve, reject) => {
    if (!worker) worker = start()
    if (idle) clearTimeout(idle)
    idle = setTimeout(() => { if (!pending.size) stop() }, idleMs)
    idle.unref?.()
    const id = ++seq
    pending.set(id, { resolve, reject })
    worker.postMessage({ id, req })
  })
  return api(ask, stop)
}

// the app's: the worker built next to main.js (one per community, each its own memory), or
// in-process. The cache folder should be the community's own
export function makeIndexService(community: ThunderstoreCommunity, cacheDir: string, userAgent: string, dir = __dirname): IndexService {
  const file = join(dir, 'modIndex.js')
  return existsSync(file) ? workerIndex(file, { community, cacheDir, userAgent }) : inProcessIndex(new IndexHost({ community, cacheDir, userAgent }))
}
