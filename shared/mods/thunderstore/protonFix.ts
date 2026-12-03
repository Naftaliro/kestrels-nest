// Our fix for BepInEx under Proton (a CompatFix): Wine loads its own built-in winhttp.dll, so the
// mod loader's winhttp.dll in the game folder never runs and mods don't load. BepInEx's docs
// and r2modman tell people to set the Steam launch option WINEDLLOVERRIDES="winhttp=n,b"
// %command%. The app never edits Steam's own files, so the fix does the other documented way
// (what `protontricks <appid> winecfg` > Libraries > winhttp does): a DLL override in the game's
// own Proton prefix, steamapps/compatdata/<appid>/pfx/user.reg:
//
//   [Software\\Wine\\DllOverrides] 1733250000
//   "winhttp"="native,builtin"
//
// Pure text edits here; core/main/mods/thunderstore/protonFix.ts reads and writes the file
// (only while the game isn't running: Wine writes user.reg back when it exits).

export const OVERRIDES_KEY = 'Software\\\\Wine\\\\DllOverrides'
export const LOADER_DLL = 'winhttp'
export const NATIVE_FIRST = 'native,builtin'

const header = (line: string): string | null => {
  const m = /^\[([^\]]+)\]/.exec(line)
  return m ? m[1] : null
}
const sameKey = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const valueLine = (dll: string) => new RegExp(`^"${dll.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*=\\s*"([^"]*)"\\s*$`, 'i')

interface Section { start: number; end: number }

function overridesSection(lines: string[]): Section | null {
  for (let i = 0; i < lines.length; i++) {
    const h = header(lines[i])
    if (h === null || !sameKey(h, OVERRIDES_KEY)) continue
    let end = i + 1
    while (end < lines.length && header(lines[end]) === null) end++
    return { start: i, end }
  }
  return null
}

function split(text: string): { lines: string[]; eol: string } {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  return { lines: text.split(/\r?\n/), eol }
}

// The override a prefix has for a DLL ("native,builtin", "n,b", ...), undefined when none
export function dllOverride(userReg: string, dll = LOADER_DLL): string | undefined {
  const { lines } = split(userReg)
  const sec = overridesSection(lines)
  if (!sec) return undefined
  const re = valueLine(dll)
  for (let i = sec.start + 1; i < sec.end; i++) {
    const m = re.exec(lines[i].trim())
    if (m) return m[1]
  }
  return undefined
}

// Does this override make Wine try the game's own DLL first?
export function loadsNativeFirst(value: string | undefined): boolean {
  if (!value) return false
  const first = value.split(',')[0].trim().toLowerCase()
  return first === 'native' || first === 'n'
}

export function looksLikeUserReg(text: string): boolean {
  return /^WINE REGISTRY Version \d/.test(text.replace(/^﻿/, ''))
}

// Sets (or adds) the override; everything else in the file stays as it was
export function setDllOverride(userReg: string, value = NATIVE_FIRST, dll = LOADER_DLL, now = Date.now()): string {
  if (!looksLikeUserReg(userReg)) throw new Error("That isn't a Wine registry file.")
  if (!/^[a-z0-9_.-]+$/i.test(dll) || /["\r\n]/.test(value)) throw new Error('Bad override.')
  const { lines, eol } = split(userReg)
  const entry = `"${dll}"="${value}"`
  const sec = overridesSection(lines)
  if (sec) {
    const re = valueLine(dll)
    for (let i = sec.start + 1; i < sec.end; i++) {
      if (re.test(lines[i].trim())) { lines[i] = entry; return lines.join(eol) }
    }
    // after the header and its #time= line
    let at = sec.start + 1
    while (at < sec.end && lines[at].startsWith('#')) at++
    lines.splice(at, 0, entry)
    return lines.join(eol)
  }
  const trailing = lines.length && lines[lines.length - 1] === '' ? lines.pop() : undefined
  if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('')
  lines.push(`[${OVERRIDES_KEY}] ${Math.floor(now / 1000)}`, entry)
  if (trailing !== undefined) lines.push('')
  return lines.join(eol)
}

// Takes the override out (the section stays; an empty one is harmless)
export function removeDllOverride(userReg: string, dll = LOADER_DLL): string {
  const { lines, eol } = split(userReg)
  const sec = overridesSection(lines)
  if (!sec) return userReg
  const re = valueLine(dll)
  const out = lines.filter((l, i) => !(i > sec.start && i < sec.end && re.test(l.trim())))
  return out.join(eol)
}

// The steps for doing it by hand instead, shown next to the fix
export function manualSteps(gameName: string, appId: number): string[] {
  return [
    `In Steam, right-click ${gameName} > Properties > General.`,
    'Under Launch options, paste: WINEDLLOVERRIDES="winhttp=n,b" %command%',
    `Or, with protontricks: protontricks ${appId} winecfg > Libraries > add "winhttp" > Edit > "Native then Builtin".`,
  ]
}
