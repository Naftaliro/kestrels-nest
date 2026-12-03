// Valheim's settings as the core's form editor sees them (shared/config/schema.ts):
//  - the server: its server.json (flat JSON, "modifiers.combat" one level deep)
//  - a mod's BepInEx .cfg: fields from the file's own comments ("# Setting type: Boolean",
//    "# Acceptable values: ...", ranges), read and written by bepinexCfg.ts so comments,
//    order and line endings stay as they were.
// Pure.

import type { ConfigField, ConfigSchema } from '../../../shared/config/schema';
import type { ConfigCodec } from '../../../shared/config/formats';
import { SERVER_DEFAULTS } from './serverArgs';
import { MODIFIER_LABELS, PRESET_LABELS, SETKEY_LABELS, VALUE_LABELS, WORLD_MODIFIERS, WORLD_PRESETS, WORLD_SETKEYS, type WorldModifierKey } from './worldModifiers';
import { SNAPSHOT_DEFAULTS } from './storedServer';


const modifier = (key: WorldModifierKey, help: string): ConfigField => ({
  key: `modifiers.${key}`, label: MODIFIER_LABELS[key], help, type: 'enum', default: 'normal', side: 'server', category: 'World modifiers',
  options: ['normal', ...WORLD_MODIFIERS[key]].map((v) => ({ value: v, label: VALUE_LABELS[v] ?? v })),
});

export const SERVER_FORM: ConfigSchema = {
  categories: ['Basics', 'World modifiers', 'Saving', 'Snapshots', 'Advanced'],
  fields: [
    { key: 'name', label: 'Server name', help: 'What friends see in the server list.', type: 'string', default: 'My Valheim server', side: 'server', category: 'Basics' },
    { key: 'world', label: 'World', help: 'The world this server loads. A new name makes a new world on the next start.', type: 'string', default: 'MyWorld', side: 'server', category: 'Basics' },
    { key: 'password', label: 'Password', help: 'At least 5 characters, and not part of the server name (Valheim refuses that).', type: 'password', default: '', side: 'server', category: 'Basics', secret: true },
    { key: 'crossplay', label: 'Crossplay', help: 'On: friends on Xbox and PC Game Pass can join too, they join with a join code, and you never need to open ports on your router. Off: Steam players only, and friends outside your home need the ports opened.', type: 'bool', default: true, side: 'server', category: 'Basics' },
    { key: 'public', label: 'Show in the public server list', help: 'Off: only people you give the address or join code to find it.', type: 'bool', default: false, side: 'server', category: 'Basics' },
    { key: 'port', label: 'Port', help: 'The server uses this port and the next one (UDP). Only matters without crossplay, or for two servers on one PC.', type: 'int', min: 1024, max: 65534, default: SERVER_DEFAULTS.port, side: 'server', category: 'Basics' },

    { key: 'modifierMode', label: 'World modifiers', type: 'enum', default: 'keep', side: 'server', category: 'World modifiers',
      help: 'Keep: the world keeps the modifiers it already has. Set here: the ones below are applied on every start.',
      options: [{ value: 'keep', label: 'Keep what the world has' }, { value: 'apply', label: 'Set them here' }] },
    { key: 'preset', label: 'Preset', help: 'Used first; the choices below change it.', type: 'enum', default: 'normal', side: 'server', category: 'World modifiers',
      options: WORLD_PRESETS.map((p) => ({ value: p, label: PRESET_LABELS[p] })) },
    modifier('combat', 'How hard enemies hit and how tough they are.'),
    modifier('deathpenalty', 'What you lose when you die.'),
    modifier('resources', 'How much mining, chopping and enemies drop.'),
    modifier('raids', 'How often your base is attacked.'),
    modifier('portals', 'Casual lets metal and other blocked items through portals.'),
    { key: 'setKeys', label: 'Extra rules', type: 'list', separator: ',', default: [], side: 'server', category: 'World modifiers',
      help: `Any of: ${WORLD_SETKEYS.map((k) => `${k} (${SETKEY_LABELS[k].label})`).join(', ')}.` },

    { key: 'saveIntervalSec', label: 'Save the world every (seconds)', type: 'int', min: 60, max: 86400, step: 60, default: SERVER_DEFAULTS.saveIntervalSec, side: 'server', category: 'Saving' },
    { key: 'backups', label: "Valheim's own backups to keep", help: 'Written next to the world by the game. The app\'s snapshots (below) are separate.', type: 'int', min: 0, max: 100, default: SERVER_DEFAULTS.backups, side: 'server', category: 'Saving' },
    { key: 'backupShortSec', label: 'First backup after (seconds)', type: 'int', min: 60, max: 604800, step: 60, default: SERVER_DEFAULTS.backupShortSec, side: 'server', category: 'Saving', advanced: true },
    { key: 'backupLongSec', label: 'Later backups every (seconds)', type: 'int', min: 60, max: 2592000, step: 60, default: SERVER_DEFAULTS.backupLongSec, side: 'server', category: 'Saving', advanced: true },

    { key: 'snapshots.everyMinutes', label: 'Snapshot every (minutes) while people play', help: 'A snapshot is also made every time the server stops. 0: only then.', type: 'int', min: 0, max: 1440, default: SNAPSHOT_DEFAULTS.everyMinutes, side: 'server', category: 'Snapshots' },
    { key: 'snapshots.keepLast', label: 'Snapshots to keep', type: 'int', min: 1, max: 500, default: SNAPSHOT_DEFAULTS.keepLast, side: 'server', category: 'Snapshots' },
    { key: 'snapshots.dailyDays', label: 'Also keep one a day for (days)', type: 'int', min: 0, max: 365, default: SNAPSHOT_DEFAULTS.dailyDays, side: 'server', category: 'Snapshots' },

    { key: 'instanceId', label: 'Crossplay instance id', help: 'Only for several crossplay servers on one PC and port.', type: 'string', default: '', side: 'server', category: 'Advanced', advanced: true },
    { key: 'extraArgs', label: 'Extra arguments', help: 'Added to the end of the command line, separated by commas.', type: 'list', separator: ',', default: [], side: 'server', category: 'Advanced', advanced: true },
    { key: 'modded', label: 'Uses mods', help: 'Changed on the Mods tab.', type: 'bool', default: false, side: 'server', category: 'Advanced', readOnly: true },
  ],
};

// ── BepInEx .cfg files: moved to the core Thunderstore provider ──
export { cfgSchema, CFG_CODEC, cfgFileId } from '../../../shared/mods/thunderstore/cfgSchema';
