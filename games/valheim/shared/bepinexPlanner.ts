// Plans where the files of a Thunderstore package go, for the BepInEx loader
// itself (BepInExPack_Valheim) and for ordinary mods. Pure: input is the list
// of zip entry names, output is a list of operations core executes (after its
// allowed-paths check). Mod layout follows r2modman's Valheim install rules
// (src/assets/data/ecosystem.json + InstallRulePluginInstaller.ts), so folders
// look the same as what r2modman/Thunderstore Mod Manager/Gale produce.

import { BEPINEX_PACK_FULL_NAME, BEPINEX_PACK_ROOT } from './constants';
import { safeRelativePath } from './zip';

export type PlanTarget = 'client' | 'server';
export type PlanPlatform = 'win32' | 'linux' | 'darwin';

export type InstallOp =
  /** Copy a zip entry to `to` (relative to the install root). */
  | { op: 'copy'; from: string; to: string; overwrite: 'always' | 'ifMissing' }
  | { op: 'chmod'; to: string; mode: number }
  | { op: 'mkdir'; to: string };

export interface InstallPlan {
  package: string;
  ops: InstallOp[];
  /** Folders owned only by this package (remove these to uninstall). */
  ownedDirs: string[];
  /** Files placed outside owned folders (shared locations like BepInEx/config or the game root). */
  looseFiles: string[];
  warnings: string[];
}

const BASE_META_FILES = ['manifest.json', 'readme.md', 'icon.png', 'changelog.md', 'license', 'license.md', 'license.txt'];

// ------------------------------------------------------------------ loader

export interface LoaderPlanOptions {
  target: PlanTarget;
  platform: PlanPlatform;
  /**
   * 'inPlace': everything goes into the game/server folder (manual install, what
   *   server hosts do). 'profile': BepInEx/ goes into a profile folder and only
   *   the doorstop proxy files go into the game folder (r2modman style); launch
   *   with doorstopArgs(profileDir).
   */
  mode: 'inPlace' | 'profile';
}

export interface LoaderPlan {
  /** Ops relative to the game/server folder. */
  gameOps: InstallOp[];
  /** Ops relative to the profile folder (mode 'profile' only). */
  profileOps: InstallOp[];
  gameFiles: string[];
  warnings: string[];
}

/** Plans BepInExPack_Valheim. `entries` are the zip entry names. */
export function planLoaderInstall(entries: string[], o: LoaderPlanOptions): LoaderPlan {
  const root = `${BEPINEX_PACK_ROOT}/`;
  const files = entries.filter((e) => !e.endsWith('/') && e.startsWith(root));
  const warnings: string[] = [];
  if (!files.some((f) => f.endsWith('BepInEx/core/BepInEx.Preloader.dll'))) warnings.push('Package has no BepInEx/core/BepInEx.Preloader.dll; is this BepInExPack_Valheim?');
  const gameOps: InstallOp[] = [];
  const profileOps: InstallOp[] = [];
  const gameFiles: string[] = [];
  const win = o.platform === 'win32';
  for (const from of files) {
    const rel = safeRelativePath(from.slice(root.length));
    if (!rel) { warnings.push(`Skipped unsafe path ${from}`); continue; }
    const lower = rel.toLowerCase();
    // Platform-specific bits: winhttp.dll is the Windows proxy, doorstop_libs + .sh are Linux/macOS.
    if (win && (lower.startsWith('doorstop_libs/') || lower.endsWith('.sh'))) continue;
    if (!win && (lower === 'winhttp.dll' || lower === 'doorstop_config.ini')) continue;
    if (o.platform === 'linux' && lower.endsWith('.dylib')) continue; // macOS doorstop
    if (o.target === 'server' && lower === 'start_game_bepinex.sh') continue;
    if (o.target === 'client' && lower === 'start_server_bepinex.sh') continue;
    const isConfig = lower.startsWith('bepinex/config/');
    const op: InstallOp = { op: 'copy', from, to: rel, overwrite: isConfig ? 'ifMissing' : 'always' };
    if (o.mode === 'profile' && lower.startsWith('bepinex/')) profileOps.push(op);
    else {
      gameOps.push(op);
      gameFiles.push(rel);
    }
    if (lower.endsWith('.sh')) gameOps.push({ op: 'chmod', to: rel, mode: 0o755 });
  }
  for (const d of ['BepInEx/plugins', 'BepInEx/config', 'BepInEx/patchers']) {
    (o.mode === 'profile' ? profileOps : gameOps).push({ op: 'mkdir', to: d });
  }
  if (o.target === 'server' && o.mode === 'profile') warnings.push('Profiles are meant for clients; servers normally install BepInEx in place.');
  return { gameOps, profileOps, gameFiles, warnings };
}

/**
 * Doorstop 4 command-line switches (BepInExPack_Valheim ships doorstop 4.x)
 * for launching the game with BepInEx from a profile folder.
 */
export function doorstopArgs(profileDir: string, platform: PlanPlatform): string[] {
  const sep = platform === 'win32' ? '\\' : '/';
  const target = [profileDir.replace(/[\\/]+$/, ''), 'BepInEx', 'core', 'BepInEx.Preloader.dll'].join(sep);
  return ['--doorstop-enabled', 'true', '--doorstop-target-assembly', target];
}

// ------------------------------------------------------------------ mods

interface Route {
  route: string;
  extensions: string[];
  subdir: boolean;
  isDefault?: boolean;
}

/** r2modman's Valheim install rules (ecosystem.json, "valheim" + "ValheimServer"). */
export const VALHEIM_ROUTES: Route[] = [
  { route: 'BepInEx/plugins', extensions: ['.dll'], subdir: true, isDefault: true },
  { route: 'BepInEx/core', extensions: [], subdir: true },
  { route: 'BepInEx/patchers', extensions: [], subdir: true },
  { route: 'BepInEx/monomod', extensions: ['.mm.dll'], subdir: true },
  { route: 'BepInEx/config', extensions: [], subdir: false },
  { route: 'BepInEx/SlimVML', extensions: [], subdir: true },
];

function routeForFile(name: string): Route {
  const lower = name.toLowerCase();
  let best: { r: Route; len: number } | undefined;
  for (const r of VALHEIM_ROUTES) {
    for (const ext of r.extensions) {
      if (lower.endsWith(ext) && (!best || ext.length > best.len)) best = { r, len: ext.length };
    }
  }
  return best?.r ?? VALHEIM_ROUTES.find((r) => r.isDefault)!;
}

function routeForDir(dirName: string, parentPath: string[]): Route | undefined {
  const matches = VALHEIM_ROUTES.filter((r) => r.route.split('/').pop()!.toLowerCase() === dirName.toLowerCase());
  if (matches.length <= 1) return matches[0];
  // best fit by matching trailing path segments (r2modman getBestFitRule)
  const segs = [...parentPath, dirName].reverse();
  return matches
    .map((r) => ({ r, n: r.route.split('/').reverse().filter((s, i) => segs[i] === s).length }))
    .sort((a, b) => b.n - a.n)[0].r;
}

interface Tree { files: string[]; dirs: Map<string, Tree> }

function buildTree(paths: string[]): Tree {
  const root: Tree = { files: [], dirs: new Map() };
  for (const p of paths) {
    const parts = p.split('/');
    let t = root;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!t.dirs.has(parts[i])) t.dirs.set(parts[i], { files: [], dirs: new Map() });
      t = t.dirs.get(parts[i])!;
    }
    t.files.push(p);
  }
  return root;
}

function allFiles(t: Tree): string[] {
  return [...t.files, ...[...t.dirs.values()].flatMap(allFiles)];
}

/**
 * Plans an ordinary mod. `fullName` is "Owner-Name" (the folder name r2modman
 * uses under BepInEx/plugins etc.). `entries` are zip entry names.
 */
export function planModInstall(fullName: string, entries: string[]): InstallPlan {
  if (fullName === BEPINEX_PACK_FULL_NAME) throw new Error('Use planLoaderInstall for BepInExPack_Valheim');
  if (!/^[A-Za-z0-9_-]+$/.test(fullName)) throw new Error(`Bad package name ${fullName}`);
  const warnings: string[] = [];
  const safe: string[] = [];
  for (const e of entries) {
    if (e.endsWith('/')) continue;
    const s = safeRelativePath(e);
    if (!s) warnings.push(`Skipped unsafe path ${e}`);
    else safe.push(s);
  }
  const ops: InstallOp[] = [];
  const owned = new Set<string>();
  const loose: string[] = [];
  const seenTargets = new Map<string, string>();
  const place = (from: string, route: Route, relInRoute: string) => {
    const to = route.subdir ? `${route.route}/${fullName}/${relInRoute}` : `${route.route}/${relInRoute}`;
    if (route.subdir) owned.add(`${route.route}/${fullName}`);
    else loose.push(to);
    const prev = seenTargets.get(to.toLowerCase());
    if (prev) warnings.push(`${from} and ${prev} both go to ${to}; the later one wins`);
    seenTargets.set(to.toLowerCase(), from);
    ops.push({ op: 'copy', from, to, overwrite: route.subdir ? 'always' : 'ifMissing' });
  };

  const walk = (t: Tree, path: string[]) => {
    for (const f of t.files) {
      const base = f.split('/').pop()!;
      place(f, routeForFile(base), base); // r2modman flattens loose files into the route folder
    }
    for (const [name, sub] of t.dirs) {
      const r = routeForDir(name, path);
      if (r) {
        const prefix = [...path, name].join('/') + '/';
        for (const f of allFiles(sub)) place(f, r, f.slice(prefix.length));
      } else walk(sub, [...path, name]);
    }
  };
  walk(buildTree(safe), []);
  if (!ops.some((o) => o.op === 'copy' && o.to.toLowerCase().endsWith('.dll'))) {
    const onlyMeta = safe.every((s) => BASE_META_FILES.includes(s.toLowerCase()));
    warnings.push(onlyMeta ? 'Package has no files besides its metadata (modpack or empty package).' : 'Package contains no .dll; it may be assets/config only.');
  }
  return { package: fullName, ops, ownedDirs: [...owned].sort(), looseFiles: loose, warnings };
}

/** r2modman disables a mod by renaming every file in its folders to "<name>.old". */
export function toggleOps(files: string[], enable: boolean): Array<{ from: string; to: string }> {
  return files
    .filter((f) => (enable ? f.toLowerCase().endsWith('.old') : !f.toLowerCase().endsWith('.old')))
    .map((f) => ({ from: f, to: enable ? f.slice(0, -4) : `${f}.old` }));
}

export function isDisabledFileSet(files: string[]): boolean {
  return files.length > 0 && files.every((f) => f.toLowerCase().endsWith('.old'));
}

// ------------------------------------------------------------------ detection

export type LoaderState = 'none' | 'installed' | 'partial';

/**
 * `exists` answers for paths relative to the game/server folder. Returns what
 * is installed and what is missing for a working in-place BepInEx.
 */
export function detectLoader(exists: (rel: string) => boolean, platform: PlanPlatform): { state: LoaderState; missing: string[] } {
  const required = platform === 'win32'
    ? ['winhttp.dll', 'doorstop_config.ini', 'BepInEx/core/BepInEx.Preloader.dll']
    : ['doorstop_libs', 'BepInEx/core/BepInEx.Preloader.dll'];
  const missing = required.filter((r) => !exists(r));
  return { state: missing.length === 0 ? 'installed' : missing.length === required.length ? 'none' : 'partial', missing };
}

export interface ThunderstoreManifest {
  name: string;
  version_number: string;
  website_url?: string;
  description?: string;
  dependencies?: string[];
  /** Not in the manifest; filled from the folder name "Owner-Name". */
  owner?: string;
}

/**
 * Reads installed mods from folder names under BepInEx/plugins ("Owner-Name")
 * and the manifest.json r2modman leaves there. Folders without a manifest
 * (hand-installed dlls) are returned with version "unknown".
 */
export function installedFromPluginFolders(folders: Array<{ name: string; manifestJson?: string; files?: string[] }>): Array<{ fullName: string; version: string; enabled: boolean; managed: boolean }> {
  const out: Array<{ fullName: string; version: string; enabled: boolean; managed: boolean }> = [];
  for (const f of folders) {
    let version = 'unknown';
    let managed = false;
    if (f.manifestJson) {
      try {
        const m = JSON.parse(f.manifestJson.replace(/^﻿/, '')) as ThunderstoreManifest;
        if (m.version_number) { version = m.version_number; managed = true; }
      } catch { /* hand edited */ }
    }
    out.push({ fullName: f.name, version, enabled: !(f.files && isDisabledFileSet(f.files)), managed });
  }
  return out;
}
