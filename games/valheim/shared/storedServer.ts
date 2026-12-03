// A Valheim server as the app keeps it: one JSON file per server (servers/<id>/server.json).
// Valheim has no server config file, everything is a command-line argument, so this file
// IS the server's settings: the Configs tab edits it through the core's schema editor (flat
// JSON codec, "modifiers.combat"-style keys one level deep), and every start builds the
// command line from it. Pure: the main side reads and writes the file.

import { DEFAULT_SERVER_PORT } from './constants';
import { SERVER_DEFAULTS, type ValheimServerProfile } from './serverArgs';
import { WORLD_MODIFIERS, WORLD_PRESETS, WORLD_SETKEYS, isModifierValue, type WorldModifierKey, type WorldPreset, type WorldSetKey } from './worldModifiers';

export interface SnapshotSettings {
  /** Minutes between snapshots while players are online (0 = only on stop). */
  everyMinutes: number;
  keepLast: number;
  dailyDays: number;
}

export interface StoredServer {
  id: string;
  /** The dedicated server's install folder (shared by servers that use the same one). */
  installDir: string;
  /** Load the server's mod set (its own mod profile). false = vanilla. */
  modded: boolean;
  createdAt: string;
  snapshots: SnapshotSettings;
  name: string;
  world: string;
  password: string;
  crossplay: boolean;
  public: boolean;
  port: number;
  modifierMode: 'keep' | 'apply';
  preset: WorldPreset;
  /** Always all five keys, so the flat JSON editor finds them. */
  modifiers: Record<WorldModifierKey, string>;
  setKeys: WorldSetKey[];
  saveIntervalSec: number;
  backups: number;
  backupShortSec: number;
  backupLongSec: number;
  instanceId: string;
  extraArgs: string[];
  /** Empty: the server's own folder in the app's data. */
  saveDir: string;
}

export const SNAPSHOT_DEFAULTS: SnapshotSettings = { everyMinutes: 30, keepLast: 24, dailyDays: 7 };

export function isServerId(id: unknown): id is string {
  return typeof id === 'string' && /^s-[a-z0-9]{6,16}$/.test(id);
}

export function newServer(id: string, installDir: string, input: Partial<StoredServer> = {}, now = new Date()): StoredServer {
  return normalizeServer({
    id, installDir, modded: false, createdAt: now.toISOString(),
    name: 'My Valheim server', world: 'MyWorld', password: '',
    // crossplay on: no port forwarding, Xbox and Game Pass friends can join
    crossplay: true, public: false, port: DEFAULT_SERVER_PORT,
    ...input,
  });
}

const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : d);
const int = (v: unknown, d: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isInteger(n) ? n : d;
};
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v.trim() ? v.split(',') : []).map((x) => x.trim()).filter(Boolean);

/** A stored server from whatever was in the file (missing or broken values get defaults). */
export function normalizeServer(raw: unknown): StoredServer {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mods = (r.modifiers && typeof r.modifiers === 'object' ? r.modifiers : {}) as Record<string, unknown>;
  const modifiers = {} as Record<WorldModifierKey, string>;
  for (const k of Object.keys(WORLD_MODIFIERS) as WorldModifierKey[]) {
    const v = str(mods[k], 'normal');
    modifiers[k] = v === 'normal' || isModifierValue(k, v) ? v : 'normal';
  }
  const snap = (r.snapshots && typeof r.snapshots === 'object' ? r.snapshots : {}) as Record<string, unknown>;
  const preset = str(r.preset, 'normal');
  return {
    id: str(r.id, ''),
    installDir: str(r.installDir, ''),
    modded: bool(r.modded, false),
    createdAt: str(r.createdAt, new Date(0).toISOString()),
    snapshots: {
      everyMinutes: Math.max(0, Math.min(24 * 60, int(snap.everyMinutes, SNAPSHOT_DEFAULTS.everyMinutes))),
      keepLast: Math.max(1, Math.min(500, int(snap.keepLast, SNAPSHOT_DEFAULTS.keepLast))),
      dailyDays: Math.max(0, Math.min(365, int(snap.dailyDays, SNAPSHOT_DEFAULTS.dailyDays))),
    },
    name: str(r.name, 'My Valheim server'),
    world: str(r.world, 'MyWorld'),
    password: str(r.password, ''),
    crossplay: bool(r.crossplay, true),
    public: bool(r.public, false),
    port: int(r.port, DEFAULT_SERVER_PORT),
    modifierMode: r.modifierMode === 'apply' ? 'apply' : 'keep',
    preset: (WORLD_PRESETS as readonly string[]).includes(preset) ? (preset as WorldPreset) : 'normal',
    modifiers,
    setKeys: list(r.setKeys).filter((k): k is WorldSetKey => (WORLD_SETKEYS as readonly string[]).includes(k)),
    saveIntervalSec: int(r.saveIntervalSec, SERVER_DEFAULTS.saveIntervalSec),
    backups: int(r.backups, SERVER_DEFAULTS.backups),
    backupShortSec: int(r.backupShortSec, SERVER_DEFAULTS.backupShortSec),
    backupLongSec: int(r.backupLongSec, SERVER_DEFAULTS.backupLongSec),
    instanceId: str(r.instanceId, ''),
    extraArgs: list(r.extraArgs),
    saveDir: str(r.saveDir, ''),
  };
}

/** What the command-line builder takes. Paths come from the app (save folder, log file). */
export function toValheimProfile(s: StoredServer, paths: { saveDir: string; logFile: string }): ValheimServerProfile {
  const p: ValheimServerProfile = {
    name: s.name, world: s.world, password: s.password, public: s.public, crossplay: s.crossplay, port: s.port,
    saveDir: paths.saveDir, logFile: paths.logFile, modifierMode: s.modifierMode,
  };
  if (s.instanceId) p.instanceId = s.instanceId;
  if (s.saveIntervalSec !== SERVER_DEFAULTS.saveIntervalSec) p.saveIntervalSec = s.saveIntervalSec;
  if (s.backups !== SERVER_DEFAULTS.backups) p.backups = s.backups;
  if (s.backupShortSec !== SERVER_DEFAULTS.backupShortSec) p.backupShortSec = s.backupShortSec;
  if (s.backupLongSec !== SERVER_DEFAULTS.backupLongSec) p.backupLongSec = s.backupLongSec;
  if (s.extraArgs.length) p.extraArgs = [...s.extraArgs];
  if (s.modifierMode === 'apply') {
    if (s.preset !== 'normal') p.preset = s.preset;
    const mods: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.modifiers)) if (v && v !== 'normal') mods[k] = v;
    if (Object.keys(mods).length) p.modifiers = mods as ValheimServerProfile['modifiers'];
    if (s.setKeys.length) p.setKeys = [...s.setKeys];
  }
  return p;
}

/** The fields a user may change from the window (the rest is the app's). */
export const EDITABLE_KEYS = [
  'name', 'world', 'password', 'crossplay', 'public', 'port', 'modifierMode', 'preset', 'modifiers', 'setKeys',
  'saveIntervalSec', 'backups', 'backupShortSec', 'backupLongSec', 'instanceId', 'extraArgs', 'snapshots', 'modded',
] as const;

export function applyEdit(s: StoredServer, patch: unknown): StoredServer {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const k of EDITABLE_KEYS) if (k in p) picked[k] = p[k];
  if (picked.modifiers && typeof picked.modifiers === 'object') picked.modifiers = { ...s.modifiers, ...(picked.modifiers as object) };
  if (picked.snapshots && typeof picked.snapshots === 'object') picked.snapshots = { ...s.snapshots, ...(picked.snapshots as object) };
  return normalizeServer({ ...s, ...picked, id: s.id, installDir: s.installDir, createdAt: s.createdAt });
}

/** Without the password, for the window lists and diagnostics. */
export function publicView(s: StoredServer): Omit<StoredServer, 'password'> & { hasPassword: boolean } {
  const { password, ...rest } = s;
  return { ...rest, hasPassword: !!password };
}
