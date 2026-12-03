// The config file formats the schema-driven editor can read and write in place. Formats not
// here (xml, lua, yaml, args) still open in the raw-file editor.

import type { ConfigFormat } from '../schema'
import { parseIni, updateIni } from './ini'
import { parseFlatJson, updateFlatJson } from './json'

export interface ConfigCodec {
  // every setting in the file as the raw string the schema engine parses
  read(text: string): Record<string, string>
  // the file with these settings changed, everything else as it was
  write(text: string, changes: Record<string, string>): string
}

const CODECS: Partial<Record<ConfigFormat, ConfigCodec>> = {
  ini: { read: t => parseIni(t).values, write: updateIni },
  kv: { read: t => parseIni(t).values, write: updateIni },
  json: { read: parseFlatJson, write: updateFlatJson },
}

export function codecFor(format: ConfigFormat): ConfigCodec | null {
  return CODECS[format] ?? null
}

export const FORM_FORMATS = Object.keys(CODECS) as ConfigFormat[]
