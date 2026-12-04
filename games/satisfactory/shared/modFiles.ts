// Mod files on disk, the way ficsit.app's own tools (ficsit-cli, Satisfactory Mod Manager) lay
// them out, so either can take over a server the app set up and the other way round:
//   FactoryGame/Mods/<mod reference>/            the mod's zip (".smod") unpacked as it is
//   FactoryGame/Mods/GameFeatures/<reference>/   when its .uplugin says "GameFeature": true
//   <mod folder>/.smm                            the sha256 of the file it came from
// The version installed is the .uplugin's "SemVersion" (or "VersionName"). Pure.

import type { ModFileOp } from '../../../shared/games/types'
import { safeRelativePath } from '../../../shared/mods/thunderstore/zip'
import { MOD_REFERENCE } from './ficsit'

export const MARKER = '.smm'

export interface UPluginInfo { version?: string; name?: string; gameFeature: boolean }

export function readUPlugin(text: string | undefined): UPluginInfo | null {
  if (!text) return null
  try {
    const j = JSON.parse(text.replace(/^﻿/, '')) as Record<string, unknown>
    const v = typeof j.SemVersion === 'string' ? j.SemVersion : typeof j.VersionName === 'string' ? j.VersionName : undefined
    return { ...(v ? { version: v.slice(0, 40) } : {}), ...(typeof j.FriendlyName === 'string' ? { name: j.FriendlyName.slice(0, 120) } : {}), gameFeature: j.GameFeature === true }
  } catch { return null }
}

/** Where a mod goes, relative to the Mods folder (forward slashes). */
export function modLocation(reference: string, uplugin: UPluginInfo | null): string {
  if (!MOD_REFERENCE.test(reference)) throw new Error(`"${reference}" isn't a mod reference.`)
  return uplugin?.gameFeature ? `GameFeatures/${reference}` : reference
}

/** The .uplugin in a mod's zip: "<reference>.uplugin" at the top, else the first one. */
export function upluginOf(files: Map<string, Uint8Array>, reference: string): UPluginInfo | null {
  const names = [...files.keys()].filter(n => n.toLowerCase().endsWith('.uplugin'))
  const best = names.find(n => n.toLowerCase() === `${reference.toLowerCase()}.uplugin`) || names[0]
  return best ? readUPlugin(new TextDecoder().decode(files.get(best)!)) : null
}

export interface InstalledMod { reference: string; location: string; version?: string; name?: string; hash?: string }

/**
 * Mods found in a Mods folder: folders with a .smm marker (ficsit.app tools' and ours), or with
 * a .uplugin named after the folder (put there by hand). `read` gives a file's text.
 */
export function scanMods(entries: Array<{ location: string; files: string[] }>, read: (rel: string) => string | undefined): InstalledMod[] {
  const out: InstalledMod[] = []
  for (const e of entries) {
    const reference = e.location.split('/').pop() || ''
    if (!MOD_REFERENCE.test(reference)) continue
    const hasMarker = e.files.includes(MARKER)
    const up = e.files.find(f => f.toLowerCase() === `${reference.toLowerCase()}.uplugin`)
    if (!hasMarker && !up) continue
    const info = up ? readUPlugin(read(`${e.location}/${up}`)) : null
    const hash = hasMarker ? (read(`${e.location}/${MARKER}`) || '').trim() : ''
    out.push({ reference, location: e.location, ...(info?.version ? { version: info.version } : {}), ...(info?.name ? { name: info.name } : {}), ...(/^[0-9a-f]{64}$/.test(hash) ? { hash } : {}) })
  }
  return out.sort((a, b) => a.reference.localeCompare(b.reference))
}

export interface ModToWrite { reference: string; hash: string; files: Map<string, Uint8Array> }

/**
 * The file operations for a change, relative to the Mods folder: each mod to write replaces its
 * whole folder (old files can't linger), each one to remove goes. The core's plan executor
 * keeps what it replaces, so the change can be undone.
 */
export function modOps(write: ModToWrite[], remove: InstalledMod[], installed: InstalledMod[]): ModFileOp[] {
  const ops: ModFileOp[] = []
  for (const r of remove) ops.push({ op: 'delete', path: r.location })
  for (const m of write) {
    const location = modLocation(m.reference, upluginOf(m.files, m.reference))
    for (const old of installed.filter(i => i.reference === m.reference)) if (!remove.includes(old)) ops.push({ op: 'delete', path: old.location })
    ops.push({ op: 'mkdir', path: location })
    for (const [name, bytes] of m.files) {
      if (name.endsWith('/')) continue
      const rel = safeRelativePath(name)
      if (!rel) throw new Error(`${m.reference} has a file with a path that isn't allowed (${name.slice(0, 80)}).`)
      if (rel === MARKER) continue
      ops.push({ op: 'writeBytes', path: `${location}/${rel}`, bytes })
    }
    ops.push({ op: 'writeBytes', path: `${location}/${MARKER}`, bytes: new TextEncoder().encode(m.hash) })
  }
  return ops
}
