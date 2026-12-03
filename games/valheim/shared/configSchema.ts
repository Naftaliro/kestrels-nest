// Schema for the shared, schema-driven settings editor in core. The values map
// 1:1 onto ValheimServerProfile (serverArgs.ts); Valheim has no server config
// file, everything is a command-line argument.

import { SERVER_DEFAULTS, defaultServerProfile, validateServerProfile, type ValheimServerProfile } from './serverArgs';
import type { ConfigField, ConfigSchema, ValidationIssue } from './types';
import {
  MODIFIER_LABELS,
  PRESET_LABELS,
  SETKEY_LABELS,
  VALUE_LABELS,
  WORLD_MODIFIERS,
  WORLD_PRESETS,
  WORLD_SETKEYS,
  type WorldModifierKey,
} from './worldModifiers';

const modifierField = (key: WorldModifierKey, help: string): ConfigField => ({
  key: `modifiers.${key}`,
  label: MODIFIER_LABELS[key],
  help,
  type: 'enum',
  options: ['normal', ...WORLD_MODIFIERS[key]].map((v) => ({ value: v, label: VALUE_LABELS[v] ?? v })),
  default: 'normal',
  side: 'server',
  category: 'world',
  visibleWhen: { key: 'modifierMode', equals: 'apply' },
});

export const SERVER_SCHEMA: ConfigSchema = {
  id: 'valheim.server',
  title: 'Valheim dedicated server',
  categories: [
    { id: 'basics', label: 'Basics' },
    { id: 'world', label: 'World modifiers', help: 'Same options as the in-game "World modifiers" screen. They are stored in the world, so "Keep" leaves whatever the world already has.' },
    { id: 'saves', label: 'Saving and backups' },
    { id: 'advanced', label: 'Advanced' },
  ],
  fields: [
    { key: 'name', label: 'Server name', help: 'Shown in the server browser.', type: 'string', default: 'My Valheim server', side: 'server', category: 'basics' },
    { key: 'world', label: 'World', help: 'Loads this world from the save folder, or creates it if it does not exist.', type: 'string', default: 'Dedicated', side: 'server', category: 'basics' },
    { key: 'password', label: 'Password', help: 'At least 5 characters and not part of the server name.', type: 'password', default: '', side: 'server', category: 'basics', secret: true },
    { key: 'crossplay', label: 'Crossplay', help: 'Lets Xbox / PC Game Pass / other platforms join and needs no port forwarding (relay). Friends join with the join code or your public IP; LAN IPs do not work.', type: 'bool', default: false, side: 'server', category: 'basics' },
    { key: 'public', label: 'List in server browser', help: 'Off: friends join by IP (or join code with crossplay).', type: 'bool', default: false, side: 'server', category: 'basics' },
    { key: 'port', label: 'Port', help: 'UDP; the server also uses port + 1. Forward both unless crossplay is on.', type: 'int', range: { min: 1024, max: 65534 }, default: SERVER_DEFAULTS.port, side: 'server', category: 'basics' },

    {
      key: 'modifierMode', label: 'World modifiers', type: 'enum', default: 'keep', side: 'server', category: 'world',
      options: [
        { value: 'keep', label: 'Keep what the world has', help: 'No modifier arguments are passed.' },
        { value: 'apply', label: 'Set them here', help: 'Resets the world\'s modifiers and applies the ones below on every start.' },
      ],
    },
    {
      key: 'preset', label: 'Preset', help: 'Applied first; individual modifiers below override it.', type: 'enum', default: 'normal', side: 'server', category: 'world',
      options: WORLD_PRESETS.map((p) => ({ value: p, label: PRESET_LABELS[p] })), visibleWhen: { key: 'modifierMode', equals: 'apply' },
    },
    modifierField('combat', 'Enemy damage and toughness.'),
    modifierField('deathpenalty', 'What you lose when you die.'),
    modifierField('resources', 'Drop rates from mining, chopping and enemies.'),
    modifierField('raids', 'How often base raids happen.'),
    modifierField('portals', 'Casual lets metals and other restricted items through portals.'),
    {
      key: 'setKeys', label: 'Extra rules', type: 'multiEnum', default: [], side: 'server', category: 'world',
      options: WORLD_SETKEYS.map((k) => ({ value: k, label: SETKEY_LABELS[k].label, help: SETKEY_LABELS[k].help })),
      visibleWhen: { key: 'modifierMode', equals: 'apply' },
    },

    { key: 'saveIntervalSec', label: 'Autosave every (seconds)', type: 'int', range: { min: 60, max: 86400, step: 60 }, default: SERVER_DEFAULTS.saveIntervalSec, side: 'server', category: 'saves' },
    { key: 'backups', label: 'Automatic backups kept', help: 'The game\'s own world backups, written next to the world. The app\'s snapshots are separate.', type: 'int', range: { min: 0, max: 100 }, default: SERVER_DEFAULTS.backups, side: 'server', category: 'saves' },
    { key: 'backupShortSec', label: 'First backup after (seconds)', type: 'int', range: { min: 60, max: 604800, step: 60 }, default: SERVER_DEFAULTS.backupShortSec, side: 'server', category: 'saves', advanced: true },
    { key: 'backupLongSec', label: 'Later backups every (seconds)', type: 'int', range: { min: 60, max: 2592000, step: 60 }, default: SERVER_DEFAULTS.backupLongSec, side: 'server', category: 'saves', advanced: true },

    { key: 'instanceId', label: 'Crossplay instance id', help: 'Only needed when running several crossplay servers on one port and machine.', type: 'string', side: 'server', category: 'advanced', advanced: true, visibleWhen: { key: 'crossplay', equals: true } },
    { key: 'saveDir', label: 'Save folder', help: 'Where worlds and admin/ban/permit lists live. Empty = the per-user Valheim folder.', type: 'path', side: 'server', category: 'advanced', advanced: true },
    { key: 'extraArgs', label: 'Extra arguments', help: 'Passed as-is after everything else, one per line.', type: 'string', side: 'server', category: 'advanced', advanced: true },
  ],
};

export type SchemaValues = Record<string, string | number | boolean | string[] | undefined>;

/** Flattens a profile into schema values (modifiers.* keys). */
export function valuesFromProfile(p: ValheimServerProfile): SchemaValues {
  const v: SchemaValues = {
    name: p.name, world: p.world, password: p.password, crossplay: p.crossplay, public: p.public, port: p.port,
    modifierMode: p.modifierMode ?? 'keep', preset: p.preset ?? 'normal', setKeys: p.setKeys ?? [],
    saveIntervalSec: p.saveIntervalSec ?? SERVER_DEFAULTS.saveIntervalSec,
    backups: p.backups ?? SERVER_DEFAULTS.backups,
    backupShortSec: p.backupShortSec ?? SERVER_DEFAULTS.backupShortSec,
    backupLongSec: p.backupLongSec ?? SERVER_DEFAULTS.backupLongSec,
    instanceId: p.instanceId, saveDir: p.saveDir, extraArgs: p.extraArgs?.join('\n'),
  };
  for (const k of Object.keys(WORLD_MODIFIERS) as WorldModifierKey[]) v[`modifiers.${k}`] = p.modifiers?.[k] ?? 'normal';
  return v;
}

/** Builds a profile from schema values. Values equal to the game's defaults are left out so args stay short. */
export function profileFromValues(v: SchemaValues, base: Partial<ValheimServerProfile> = {}): ValheimServerProfile {
  const str = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : undefined);
  const num = (k: string) => (v[k] === undefined || v[k] === '' ? undefined : Number(v[k]));
  const p = defaultServerProfile({
    ...base,
    name: str('name') ?? base.name,
    world: str('world') ?? base.world,
    password: str('password') ?? '',
    crossplay: v.crossplay === true,
    public: v.public === true,
    port: num('port') ?? SERVER_DEFAULTS.port,
    modifierMode: v.modifierMode === 'apply' ? 'apply' : 'keep',
  });
  const optInt = (k: 'saveIntervalSec' | 'backups' | 'backupShortSec' | 'backupLongSec') => {
    const n = num(k);
    if (n !== undefined && n !== SERVER_DEFAULTS[k]) p[k] = n;
  };
  optInt('saveIntervalSec');
  optInt('backups');
  optInt('backupShortSec');
  optInt('backupLongSec');
  if (str('instanceId')) p.instanceId = str('instanceId');
  if (str('saveDir')) p.saveDir = str('saveDir');
  const extra = str('extraArgs')?.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (extra?.length) p.extraArgs = extra;
  if (p.modifierMode === 'apply') {
    const preset = str('preset');
    if (preset && preset !== 'normal') p.preset = preset as ValheimServerProfile['preset'];
    const mods: Record<string, string> = {};
    for (const k of Object.keys(WORLD_MODIFIERS)) {
      const val = str(`modifiers.${k}`);
      if (val && val !== 'normal') mods[k] = val;
    }
    if (Object.keys(mods).length) p.modifiers = mods as ValheimServerProfile['modifiers'];
    const keys = Array.isArray(v.setKeys) ? (v.setKeys as string[]) : [];
    if (keys.length) p.setKeys = keys as ValheimServerProfile['setKeys'];
  }
  return p;
}

export function validateValues(v: SchemaValues): ValidationIssue[] {
  return validateServerProfile(profileFromValues(v));
}

/**
 * Settings that are safe to put in a share code for friends (no password,
 * no local paths). The host decides separately whether to include the password.
 */
export function shareableServerInfo(p: ValheimServerProfile): { name: string; port: number; crossplay: boolean; world: string; modifiers?: ValheimServerProfile['modifiers']; preset?: string; setKeys?: string[] } {
  return {
    name: p.name, port: p.port, crossplay: p.crossplay, world: p.world,
    ...(p.modifierMode === 'apply' ? { preset: p.preset, modifiers: p.modifiers, setKeys: p.setKeys } : {}),
  };
}
