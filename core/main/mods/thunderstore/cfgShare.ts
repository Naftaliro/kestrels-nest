// A mod set's BepInEx settings in share codes (moved from the Valheim module): the host's
// values out of BepInEx/config/*.cfg (nothing that looks private), and a friend's values merged
// back in key by key, keeping the file's comments and other keys.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { ConfigValue } from '../../../../shared/config/schema'
import { CFG_CODEC } from '../../../../shared/mods/thunderstore/cfgSchema'

// settings that look private never go into a code (an admin's id list, a webhook)
export const SECRET_KEY = /pass(word)?|token|secret|webhook|api.?key|admin|steam.?id|whitelist|blacklist|ban/i
const MAX_CFG_FILES = 60

export function listCfg(dir: string): Array<{ name: string; path: string }> {
  const cfg = join(dir, 'BepInEx', 'config')
  if (!existsSync(cfg)) return []
  return readdirSync(cfg).filter(n => n.toLowerCase().endsWith('.cfg')).sort().map(name => ({ name, path: join(cfg, name) }))
}

export function sharedConfigs(dir: string): Record<string, Record<string, ConfigValue>> {
  const out: Record<string, Record<string, ConfigValue>> = {}
  for (const f of listCfg(dir)) {
    if (Object.keys(out).length >= MAX_CFG_FILES) break
    if (f.name.toLowerCase() === 'bepinex.cfg' || !/^[A-Za-z0-9_.-]{1,64}$/.test(f.name)) continue
    let values: Record<string, string>
    try { values = CFG_CODEC.read(readFileSync(f.path, 'utf-8')) } catch { continue }
    const kept: Record<string, ConfigValue> = {}
    for (const [k, v] of Object.entries(values)) if (!SECRET_KEY.test(k) && k.length <= 200 && v.length <= 2000) kept[k] = v
    if (Object.keys(kept).length) out[f.name] = kept
  }
  return out
}

// the host's values over the profile's files, key by key (comments and other keys stay)
export function mergeConfigs(dir: string, configs: Record<string, Record<string, ConfigValue>>): number {
  const cfgDir = join(dir, 'BepInEx', 'config')
  let n = 0
  for (const [name, values] of Object.entries(configs)) {
    if (!/^[A-Za-z0-9_.-]{1,64}\.cfg$/i.test(name) || name.toLowerCase() === 'bepinex.cfg') continue
    const path = join(cfgDir, name)
    const before = existsSync(path) ? readFileSync(path, 'utf-8') : ''
    const changes: Record<string, string> = {}
    for (const [k, v] of Object.entries(values)) if (!SECRET_KEY.test(k) && !/[\r\n]/.test(String(v))) changes[k] = Array.isArray(v) ? v.join(', ') : String(v)
    if (!Object.keys(changes).length) continue
    mkdirSync(cfgDir, { recursive: true })
    writeFileSync(path, CFG_CODEC.write(before, changes))
    n++
  }
  return n
}
