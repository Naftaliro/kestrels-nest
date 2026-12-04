// The suite mods' settings files in the core's config editor (ConfigProvider). One file per
// settings class an installed suite mod has; the form comes from the mod's own C# (read from
// the suite pack: types, defaults, ranges, choices, the explaining comment), mapped by
// shared/configMap.ts. Files are in the game's data folder (mods_config/<UID>/<file>), where
// the 1.2 mods read them; a 1.1 copy in the mod folder is read when there's no new one yet.
// The codec keeps the file the way the mods write it (floats as 2.0, every field present).
// Saving is refused while WorldBox runs: the mods read these on start and write them on exit.

import { existsSync } from 'fs'
import path from 'path'
import type { ConfigFileDescriptor, ConfigProvider, CoreContext } from '../../../shared/games/types'
import type { ConfigCodec } from '../../../shared/config/formats'
import {
  discoverMods, parseConfigJson, readConfigSchemas, resolveDataFile, serializeConfigJson, suiteDataDir, UNITY_KEYCODES,
  type BundledMod, type ConfigSchema,
} from '../shared/mods'
import { configFileId, configFileLabel, MANAGED_BY_APP, toCoreSchema, type KeyCodes } from '../shared/configMap'
import { depsFor, type SuiteContext } from './suite'
import { packMods } from './packs'

export const STATIC_FILE_ID = 'suite-settings'

interface Entry { id: string; folder: string; uid: string; modName: string; schema: ConfigSchema; declDir: string; dataDir: string }

const KEYCODES: KeyCodes = Object.entries(UNITY_KEYCODES).map(([name, value]) => ({ name, value })).sort((a, b) => a.value - b.value)

const schemaMemo = new Map<string, ConfigSchema[]>()
async function schemasOf(b: BundledMod): Promise<ConfigSchema[]> {
  const key = `${b.path}|${b.contentHash}`
  const hit = schemaMemo.get(key)
  if (hit) return hit
  const all = await readConfigSchemas(b.path).catch(() => [] as ConfigSchema[])
  schemaMemo.set(key, all)
  return all
}

export function wbConfigs(sc: SuiteContext): ConfigProvider & { entries(ctx: CoreContext): Promise<Entry[]> } {
  let last: Entry[] = []

  async function entries(ctx: CoreContext): Promise<Entry[]> {
    const d = await depsFor(sc, ctx)
    if (!d) return (last = [])
    const bundled = await packMods(d.pack)
    const inv = await discoverMods(d.install)
    const out: Entry[] = []
    for (const b of bundled) {
      const m = inv.mods.find(x => x.uid === b.decl.uid && !x.shadowedBy && !x.error && x.source !== 'legacy-disabled')
      if (!m) continue
      for (const s of await schemasOf(b)) {
        if (s.fields.every(f => f.name in MANAGED_BY_APP)) continue
        out.push({ id: configFileId(b.folder, s.fileName), folder: b.folder, uid: b.decl.uid, modName: m.decl?.name || b.decl.name, schema: s, declDir: m.declDir, dataDir: suiteDataDir(d.modsConfigDir!, b.decl.uid) })
      }
    }
    return (last = out)
  }

  const find = async (fileId: string, ctx: CoreContext) => (last.find(e => e.id === fileId) || (await entries(ctx)).find(e => e.id === fileId))

  return {
    entries,
    files: async (_scope, ctx) => (await entries(ctx)).map((e): ConfigFileDescriptor => ({
      id: e.id,
      label: configFileLabel(e.modName, e.schema.fileName, e.folder),
      format: 'json',
      scope: 'client',
      schema: toCoreSchema(e.schema, KEYCODES),
      help: `${e.modName}'s ${e.schema.fileName}. The mod reads it when WorldBox starts.`,
    })),
    resolve: async (fileId, _scope, ctx) => {
      if (fileId === STATIC_FILE_ID) {
        const d = await depsFor(sc, ctx)
        if (!d?.modsConfigDir) return null
        return path.join(suiteDataDir(d.modsConfigDir, 'DEV_3HZ_WORLDBOX_SUITEHUB'), 'suitehub_config.json')
      }
      const e = await find(fileId, ctx)
      if (!e) return null
      const r = await resolveDataFile({ dataDir: e.dataDir, legacyDir: e.declDir }, e.schema.fileName)
      // the 1.1 copy in the mod folder is read until there's a new one; saving always writes the
      // data folder (the core writes where it read, so point it there once a copy exists)
      if (r.where === 'mod-folder' && !existsSync(path.join(e.dataDir, e.schema.fileName))) return r.path
      return path.join(e.dataDir, e.schema.fileName)
    },
    codec: (fileId) => {
      const e = last.find(x => x.id === fileId)
      return e ? suiteCodec(e.schema) : null
    },
    locked: async () => ((await sc.wb.isGameRunning().catch(() => false)) ? 'WorldBox is running. The mods read their settings when the game starts and save them when it closes, so close WorldBox first, then save.' : null),
  }
}

// What the core's form sees: every field as text. Maps and lists as JSON (read only)
export function suiteCodec(schema: ConfigSchema): ConfigCodec {
  return {
    read: (text) => {
      const doc = parseConfigJson(text || '{}')
      const out: Record<string, string> = {}
      for (const f of schema.fields) {
        const v = f.name in doc.values ? doc.values[f.name] : f.default
        if (v === undefined || v === null) continue
        out[f.name] = typeof v === 'object' ? JSON.stringify(v) : String(v)
      }
      return out
    },
    write: (text, changes) => {
      const doc = parseConfigJson(text || '{}')
      const values: Record<string, unknown> = {}
      // every field the mod has, in its order: the mod would add the missing ones anyway
      for (const f of schema.fields) values[f.name] = f.name in doc.values ? doc.values[f.name] : f.default
      for (const [k, v] of Object.entries(doc.values)) if (!(k in values)) values[k] = v
      const floats = new Set(doc.floatKeys)
      for (const f of schema.fields) if (f.type === 'float') floats.add(f.name)
      for (const [k, raw] of Object.entries(changes)) {
        const f = schema.fields.find(x => x.name === k)
        if (!f || k in MANAGED_BY_APP) continue
        switch (f.type) {
          case 'bool': values[k] = raw === 'true'; break
          case 'int': values[k] = Math.round(Number(raw)); break
          case 'float': values[k] = Number(raw); break
          case 'enum': case 'keycode': values[k] = Number(raw); break
          case 'string': values[k] = raw; break
          default: break
        }
      }
      return serializeConfigJson(values, floats)
    },
  }
}
