// "Which mod broke it": reading BepInEx's LogOutput.log (written fresh on every start, in the
// profile's or the server mod set's BepInEx folder) for likely culprits, with the lines that
// point at them. Pure: the main side reads the file and lists the set's mods.
//
// What counts, strongest first:
//   Error loading [Plugin x.y]                      the plugin threw while starting (failed)
//   Could not load [Plugin x.y] because it has missing dependencies: ...   (skipped)
//   [Fatal ...]                                     anything fatal
//   an exception whose stack trace runs through a mod's code (namespace = its DLL / name)
//   [Error  :<Plugin>] lines the plugin logged itself
//   "targets a wrong version of BepInEx"            old plugin (a hint only)
// Exceptions alone don't make a session "crashed": modded Valheim logs plenty of harmless ones.

import type { CrashReport, Suspect } from '../../../shared/mods/types'
import { mergeSuspects } from '../../../shared/mods/profiles'

export interface LogModRef {
  // Thunderstore Owner-Name
  id: string
  // what the window shows
  name: string
  // the mod's DLL names without .dll (its code's namespace is usually the same)
  dlls?: string[]
}

const HEADER = /^\[(Message|Info|Warning|Error|Fatal|Debug)\s*:\s*([^\]]*?)\s*\]\s?(.*)$/
// namespaces that are never a mod's own code
const NOT_A_MOD = /^(System|UnityEngine|Unity|Mono|MonoMod|HarmonyLib|BepInEx|TMPro|Steamworks|PlayFab|Microsoft|\(wrapper)$/

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

interface Block { level: string; source: string; msg: string; more: string[] }

function blocks(text: string): Block[] {
  const out: Block[] = []
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(HEADER)
    if (m) out.push({ level: m[1], source: m[2].trim(), msg: m[3], more: [] })
    else if (out.length && raw.trim()) out[out.length - 1].more.push(raw.trim())
  }
  return out
}

export function modMatcher(mods: LogModRef[]): (name: string) => LogModRef | null {
  const keys = mods.map(m => ({ m, keys: [...new Set([m.id.split('-').slice(1).join('-'), m.name, ...(m.dlls || [])].map(norm).filter(k => k.length >= 3))] }))
  return (name: string) => {
    const n = norm(name)
    if (n.length < 3) return null
    const exact = keys.find(k => k.keys.includes(n))
    if (exact) return exact.m
    // "Valheim Plus" vs ValheimPlus, "Epic Loot" vs EpicLoot: substring both ways, long names only
    const loose = keys.find(k => k.keys.some(x => x.length >= 6 && n.length >= 6 && (x.includes(n) || n.includes(x))))
    return loose?.m || null
  }
}

// "[Valheim Plus 0.9.9.11]" -> "Valheim Plus"
const pluginName = (s: string) => s.replace(/\s+v?\d+(\.\d+)*\S*$/, '').trim()

// the first stack frame that's a mod's code: "PlantEverything.PlantEverything.InitPieceRefs ()"
// or "at ValheimPlus.ValheimPlusPlugin.Awake ()"
function frameMod(lines: string[], match: (n: string) => LogModRef | null): LogModRef | null {
  for (const l of lines) {
    const f = l.replace(/^at\s+/, '')
    if (/^(Stack trace:|---)/.test(f)) continue
    const ns = f.match(/^([A-Za-z_][\w]*)[.+:]/)?.[1]
    if (!ns || NOT_A_MOD.test(ns)) continue
    const hit = match(ns)
    if (hit) return hit
  }
  return null
}

const clip = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n - 3)}...` : s)

export function readBepInExLog(text: string, mods: LogModRef[]): CrashReport {
  const match = modMatcher(mods)
  const found: Suspect[] = []
  const add = (who: LogModRef | null, fallback: string, score: number, reason: string, evidence: string) => {
    const id = who?.id || fallback
    found.push({ modId: id, name: who?.name || fallback, score, reasons: [reason], evidence: [clip(evidence)] })
  }
  let failed = 0
  let skipped = 0
  let fatal = 0
  const exceptions = new Map<string, { who: LogModRef; types: Set<string>; n: number; first: string }>()
  const ownErrors = new Map<string, { who: LogModRef; n: number; first: string }>()

  for (const b of blocks(text)) {
    const line = `[${b.level}: ${b.source}] ${b.msg}`
    let m: RegExpMatchArray | null
    if ((m = b.msg.match(/^Error loading \[(.+?)\]/))) {
      failed++
      const name = pluginName(m[1])
      const who = match(name) || frameMod(b.more, match)
      add(who, name, 10, 'failed to load', [line, ...b.more.filter(x => /Exception/.test(x)).slice(0, 1)].join(' '))
      continue
    }
    if ((m = b.msg.match(/^Could not load \[(.+?)\] because it has missing dependencies:\s*(.*)$/))) {
      skipped++
      const name = pluginName(m[1])
      add(match(name), name, 6, `couldn't load: it needs ${m[2] || 'another mod'}`, line)
      continue
    }
    if ((m = b.msg.match(/^Plugin \[(.+?)\] targets a wrong version of BepInEx/))) {
      const name = pluginName(m[1])
      add(match(name), name, 0.5, 'made for an older version of the mod loader', line)
      continue
    }
    if (b.level === 'Fatal') fatal++
    if (b.level !== 'Error' && b.level !== 'Fatal') continue
    const ex = b.msg.match(/\b([A-Za-z]+(?:Exception|Error))\b/)?.[1]
    const bySource = !/^(BepInEx|Unity Log|HarmonyX|Harmony)$/i.test(b.source) ? match(b.source) : null
    if (ex && b.more.length) {
      const who = frameMod(b.more, match) || bySource
      if (who) {
        const e = exceptions.get(who.id) || { who, types: new Set<string>(), n: 0, first: [line, b.more.find(x => !/^Stack trace:/.test(x)) || ''].join(' ') }
        e.n++
        e.types.add(ex)
        exceptions.set(who.id, e)
        continue
      }
    }
    if (bySource) {
      const e = ownErrors.get(bySource.id) || { who: bySource, n: 0, first: line }
      e.n++
      ownErrors.set(bySource.id, e)
    } else if (b.level === 'Fatal') {
      add(frameMod(b.more, match), b.source || 'unknown', 4, 'logged a fatal error', line)
    }
  }
  for (const e of exceptions.values()) {
    add(e.who, e.who.id, 2 + Math.min(3, (e.n - 1) * 0.5), `threw ${e.n} error${e.n === 1 ? '' : 's'} (${[...e.types].join(', ')})`, e.first)
  }
  for (const e of ownErrors.values()) {
    add(e.who, e.who.id, Math.min(3, e.n * 0.5), `logged ${e.n} error${e.n === 1 ? '' : 's'} of its own`, e.first)
  }

  const complete = text.match(/Chainloader startup complete \((\d+) loaded, (\d+) skipped, (\d+) failed\)/)
  if (complete) { skipped = Math.max(skipped, Number(complete[2])); failed = Math.max(failed, Number(complete[3])) }
  const crashed = failed > 0 || skipped > 0 || fatal > 0
  const parts: string[] = []
  if (failed) parts.push(`${failed} mod${failed === 1 ? '' : 's'} failed to load`)
  if (skipped) parts.push(`${skipped} ${skipped === 1 ? 'was' : 'were'} skipped (missing what ${skipped === 1 ? 'it needs' : 'they need'})`)
  if (fatal) parts.push(`${fatal} fatal error${fatal === 1 ? '' : 's'}`)
  const suspects = mergeSuspects(found)
  if (!parts.length && suspects.length) parts.push(`${suspects.length} mod${suspects.length === 1 ? '' : 's'} logged errors`)
  return { crashed, summary: parts.join(', ') || 'No mod problems in the log.', suspects }
}
