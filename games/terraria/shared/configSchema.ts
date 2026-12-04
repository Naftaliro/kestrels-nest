// serverconfig.txt: the server's own settings file (key=value, # comments), as a form for the
// core's config editor. Keys from the 1.4.6.2 server itself (every "key=" it reads) and the
// example config both zips ship; tModLoader 1.4.4 reads the same keys except the ones marked
// vanillaOnly. The app passes the world, port and player count on the command line (they win
// over the file), so those are on the Server tab, not here. Pure.
//
// The server wants 1/0 for on/off (secure=1), not true/false: SERVERCONFIG_CODEC turns the
// form's booleans into 1/0 when it writes.

import type { ConfigField, ConfigSchema } from '../../../shared/config/schema'
import type { ConfigCodec } from '../../../shared/config/formats'
import { parseIni, updateIni } from '../../../shared/config/formats/ini'

const PERMISSION_OPTIONS = [
  { value: '0', label: 'Nobody' },
  { value: '1', label: 'Only the host' },
  { value: '2', label: 'Everyone' },
]

const JOURNEY: Array<[string, string]> = [
  ['time_setfrozen', 'Freeze time'], ['time_setdawn', 'Set time to dawn'], ['time_setnoon', 'Set time to noon'],
  ['time_setdusk', 'Set time to dusk'], ['time_setmidnight', 'Set time to midnight'], ['time_setspeed', 'Time speed'],
  ['godmode', 'God mode'], ['wind_setstrength', 'Wind strength'], ['wind_setfrozen', 'Freeze wind'],
  ['rain_setstrength', 'Rain strength'], ['rain_setfrozen', 'Freeze rain'], ['increaseplacementrange', 'Placement range'],
  ['setdifficulty', 'Change difficulty'], ['biomespread_setfrozen', 'Stop biome spread'], ['setspawnrate', 'Enemy spawn rate'],
]

/** Secret seeds (1.4.5+): only for a world the server makes, the seed text wins otherwise. */
export const SPECIAL_SEEDS: Array<[string, string]> = [
  ['celebration', 'Celebrationmk10 (anniversary)'], ['drunk', 'Drunk world'], ['fortheworthy', 'For the worthy'],
  ['notthebees', 'Not the bees'], ['theconstant', 'The Constant'], ['remix', "Don't dig up"], ['notraps', 'No traps'], ['zenith', 'Get fixed boi (zenith)'],
]

export interface TerrariaField extends ConfigField {
  /** the tModLoader server (Terraria 1.4.4) doesn't read it */
  vanillaOnly?: boolean
}

const F: TerrariaField[] = [
  { key: 'password', label: 'Join password', type: 'password', secret: true, side: 'server', category: 'Joining', help: 'Players type this when they join. Leave it empty for no password.' },
  { key: 'motd', label: 'Message of the day', type: 'string', side: 'both', category: 'Joining', help: 'Shown to everyone who joins.' },
  { key: 'secure', label: 'Extra cheat protection', type: 'bool', default: false, side: 'server', category: 'Joining', help: 'Kicks players for some kinds of cheating (spamming projectiles or tiles). Can kick honest players in big fights.' },
  { key: 'upnp', label: 'Open the port on the router by itself (UPnP)', type: 'bool', default: false, side: 'server', category: 'Joining', help: 'Off by default here: the app never changes your router without asking. Turn it on only if your router allows UPnP and you want the server to forward its port.' },
  { key: 'worldrollbackstokeep', label: "Game's own world backups to keep", type: 'int', min: 0, max: 50, default: 2, side: 'server', category: 'World', vanillaOnly: true, help: "Terraria's own rolling backups (World.wld.bak, .bak2...). The app's snapshots are separate." },
  { key: 'npcstream', label: 'Enemy smoothness', type: 'int', min: 0, max: 600, default: 60, side: 'server', category: 'Performance', advanced: true, help: 'Lower means less enemy skipping but more data sent to players. 0 turns it off.' },
  { key: 'priority', label: 'Process priority', type: 'enum', default: '1', side: 'server', category: 'Performance', advanced: true, options: [
    { value: '0', label: 'Realtime' }, { value: '1', label: 'High' }, { value: '2', label: 'Above normal' }, { value: '3', label: 'Normal' }, { value: '4', label: 'Below normal' }, { value: '5', label: 'Idle' },
  ], help: 'How much the PC favours the server over other programs.' },
  { key: 'slowliquids', label: 'Slow liquids', type: 'bool', default: false, side: 'server', category: 'Performance', vanillaOnly: true, help: 'Fewer liquids move at once: can help lag, but water and lava take longer to settle.' },
  ...JOURNEY.map(([k, label]): TerrariaField => ({
    key: `journeypermission_${k}`, label, type: 'enum', options: PERMISSION_OPTIONS, default: '2', side: 'server', category: 'Journey mode powers',
    help: 'Who may use this Journey power (Journey worlds only).',
  })),
  ...SPECIAL_SEEDS.map(([k, label]): TerrariaField => ({
    key: `seed_${k}`, label, type: 'bool', default: false, side: 'server', category: 'Secret seeds (new worlds only)', vanillaOnly: true, advanced: true,
    help: 'Only used when the server makes a new world.',
  })),
  { key: 'banlist', label: 'Ban list file', type: 'string', side: 'server', category: 'Files', readOnly: true, advanced: true, help: 'The app keeps it next to the server (banlist.txt).' },
]

export const SERVERCONFIG_FIELDS: readonly TerrariaField[] = F

export const CATEGORIES = ['Joining', 'World', 'Journey mode powers', 'Performance', 'Secret seeds (new worlds only)', 'Files']

const strip = ({ vanillaOnly, ...f }: TerrariaField): ConfigField => (vanillaOnly ? { ...f, help: `${f.help ? `${f.help} ` : ''}Vanilla servers only (the modded server is on Terraria 1.4.4).` } : f)

/** One form for both kinds; the settings only vanilla reads say so. */
export const SERVERCONFIG_SCHEMA: ConfigSchema = { fields: F.map(strip), categories: CATEGORIES }

const BOOL_KEYS = new Set(F.filter(f => f.type === 'bool').map(f => f.key))

/** Keys the app sets on the command line: in the file they'd be ignored, so the form leaves them out. */
export const MANAGED_KEYS = ['world', 'port', 'maxplayers', 'autocreate', 'worldname', 'seed', 'worldpath', 'language', 'lang']

/** The file's values for the form (1/0 read as on/off by the schema engine already). */
export function readServerConfig(text: string): Record<string, string> {
  return parseIni(text).values
}

/** Writes only the changed keys, booleans as 1/0 the way the server reads them. */
export function writeServerConfig(text: string, changes: Record<string, string>): string {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(changes)) {
    out[k] = BOOL_KEYS.has(k) ? (/^(true|1|yes|on)$/i.test(v.trim()) ? '1' : '0') : v
  }
  return updateIni(text, out)
}

export const SERVERCONFIG_CODEC: ConfigCodec = { read: readServerConfig, write: writeServerConfig }

/** A fresh serverconfig.txt for a new server: plain, commented, with what the app chose. */
export function initialServerConfig(o: { motd?: string; password?: string; difficulty?: number; variant: 'vanilla' | 'tmodloader' }): string {
  const lines = [
    '# Terraria server settings, made by the app. Edit them in the app (Configs tab) or here.',
    '# The world, port and number of players are set on the app\'s Server tab: lines for them',
    '# in this file are ignored.',
    '',
    `password=${(o.password || '').replace(/[\r\n]/g, '')}`,
    `motd=${(o.motd || '').replace(/[\r\n]/g, '')}`,
    'secure=0',
    'upnp=0',
    'priority=1',
    'npcstream=60',
    '# only used when the server makes a new world (0 classic, 1 expert, 2 master, 3 journey)',
    `difficulty=${Number.isInteger(o.difficulty) ? o.difficulty : 0}`,
  ]
  if (o.variant === 'vanilla') lines.push('worldrollbackstokeep=2')
  return lines.join('\n') + '\n'
}

/** Is UPnP on in the file (the app passes -noupnp otherwise). */
export function upnpOn(values: Record<string, string>): boolean {
  return /^(1|true)$/i.test((values.upnp || '').trim())
}

/** A field by key, for the share code's preview. */
export function fieldOf(key: string): TerrariaField | undefined {
  return F.find(f => f.key === key)
}
