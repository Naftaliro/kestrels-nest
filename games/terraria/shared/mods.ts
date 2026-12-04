// tModLoader mods, as files. Pure: the main side reads the folders and hands in names and bytes.
//
//   <save>/Mods/enabled.json      the mods that load: a JSON list of mod names ["CalamityMod"]
//   <save>/Mods/install.txt       Workshop ids, one per line (what a mod pack export writes;
//                                 tModLoader's own server script feeds it to SteamCMD)
//   <save>/Mods/*.tmod            mods put there by hand (local mods)
//   <save>/ModConfigs/<Mod>_<Config>.json   each mod's settings (server-side ones on a server)
//   <workshop>/content/1281930/<id>/<tML version>/<Mod>.tmod   what SteamCMD downloads: one
//                                 folder per tModLoader version the author built for
//                                 ("2025.9", "2026.7"; old items may have the .tmod at the
//                                 top), plus workshop.json (tags: "Both"/"Client"/"Server")
//
// A .tmod starts with "TMOD", the tModLoader version it was built with (a .NET string), a
// 20-byte hash, a 256-byte signature, a uint32 length, then the mod's name and version
// strings (checked on two real Workshop downloads, 2026-12-03).
//
// Joining: a tModLoader client joining a server is told the server's mod list and gets what
// it's missing (from the server, or the Workshop) before it can play, so friends match the
// host automatically. A share code with the exact list lets them get everything first.

import type { ModSide, ShareMod } from '../../../shared/share/shareCode'
import { compareVersions } from './release'

export interface TmodHeader {
  /** internal name, what enabled.json lists */
  name: string
  version: string
  /** the tModLoader version it was built with */
  builtFor: string
}

function readNetString(d: Uint8Array, o: number): [string, number] | null {
  let len = 0
  let shift = 0
  for (let i = 0; i < 5; i++) {
    if (o >= d.length) return null
    const b = d[o++]
    len |= (b & 0x7f) << shift
    shift += 7
    if (!(b & 0x80)) break
  }
  if (len < 0 || len > 512 || o + len > d.length) return null
  return [new TextDecoder('utf-8').decode(d.subarray(o, o + len)), o + len]
}

/** The name and version of a .tmod from its first ~600 bytes, null when it isn't one. */
export function readTmodHeader(bytes: Uint8Array): TmodHeader | null {
  if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'TMOD') return null
  const v = readNetString(bytes, 4)
  if (!v) return null
  let o = v[1] + 20 + 256 + 4
  const name = readNetString(bytes, o)
  if (!name) return null
  o = name[1]
  const ver = readNetString(bytes, o)
  if (!ver) return null
  if (!/^[A-Za-z0-9_]{1,64}$/.test(name[0])) return null
  return { name: name[0], version: ver[0], builtFor: v[0] }
}

/** enabled.json as a list of mod names (bad entries dropped). */
export function parseEnabled(text: string | undefined): string[] {
  if (!text) return []
  try {
    const j = JSON.parse(text.replace(/^﻿/, ''))
    if (!Array.isArray(j)) return []
    return [...new Set(j.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(x)))]
  } catch {
    return []
  }
}

/** enabled.json the way tModLoader writes it (indented list). */
export function writeEnabled(names: string[]): string {
  return JSON.stringify([...new Set(names)].filter(n => /^[A-Za-z0-9_]{1,64}$/.test(n)), null, 2)
}

/** install.txt: Workshop ids, one per line. */
export function parseInstallTxt(text: string | undefined): string[] {
  if (!text) return []
  return [...new Set(text.split(/\r?\n/).map(l => l.trim()).filter(l => /^\d{1,20}$/.test(l)))]
}

export function writeInstallTxt(ids: string[]): string {
  return [...new Set(ids.filter(id => /^\d{1,20}$/.test(id)))].join('\n') + (ids.length ? '\n' : '')
}

/**
 * Which version folder of a Workshop item this tModLoader uses: the newest one not newer than
 * its own version ("2026.10.3.1" takes "2026.7" over "2026.12"), or the item's top folder for
 * old single-version items. null when nothing fits.
 */
export function pickWorkshopFolder(folders: string[], tmlVersion: string, hasTopLevelTmod: boolean): string | null {
  const mine = tmlVersion.replace(/^v/, '').split('.').slice(0, 2).join('.')
  const usable = folders
    .filter(f => /^\d{4}\.\d{1,2}$/.test(f) || /^\d+\.\d+(\.\d+)?$/.test(f))
    // "1.4.3"-style folders are for that Terraria version's tModLoader
    .filter(f => /^\d{4}\./.test(f) ? compareVersions(f, mine) <= 0 : false)
    .sort((a, b) => compareVersions(b, a))
  if (usable.length) return usable[0]
  return hasTopLevelTmod ? '' : null
}

/** The side a Workshop item says it's for (its "Both"/"Client"/"Server" tag). */
export function sideFromTags(tags: unknown): { side: ModSide; reason: string; confidence: 'sure' | 'likely' | 'guess' } {
  const t = Array.isArray(tags) ? tags.filter((x): x is string => typeof x === 'string').map(s => s.toLowerCase()) : []
  if (t.includes('both')) return { side: 'both', reason: 'The author marked it as needed by the server and every player.', confidence: 'sure' }
  if (t.includes('client')) return { side: 'client', reason: 'The author marked it as a player-only mod.', confidence: 'sure' }
  if (t.includes('server')) return { side: 'server', reason: 'The author marked it as a server-only mod.', confidence: 'sure' }
  return { side: 'both', reason: "The author didn't say; most tModLoader mods are needed on both sides.", confidence: 'guess' }
}

/** workshop.json (next to the version folders), what the app reads from it. */
export function parseWorkshopJson(text: string | undefined): { id?: string; tags: string[] } {
  try {
    const j = JSON.parse(text || '{}') as { SteamEntryId?: unknown; Tags?: unknown }
    const id = typeof j.SteamEntryId === 'number' || typeof j.SteamEntryId === 'string' ? String(j.SteamEntryId) : undefined
    return { ...(id && /^\d{1,20}$/.test(id) ? { id } : {}), tags: Array.isArray(j.Tags) ? j.Tags.filter((x): x is string => typeof x === 'string').slice(0, 40) : [] }
  } catch {
    return { tags: [] }
  }
}

/** One mod on a server, as the Mods tab shows it. */
export interface ServerMod {
  /** internal name (enabled.json) */
  name: string
  version?: string
  enabled: boolean
  /** Workshop item id, when it came from the Workshop */
  workshopId?: string
  /** where it is: Workshop download or the Mods folder */
  from: 'workshop' | 'local'
  side: ModSide
  /** it was made for a newer tModLoader than the server has */
  tooNew?: boolean
  /** title from the Workshop, when known */
  title?: string
}

/** The exact mod list for a share code: Workshop ids with versions, local mods by name. */
export function shareModsOf(mods: ServerMod[]): ShareMod[] {
  return mods.filter(m => m.enabled).map(m => (m.workshopId
    ? { source: 'workshop' as const, id: m.workshopId, side: m.side, name: m.title || m.name, ...(m.version ? { version: m.version } : {}) }
    : { source: 'local' as const, id: m.name, side: m.side, name: m.name, ...(m.version ? { version: m.version } : {}) }))
}

/** What a shared list asks for, compared with what's here (for the preview). */
export function compareModLists(wanted: ShareMod[], have: ServerMod[]): { missing: ShareMod[]; versionDiffers: Array<{ mod: ShareMod; have: string }>; extra: ServerMod[] } {
  const byWs = new Map(have.filter(h => h.workshopId).map(h => [h.workshopId!, h]))
  const byName = new Map(have.map(h => [h.name, h]))
  const missing: ShareMod[] = []
  const versionDiffers: Array<{ mod: ShareMod; have: string }> = []
  const matched = new Set<string>()
  for (const w of wanted) {
    const h = w.source === 'workshop' ? byWs.get(w.id) : byName.get(w.id)
    if (!h) { missing.push(w); continue }
    matched.add(h.name)
    if (w.version && h.version && w.version !== h.version) versionDiffers.push({ mod: w, have: h.version })
  }
  const extra = have.filter(h => h.enabled && !matched.has(h.name))
  return { missing, versionDiffers, extra }
}
