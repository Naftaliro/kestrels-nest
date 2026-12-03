// Builds and validates the dedicated server command line.
// Facts: "Valheim Dedicated Server Manual.pdf" + start_headless_server.bat
// shipped with app 896660, and the arg strings found in assembly_valheim.dll
// (build 27032955, Valheim 1.0.32). See docs/VALHEIM.md.

import { DEFAULT_SERVER_PORT, SERVER_EXE, VALHEIM_STEAM_APP_ID_ENV } from './constants';
import { doorstopArgs } from './bepinexPlanner';
import type { ValidationIssue } from './types';
import {
  MODIFIER_ARG_NAME,
  WORLD_MODIFIERS,
  isModifierValue,
  isSetKey,
  isWorldPreset,
  type WorldModifierKey,
  type WorldModifiers,
  type WorldPreset,
  type WorldSetKey,
} from './worldModifiers';

export interface ValheimServerProfile {
  /** Shown in the server browser. */
  name: string;
  /** Game port; the server also uses port+1 (Steam query). */
  port: number;
  /** World name; an existing world in <savedir>/worlds_local is loaded, otherwise a new one is generated. */
  world: string;
  /** Min 5 characters, must not be part of the server name. */
  password: string;
  /** -public 1 lists the server in the in-game browser. */
  public: boolean;
  /** -crossplay: PlayFab backend, relay, no port forwarding, Xbox/PC Game Pass players can join. */
  crossplay: boolean;
  /** Absolute path; defaults to the per-user Valheim folder when omitted. */
  saveDir?: string;
  /** Absolute path; strongly recommended so core can tail it. */
  logFile?: string;
  /** Unique id per server when several crossplay servers share a port and MAC. */
  instanceId?: string;
  /** Seconds between autosaves (default 1800). */
  saveIntervalSec?: number;
  /** Number of automatic backups kept (default 4). */
  backups?: number;
  /** Seconds before the first backup (default 7200). */
  backupShortSec?: number;
  /** Seconds between later backups (default 43200). */
  backupLongSec?: number;
  /**
   * 'keep' leaves the world's stored modifiers alone (no modifier args).
   * 'apply' makes these args authoritative: -resetmodifiers, then preset, modifiers, keys.
   */
  modifierMode?: 'keep' | 'apply';
  preset?: WorldPreset;
  modifiers?: WorldModifiers;
  setKeys?: WorldSetKey[];
  /** Extra raw args appended last (advanced users). */
  extraArgs?: string[];
}

export interface BuildLaunchOptions {
  platform: 'win32' | 'linux';
  /** Absolute server install dir (the folder that holds valheim_server.*). */
  serverDir: string;
  /** Load BepInEx. On Windows winhttp.dll does it automatically when present; false passes doorstop's disable switch. */
  modded?: boolean;
  /** Base env (usually process.env) used to extend LD_LIBRARY_PATH / LD_PRELOAD on Linux. */
  baseEnv?: Record<string, string | undefined>;
  /**
   * Mod profile folder holding BepInEx/ (r2modman style). With modded, BepInEx is loaded from
   * here instead of the server folder, so one server install can run several mod sets and
   * stays vanilla itself (only the doorstop proxy is in it).
   */
  profileDir?: string;
}

export interface ValheimLaunchSpec {
  exe: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** How core must stop the process to get a clean save. */
  stop: { method: 'ctrl-c'; note: string } | { method: 'sigint'; note: string };
  /** On Windows the server must own a console (not DETACHED_PROCESS) so Ctrl+C can be delivered. */
  needsOwnConsole: boolean;
}

const WINDOWS_BAD_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export const SERVER_DEFAULTS = {
  port: DEFAULT_SERVER_PORT,
  saveIntervalSec: 1800,
  backups: 4,
  backupShortSec: 7200,
  backupLongSec: 43200,
} as const;

export function defaultServerProfile(overrides: Partial<ValheimServerProfile> = {}): ValheimServerProfile {
  return {
    name: 'My Valheim server',
    port: DEFAULT_SERVER_PORT,
    world: 'Dedicated',
    password: '',
    public: false,
    crossplay: false,
    modifierMode: 'keep',
    ...overrides,
  };
}

export function validatePassword(password: string, serverName: string, isPublic: boolean): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (password.length === 0) {
    issues.push(
      isPublic
        ? { field: 'password', level: 'error', message: 'A public server needs a password (at least 5 characters).' }
        : { field: 'password', level: 'warning', message: 'No password: anyone who knows the address can join.' },
    );
    return issues;
  }
  if (password.length < 5) {
    issues.push({ field: 'password', level: 'error', message: 'The password must be at least 5 characters.' });
  }
  if (serverName.toLowerCase().includes(password.toLowerCase())) {
    issues.push({ field: 'password', level: 'error', message: 'The password must not be part of the server name.' });
  }
  if (/["\r\n]/.test(password)) {
    issues.push({ field: 'password', level: 'error', message: 'The password cannot contain quotes or line breaks.' });
  }
  if (/^\s|\s$/.test(password)) {
    issues.push({ field: 'password', level: 'warning', message: 'Leading or trailing spaces in the password are easy to get wrong when friends type it.' });
  }
  return issues;
}

export function validateWorldName(world: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const w = world.trim();
  if (!w) issues.push({ field: 'world', level: 'error', message: 'The world name is required.' });
  else {
    if (w !== world) issues.push({ field: 'world', level: 'error', message: 'The world name cannot start or end with spaces.' });
    if (WINDOWS_BAD_NAME_CHARS.test(w) || WINDOWS_RESERVED.test(w) || w.endsWith('.') || w === '..') {
      issues.push({ field: 'world', level: 'error', message: 'The world name is used as a folder name: no < > : " / \\ | ? * and no reserved names.' });
    }
    if (/^_/.test(w)) issues.push({ field: 'world', level: 'warning', message: 'Names starting with "_" can be confused with the save files inside a world folder.' });
    if (/_backup_/i.test(w)) issues.push({ field: 'world', level: 'error', message: 'The world name cannot contain "_backup_" (the game uses it for backups).' });
    if (w.length > 64) issues.push({ field: 'world', level: 'warning', message: 'Very long world names are awkward in the game UI.' });
  }
  return issues;
}

export function validateServerProfile(p: ValheimServerProfile): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const name = p.name ?? '';
  if (!name.trim()) issues.push({ field: 'name', level: 'error', message: 'The server name is required.' });
  if (/["\r\n]/.test(name)) issues.push({ field: 'name', level: 'error', message: 'The server name cannot contain quotes or line breaks.' });
  if (name.length > 64) issues.push({ field: 'name', level: 'warning', message: 'Long names get cut off in the server browser.' });

  if (!Number.isInteger(p.port) || p.port < 1024 || p.port > 65534) {
    issues.push({ field: 'port', level: 'error', message: 'The port must be a whole number from 1024 to 65534 (the server also uses port + 1).' });
  }

  issues.push(...validateWorldName(p.world ?? ''));
  issues.push(...validatePassword(p.password ?? '', name, p.public));

  const pathLike = (v: string | undefined, field: string) => {
    if (v === undefined) return;
    if (!v.trim()) issues.push({ field, level: 'error', message: 'Path cannot be empty.' });
    else if (!isAbsolutePath(v)) issues.push({ field, level: 'error', message: 'Use an absolute path.' });
    if (/["\r\n]/.test(v)) issues.push({ field, level: 'error', message: 'Path cannot contain quotes or line breaks.' });
  };
  pathLike(p.saveDir, 'saveDir');
  pathLike(p.logFile, 'logFile');

  const intField = (v: number | undefined, field: string, min: number, max: number, msg: string) => {
    if (v === undefined) return;
    if (!Number.isInteger(v) || v < min || v > max) issues.push({ field, level: 'error', message: msg });
  };
  intField(p.saveIntervalSec, 'saveIntervalSec', 60, 86400, 'Save interval must be 60 to 86400 seconds.');
  intField(p.backups, 'backups', 0, 100, 'Backups must be 0 to 100.');
  intField(p.backupShortSec, 'backupShortSec', 60, 7 * 86400, 'First backup interval must be 60 seconds to 7 days.');
  intField(p.backupLongSec, 'backupLongSec', 60, 30 * 86400, 'Backup interval must be 60 seconds to 30 days.');
  if (p.saveIntervalSec !== undefined && p.saveIntervalSec < 300) {
    issues.push({ field: 'saveIntervalSec', level: 'warning', message: 'Saving more often than every 5 minutes can cause lag spikes on big worlds.' });
  }

  if (p.instanceId !== undefined && !/^[A-Za-z0-9_-]{1,32}$/.test(p.instanceId)) {
    issues.push({ field: 'instanceId', level: 'error', message: 'Instance id: letters, digits, - and _ only (max 32).' });
  }
  if (p.instanceId !== undefined && !p.crossplay) {
    issues.push({ field: 'instanceId', level: 'warning', message: 'Instance id only matters for crossplay servers.' });
  }

  if (p.preset !== undefined && !isWorldPreset(p.preset)) {
    issues.push({ field: 'preset', level: 'error', message: `Unknown preset "${p.preset}".` });
  }
  for (const [k, v] of Object.entries(p.modifiers ?? {})) {
    if (!(k in WORLD_MODIFIERS)) issues.push({ field: `modifiers.${k}`, level: 'error', message: `Unknown world modifier "${k}".` });
    else if (v !== undefined && !isModifierValue(k as WorldModifierKey, v)) {
      issues.push({ field: `modifiers.${k}`, level: 'error', message: `"${v}" is not a valid value for ${k}.` });
    }
  }
  for (const k of p.setKeys ?? []) {
    if (!isSetKey(k)) issues.push({ field: 'setKeys', level: 'error', message: `Unknown world key "${k}".` });
  }
  if ((p.modifierMode ?? 'keep') === 'keep' && (p.preset || Object.keys(p.modifiers ?? {}).length || (p.setKeys ?? []).length)) {
    issues.push({ field: 'modifierMode', level: 'warning', message: 'World modifiers are set but modifier mode is "keep", so they will not be applied.' });
  }
  for (const a of p.extraArgs ?? []) {
    if (/^-(name|port|world|password|public|savedir|logfile|crossplay)$/i.test(a)) {
      issues.push({ field: 'extraArgs', level: 'error', message: `${a} is managed by the normal settings; remove it from extra args.` });
    }
  }
  return issues;
}

export function hasErrors(issues: ValidationIssue[]): boolean {
  return issues.some((i) => i.level === 'error');
}

/** Server args only (no exe). Order matters for modifiers: reset, preset, then single modifiers. */
export function buildServerArgs(p: ValheimServerProfile): string[] {
  const args = ['-nographics', '-batchmode', '-name', p.name, '-port', String(p.port), '-world', p.world];
  if (p.password) args.push('-password', p.password);
  args.push('-public', p.public ? '1' : '0');
  if (p.saveDir) args.push('-savedir', p.saveDir);
  if (p.logFile) args.push('-logFile', p.logFile);
  if (p.crossplay) args.push('-crossplay');
  if (p.instanceId) args.push('-instanceid', p.instanceId);
  if (p.saveIntervalSec !== undefined) args.push('-saveinterval', String(p.saveIntervalSec));
  if (p.backups !== undefined) args.push('-backups', String(p.backups));
  if (p.backupShortSec !== undefined) args.push('-backupshort', String(p.backupShortSec));
  if (p.backupLongSec !== undefined) args.push('-backuplong', String(p.backupLongSec));
  if ((p.modifierMode ?? 'keep') === 'apply') {
    args.push('-resetmodifiers');
    if (p.preset && p.preset !== 'normal') args.push('-preset', p.preset);
    for (const key of Object.keys(WORLD_MODIFIERS) as WorldModifierKey[]) {
      const v = p.modifiers?.[key];
      if (v && v !== 'normal') args.push('-modifier', MODIFIER_ARG_NAME[key].toLowerCase(), v.toLowerCase());
    }
    for (const k of p.setKeys ?? []) args.push('-setkey', k.toLowerCase());
  }
  if (p.extraArgs?.length) args.push(...p.extraArgs);
  return args;
}

/** Full launch spec for core's process supervisor. Throws on validation errors. */
export function buildLaunch(p: ValheimServerProfile, o: BuildLaunchOptions): ValheimLaunchSpec {
  const issues = validateServerProfile(p);
  if (hasErrors(issues)) {
    throw new Error('Invalid server profile: ' + issues.filter((i) => i.level === 'error').map((i) => `${i.field}: ${i.message}`).join('; '));
  }
  const sep = o.platform === 'win32' ? '\\' : '/';
  const dir = o.serverDir.replace(/[\\/]+$/, '');
  const exe = dir + sep + SERVER_EXE[o.platform];
  const args = buildServerArgs(p);
  const env: Record<string, string> = { SteamAppId: VALHEIM_STEAM_APP_ID_ENV };

  if (o.platform === 'linux') {
    const base = o.baseEnv ?? {};
    const ld = ['./linux64'];
    if (o.modded) {
      // Mirrors BepInExPack_Valheim/start_server_bepinex.sh
      env.DOORSTOP_ENABLED = '1';
      env.DOORSTOP_TARGET_ASSEMBLY = o.profileDir
        ? [o.profileDir.replace(/\/+$/, ''), 'BepInEx', 'core', 'BepInEx.Preloader.dll'].join('/')
        : './BepInEx/core/BepInEx.Preloader.dll';
      ld.unshift('./doorstop_libs');
      env.LD_PRELOAD = ['libdoorstop_x64.so', base.LD_PRELOAD].filter(Boolean).join(':');
    }
    env.LD_LIBRARY_PATH = [...ld, base.LD_LIBRARY_PATH].filter(Boolean).join(':');
    return {
      exe, args, cwd: dir, env, needsOwnConsole: false,
      stop: { method: 'sigint', note: 'Send SIGINT (like Ctrl+C), wait for exit (the world saves first), SIGKILL only after a timeout.' },
    };
  }
  if (o.modded === false) {
    // Doorstop 4 (shipped in BepInExPack_Valheim) honours this switch, so a vanilla
    // run works without deleting winhttp.dll. Harmless when BepInEx is not installed.
    args.push('--doorstop-enabled', 'false');
  } else if (o.modded && o.profileDir) {
    args.push(...doorstopArgs(o.profileDir, 'win32'));
  }
  return {
    exe, args, cwd: dir, env, needsOwnConsole: true,
    stop: {
      method: 'ctrl-c',
      note: 'Attach to the server console and send CTRL_C_EVENT (GenerateConsoleCtrlEvent). Closing the window or killing skips the save.',
    },
  };
}

/** Same args with the password replaced, for logs and UI. */
export function redactArgs(args: string[]): string[] {
  const out = [...args];
  for (let i = 0; i < out.length - 1; i++) if (out[i].toLowerCase() === '-password') out[i + 1] = '********';
  return out;
}

export interface PortSpec {
  port: number;
  protocol: 'udp' | 'tcp';
  purpose: string;
  forwardNeeded: boolean;
}

/** Ports to show / forward. With crossplay the PlayFab relay is used and nothing must be forwarded. */
export function serverPorts(p: Pick<ValheimServerProfile, 'port' | 'crossplay'>): PortSpec[] {
  const fwd = !p.crossplay;
  return [
    { port: p.port, protocol: 'udp', purpose: 'Game traffic', forwardNeeded: fwd },
    { port: p.port + 1, protocol: 'udp', purpose: 'Steam server query / browser', forwardNeeded: fwd },
  ];
}

function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');
}
