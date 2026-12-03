// r2modman / Thunderstore Mod Manager / Gale profile codes and .r2z files.
//
// Format (from r2modman src/r2mm/mods/ProfileModList.ts, ProfileImportExport.ts,
// utils/ProfileUtils.ts and Thunderstore django/thunderstore/modpacks, 2026-12-03):
//  - A profile export is a zip (".r2z") holding:
//      export.r2x       YAML: { profileName: string, mods: [{ name: "Owner-Name",
//                         version: { major, minor, patch }, enabled: bool }] }
//      config/...       the profile's BepInEx/config folder
//      <other paths>    every .cfg/.txt/.json/.yml/.yaml/.ini elsewhere in the profile
//                       (plugin manifest.json files and mods.yml excluded)
//  - A profile CODE is that zip, base64 encoded, prefixed with "#r2modman\n",
//    POSTed as the raw body (Content-Type: application/octet-stream) to
//      https://thunderstore.io/api/experimental/legacyprofile/create/  -> {"key": "<uuid>"}
//    and fetched back with
//      GET https://thunderstore.io/api/experimental/legacyprofile/get/<key>/  (302 to CDN)
//  - Server side: create is throttled to 6/minute, uploads are de-duplicated by sha256,
//    r2modman refuses codes for zips over 20 MB. Keys are ULID-based UUIDs.
//  - On import r2modman skips export.r2x and mods.yml, puts "config/..." under
//    BepInEx/config and blocks executable extensions.

import { safeRelativePath, readZipEntry, listZip, writeZip, type ZipWriteEntry } from './zip';
import { parseDependencyString } from './thunderstore';

export const PROFILE_CODE_PREFIX = '#r2modman';
export const PROFILE_API = {
  create: 'https://thunderstore.io/api/experimental/legacyprofile/create/',
  get: (key: string) => `https://thunderstore.io/api/experimental/legacyprofile/get/${encodeURIComponent(key)}/`,
};
/** r2modman's MAX_EXPORT_AS_CODE_SIZE. */
export const MAX_PROFILE_CODE_ZIP_BYTES = 20_000_000;
/** r2modman's SUPPORTED_CONFIG_FILE_EXTENSIONS. */
export const PROFILE_CONFIG_EXTENSIONS = ['.cfg', '.txt', '.json', '.yml', '.yaml', '.ini'];
/** r2modman's blocked extensions on import (we additionally require an allowed extension). */
export const PROFILE_BLOCKED_EXTENSIONS = [
  '.dll', '.exe', '.scr', '.com', '.pif', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta',
  '.msi', '.msix', '.sys', '.drv', '.cpl', '.ocx', '.lnk', '.reg', '.inf',
];

export interface ProfileMod {
  /** "Owner-Name" */
  fullName: string;
  /** "major.minor.patch" */
  version: string;
  enabled: boolean;
}

export interface ProfileFile {
  /** Path relative to the profile root, e.g. "BepInEx/config/foo.cfg". */
  path: string;
  data: Uint8Array;
}

export interface Profile {
  name: string;
  mods: ProfileMod[];
  files: ProfileFile[];
}

// ------------------------------------------------------------------ keys and codes

export function isProfileKey(key: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key.trim());
}

export function encodeProfilePayload(zip: Uint8Array): string {
  if (zip.length > MAX_PROFILE_CODE_ZIP_BYTES) throw new Error(`Profile is ${zip.length} bytes; codes are limited to ${MAX_PROFILE_CODE_ZIP_BYTES}`);
  return `${PROFILE_CODE_PREFIX}\n${Buffer.from(zip).toString('base64')}`;
}

export function decodeProfilePayload(text: string): Uint8Array {
  if (!text.startsWith(PROFILE_CODE_PREFIX)) throw new Error('Not an r2modman profile (missing #r2modman header)');
  const b64 = text.slice(PROFILE_CODE_PREFIX.length).trim();
  if (!/^[A-Za-z0-9+/=\r\n]*$/.test(b64)) throw new Error('Profile data is not base64');
  if (b64.length > (MAX_PROFILE_CODE_ZIP_BYTES * 4) / 3 + 16) throw new Error('Profile data too large');
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

// ------------------------------------------------------------------ export.r2x (YAML subset)

function yamlString(s: string): string {
  return /^[A-Za-z0-9_][A-Za-z0-9_ .()-]*$/.test(s) && !/^(true|false|null|yes|no|~)$/i.test(s) && !/^[\d.]+$/.test(s) && !/ $/.test(s)
    ? s
    : JSON.stringify(s);
}

/** Same shape as r2modman's yaml.stringify(ExportFormat). */
export function buildExportR2x(name: string, mods: ProfileMod[]): string {
  const lines = [`profileName: ${yamlString(name)}`];
  if (!mods.length) lines.push('mods: []');
  else {
    lines.push('mods:');
    for (const m of mods) {
      const [major, minor, patch] = m.version.split('.').map((x) => parseInt(x, 10) || 0);
      lines.push(`  - name: ${yamlString(m.fullName)}`, '    version:', `      major: ${major}`, `      minor: ${minor ?? 0}`, `      patch: ${patch ?? 0}`, `    enabled: ${m.enabled ? 'true' : 'false'}`);
    }
  }
  return lines.join('\n') + '\n';
}

function yamlScalar(raw: string): string | number | boolean | null {
  const v = raw.replace(/\s+#.*$/, '').trim();
  if (v.startsWith('"')) return JSON.parse(v) as string;
  if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  if (/^(true|yes)$/i.test(v)) return true;
  if (/^(false|no)$/i.test(v)) return false;
  if (/^(null|~|)$/i.test(v)) return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

/**
 * Parses export.r2x. Handles the block YAML r2modman/Gale write and JSON
 * (valid YAML). Unknown keys are ignored.
 */
export function parseExportR2x(text: string): { name: string; mods: ProfileMod[] } {
  const t = text.replace(/^﻿/, '');
  if (t.trim().startsWith('{')) {
    const j = JSON.parse(t) as { profileName?: unknown; mods?: Array<{ name: string; version: { major: number; minor: number; patch: number } | string; enabled?: boolean }> };
    if (typeof j.profileName !== 'string' || !Array.isArray(j.mods)) throw new Error('export.r2x is missing profileName or mods');
    return { name: j.profileName, mods: j.mods.map((m) => toMod(m.name, typeof m.version === 'string' ? m.version : `${m.version.major}.${m.version.minor}.${m.version.patch}`, m.enabled)) };
  }
  let name: string | undefined;
  let modsSeen = false;
  const mods: ProfileMod[] = [];
  let cur: { name?: string; major?: number; minor?: number; patch?: number; enabled?: boolean; versionStr?: string } | null = null;
  let inVersion = false;
  const flush = () => {
    if (cur?.name) {
      const v = cur.versionStr ?? `${cur.major ?? 0}.${cur.minor ?? 0}.${cur.patch ?? 0}`;
      mods.push(toMod(cur.name, v, cur.enabled));
    }
    cur = null;
  };
  for (const raw of t.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    let line = raw.trim();
    if (indent === 0 && !(modsSeen && (line === '-' || line.startsWith('- ')))) {
      flush();
      inVersion = false;
      const m = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
      if (!m) continue;
      if (m[1] === 'profileName') name = String(yamlScalar(m[2]) ?? '');
      if (m[1] === 'mods') { modsSeen = true; if (m[2].trim() === '[]') continue; }
      continue;
    }
    if (line.startsWith('- ')) {
      flush();
      cur = {};
      inVersion = false;
      line = line.slice(2).trim();
    } else if (line === '-') { flush(); cur = {}; inVersion = false; continue; }
    if (!cur) continue;
    const kv = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, k, v] = kv;
    if (k === 'version') {
      if (v.trim()) { cur.versionStr = String(yamlScalar(v)); inVersion = false; } else inVersion = true;
      continue;
    }
    if (inVersion && (k === 'major' || k === 'minor' || k === 'patch')) { cur[k] = Number(yamlScalar(v)) || 0; continue; }
    inVersion = false;
    if (k === 'name') cur.name = String(yamlScalar(v));
    else if (k === 'enabled') cur.enabled = yamlScalar(v) !== false;
  }
  flush();
  if (name === undefined) throw new Error('export.r2x is missing profileName');
  if (!modsSeen) throw new Error('export.r2x is missing mods');
  return { name, mods };
}

function toMod(fullName: string, version: string, enabled: boolean | undefined): ProfileMod {
  const ref = parseDependencyString(fullName);
  if (!ref || ref.version) throw new Error(`Bad mod name in profile: ${fullName}`);
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Bad version for ${fullName}: ${version}`);
  return { fullName: ref.fullName, version, enabled: enabled === undefined ? true : enabled };
}

// ------------------------------------------------------------------ .r2z zip

function hasExt(p: string, exts: string[]): boolean {
  const l = p.toLowerCase();
  return exts.some((e) => l.endsWith(e));
}

/** Which profile files belong in an export (same filter as r2modman's createExport). */
export function isExportableProfileFile(relPath: string): boolean {
  const p = relPath.replace(/\\/g, '/');
  const l = p.toLowerCase();
  if (!hasExt(l, PROFILE_CONFIG_EXTENSIONS) || l.endsWith('mods.yml')) return false;
  if (l.startsWith('_state/') || l.startsWith('dotnet/')) return false;
  // plugin manifests are package metadata, not config
  if (/^bepinex\/plugins\/[^/]+\/manifest\.json$/.test(l)) return false;
  return true;
}

export function buildProfileZip(p: Profile): Uint8Array {
  const entries: ZipWriteEntry[] = [{ name: 'export.r2x', data: new TextEncoder().encode(buildExportR2x(p.name, p.mods)) }];
  const seen = new Set<string>(['export.r2x']);
  for (const f of p.files) {
    const rel = safeRelativePath(f.path);
    if (!rel || !isExportableProfileFile(rel)) continue;
    const name = /^bepinex\/config\//i.test(rel) ? `config/${rel.slice('BepInEx/config/'.length)}` : rel;
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    entries.push({ name, data: f.data });
  }
  return writeZip(entries);
}

export interface ReadProfileResult extends Profile {
  /** Entries we refused (unsafe path, blocked or non-config extension). */
  skipped: Array<{ entry: string; reason: string }>;
}

export function readProfileZip(zip: Uint8Array): ReadProfileResult {
  const entries = listZip(zip, { maxTotalBytes: 200 * 1024 * 1024, maxEntries: 20000 });
  const r2x = entries.find((e) => e.name.toLowerCase() === 'export.r2x');
  if (!r2x) throw new Error('Not a profile export (export.r2x missing)');
  const { name, mods } = parseExportR2x(new TextDecoder().decode(readZipEntry(zip, r2x)));
  const files: ProfileFile[] = [];
  const skipped: ReadProfileResult['skipped'] = [];
  for (const e of entries) {
    if (e.isDirectory || e === r2x || e.name.toLowerCase() === 'mods.yml') continue;
    const rel = safeRelativePath(e.name);
    if (!rel) { skipped.push({ entry: e.name, reason: 'unsafe path' }); continue; }
    if (hasExt(rel, PROFILE_BLOCKED_EXTENSIONS)) { skipped.push({ entry: e.name, reason: 'blocked file type' }); continue; }
    if (!hasExt(rel, PROFILE_CONFIG_EXTENSIONS)) { skipped.push({ entry: e.name, reason: 'not a config file' }); continue; }
    const target = /^config\//i.test(rel) ? `BepInEx/${rel}` : rel;
    files.push({ path: target, data: readZipEntry(zip, e) });
  }
  return { name, mods, files, skipped };
}

// ------------------------------------------------------------------ network helpers (core supplies fetch)

export interface ProfileHttp {
  (url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: Uint8Array | string; maxBytes?: number }): Promise<{ status: number; body: Uint8Array }>;
}

/** Downloads and parses a friend's profile code. Network: one GET (plus the CDN redirect). */
export async function importProfileCode(http: ProfileHttp, key: string, userAgent: string): Promise<ReadProfileResult> {
  const k = key.trim();
  if (!isProfileKey(k)) throw new Error('That does not look like a profile code');
  const res = await http(PROFILE_API.get(k), { method: 'GET', headers: { 'User-Agent': userAgent }, maxBytes: Math.ceil(MAX_PROFILE_CODE_ZIP_BYTES * 1.4) });
  if (res.status === 404) throw new Error('Profile code not found (expired or mistyped)');
  if (res.status === 429) throw new Error('Thunderstore is rate limiting; try again in a minute');
  if (res.status !== 200) throw new Error(`Profile download failed: HTTP ${res.status}`);
  return readProfileZip(decodeProfilePayload(new TextDecoder().decode(res.body)));
}

/** Uploads a profile to Thunderstore and returns the code. Only call on an explicit user action. */
export async function exportProfileCode(http: ProfileHttp, profile: Profile, userAgent: string): Promise<string> {
  const payload = encodeProfilePayload(buildProfileZip(profile));
  const res = await http(PROFILE_API.create, { method: 'POST', headers: { 'User-Agent': userAgent, 'Content-Type': 'application/octet-stream' }, body: payload, maxBytes: 4096 });
  if (res.status === 429) throw new Error('Thunderstore allows 6 profile uploads per minute; try again shortly');
  if (res.status !== 200) throw new Error(`Profile upload failed: HTTP ${res.status}`);
  const j = JSON.parse(new TextDecoder().decode(res.body)) as { key?: string };
  if (!j.key || !isProfileKey(j.key)) throw new Error('Unexpected response from Thunderstore');
  return j.key;
}

/** Roots for resolveDependencies(mode 'exact') from a profile: enabled mods with their pinned versions. */
export function profileToRoots(p: Pick<Profile, 'mods'>): string[] {
  return p.mods.filter((m) => m.enabled).map((m) => `${m.fullName}-${m.version}`);
}
