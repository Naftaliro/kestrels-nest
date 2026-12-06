import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  PackageIndex,
  ThunderstoreClient,
  checkInstalled,
  compareModSets,
  compareVersions,
  downloadUrl,
  inferSide,
  parseDependencyString,
  resolveDependencies,
  slimPackage,
  type ByteCache,
  type HttpFetch,
  type SlimPackage,
  type TsApiPackage,
} from './packages';
import { BEPINEX_ROUTES, type ThunderstoreCommunity } from './community';

function pkg(fullName: string, versions: Array<[string, string[]]>, extra: Partial<SlimPackage> = {}): SlimPackage {
  const [owner, name] = [fullName.slice(0, fullName.lastIndexOf('-')), fullName.slice(fullName.lastIndexOf('-') + 1)];
  return {
    fullName, owner, name, categories: [], deprecated: false, nsfw: false, pinned: false, rating: 0, updated: '2026-01-01', description: '', website: '',
    versions: versions.map(([version, dependencies]) => ({ version, dependencies, fileSize: 1000, downloads: 10, created: '2026-01-01' })),
    ...extra,
  };
}

const BEP = 'denikson-BepInExPack_Valheim';
// Valheim's community as the Valheim module sets it (games/valheim/shared/constants.ts)
const VH: ThunderstoreCommunity = {
  id: 'valheim', gameName: 'Valheim', loader: { fullName: BEP, rootFolder: 'BepInExPack_Valheim' }, routes: BEPINEX_ROUTES,
  syncLibs: ['shudnal-ConditionalConfigSync', 'ValheimModding-Jotunn'],
};
const index = new PackageIndex([
  pkg(BEP, [['5.4.2360', []], ['5.4.2333', []], ['5.4.2202', []]], { categories: ["Hildir's Request Update"], pinned: true }),
  pkg('ValheimModding-Jotunn', [['2.30.3', [`${BEP}-5.4.2333`]], ['2.30.0', [`${BEP}-5.4.2202`]]], { categories: ['Libraries'] }),
  pkg('ValheimModding-JsonDotNET', [['13.0.4', []]], { categories: ['Libraries'] }),
  pkg('RandyKnapp-EpicLoot', [['0.16.1', [`${BEP}-5.4.2360`, 'ValheimModding-Jotunn-2.30.3', 'ValheimModding-JsonDotNET-13.0.4']], ['0.15.0', [`${BEP}-5.4.2202`, 'ValheimModding-Jotunn-2.30.0']]], { categories: ['Gear', 'Server-side', 'Client-side'] }),
  pkg('Advize-PlantEasily', [['2.3.1', [`${BEP}-5.4.2333`]]], { categories: ['Mods', 'Client-side'] }),
  pkg('JereKuusela-Server_devcommands', [['1.117.0', [`${BEP}-5.4.2360`]]], { categories: ['Client-side', 'Tools', 'Server-side'] }),
  pkg('Old-Thing', [['1.0.0', []]], { deprecated: true }),
  pkg('sinai-dev-UnityExplorer', [['4.8.2', []]]),
  pkg('Cyc-A', [['1.0.0', ['Cyc-B-1.0.0']]]),
  pkg('Cyc-B', [['1.0.0', ['Cyc-A-1.0.0']]]),
  pkg('Some-Modpack', [['1.0.0', ['RandyKnapp-EpicLoot-0.16.1']]], { categories: ['Modpacks'] }),
]);

describe('dependency strings', () => {
  it('parses owner, name, version from the right', () => {
    expect(parseDependencyString('denikson-BepInExPack_Valheim-5.4.2360')).toEqual({ owner: 'denikson', name: 'BepInExPack_Valheim', fullName: BEP, version: '5.4.2360' });
    expect(parseDependencyString('sinai-dev-UnityExplorer-4.8.2')).toMatchObject({ owner: 'sinai-dev', name: 'UnityExplorer', version: '4.8.2' });
    expect(parseDependencyString('ValheimModding-Jotunn')).toMatchObject({ fullName: 'ValheimModding-Jotunn', version: undefined });
    for (const bad of ['', 'Jotunn', 'a-b c-1.0.0', '-x-1.0.0', 'x-1.0.0']) expect(parseDependencyString(bad), bad).toBeNull();
  });
  it('compares versions numerically', () => {
    expect(compareVersions('5.4.2360', '5.4.2333')).toBe(1);
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9', '0.9.1')).toBe(-1);
  });
  it('builds download URLs', () => {
    expect(downloadUrl({ owner: 'denikson', name: 'BepInExPack_Valheim', version: '5.4.2360' })).toBe('https://thunderstore.io/package/download/denikson/BepInExPack_Valheim/5.4.2360/');
  });
});

describe('slimPackage', () => {
  it('keeps what we need from the real API shape, newest first', () => {
    const raw: TsApiPackage = {
      name: 'BepInExPack_Valheim', full_name: BEP, owner: 'denikson', package_url: 'https://thunderstore.io/c/valheim/p/denikson/BepInExPack_Valheim/',
      donation_link: null, date_created: '2021-02-14T18:07:34Z', date_updated: '2026-10-28T15:59:56Z', uuid4: 'c11edf2c', rating_score: 739,
      is_pinned: true, is_deprecated: false, has_nsfw_content: false, categories: ['Deep North Update'],
      versions: [
        { name: 'BepInExPack_Valheim', full_name: `${BEP}-5.4.2333`, description: 'old', icon: '', version_number: '5.4.2333', dependencies: [], download_url: '', downloads: 5, date_created: '2025-01-01', website_url: '', is_active: true, uuid4: 'a', file_size: 1 },
        { name: 'BepInExPack_Valheim', full_name: `${BEP}-5.4.2360`, description: 'BepInEx pack for Valheim.', icon: '', version_number: '5.4.2360', dependencies: [], download_url: '', downloads: 331081, date_created: '2026-10-28', website_url: 'https://github.com/AzumattDev/BepInEx', is_active: true, uuid4: 'b', file_size: 726409 },
        { name: 'BepInExPack_Valheim', full_name: `${BEP}-9.9.9`, description: 'pulled', icon: '', version_number: '9.9.9', dependencies: [], download_url: '', downloads: 0, date_created: '2026-11-01', website_url: '', is_active: false, uuid4: 'c', file_size: 1 },
      ],
    };
    const s = slimPackage(raw);
    expect(s.versions.map((v) => v.version)).toEqual(['5.4.2360', '5.4.2333']);
    expect(s).toMatchObject({ description: 'BepInEx pack for Valheim.', website: 'https://github.com/AzumattDev/BepInEx', pinned: true, rating: 739 });
    expect(s.versions[0].fileSize).toBe(726409);
  });
});

describe('PackageIndex', () => {
  it('looks up case-insensitively and searches', () => {
    expect(index.get('valheimmodding-jotunn')?.fullName).toBe('ValheimModding-Jotunn');
    expect(index.search({ text: 'epic' }).items.map((p) => p.fullName)).toEqual(['RandyKnapp-EpicLoot']);
    const all = index.search({}).items.map((p) => p.fullName);
    expect(all).not.toContain('Old-Thing');
    expect(all).not.toContain('Some-Modpack');
    expect(all[0]).toBe(BEP); // pinned first
    expect(index.search({ side: 'client' }).items.map((p) => p.fullName)).toEqual(['Advize-PlantEasily']);
    expect(index.search({ pageSize: 2, page: 1 }).items).toHaveLength(2);
  });
  it('leaves out packages by name (the loader, mod manager apps), in any case', () => {
    const all = index.search({ excludeNames: [BEP.toUpperCase()] }).items.map((p) => p.fullName);
    expect(all).not.toContain(BEP);
    expect(all).toContain('RandyKnapp-EpicLoot');
    expect(index.search({ excludeNames: [BEP] }).total).toBe(index.search({}).total - 1);
  });
});

describe('resolveDependencies', () => {
  it('latest mode: newest of everything, deps first', () => {
    const r = resolveDependencies(index, { roots: ['RandyKnapp-EpicLoot'], mode: 'latest' });
    expect(r.packages.map((p) => `${p.fullName}@${p.version}`)).toEqual([
      `${BEP}@5.4.2360`, 'ValheimModding-Jotunn@2.30.3', 'ValheimModding-JsonDotNET@13.0.4', 'RandyKnapp-EpicLoot@0.16.1',
    ]);
    expect(r.issues).toEqual([]);
    expect(r.packages.find((p) => p.fullName === 'ValheimModding-Jotunn')?.requiredBy).toEqual(['RandyKnapp-EpicLoot']);
    expect(r.totalBytes).toBe(4000);
  });

  it('exact mode honours pins and uses the highest version dependents ask for', () => {
    const r = resolveDependencies(index, { roots: ['RandyKnapp-EpicLoot-0.15.0', 'Advize-PlantEasily-2.3.1'], mode: 'exact' });
    const v = Object.fromEntries(r.packages.map((p) => [p.fullName, p.version]));
    expect(v).toEqual({ [BEP]: '5.4.2333', 'ValheimModding-Jotunn': '2.30.0', 'RandyKnapp-EpicLoot': '0.15.0', 'Advize-PlantEasily': '2.3.1' });
  });

  it('exact mode: a pinned root older than what a dependent needs is a conflict', () => {
    const r = resolveDependencies(index, { roots: [`${BEP}-5.4.2202`, 'RandyKnapp-EpicLoot-0.16.1'], mode: 'exact' });
    expect(r.issues).toContainEqual({ kind: 'versionConflict', fullName: BEP, pinned: '5.4.2202', wanted: '5.4.2360', requiredBy: ['RandyKnapp-EpicLoot', 'ValheimModding-Jotunn'] });
    expect(r.packages.find((p) => p.fullName === BEP)?.version).toBe('5.4.2202');
  });

  it('reports missing packages/versions, deprecated, invalid input and cycles', () => {
    const r = resolveDependencies(index, { roots: ['Nope-Missing-1.0.0', 'Old-Thing', 'RandyKnapp-EpicLoot-0.14.0', 'bad input', 'Cyc-A'], mode: 'exact' });
    const kinds = r.issues.map((i) => i.kind).sort();
    expect(kinds).toEqual(['cycle', 'deprecated', 'invalid', 'missingPackage', 'missingVersion']);
    expect(r.issues.find((i) => i.kind === 'missingVersion')).toMatchObject({ fullName: 'RandyKnapp-EpicLoot', version: '0.14.0', fallback: '0.15.0' });
    expect(r.packages.map((p) => p.fullName)).toEqual(expect.arrayContaining(['Cyc-A', 'Cyc-B']));
  });

  it('exclude drops a package and everything only it needed is still resolved', () => {
    const r = resolveDependencies(index, { roots: ['Advize-PlantEasily'], mode: 'latest', exclude: [BEP] });
    expect(r.packages.map((p) => p.fullName)).toEqual(['Advize-PlantEasily']);
  });
});

describe('side inference', () => {
  it('uses categories, loader and sync libs', () => {
    expect(inferSide(VH, index.get(BEP)!).side).toBe('both');
    expect(inferSide(VH, index.get('RandyKnapp-EpicLoot')!).side).toBe('both');
    expect(inferSide(VH, index.get('Advize-PlantEasily')!)).toMatchObject({ side: 'client', confidence: 'medium' });
    expect(inferSide(VH, index.get('ValheimModding-Jotunn')!).side).toBe('unknown');
    expect(inferSide(VH, { fullName: 'X-Y', categories: ['Server-side'] }, ['ValheimModding-Jotunn-2.30.3']).side).toBe('both');
    expect(inferSide(VH, { fullName: 'X-Y', categories: [] }).confidence).toBe('low');
  });
});

describe('installed checks', () => {
  it('finds missing, outdated, disabled deps, duplicates, no loader', () => {
    const issues = checkInstalled(index, [
      { fullName: 'RandyKnapp-EpicLoot', version: '0.16.1', enabled: true },
      { fullName: 'ValheimModding-Jotunn', version: '2.30.0', enabled: true },
      { fullName: 'ValheimModding-JsonDotNET', version: '13.0.4', enabled: false },
      { fullName: 'Advize-PlantEasily', version: '2.3.1', enabled: true },
      { fullName: 'Advize-PlantEasily', version: '2.3.0', enabled: false },
    ], BEP);
    expect(issues).toEqual(expect.arrayContaining([
      { kind: 'duplicate', fullName: 'Advize-PlantEasily', versions: ['2.3.1', '2.3.0'] },
      { kind: 'noLoader' },
      { kind: 'missingDependency', mod: 'RandyKnapp-EpicLoot', dependency: `${BEP}-5.4.2360` },
      { kind: 'outdatedDependency', mod: 'RandyKnapp-EpicLoot', dependency: 'ValheimModding-Jotunn', installed: '2.30.0', required: '2.30.3' },
      { kind: 'disabledDependency', mod: 'RandyKnapp-EpicLoot', dependency: 'ValheimModding-JsonDotNET' },
    ]));
  });
  it('compares host and guest mod sets by side', () => {
    const side = (n: string) => inferSide(VH, index.get(n) ?? { fullName: n, categories: [] }).side;
    const out = compareModSets(
      [{ fullName: 'RandyKnapp-EpicLoot', version: '0.16.1', enabled: true }, { fullName: 'JereKuusela-Server_devcommands', version: '1.117.0', enabled: true }],
      [{ fullName: 'RandyKnapp-EpicLoot', version: '0.15.0', enabled: true }, { fullName: 'Advize-PlantEasily', version: '2.3.1', enabled: true }],
      side,
    );
    expect(out).toEqual([
      { fullName: 'RandyKnapp-EpicLoot', host: '0.16.1', guest: '0.15.0', side: 'both', problem: 'versionMismatch' },
      { fullName: 'JereKuusela-Server_devcommands', host: '1.117.0', side: 'both', problem: 'missingOnGuest' },
    ]);
  });
});

describe('ThunderstoreClient', () => {
  const chunkA = 'https://ccdn.thunderstore.io/live/blob-storage/sha256/' + 'a'.repeat(64) + '.blob';
  const chunkB = 'https://ccdn.thunderstore.io/live/blob-storage/sha256/' + 'b'.repeat(64) + '.blob';
  const rawPkg = (fullName: string): TsApiPackage => ({
    name: fullName.split('-')[1], full_name: fullName, owner: fullName.split('-')[0], package_url: '', donation_link: null, date_created: '', date_updated: '',
    uuid4: '', rating_score: 0, is_pinned: false, is_deprecated: false, has_nsfw_content: false, categories: [],
    versions: [{ name: '', full_name: '', description: 'd', icon: '', version_number: '1.0.0', dependencies: [], download_url: '', downloads: 1, date_created: '', website_url: '', is_active: true, uuid4: '', file_size: 1 }],
  });
  const gz = (o: unknown) => new Uint8Array(gzipSync(JSON.stringify(o)));

  function setup(indexStatus = 200) {
    const calls: Array<{ url: string; headers?: Record<string, string> }> = [];
    const store = new Map<string, Uint8Array>();
    const cache: ByteCache = {
      get: async (k) => store.get(k),
      set: async (k, d) => { store.set(k, d); },
      prune: async (keep) => { for (const k of [...store.keys()]) if (!keep.has(k)) store.delete(k); },
    };
    const fetch: HttpFetch = async (url, init) => {
      calls.push({ url, headers: init?.headers });
      if (url.endsWith('/package-listing-index/')) {
        if (indexStatus === 304) return { status: 304, headers: {} as Record<string, string>, body: new Uint8Array(), url };
        return { status: 200, headers: { 'last-modified': 'Thu, 03 Dec 2026 17:41:57 GMT' }, body: gz([chunkA, chunkB]), url: 'https://ccdn.thunderstore.io/live/blob-storage/sha256/idx.blob' };
      }
      if (url === chunkA) return { status: 200, headers: {}, body: gz([rawPkg('A-One')]), url };
      if (url === chunkB) return { status: 200, headers: {}, body: gz([rawPkg('B-Two')]), url };
      return { status: 404, headers: {}, body: new Uint8Array(), url };
    };
    return { calls, store, cache, fetch };
  }

  it('loads chunks, caches them by sha256, then reuses cache and sends If-Modified-Since', async () => {
    const s = setup();
    const c = new ThunderstoreClient({ community: 'valheim', fetch: s.fetch, cache: s.cache, userAgent: 'gamehub-test/0.0' });
    const progress: string[] = [];
    const idx = await c.loadIndex((p) => progress.push(`${p.phase}:${p.done}/${p.total}:${p.fromCache}`));
    expect(idx.size).toBe(2);
    expect(s.calls.map((x) => x.url)).toEqual([c.indexUrl, chunkA, chunkB]);
    expect(s.calls[0].headers?.['User-Agent']).toBe('gamehub-test/0.0');
    expect(progress.at(-1)).toBe('done:2/2:0');
    expect([...s.store.keys()].sort()).toEqual([`ts-chunk-v2-${'a'.repeat(64)}.json.gz`, `ts-chunk-v2-${'b'.repeat(64)}.json.gz`, 'valheim-index-meta.json']);

    s.calls.length = 0;
    const idx2 = await c.loadIndex();
    expect(idx2.get('B-Two')?.versions[0].version).toBe('1.0.0');
    expect(s.calls.map((x) => x.url)).toEqual([c.indexUrl]);
    expect(s.calls[0].headers?.['If-Modified-Since']).toBe('Thu, 03 Dec 2026 17:41:57 GMT');
  });

  it('uses cached chunk list on 304', async () => {
    const s = setup();
    const c = new ThunderstoreClient({ community: 'valheim', fetch: s.fetch, cache: s.cache, userAgent: 'x' });
    await c.loadIndex();
    const s304 = setup(304);
    const c2 = new ThunderstoreClient({ community: 'valheim', fetch: s304.fetch, cache: s.cache, userAgent: 'x' });
    const r = await c2.fetchIndex();
    expect(r.notModified).toBe(true);
    expect(r.meta.chunkUrls).toEqual([chunkA, chunkB]);
  });

  it('refuses non-thunderstore chunk URLs', async () => {
    const fetch: HttpFetch = async (url) => ({ status: 200, headers: {}, body: gz(['https://evil.example/x']), url });
    const c = new ThunderstoreClient({ community: 'valheim', fetch, userAgent: 'x' });
    await expect(c.loadIndex()).rejects.toThrow(/non-Thunderstore/);
  });

  it('chunkKey falls back for non content-addressed URLs', () => {
    expect(ThunderstoreClient.chunkKey('https://thunderstore.io/x/y')).toMatch(/^ts-chunk-v2-.*\.json\.gz$/);
  });

  it('modpacks: slim index drops deps and old versions; hydrate loads them on demand', async () => {
    const raw = rawPkg('Crew-OurPack');
    raw.categories = ['Modpacks'];
    raw.versions = ['1.0.0', '1.1.0', '1.2.0', '2.0.0'].map((v) => ({ ...raw.versions[0], version_number: v, dependencies: ['RandyKnapp-EpicLoot-0.16.1'] }));
    const slim = slimPackage(raw);
    expect(slim.depsOmitted).toBe(true);
    expect(slim.versions.map((v) => v.version)).toEqual(['2.0.0', '1.2.0', '1.1.0']);
    expect(slim.versions.every((v) => v.dependencies.length === 0)).toBe(true);

    const idx = new PackageIndex([...index.all(), slim]);
    const before = resolveDependencies(idx, { roots: ['Crew-OurPack-2.0.0'], mode: 'exact' });
    expect(before.issues).toContainEqual({ kind: 'needsHydrate', fullName: 'Crew-OurPack', version: '2.0.0' });

    const urls: string[] = [];
    const fetch: HttpFetch = async (url) => {
      urls.push(url);
      return { status: 200, headers: {}, url, body: new TextEncoder().encode(JSON.stringify({ dependencies: ['RandyKnapp-EpicLoot-0.16.1'], download_url: 'x' })) };
    };
    const c = new ThunderstoreClient({ community: 'valheim', fetch, userAgent: 'x' });
    expect(await c.hydrate(idx, 'Crew-OurPack', '2.0.0')).toBe(true);
    expect(urls).toEqual(['https://thunderstore.io/api/experimental/package/Crew/OurPack/2.0.0/']);
    const after = resolveDependencies(idx, { roots: ['Crew-OurPack-2.0.0'], mode: 'exact' });
    expect(after.issues).toEqual([]);
    expect(after.packages.map((p) => p.fullName)).toContain('RandyKnapp-EpicLoot');
    expect(await c.hydrate(idx, 'Crew-OurPack', '2.0.0')).toBe(true);
    expect(urls).toHaveLength(1);
  });
});
