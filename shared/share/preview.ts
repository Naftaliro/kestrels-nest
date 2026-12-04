// What a share code or profile code would add, item by item, for the confirm step before
// anything is installed: every mod by name, version and where it comes from (and whether it
// can run code on this PC), and every setting it would change. Pure (window and main).

import type { ModSource, ShareBundle } from './shareCode'

export interface PreviewMod {
  // what to show: the mod's name, else its id
  name: string
  // Owner-Name (Thunderstore), the Workshop item id, ...
  id: string
  version?: string
  source: ModSource
  // where it comes from, in words
  from: string
  // downloaded mods are programs (BepInEx plugins, Lua, DLLs): they run when you play
  runsCode: boolean
  // the host has it turned off
  off?: boolean
  // only for the server: not added for you
  serverOnly?: boolean
}

export interface PreviewConfig {
  // the config file (id as the game names it)
  file: string
  changes: Array<{ key: string; value: string }>
}

export interface SharePreview {
  mods: PreviewMod[]
  configs: PreviewConfig[]
}

export const SOURCE_LABEL: Record<ModSource, string> = {
  thunderstore: 'Thunderstore', workshop: 'Steam Workshop', nexus: 'Nexus Mods', modio: 'mod.io', curseforge: 'CurseForge', local: 'already on your PC', custom: 'another site',
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)
// no control characters from a code reach the screen
const clean = (s: unknown, max = 120) => clip(String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), max)

export function sharePreview(b: ShareBundle): SharePreview {
  const mods: PreviewMod[] = (b.mods || []).map(m => {
    const raw = clean(m.name)
    const off = raw.endsWith(' (off)')
    const name = off ? raw.slice(0, -6) : raw
    const source = (m.source in SOURCE_LABEL ? m.source : 'custom') as ModSource
    return {
      name: name || clean(m.id), id: clean(m.id), ...(m.version ? { version: clean(m.version, 40) } : {}), source,
      from: source === 'workshop' ? `Steam Workshop item ${clean(m.id)}` : SOURCE_LABEL[source],
      runsCode: source !== 'local',
      ...(off ? { off: true } : {}),
      ...(m.side === 'server' ? { serverOnly: true } : {}),
    }
  })
  const configs: PreviewConfig[] = Object.entries(b.configs || {}).map(([file, values]) => ({
    file: clean(file, 200),
    changes: Object.entries(values || {}).map(([key, value]) => ({ key: clean(key, 200), value: clean(Array.isArray(value) ? value.join(', ') : value, 200) })),
  })).filter(c => c.changes.length)
  return { mods, configs }
}

// one line for the top of the list
export function previewSummary(p: SharePreview): string {
  const yours = p.mods.filter(m => !m.serverOnly)
  const code = yours.filter(m => m.runsCode).length
  const settings = p.configs.reduce((n, c) => n + c.changes.length, 0)
  const parts = [yours.length ? `${yours.length} mod${yours.length === 1 ? '' : 's'}${code ? ` (${code === yours.length ? 'all' : code} can run code on your PC)` : ''}` : 'no mods']
  if (settings) parts.push(`${settings} setting${settings === 1 ? '' : 's'} in ${p.configs.length} file${p.configs.length === 1 ? '' : 's'}`)
  return parts.join(', ')
}
