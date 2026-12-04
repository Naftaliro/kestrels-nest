// BepInEx .cfg files for the core's config editor (shared/config/schema.ts): fields from the
// file's own comments ("# Setting type: Boolean", "# Acceptable values: ...", ranges), read and
// written by bepinexCfg.ts so comments, order and line endings stay as they were. Moved from the
// Valheim module; any BepInEx game uses it. Pure.

import type { ConfigField, ConfigSchema } from '../../config/schema';
import type { ConfigCodec } from '../../config/formats';
import { listEntries, parseCfg, serializeCfg, setValue, type CfgEntryInfo } from './bepinexCfg';

const keyOf = (e: Pick<CfgEntryInfo, 'section' | 'key'>) => `${e.section}.${e.key}`;

function fieldOf(e: CfgEntryInfo): ConfigField {
  const t = (e.type || '').toLowerCase();
  const base = { key: keyOf(e), label: e.key, category: e.section || 'General', ...(e.description ? { help: e.description } : {}) };
  if (e.acceptableValues?.length) {
    return { ...base, type: 'enum', options: e.acceptableValues.map((v) => ({ value: v, label: v })), ...(e.defaultValue !== undefined ? { default: e.defaultValue } : {}) };
  }
  if (t === 'boolean') return { ...base, type: 'bool', ...(e.defaultValue !== undefined ? { default: e.defaultValue.trim().toLowerCase() === 'true' } : {}) };
  if (/^(u?int(16|32|64)|byte|sbyte)$/.test(t)) {
    return { ...base, type: 'int', ...(e.range ? { min: e.range.min, max: e.range.max } : {}), ...(e.defaultValue !== undefined && /^-?\d+$/.test(e.defaultValue.trim()) ? { default: Number(e.defaultValue) } : {}) };
  }
  if (t === 'single' || t === 'double' || t === 'decimal') {
    return { ...base, type: 'float', ...(e.range ? { min: e.range.min, max: e.range.max } : {}), ...(e.defaultValue !== undefined && !Number.isNaN(Number(e.defaultValue)) && e.defaultValue.trim() !== '' ? { default: Number(e.defaultValue) } : {}) };
  }
  return { ...base, type: 'string', ...(e.defaultValue !== undefined ? { default: e.defaultValue } : {}) };
}

export function cfgSchema(text: string): ConfigSchema {
  const entries = listEntries(parseCfg(text));
  const cats: string[] = [];
  for (const e of entries) if (!cats.includes(e.section || 'General')) cats.push(e.section || 'General');
  return { categories: cats, fields: entries.map(fieldOf) };
}

// "Section.Key" values; sections and keys may hold dots themselves, so writes match against
// the file's own entries rather than splitting
export const CFG_CODEC: ConfigCodec = {
  read: (text) => Object.fromEntries(listEntries(parseCfg(text)).map((e) => [keyOf(e), e.value])),
  write: (text, changes) => {
    let doc = parseCfg(text);
    const entries = listEntries(doc);
    for (const [k, v] of Object.entries(changes)) {
      const e = entries.find((x) => keyOf(x) === k);
      if (e) doc = setValue(doc, e.section, e.key, v);
      else {
        const dot = k.indexOf('.');
        if (dot > 0) doc = setValue(doc, k.slice(0, dot), k.slice(dot + 1), v);
      }
    }
    return serializeCfg(doc);
  },
};

// A safe config file id for a .cfg (the core keeps history under it)
export function cfgFileId(fileName: string): string | null {
  return /^[A-Za-z0-9._ -]{1,120}\.cfg$/i.test(fileName) ? `cfg-${fileName.replace(/ /g, '_')}` : null;
}

// The mod loader's own settings file (BepInEx/config/BepInEx.cfg in a profile), for games that
// list it as a fixed config file: the few settings players change, the rest stays in the raw
// editor. Keys as BepInEx 5.4 writes them
export const BEPINEX_CFG_FILE_ID = 'bepinex';
export const BEPINEX_CFG_SCHEMA: ConfigSchema = {
  categories: ['Logging.Console', 'Logging.Disk', 'Chainloader'],
  fields: [
    { key: 'Logging.Console.Enabled', label: 'Show the mod loader\'s console window', category: 'Logging.Console', type: 'bool', default: false, help: 'A black window next to the game with what the mods say. Handy when something breaks; most people turn it off.' },
    { key: 'Logging.Console.LogLevels', label: 'What the console shows', category: 'Logging.Console', type: 'string', default: 'Fatal, Error, Warning, Message, Info', advanced: true },
    { key: 'Logging.Disk.Enabled', label: 'Write LogOutput.log', category: 'Logging.Disk', type: 'bool', default: true, help: 'The log "Find the broken mod" and crash reports read. Leave it on.' },
    { key: 'Logging.Disk.LogLevels', label: 'What the log file holds', category: 'Logging.Disk', type: 'string', default: 'All', advanced: true },
    { key: 'Chainloader.HideManagerGameObject', label: 'Hide the mod loader from the game', category: 'Chainloader', type: 'bool', default: false, advanced: true, help: 'Only if a mod\'s page says so.' },
  ],
};
