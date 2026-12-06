// tModLoader mod settings on a server: <installDir>/data/ModConfigs/<Mod>_<Config>.json, one
// file per settings class (ModConfig) a mod has. Pure: the main side lists the folder and
// reads the files, the core's form editor shows them (shared/config/formats/jsonTree.ts).
//
// What tModLoader does with these files (its ConfigManager.cs, checked 2026-12-06 on the
// 1.4.4 and stable branches, and ExampleMod's config showcases):
//   - Json.NET, indented, with DefaultValueHandling.IgnoreAndPopulate: a setting at the
//     mod's default is left out of the file, and a missing key gets the default on load.
//     So a file only lists what was changed, and the form can only show what's there
//   - loading is JsonConvert.PopulateObject: keys the mod doesn't know are skipped, and the
//     next save drops them. A file that doesn't parse is DELETED at load and the mod uses
//     its defaults
//   - ObjectCreationHandling.Replace: a list or table in the file replaces the default whole
//   - Color is "R, G, B, A" and Vector2 "X, Y" (their TypeConverters); ItemDefinition,
//     NPCDefinition and the like are objects {"Mod": "...", "Name": "..."} ("Mod" left out
//     for Terraria's own); enums are numbers unless the mod asks for names (StringEnumConverter)
//   - the file says nothing about the config's scope (ConfigScope is in the mod's code).
//     ServerSide settings are the server's and are sent to players; ClientSide ones only
//     change each player's own game, so on a server they do nothing
//   - tModLoader writes a file when settings are saved: in the game's Mod Configuration
//     menu, by the server when an admin changes a ServerSide config in game, or from the
//     dedicated server's own mod menu (which lists only ServerSide configs). Not on load

import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { inferJsonSchema, type JsonTreeOptions } from '../../../shared/config/formats/jsonTree'

export const MOD_CONFIG_PREFIX = 'tml-'

const COLOR = /^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/
const NUM = String.raw`-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?`
const VECTOR2 = new RegExp(`^\\s*${NUM}\\s*,\\s*${NUM}\\s*$`)

// tModLoader's values the form can't show as one input
export const TML_JSON_OPTIONS: JsonTreeOptions = {
  special: (v) => {
    if (typeof v === 'string' && COLOR.test(v)) return 'A colour (red, green, blue, alpha).'
    if (typeof v === 'string' && VECTOR2.test(v)) return 'Two numbers (x, y).'
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const keys = Object.keys(v)
      if (keys.length && keys.every(k => /^(mod|name)$/i.test(k)) && keys.some(k => /^name$/i.test(k)) && Object.values(v).every(x => typeof x === 'string')) {
        const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k.toLowerCase(), x as string]))
        return `An item, NPC or other thing (${o.mod || 'Terraria'}/${o.name}).`
      }
    }
    return null
  },
}

// "CalamityMod_CalamityServerConfig.json" -> "tml-CalamityMod_CalamityServerConfig" (the core
// keeps the file's history under this id, so it's a safe folder name)
export function modConfigFileId(fileName: string): string | null {
  const m = /^([A-Za-z0-9_][A-Za-z0-9_.-]{0,118})\.json$/i.exec(fileName)
  return m && m[1].includes('_') ? `${MOD_CONFIG_PREFIX}${m[1]}` : null
}

// The mod and the config of a file name ("<Mod.Name>_<config class>"). A mod's internal name
// may have "_" in it, so the mods the server has are tried first (longest first)
export function splitModConfigName(base: string, knownMods: string[] = []): { mod: string; config: string } {
  const hit = [...knownMods].sort((a, b) => b.length - a.length).find(m => base.startsWith(`${m}_`) && base.length > m.length + 1)
  if (hit) return { mod: hit, config: base.slice(hit.length + 1) }
  // a mod the server doesn't have: split at the last '_'. Config classes are C# names
  // (PascalCase, no '_' by convention); mods' internal names do have them (Better_Spawns)
  const i = base.lastIndexOf('_')
  return i > 0 ? { mod: base.slice(0, i), config: base.slice(i + 1) } : { mod: base, config: base }
}

// "CalamityServerConfig" -> "Calamity Server Config", "NPCConfig" -> "NPC Config"
export function spaceWords(name: string): string {
  return name
    .replace(/_+/g, ' ')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim() || name
}

// The file doesn't say, so it's the config's name: tModLoader's own examples and most mods
// call them ...ClientConfig / ...ServerConfig
export function looksClientSide(config: string): boolean {
  return /client/i.test(config) && !/server/i.test(config)
}

export interface ModOnServer { name: string; enabled: boolean; title?: string }

export interface ModConfigEntry { id: string; fileName: string; text: string | null }

export const CLIENT_SIDE_NOTE = 'Its name says client-side: those settings only change each player\'s own game, so on a server they do nothing.'

// The core's descriptor for one file: label "Calamity Mod · Calamity Server Config", grouped
// by mod, the form from the file when it parses (no schema, so raw and read only, when not)
export function describeModConfig(e: ModConfigEntry, mods: ModOnServer[]): ConfigFileDescriptor {
  const base = e.fileName.replace(/\.json$/i, '')
  const { mod, config } = splitModConfigName(base, mods.map(m => m.name))
  const known = mods.find(m => m.name === mod)
  const modLabel = known?.title || spaceWords(mod)
  const configLabel = spaceWords(config)
  const tags: string[] = []
  const notes: string[] = []
  let schema
  try { if (e.text !== null) schema = inferJsonSchema(e.text, TML_JSON_OPTIONS) } catch { tags.push('Damaged file') }
  if (e.text === null) tags.push("Can't be read")
  if (looksClientSide(config)) { tags.push('Client-side'); notes.push(CLIENT_SIDE_NOTE) }
  if (!known) { tags.push('Not installed'); notes.push(`${modLabel} isn't on this server any more, so this file does nothing.`) }
  else if (!known.enabled) { tags.push('Mod off'); notes.push(`${modLabel} is turned off on this server: these settings count once it's on again.`) }
  return {
    id: e.id,
    label: `${modLabel} · ${configLabel}`,
    format: 'json',
    scope: 'server',
    group: modLabel,
    ...(tags.length ? { tags } : {}),
    ...(schema ? { schema } : {}),
    help: [`tModLoader leaves a setting out of the file while it's at the mod's default, so some settings may not be listed.`, ...notes].join(' '),
  }
}

// What the editor says about a file that doesn't parse (it stays read only)
export function malformedReason(problem: string): string {
  return `This file isn't valid JSON (${problem}), so it's shown read only and never written. tModLoader can't read it either: at the next start it deletes the file and the mod goes back to its defaults.`
}

// ── Copy from my game ────────────────────────────────────────────────────────
// The player's own tModLoader keeps every mod's settings in its ModConfigs folder (the files
// appear there once they change a setting in the game's Mod Configuration menu). Copying one to
// a server is the easy way to set a server-side config: set it up in the game, then copy.

export type OfferStatus = 'new' | 'different' | 'same'

export interface ClientConfigOffer {
  fileName: string
  id: string
  label: string
  status: OfferStatus
  // the name says client-side: copying it to a server does nothing
  clientSide: boolean
  // the mod is on the server (on or off)
  onServer: boolean
  // ticked when the dialog opens: a server-side config of a mod the server has, not already there
  suggested: boolean
}

// What the player's game has to offer this server. Files that aren't mod configs or don't
// parse are left out (the game would delete a broken one anyway)
export function clientConfigOffers(client: ModConfigEntry[], server: ModConfigEntry[], mods: ModOnServer[]): ClientConfigOffer[] {
  const have = new Map(server.map(e => [e.fileName.toLowerCase(), e.text]))
  const out: ClientConfigOffer[] = []
  for (const e of client) {
    if (e.text === null || modConfigFileId(e.fileName) !== e.id) continue
    try { JSON.parse(e.text) } catch { continue }
    const d = describeModConfig(e, mods)
    const base = e.fileName.replace(/\.json$/i, '')
    const { mod, config } = splitModConfigName(base, mods.map(m => m.name))
    const onServer = mods.some(m => m.name === mod)
    const clientSide = looksClientSide(config)
    const was = have.get(e.fileName.toLowerCase())
    const status: OfferStatus = was === undefined ? 'new' : sameJsonText(was, e.text) ? 'same' : 'different'
    out.push({ fileName: e.fileName, id: e.id, label: d.label, status, clientSide, onServer, suggested: onServer && !clientSide && status !== 'same' })
  }
  // the useful ones first: server-side configs of mods the server has
  const rank = (o: ClientConfigOffer) => (o.onServer ? 0 : 2) + (o.clientSide ? 1 : 0)
  return out.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))
}

// the same settings, whatever the line endings or a trailing newline
function sameJsonText(a: string | null, b: string): boolean {
  if (a === null) return false
  const norm = (s: string) => s.replace(/\r\n/g, '\n').replace(/\s+$/, '')
  return norm(a) === norm(b)
}
