// 7 Days to Die mods ("modlets"): one folder per mod with a ModInfo.xml, straight under Mods/.
// What a mod is made of decides who needs it:
//   - only XML (Config/*.xml) and text (Localization.txt): the server sends its patched game
//     rules to every player as they join ("Receiving and loading configs..."), so only the
//     server needs it, and the anti-cheat can stay on
//   - pictures, sounds, models, Unity bundles, prefabs: never sent, every player needs the files
//   - program code (.dll, Harmony mods): needs the anti-cheat (EAC) off, and in most cases every
//     player needs it too (some server tools don't: the mod's page says)
// Pure: the main side lists the files and reads ModInfo.xml.

import type { ModSideInfo } from '../../../shared/games/types'
import { xmlUnescape } from './serverConfigXml'

export interface ModInfo {
  /** <Name>: the mod's id. Letters, digits, _ and - only (the game refuses others). */
  name: string
  displayName: string
  version?: string
  author?: string
  description?: string
  website?: string
  /** <SkipWithAntiCheat value="true"/>: the game leaves it out while EAC is on. */
  skipWithAntiCheat?: boolean
}

export type ModInfoResult = { ok: true; info: ModInfo } | { ok: false; problem: string }

function tagValue(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}\\s+value\\s*=\\s*"([^"]*)"`, 'i').exec(xml)
  return m ? xmlUnescape(m[1]).trim() : undefined
}

/** Reads a ModInfo.xml the way the game does (V2 layout; the Alpha 19/20 layout is refused). */
export function parseModInfo(text: string): ModInfoResult {
  const xml = text.replace(/<!--[\s\S]*?-->/g, '')
  if (/<ModInfo[\s>]/i.test(xml)) return { ok: false, problem: 'This mod is in the old format (Alpha 20 or before). The game no longer loads it: look for a newer version of the mod.' }
  if (!/<xml[\s>]/i.test(xml)) return { ok: false, problem: "Its ModInfo.xml isn't one the game reads." }
  const name = tagValue(xml, 'Name')
  if (!name) return { ok: false, problem: "Its ModInfo.xml has no name, so the game won't load it." }
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(name)) return { ok: false, problem: `The game only loads mods whose name is letters, digits, _ and - ("${name.slice(0, 60)}" isn't).` }
  const displayName = tagValue(xml, 'DisplayName') || name
  const version = tagValue(xml, 'Version')
  const author = tagValue(xml, 'Author')
  const description = tagValue(xml, 'Description')
  const website = tagValue(xml, 'Website')
  const skip = tagValue(xml, 'SkipWithAntiCheat')
  return {
    ok: true,
    info: {
      name, displayName: displayName.slice(0, 120),
      ...(version ? { version: version.slice(0, 40) } : {}),
      ...(author ? { author: author.slice(0, 120) } : {}),
      ...(description ? { description: description.slice(0, 500) } : {}),
      ...(website && /^https:\/\/[^\s"<>]+$/i.test(website) ? { website } : {}),
      ...(skip && /^true$/i.test(skip) ? { skipWithAntiCheat: true } : {}),
    },
  }
}

export interface ModContents {
  /** Program code: needs EAC off. */
  dlls: number
  /** Pictures, sounds, models, bundles, prefabs: every player needs the files. */
  assets: number
  /** Game rules in XML (and localization text): the server sends these to players. */
  xml: number
  /** Changes the main menu / client-only UI files (XUi_Menu), which run before joining. */
  menu: boolean
}

const ASSET_EXT = /\.(unity3d|bundle|assets|png|jpe?g|tga|dds|psd|wav|ogg|mp3|fbx|obj|mat|prefab|tts|ins|blocks\.nim|nim|mesh)$/i

/** What's in a mod, from its file list (paths relative to the mod folder, any slashes). */
export function modContents(files: string[]): ModContents {
  const c: ModContents = { dlls: 0, assets: 0, xml: 0, menu: false }
  for (const raw of files) {
    const f = raw.replace(/\\/g, '/')
    const lower = f.toLowerCase()
    if (lower.endsWith('.dll')) c.dlls++
    else if (ASSET_EXT.test(lower) || /(^|\/)(prefabs|resources|uiatlases|textures)\//i.test(f)) c.assets++
    else if (/^config\/.*\.(xml|txt)$/i.test(f) && !/^config\/xui_menu\//i.test(f)) c.xml++
    if (/^config\/xui_menu\//i.test(f)) c.menu = true
  }
  return c
}

export interface ModVerdict extends ModSideInfo {
  /** The anti-cheat has to be off on the server (and players start the game without it). */
  needsEacOff: boolean
  /** Players must install it too to join. */
  playersNeedIt: boolean
}

/** Who needs this mod and why, in plain words. */
export function modVerdict(c: ModContents, info?: Pick<ModInfo, 'skipWithAntiCheat'>): ModVerdict {
  if (c.dlls > 0) {
    return {
      side: 'both', confidence: 'likely', needsEacOff: true, playersNeedIt: true,
      reason: info?.skipWithAntiCheat
        ? 'It has program code, so it only loads with the anti-cheat off (it says so itself). Most mods like this are needed by every player too; check the mod\'s page.'
        : 'It has program code (a .dll). It only loads with the anti-cheat off, and most mods like this are needed by every player too; check the mod\'s page.',
    }
  }
  if (c.assets > 0 || c.menu) {
    return {
      side: 'both', confidence: 'sure', needsEacOff: false, playersNeedIt: true,
      reason: c.menu && !c.assets
        ? 'It changes the main menu, which players see before they join, so they need it too.'
        : 'It brings its own pictures, sounds or models. The server can\'t send those, so every player needs it installed.',
    }
  }
  if (c.xml > 0) {
    return {
      side: 'server', confidence: 'likely', needsEacOff: false, playersNeedIt: false,
      reason: 'Only game rules (XML). The server sends them to players as they join, so friends don\'t need to install anything.',
    }
  }
  return { side: 'unknown', confidence: 'guess', needsEacOff: false, playersNeedIt: false, reason: "It doesn't change anything the app recognizes." }
}

/** A folder name for a mod: the mod's own name, safe on every OS. */
export function modFolderName(info: Pick<ModInfo, 'name'>): string {
  return info.name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100)
}

/** Where ModInfo.xml files sit in a zip (or folder) listing: each one marks a mod's root. */
export function modRoots(paths: string[]): string[] {
  const roots = new Set<string>()
  for (const raw of paths) {
    const p = raw.replace(/\\/g, '/').replace(/^\/+/, '')
    const m = /^(.*?)(?:^|\/)ModInfo\.xml$/i.exec(p)
    if (!m) continue
    roots.add(m[1])
  }
  // a mod inside another mod's folder isn't a second mod (the game only looks one level deep)
  const list = [...roots].sort((a, b) => a.length - b.length)
  return list.filter((r, i) => !list.slice(0, i).some(o => r !== o && (o === '' || r.startsWith(`${o}/`))))
}

/** How the Mods tab says it, per mod. */
export function sideWords(v: Pick<ModVerdict, 'playersNeedIt' | 'side'>): string {
  if (v.side === 'unknown') return 'Not sure'
  return v.playersNeedIt ? 'Everyone needs it' : 'Server only'
}

/** One line about the anti-cheat for the Mods tab, or null when there's nothing to say. */
export function eacLine(o: { eacOn: boolean; dllMods: string[] }): { tone: 'warn' | 'info'; text: string } | null {
  if (!o.dllMods.length) return null
  if (o.eacOn) {
    return {
      tone: 'warn',
      text: `The anti-cheat (EAC) is on, so the game won't load ${o.dllMods.length === 1 ? `"${o.dllMods[0]}"` : `${o.dllMods.length} of your mods`}: mods with program code only work with it off. Turn it off on this page, and friends start the game without it (the Play tab says how). Console players can't join a server with it off.`,
    }
  }
  return { tone: 'info', text: 'The anti-cheat (EAC) is off for your mods with program code. Friends start the game without it too (the Play tab says how). Console players can\'t join while it is off.' }
}
