// World discovery, save paths, backup sets and world upload plans.
//
// Layouts seen on build 27032955 (Valheim 1.0.32) and in docs (docs/VALHEIM.md):
//  1.0 "folder" worlds:  worlds_local/<World>/_main.<N>.fwl2   metadata (name, seed, modifiers)
//                                            _main.<N>.db2    world data
//                                            _main.<N>.chunks chunk index
//                                            _main.<N>.ok     written last: save N is complete
//                                            <x>_<y>__<a>_<b>.chunk  terrain chunks
//                        N increments per save; older sets are removed.
//  legacy (pre-1.0):     worlds_local/<World>.fwl + <World>.db (+ .fwl.old/.db.old)
//                        auto backups <World>_backup_auto-<yyyyMMddHHmmss>.{fwl,db}
//                        on first 1.0 load: "Moved old World save into backup!" and the
//                        pair is renamed <World>_backup_<yyyyMMdd-HHmmss>.{db,fwl}
//  Client cloud saves (Steam Cloud) live in worlds/ (not worlds_local/).
// Folders are always copied whole: a partial copy of a 1.0 world does not load.

import { CHARACTERS_LOCAL_DIR, PERMISSION_LIST_FILES, WORLDS_LOCAL_DIR, type Platform } from './constants';
import type { DirEntry } from './types';

export type WorldFormat = 'folder' | 'legacy';

export interface WorldBackup {
  /** Entry name(s) in worlds_local (folder name, or the files of a legacy pair). */
  entries: string[];
  kind: 'auto' | 'migration' | 'old' | 'cloud' | 'restore' | 'other';
  /** Parsed from the name when present (local time, as written by the game). */
  timestamp?: string;
  format: WorldFormat;
}

export interface WorldInfo {
  name: string;
  format: WorldFormat;
  /** Entries (relative to worlds_local) that make up the world itself. */
  entries: string[];
  /** 1.0 worlds: highest complete save number (has a .ok). */
  saveNumber?: number;
  /** False if files are missing (no .db yet = never saved, no complete numbered set...). */
  complete: boolean;
  sizeBytes: number;
  lastModifiedMs?: number;
  backups: WorldBackup[];
  notes: string[];
}

const MAIN_RE = /^_main\.(\d+)\.(fwl2|db2|chunks|ok)$/i;
const BACKUP_RE = /^(.+?)_backup_(auto-|cloud-|restore-)?([0-9-]{8,17})?(.*)$/i;

function parseBackupName(base: string): { world: string; kind: WorldBackup['kind']; timestamp?: string } | null {
  const m = BACKUP_RE.exec(base);
  if (!m) return null;
  const kind: WorldBackup['kind'] = m[2]?.toLowerCase() === 'auto-' ? 'auto' : m[2]?.toLowerCase() === 'cloud-' ? 'cloud' : m[2]?.toLowerCase() === 'restore-' ? 'restore' : m[3] ? 'migration' : 'other';
  const ts = m[3]?.replace(/-/g, '');
  return { world: m[1], kind, timestamp: ts && ts.length >= 14 ? `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)} ${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}` : undefined };
}

/**
 * Builds the world list from a worlds_local listing. `listFolder` returns the
 * entries of a sub folder (core reads the disk; this stays pure).
 */
export function discoverWorlds(worldsLocal: DirEntry[], listFolder: (name: string) => DirEntry[]): WorldInfo[] {
  const worlds = new Map<string, WorldInfo>();
  const backups: Array<{ world: string; b: WorldBackup }> = [];
  const get = (name: string, format: WorldFormat) => {
    let w = worlds.get(name);
    if (!w) { w = { name, format, entries: [], complete: false, sizeBytes: 0, backups: [], notes: [] }; worlds.set(name, w); }
    return w;
  };
  const legacyGroups = new Map<string, DirEntry[]>();

  for (const e of worldsLocal) {
    if (e.isDirectory) {
      const files = listFolder(e.name);
      const isWorld = files.some((f) => MAIN_RE.test(f.name)) || files.some((f) => /\.(fwl|db)$/i.test(f.name));
      const bk = parseBackupName(e.name);
      if (bk && isWorld) { backups.push({ world: bk.world, b: { entries: [e.name], kind: bk.kind, timestamp: bk.timestamp, format: 'folder' } }); continue; }
      if (!files.some((f) => MAIN_RE.test(f.name))) continue;
      const w = get(e.name, 'folder');
      w.format = 'folder';
      w.entries.push(e.name);
      let best = -1;
      const sets = new Map<number, Set<string>>();
      for (const f of files) {
        w.sizeBytes += f.size ?? 0;
        if (f.mtimeMs && (!w.lastModifiedMs || f.mtimeMs > w.lastModifiedMs)) w.lastModifiedMs = f.mtimeMs;
        const m = MAIN_RE.exec(f.name);
        if (m) {
          const n = Number(m[1]);
          if (!sets.has(n)) sets.set(n, new Set());
          sets.get(n)!.add(m[2].toLowerCase());
        }
      }
      for (const [n, kinds] of sets) if (kinds.has('ok') && kinds.has('fwl2') && kinds.has('db2') && n > best) best = n;
      if (best >= 0) { w.saveNumber = best; w.complete = true; }
      else {
        const created = [...sets.entries()].some(([, k]) => k.has('fwl2'));
        w.notes.push(created ? 'Created but never saved (no complete _main.N set yet).' : 'No complete save found.');
      }
      if (sets.size > 1 && best >= 0) w.notes.push(`Leftover files from other saves: ${[...sets.keys()].filter((n) => n !== best).sort().join(', ')}`);
      continue;
    }
    const m = /^(.+?)\.(fwl|db)(\.old)?$/i.exec(e.name);
    if (!m) continue;
    const base = m[1];
    const bk = parseBackupName(base);
    if (bk || m[3]) {
      const key = `${base}${m[3] ? '.old' : ''}`;
      legacyGroups.set(key, [...(legacyGroups.get(key) ?? []), e]);
      continue;
    }
    const w = get(base, 'legacy');
    if (w.format === 'folder') { w.notes.push(`A legacy ${e.name} also exists next to the 1.0 folder (the game moves it to a _backup_ on first load).`); continue; }
    w.entries.push(e.name);
    w.sizeBytes += e.size ?? 0;
    if (e.mtimeMs && (!w.lastModifiedMs || e.mtimeMs > w.lastModifiedMs)) w.lastModifiedMs = e.mtimeMs;
  }

  for (const [key, entries] of legacyGroups) {
    if (key.endsWith('.old')) {
      backups.push({ world: key.slice(0, -4), b: { entries: entries.map((x) => x.name), kind: 'old', format: 'legacy' } });
      continue;
    }
    const bk = parseBackupName(key)!;
    backups.push({ world: bk.world, b: { entries: entries.map((x) => x.name), kind: bk.kind, timestamp: bk.timestamp, format: 'legacy' } });
  }

  for (const w of worlds.values()) {
    if (w.format === 'legacy') {
      const hasFwl = w.entries.some((x) => /\.fwl$/i.test(x));
      const hasDb = w.entries.some((x) => /\.db$/i.test(x));
      w.complete = hasFwl && hasDb;
      if (hasFwl && !hasDb) w.notes.push('Only the .fwl exists: the world was created but never saved.');
      if (hasDb && !hasFwl) w.notes.push('The .fwl is missing; the world cannot load.');
      if (w.complete) w.notes.push('Pre-1.0 world: the game converts it to a folder on first load and keeps the original as a backup.');
    }
  }
  for (const { world, b } of backups) {
    const w = worlds.get(world);
    if (w) w.backups.push(b);
    else {
      const orphan = get(world, b.format);
      orphan.backups.push(b);
      orphan.notes.push('Only backups exist for this world.');
    }
  }
  for (const w of worlds.values()) w.backups.sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  return [...worlds.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ------------------------------------------------------------------ paths

export interface PathEnv {
  USERPROFILE?: string;
  HOME?: string;
  XDG_CONFIG_HOME?: string;
}

/** Default save root (Unity persistentDataPath for IronGate/Valheim). */
export function defaultSaveDir(platform: Platform, env: PathEnv): string {
  if (platform === 'win32') {
    if (!env.USERPROFILE) throw new Error('USERPROFILE is not set');
    return `${env.USERPROFILE}\\AppData\\LocalLow\\IronGate\\Valheim`;
  }
  if (!env.HOME) throw new Error('HOME is not set');
  if (platform === 'darwin') return `${env.HOME}/Library/Application Support/IronGate/Valheim`;
  return `${env.XDG_CONFIG_HOME || `${env.HOME}/.config`}/unity3d/IronGate/Valheim`;
}

/** Joins with the target platform separator (not the host one): paths are planned for the machine that runs the game. */
export function joinPath(platform: Platform, ...parts: string[]): string {
  const sep = platform === 'win32' ? '\\' : '/';
  return parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(sep);
}

export function worldsDir(saveDir: string, platform: Platform): string {
  return joinPath(platform, saveDir, WORLDS_LOCAL_DIR);
}

export function charactersDir(saveDir: string, platform: Platform): string {
  return joinPath(platform, saveDir, CHARACTERS_LOCAL_DIR);
}

/** Steam Cloud copies for the client: <steamRoot>/userdata/<accountId>/892970/remote/{worlds,characters}. */
export function steamCloudDirs(steamRoot: string, accountId: string, platform: Platform): { worlds: string; characters: string } {
  const base = joinPath(platform, steamRoot, 'userdata', accountId, '892970', 'remote');
  return { worlds: joinPath(platform, base, 'worlds'), characters: joinPath(platform, base, 'characters') };
}

/**
 * What a server snapshot must contain: all worlds (with the game's own
 * backups) and the three permission lists. Core zips these.
 */
export function serverDataPaths(saveDir: string, platform: Platform): string[] {
  return [worldsDir(saveDir, platform), ...PERMISSION_LIST_FILES.map((f) => joinPath(platform, saveDir, f))];
}

/** Paths for one world only (for a per-world snapshot or upload). */
export function worldPaths(saveDir: string, w: Pick<WorldInfo, 'entries'>, platform: Platform): string[] {
  return w.entries.map((e) => joinPath(platform, worldsDir(saveDir, platform), e));
}

// ------------------------------------------------------------------ upload / move a world

export interface CopyOp {
  kind: 'dir' | 'file';
  from: string;
  to: string;
}

export interface UploadPlan {
  /** Value to pass as -world. */
  worldArg: string;
  ops: CopyOp[];
  /** Existing target entries the plan will replace (core snapshots them first). */
  replaces: string[];
  warnings: string[];
}

/**
 * Plans copying a world (e.g. a client's local world) into a server save dir.
 * The server must be stopped. `targetEntries` is the server's worlds_local
 * listing, so we can say what gets replaced.
 */
export function planWorldUpload(
  w: WorldInfo,
  sourceSaveDir: string,
  targetSaveDir: string,
  targetEntries: DirEntry[],
  platform: Platform,
  rename?: string,
): UploadPlan {
  const warnings: string[] = [];
  if (!w.complete) warnings.push('This world has no complete save yet; the server may generate a new world instead.');
  const name = rename ?? w.name;
  if (rename && w.format === 'legacy') warnings.push('Renaming a legacy world renames both files; the name inside the .fwl stays the old one (the game uses the file name).');
  const src = worldsDir(sourceSaveDir, platform);
  const dst = worldsDir(targetSaveDir, platform);
  const ops: CopyOp[] = [];
  const targetNames: string[] = [];
  if (w.format === 'folder') {
    ops.push({ kind: 'dir', from: joinPath(platform, src, w.entries[0]), to: joinPath(platform, dst, name) });
    targetNames.push(name);
  } else {
    for (const e of w.entries) {
      const ext = /\.(fwl|db)$/i.exec(e)?.[0] ?? '';
      ops.push({ kind: 'file', from: joinPath(platform, src, e), to: joinPath(platform, dst, name + ext) });
      targetNames.push(name + ext);
    }
  }
  const lower = new Set(targetEntries.map((e) => e.name.toLowerCase()));
  const replaces = targetNames.filter((n) => lower.has(n.toLowerCase()));
  // A legacy pair next to a folder world of the same name (or vice versa) confuses the game.
  if (w.format === 'folder' && (lower.has(`${name}.fwl`.toLowerCase()) || lower.has(`${name}.db`.toLowerCase()))) {
    warnings.push(`The server also has a legacy ${name}.fwl/.db; move it away so the game does not convert it over the uploaded world.`);
  }
  if (w.format === 'legacy' && lower.has(name.toLowerCase())) {
    warnings.push(`The server already has a 1.0 folder named ${name}; with both present it is unclear which one loads. Move one away first.`);
  }
  return { worldArg: name, ops, replaces, warnings };
}
