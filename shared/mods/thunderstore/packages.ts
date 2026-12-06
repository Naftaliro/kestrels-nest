// Thunderstore client for any community (moved from the Valheim module, parameterized by the
// community): package index with caching hooks, dependency strings, dependency resolution
// with version pins, conflict detection and client/server side hints.
// Node built-ins only (zlib): main process and the index worker, never the window.
//
// Endpoints (from https://thunderstore.io/api/docs/?format=openapi and
// r2modman's source, checked 2026-12-03):
//   GET /c/<community>/api/v1/package-listing-index/  -> 302 to a gzip blob: JSON array of chunk URLs.
//        Supports If-Modified-Since (304). Each chunk URL is content addressed (sha256 in the path)
//        and holds a gzip JSON array in the /api/v1/package/ format. 2026-12-03: Valheim 14 chunks,
//        15 MB gz, 192 MB raw JSON, 15,170 packages; Lethal Company 26 chunks, 35 MB gz, 351 MB
//        raw, 52,198 packages (slim: 44 MB, 8 MB gz); R.E.P.O. 3 chunks, 4 MB gz, 7,076 packages.
//   GET /api/experimental/package/{ns}/{name}/            -> one package (latest + community_listings)
//   GET /api/experimental/package/{ns}/{name}/{version}/  -> one version
//   GET /package/download/{ns}/{name}/{version}/          -> 302 to the CDN zip
// Avoid /c/<community>/api/v1/package/ (everything in one response).

import { gunzipSync, gzipSync } from 'node:zlib';
import type { ThunderstoreCommunity } from './community';

export type Side = 'client' | 'server' | 'both' | 'unknown';

export const THUNDERSTORE_BASE = 'https://thunderstore.io';

// ---------------------------------------------------------------- raw API types

export interface TsApiVersion {
  name: string;
  full_name: string;
  description: string;
  icon: string;
  version_number: string;
  dependencies: string[];
  download_url: string;
  downloads: number;
  date_created: string;
  website_url: string;
  is_active: boolean;
  uuid4: string;
  file_size: number;
}

export interface TsApiPackage {
  name: string;
  full_name: string;
  owner: string;
  package_url: string;
  donation_link: string | null;
  date_created: string;
  date_updated: string;
  uuid4: string;
  rating_score: number;
  is_pinned: boolean;
  is_deprecated: boolean;
  has_nsfw_content: boolean;
  categories: string[];
  versions: TsApiVersion[];
}

// ---------------------------------------------------------------- slim index (what we keep and cache)

export interface SlimVersion {
  version: string;
  dependencies: string[];
  fileSize: number;
  downloads: number;
  created: string;
  /** Set once a modpack version's dependencies were loaded on demand. */
  hydrated?: boolean;
}

export interface SlimPackage {
  fullName: string;
  owner: string;
  name: string;
  categories: string[];
  deprecated: boolean;
  nsfw: boolean;
  pinned: boolean;
  rating: number;
  updated: string;
  description: string;
  website: string;
  /** Newest first, inactive versions dropped. */
  versions: SlimVersion[];
  /**
   * Modpacks: dependency lists were dropped to keep the index small (they are
   * ~88% of the raw index). Load them with ThunderstoreClient.hydrate() first.
   */
  depsOmitted?: boolean;
}

/** How many modpack versions to keep in the slim index. */
export const MODPACK_VERSIONS_KEPT = 3;

export function isModpack(categories: string[]): boolean {
  return categories.some((c) => c.toLowerCase() === 'modpacks');
}

export function slimPackage(p: TsApiPackage): SlimPackage {
  const modpack = isModpack(p.categories);
  let versions = p.versions
    .filter((v) => v.is_active !== false)
    .map((v) => ({ version: v.version_number, dependencies: modpack ? [] : v.dependencies, fileSize: v.file_size, downloads: v.downloads, created: v.date_created }))
    .sort((a, b) => compareVersions(b.version, a.version));
  if (modpack) versions = versions.slice(0, MODPACK_VERSIONS_KEPT);
  const latest = p.versions.find((v) => v.version_number === versions[0]?.version) ?? p.versions[0];
  return {
    ...(modpack ? { depsOmitted: true } : {}),
    fullName: p.full_name,
    owner: p.owner,
    name: p.name,
    categories: p.categories,
    deprecated: p.is_deprecated,
    nsfw: p.has_nsfw_content,
    pinned: p.is_pinned,
    rating: p.rating_score,
    updated: p.date_updated,
    description: latest?.description ?? '',
    website: latest?.website_url ?? '',
    versions,
  };
}

// ---------------------------------------------------------------- dependency strings & versions

export interface PackageRef {
  owner: string;
  name: string;
  /** "Owner-Name" */
  fullName: string;
  version?: string;
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const NAME_RE = /^[A-Za-z0-9_]+$/;
// Team names are usually [A-Za-z0-9_] but a few old ones contain "-" (e.g. "sinai-dev").
const OWNER_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

/** Parses "Owner-Name-1.2.3" (dependency string) or "Owner-Name". Parsing runs from the right because owners may contain "-". */
export function parseDependencyString(s: string): PackageRef | null {
  const parts = s.trim().split('-');
  if (parts.length < 2) return null;
  let version: string | undefined;
  if (VERSION_RE.test(parts[parts.length - 1])) {
    if (parts.length < 3) return null;
    version = parts.pop();
  }
  const name = parts.pop()!;
  const owner = parts.join('-');
  if (!NAME_RE.test(name) || !OWNER_RE.test(owner)) return null;
  return { owner, name, fullName: `${owner}-${name}`, version };
}

export function formatDependencyString(ref: { fullName: string; version: string }): string {
  return `${ref.fullName}-${ref.version}`;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function downloadUrl(ref: { owner: string; name: string; version: string }, base = THUNDERSTORE_BASE): string {
  return `${base}/package/download/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.name)}/${encodeURIComponent(ref.version)}/`;
}

export function packagePageUrl(ref: { owner: string; name: string }, community: string): string {
  return `${THUNDERSTORE_BASE}/c/${community}/p/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.name)}/`;
}

// ---------------------------------------------------------------- package index

export class PackageIndex {
  private readonly byName = new Map<string, SlimPackage>();
  private readonly byLower = new Map<string, SlimPackage>();

  constructor(packages: Iterable<SlimPackage>) {
    for (const p of packages) {
      this.byName.set(p.fullName, p);
      this.byLower.set(p.fullName.toLowerCase(), p);
    }
  }

  get size(): number {
    return this.byName.size;
  }

  all(): IterableIterator<SlimPackage> {
    return this.byName.values();
  }

  get(fullName: string): SlimPackage | undefined {
    return this.byName.get(fullName) ?? this.byLower.get(fullName.toLowerCase());
  }

  getVersion(fullName: string, version: string): SlimVersion | undefined {
    return this.get(fullName)?.versions.find((v) => v.version === version);
  }

  latest(fullName: string): SlimVersion | undefined {
    return this.get(fullName)?.versions[0];
  }

  search(q: SearchQuery = {}): { total: number; items: SlimPackage[] } {
    const text = (q.text ?? '').trim().toLowerCase();
    const terms = text ? text.split(/\s+/) : [];
    const cats = q.categories?.map((c) => c.toLowerCase());
    const excl = (q.excludeCategories ?? ['Modpacks']).map((c) => c.toLowerCase());
    const exclNames = new Set((q.excludeNames ?? []).map((n) => n.toLowerCase()));
    let list = [...this.byName.values()].filter((p) => {
      if (exclNames.has(p.fullName.toLowerCase())) return false;
      if (!q.includeDeprecated && p.deprecated) return false;
      if (!q.includeNsfw && p.nsfw) return false;
      const pc = p.categories.map((c) => c.toLowerCase());
      if (cats && !cats.every((c) => pc.includes(c))) return false;
      if (pc.some((c) => excl.includes(c))) return false;
      if (q.side && q.side !== 'unknown' && sideFromCategories(p.categories, q.sideCategories) !== q.side) return false;
      if (terms.length) {
        const hay = `${p.name} ${p.owner} ${p.description}`.toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
    const dl = (p: SlimPackage) => p.versions.reduce((a, v) => a + v.downloads, 0);
    const sort = q.sort ?? 'downloads';
    list.sort((a, b) => {
      if (a.pinned !== b.pinned && sort !== 'name') return a.pinned ? -1 : 1;
      if (sort === 'downloads') return dl(b) - dl(a);
      if (sort === 'rating') return b.rating - a.rating;
      if (sort === 'updated') return b.updated.localeCompare(a.updated);
      return a.name.localeCompare(b.name);
    });
    const total = list.length;
    const page = Math.max(0, q.page ?? 0);
    const size = Math.min(200, Math.max(1, q.pageSize ?? 50));
    list = list.slice(page * size, page * size + size);
    return { total, items: list };
  }
}

export interface SearchQuery {
  text?: string;
  categories?: string[];
  /** Default excludes "Modpacks". */
  excludeCategories?: string[];
  /** Packages (Owner-Name, any case) left out of the results. */
  excludeNames?: string[];
  side?: Side;
  /** The community's client/server category names (default client-side / server-side). */
  sideCategories?: { client: string; server: string };
  includeDeprecated?: boolean;
  includeNsfw?: boolean;
  sort?: 'downloads' | 'rating' | 'updated' | 'name';
  page?: number;
  pageSize?: number;
}

// ---------------------------------------------------------------- HTTP client with injected fetch + cache

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
  /** Final URL after redirects. */
  url: string;
}

/** Core provides this (https only, redirects followed, size limits). Header names lowercase in responses. */
export type HttpFetch = (url: string, init?: { headers?: Record<string, string>; maxBytes?: number }) => Promise<HttpResponse>;

/** Byte cache, e.g. files under the app data folder. Keys are safe file names. */
export interface ByteCache {
  get(key: string): Promise<Uint8Array | undefined>;
  set(key: string, data: Uint8Array): Promise<void>;
  /** Optional cleanup of keys not in the keep set. */
  prune?(keep: Set<string>): Promise<void>;
}

export interface ThunderstoreClientOptions {
  fetch: HttpFetch;
  cache?: ByteCache;
  /** The community id ("valheim", "lethal-company"). */
  community: string;
  base?: string;
  userAgent: string;
  gunzip?: (b: Uint8Array) => Uint8Array;
  gzip?: (b: Uint8Array) => Uint8Array;
  /** Hosts allowed for redirects/chunks. */
  allowedHosts?: RegExp;
}

export interface IndexMeta {
  lastModified?: string;
  chunkUrls: string[];
  fetchedAt: number;
}

export interface LoadProgress {
  phase: 'index' | 'chunk' | 'done';
  done: number;
  total: number;
  fromCache: number;
}

/** The cached chunk list's key, one per community ("valheim-index-meta.json"). */
export const metaKey = (community: string): string => `${community.replace(/[^a-z0-9-]/gi, '_')}-index-meta.json`;
const ALLOWED = /^https:\/\/([a-z0-9-]+\.)*thunderstore\.io\//i;
const MAX_INDEX_BYTES = 1 * 1024 * 1024;
const MAX_CHUNK_BYTES = 64 * 1024 * 1024;

export class ThunderstoreClient {
  private readonly o: Required<Omit<ThunderstoreClientOptions, 'cache'>> & { cache?: ByteCache };

  constructor(opts: ThunderstoreClientOptions) {
    this.o = {
      base: THUNDERSTORE_BASE,
      gunzip: (b) => gunzipSync(b),
      gzip: (b) => gzipSync(b),
      allowedHosts: ALLOWED,
      ...opts,
    };
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { 'User-Agent': this.o.userAgent, Accept: 'application/json', ...extra };
  }

  private checkUrl(url: string): void {
    if (!this.o.allowedHosts.test(url)) throw new Error(`Refusing non-Thunderstore URL: ${url}`);
  }

  get indexUrl(): string {
    return `${this.o.base}/c/${this.o.community}/api/v1/package-listing-index/`;
  }

  /** Chunk cache key: the sha256 in the content-addressed blob URL, else a sanitized URL. */
  static chunkKey(url: string): string {
    const m = /sha256\/([0-9a-f]{64})/i.exec(url);
    return `ts-chunk-v2-${m ? m[1].toLowerCase() : url.replace(/[^A-Za-z0-9]+/g, '_').slice(-100)}.json.gz`;
  }

  get community(): string {
    return this.o.community;
  }

  async readMeta(): Promise<IndexMeta | undefined> {
    const b = await this.o.cache?.get(metaKey(this.o.community));
    if (!b) return undefined;
    try { return JSON.parse(new TextDecoder().decode(b)) as IndexMeta; } catch { return undefined; }
  }

  /** Fetches the chunk list; returns the cached list on 304. */
  async fetchIndex(): Promise<{ meta: IndexMeta; notModified: boolean }> {
    const prev = await this.readMeta();
    const h = this.headers(prev?.lastModified ? { 'If-Modified-Since': prev.lastModified } : {});
    const res = await this.o.fetch(this.indexUrl, { headers: h, maxBytes: MAX_INDEX_BYTES });
    if (res.status === 304 && prev) return { meta: { ...prev, fetchedAt: Date.now() }, notModified: true };
    if (res.status !== 200) throw new Error(`Thunderstore index: HTTP ${res.status}`);
    this.checkUrl(res.url);
    const urls = JSON.parse(new TextDecoder().decode(maybeGunzip(res.body, this.o.gunzip))) as unknown;
    if (!Array.isArray(urls) || !urls.length || !urls.every((u) => typeof u === 'string')) throw new Error('Thunderstore index: unexpected format');
    for (const u of urls as string[]) this.checkUrl(u);
    const meta: IndexMeta = { lastModified: res.headers['last-modified'], chunkUrls: urls as string[], fetchedAt: Date.now() };
    await this.o.cache?.set(metaKey(this.o.community), new TextEncoder().encode(JSON.stringify(meta)));
    return { meta, notModified: false };
  }

  /**
   * Loads the community's whole package list. Chunks are content addressed, so a
   * cached slim chunk is reused whenever its URL is unchanged; only changed
   * chunks are downloaded.
   */
  async loadIndex(onProgress?: (p: LoadProgress) => void): Promise<PackageIndex> {
    onProgress?.({ phase: 'index', done: 0, total: 1, fromCache: 0 });
    const { meta } = await this.fetchIndex();
    const all: SlimPackage[] = [];
    let fromCache = 0;
    const keys = new Set<string>([metaKey(this.o.community)]);
    for (let i = 0; i < meta.chunkUrls.length; i++) {
      const url = meta.chunkUrls[i];
      const key = ThunderstoreClient.chunkKey(url);
      keys.add(key);
      let slim: SlimPackage[] | undefined;
      const cached = await this.o.cache?.get(key);
      if (cached) {
        try { slim = JSON.parse(new TextDecoder().decode(maybeGunzip(cached, this.o.gunzip))) as SlimPackage[]; fromCache++; } catch { slim = undefined; }
      }
      if (!slim) {
        const res = await this.o.fetch(url, { headers: this.headers(), maxBytes: MAX_CHUNK_BYTES });
        if (res.status !== 200) throw new Error(`Thunderstore chunk ${i}: HTTP ${res.status}`);
        const raw = JSON.parse(new TextDecoder().decode(maybeGunzip(res.body, this.o.gunzip))) as TsApiPackage[];
        if (!Array.isArray(raw)) throw new Error(`Thunderstore chunk ${i}: unexpected format`);
        slim = raw.map(slimPackage);
        await this.o.cache?.set(key, this.o.gzip(new TextEncoder().encode(JSON.stringify(slim))));
      }
      all.push(...slim);
      onProgress?.({ phase: 'chunk', done: i + 1, total: meta.chunkUrls.length, fromCache });
    }
    await this.o.cache?.prune?.(keys);
    onProgress?.({ phase: 'done', done: meta.chunkUrls.length, total: meta.chunkUrls.length, fromCache });
    return new PackageIndex(all);
  }

  /** Single version lookup without the full index (e.g. resolving a friend's pinned list quickly). */
  async getVersion(owner: string, name: string, version: string): Promise<{ dependencies: string[]; downloadUrl: string } | null> {
    const url = `${this.o.base}/api/experimental/package/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${encodeURIComponent(version)}/`;
    const res = await this.o.fetch(url, { headers: this.headers(), maxBytes: MAX_INDEX_BYTES });
    if (res.status === 404) return null;
    if (res.status !== 200) throw new Error(`Thunderstore package: HTTP ${res.status}`);
    const j = JSON.parse(new TextDecoder().decode(res.body)) as { dependencies: string[]; download_url: string };
    return { dependencies: j.dependencies ?? [], downloadUrl: j.download_url };
  }

  /** Loads the dependency list of a modpack version that the slim index omitted, and stores it in the index. */
  async hydrate(index: PackageIndex, fullName: string, version: string): Promise<boolean> {
    const pkg = index.get(fullName);
    const ver = pkg?.versions.find((v) => v.version === version);
    if (!pkg || !ver) return false;
    if (!pkg.depsOmitted || ver.hydrated) return true;
    const r = await this.getVersion(pkg.owner, pkg.name, version);
    if (!r) return false;
    ver.dependencies = r.dependencies;
    ver.hydrated = true;
    return true;
  }
}

function maybeGunzip(b: Uint8Array, gunzip: (b: Uint8Array) => Uint8Array): Uint8Array {
  return b.length > 2 && b[0] === 0x1f && b[1] === 0x8b ? gunzip(b) : b;
}

// ---------------------------------------------------------------- side inference

export const DEFAULT_SIDE_CATEGORIES = { client: 'client-side', server: 'server-side' };

export function sideFromCategories(categories: string[], names: { client: string; server: string } = DEFAULT_SIDE_CATEGORIES): Side {
  const c = new Set(categories.map((x) => x.toLowerCase()));
  const server = c.has(names.server.toLowerCase());
  const client = c.has(names.client.toLowerCase());
  if (server && client) return 'both';
  if (server) return 'server';
  if (client) return 'client';
  return 'unknown';
}

export interface SideHint {
  side: Side;
  reason: string;
  confidence: 'high' | 'medium' | 'low';
}

/**
 * Which side needs a mod. Thunderstore's "Server-side"/"Client-side" categories
 * are author-chosen and many authors tick both, so "both" is the safe answer
 * for anything that syncs config or registers items (they must match on both
 * sides or players get kicked by version checks).
 */
export function inferSide(
  c: Pick<ThunderstoreCommunity, 'loader' | 'syncLibs' | 'sideCategories'>,
  pkg: Pick<SlimPackage, 'fullName' | 'categories'>,
  deps: string[] = [],
): SideHint {
  if (pkg.fullName === c.loader.fullName) return { side: 'both', reason: 'Mod loader: needed wherever mods run.', confidence: 'high' };
  const cats = pkg.categories.map((x) => x.toLowerCase());
  const fromCats = sideFromCategories(pkg.categories, c.sideCategories);
  const depNames = deps.map((d) => parseDependencyString(d)?.fullName).filter(Boolean) as string[];
  const sync = new Set(c.syncLibs ?? []);
  const syncs = depNames.some((d) => sync.has(d));
  if (cats.includes('libraries')) {
    return { side: 'unknown', reason: 'Library: needed on whichever side the mods that use it run.', confidence: 'medium' };
  }
  if (fromCats === 'both') return { side: 'both', reason: 'Tagged Client-side and Server-side.', confidence: 'high' };
  if (fromCats === 'server' && syncs) return { side: 'both', reason: 'Server-side, but uses a sync library: clients usually need it too.', confidence: 'medium' };
  if (fromCats === 'client' && syncs) return { side: 'both', reason: 'Client-side, but uses a sync library (often enforces a server version check).', confidence: 'medium' };
  if (fromCats !== 'unknown') return { side: fromCats, reason: `Tagged ${fromCats === 'server' ? 'Server' : 'Client'}-side only.`, confidence: 'medium' };
  if (syncs) return { side: 'both', reason: 'Uses a config-sync library, so it likely runs on both sides.', confidence: 'low' };
  return { side: 'unknown', reason: 'No side category; check the mod page.', confidence: 'low' };
}

// ---------------------------------------------------------------- dependency resolution

export interface ResolveRequest {
  /** Dependency strings ("Owner-Name-1.2.3") or bare names ("Owner-Name" = latest). */
  roots: string[];
  /**
   * 'exact': use the versions given in roots (share code / profile import) and,
   *   for dependencies, the highest version any package asks for.
   * 'latest': ignore versions, install the newest of everything (fresh install / update).
   */
  mode: 'exact' | 'latest';
  /** Packages to leave out (e.g. BepInExPack on a server that already has it). */
  exclude?: string[];
  /**
   * Other names of a package (lowercase alias -> real "Owner-Name"), like an old loader pack a
   * mod still names. A dependency on an alias becomes one on the real package, newest version.
   */
  aliases?: Record<string, string>;
}

export interface ResolvedPackage {
  fullName: string;
  owner: string;
  name: string;
  version: string;
  dependencies: string[];
  /** True when requested directly (not just pulled in). */
  root: boolean;
  /** Who asked for it, for "why is this here". */
  requiredBy: string[];
  fileSize: number;
  deprecated: boolean;
}

export type ResolveIssue =
  | { kind: 'missingPackage'; fullName: string; requiredBy: string[] }
  | { kind: 'missingVersion'; fullName: string; version: string; requiredBy: string[]; fallback?: string }
  | { kind: 'versionConflict'; fullName: string; pinned: string; wanted: string; requiredBy: string[] }
  | { kind: 'deprecated'; fullName: string }
  | { kind: 'invalid'; input: string }
  | { kind: 'cycle'; path: string[] }
  /** A modpack whose dependency list is not loaded yet: call client.hydrate() and resolve again. */
  | { kind: 'needsHydrate'; fullName: string; version: string };

export interface ResolveResult {
  /** Dependencies before dependents (install order). */
  packages: ResolvedPackage[];
  issues: ResolveIssue[];
  totalBytes: number;
}

export function resolveDependencies(index: PackageIndex, req: ResolveRequest): ResolveResult {
  const issues: ResolveIssue[] = [];
  const alias = (s: string): string => {
    const ref = parseDependencyString(s);
    return (ref && req.aliases?.[ref.fullName.toLowerCase()]) || s;
  };
  const exclude = new Set((req.exclude ?? []).map((x) => x.toLowerCase()));
  const pins = new Map<string, string>(); // root pins (exact mode)
  const wanted = new Map<string, { version: string; by: Set<string> }>();
  const rootNames: string[] = [];

  for (const r of req.roots) {
    const ref = parseDependencyString(alias(r));
    if (!ref) { issues.push({ kind: 'invalid', input: r }); continue; }
    const pkg = index.get(ref.fullName);
    const name = pkg?.fullName ?? ref.fullName;
    if (exclude.has(name.toLowerCase())) continue;
    rootNames.push(name);
    if (req.mode === 'exact' && ref.version) pins.set(name, ref.version);
  }

  // Pass 1: walk the graph, collecting the highest requested version of every dependency.
  const pickVersion = (name: string): string | undefined => {
    const pkg = index.get(name);
    if (!pkg || !pkg.versions.length) return undefined;
    if (req.mode === 'latest') return pkg.versions[0].version;
    const pin = pins.get(name);
    if (pin) return pin;
    return wanted.get(name)?.version ?? pkg.versions[0].version;
  };

  const queue = [...rootNames];
  const seen = new Set<string>();
  const missing = new Map<string, Set<string>>();
  const addWant = (name: string, version: string, by: string) => {
    const w = wanted.get(name);
    if (!w) wanted.set(name, { version, by: new Set([by]) });
    else {
      w.by.add(by);
      if (compareVersions(version, w.version) > 0) w.version = version;
    }
  };
  let guard = 0;
  while (queue.length && guard++ < 100000) {
    const name = queue.shift()!;
    const version = pickVersion(name);
    const key = `${name}@${version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pkg = index.get(name);
    if (!pkg) continue;
    const ver = pkg.versions.find((v) => v.version === version) ?? (req.mode === 'exact' ? undefined : pkg.versions[0]);
    if (!ver) continue;
    if (pkg.depsOmitted && !ver.hydrated) issues.push({ kind: 'needsHydrate', fullName: pkg.fullName, version: ver.version });
    for (const d of ver.dependencies) {
      const ref = parseDependencyString(alias(d));
      if (!ref) { issues.push({ kind: 'invalid', input: d }); continue; }
      const dp = index.get(ref.fullName);
      const dn = dp?.fullName ?? ref.fullName;
      if (exclude.has(dn.toLowerCase())) continue;
      if (!dp) {
        if (!missing.has(dn)) missing.set(dn, new Set());
        missing.get(dn)!.add(name);
        continue;
      }
      addWant(dn, ref.version ?? dp.versions[0]?.version ?? '0.0.0', name);
      queue.push(dn);
    }
  }
  for (const [fullName, by] of missing) issues.push({ kind: 'missingPackage', fullName, requiredBy: [...by] });

  // Pass 2: settle one version per package.
  const final = new Map<string, ResolvedPackage>();
  const names = new Set<string>([...rootNames, ...wanted.keys()]);
  for (const name of names) {
    const pkg = index.get(name);
    if (!pkg) {
      if (rootNames.includes(name)) issues.push({ kind: 'missingPackage', fullName: name, requiredBy: [] });
      continue;
    }
    let version = pickVersion(name)!;
    const w = wanted.get(name);
    const pin = pins.get(name);
    if (req.mode === 'exact' && pin && w && compareVersions(w.version, pin) > 0) {
      issues.push({ kind: 'versionConflict', fullName: name, pinned: pin, wanted: w.version, requiredBy: [...w.by] });
    }
    let ver = pkg.versions.find((v) => v.version === version);
    if (!ver) {
      // Oldest available version that still satisfies the request, else the newest.
      const newer = pkg.versions.filter((v) => compareVersions(v.version, version) >= 0);
      const fallback = newer.length ? newer[newer.length - 1] : pkg.versions[0];
      issues.push({ kind: 'missingVersion', fullName: name, version, requiredBy: w ? [...w.by] : [], fallback: fallback?.version });
      if (!fallback) continue;
      ver = fallback;
      version = fallback.version;
    }
    if (pkg.deprecated) issues.push({ kind: 'deprecated', fullName: name });
    final.set(name, {
      fullName: pkg.fullName,
      owner: pkg.owner,
      name: pkg.name,
      version,
      dependencies: ver.dependencies,
      root: rootNames.includes(name),
      requiredBy: w ? [...w.by].sort() : [],
      fileSize: ver.fileSize,
      deprecated: pkg.deprecated,
    });
  }

  // Topological order (deps first); report cycles but still return everything.
  const order: ResolvedPackage[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (name: string, path: string[]) => {
    const s = state.get(name);
    if (s === 2) return;
    if (s === 1) { issues.push({ kind: 'cycle', path: [...path, name] }); return; }
    const p = final.get(name);
    if (!p) return;
    state.set(name, 1);
    for (const d of p.dependencies) {
      const ref = parseDependencyString(alias(d));
      const dn = ref ? index.get(ref.fullName)?.fullName : undefined;
      if (dn && final.has(dn)) visit(dn, [...path, name]);
    }
    state.set(name, 2);
    order.push(p);
  };
  for (const name of [...final.keys()].sort()) visit(name, []);
  return { packages: order, issues, totalBytes: order.reduce((a, p) => a + (p.fileSize || 0), 0) };
}

// ---------------------------------------------------------------- installed-set checks

export interface InstalledMod {
  fullName: string;
  version: string;
  enabled: boolean;
}

export type InstalledIssue =
  | { kind: 'missingDependency'; mod: string; dependency: string }
  | { kind: 'outdatedDependency'; mod: string; dependency: string; installed: string; required: string }
  | { kind: 'duplicate'; fullName: string; versions: string[] }
  | { kind: 'disabledDependency'; mod: string; dependency: string }
  | { kind: 'noLoader' };

/**
 * Checks an installed set (client profile or server) against the index. `loader` is the
 * community's loader pack, `aliases` as in ResolveRequest.
 */
export function checkInstalled(index: PackageIndex, installed: InstalledMod[], loader: string, aliases: Record<string, string> = {}): InstalledIssue[] {
  const out: InstalledIssue[] = [];
  const byName = new Map<string, InstalledMod[]>();
  for (const m of installed) {
    const n = index.get(m.fullName)?.fullName ?? m.fullName;
    byName.set(n, [...(byName.get(n) ?? []), m]);
  }
  for (const [n, list] of byName) if (list.length > 1) out.push({ kind: 'duplicate', fullName: n, versions: list.map((m) => m.version) });
  if (installed.length && !byName.has(index.get(loader)?.fullName ?? loader)) out.push({ kind: 'noLoader' });
  for (const m of installed) {
    if (!m.enabled) continue;
    const ver = index.getVersion(m.fullName, m.version);
    for (const d of ver?.dependencies ?? []) {
      const raw = parseDependencyString(d);
      if (!raw) continue;
      const to = aliases[raw.fullName.toLowerCase()];
      const ref = to ? { fullName: to, version: undefined } : raw;
      const name = index.get(ref.fullName)?.fullName ?? ref.fullName;
      const have = byName.get(name)?.[0];
      if (!have) out.push({ kind: 'missingDependency', mod: m.fullName, dependency: d });
      else if (!have.enabled) out.push({ kind: 'disabledDependency', mod: m.fullName, dependency: name });
      else if (ref.version && compareVersions(have.version, ref.version) < 0) {
        out.push({ kind: 'outdatedDependency', mod: m.fullName, dependency: name, installed: have.version, required: ref.version });
      }
    }
  }
  return out;
}

/** Mods present on one side but not the other, or with different versions: the "can my friend join" check. */
export function compareModSets(
  host: InstalledMod[],
  guest: InstalledMod[],
  sideOf: (fullName: string) => Side,
): Array<{ fullName: string; host?: string; guest?: string; side: Side; problem: 'missingOnGuest' | 'missingOnHost' | 'versionMismatch' }> {
  const h = new Map(host.filter((m) => m.enabled).map((m) => [m.fullName.toLowerCase(), m]));
  const g = new Map(guest.filter((m) => m.enabled).map((m) => [m.fullName.toLowerCase(), m]));
  const out: ReturnType<typeof compareModSets> = [];
  for (const [k, m] of h) {
    const side = sideOf(m.fullName);
    const o = g.get(k);
    if (!o) { if (side === 'both' || side === 'unknown') out.push({ fullName: m.fullName, host: m.version, side, problem: 'missingOnGuest' }); }
    else if (o.version !== m.version && side !== 'client' && side !== 'server') out.push({ fullName: m.fullName, host: m.version, guest: o.version, side, problem: 'versionMismatch' });
  }
  for (const [k, m] of g) {
    if (h.has(k)) continue;
    const side = sideOf(m.fullName);
    if (side === 'both') out.push({ fullName: m.fullName, guest: m.version, side, problem: 'missingOnHost' });
  }
  return out;
}
