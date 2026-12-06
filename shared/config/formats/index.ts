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
  // why a text can't be saved as this file (it doesn't parse), null when it can. A raw save
  // is refused with this message rather than writing a file the game can't read
  check?(text: string): string | null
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

// Whether the form editor can show a config file: it has a schema, and either the core has a
// codec for its format or the game's main side brings its own (gameCodec, e.g. 7 Days to Die's
// serverconfig.xml); otherwise it opens raw
export function formEditable(file: { schema?: unknown; format: ConfigFormat; gameCodec?: boolean }): boolean {
  return !!file.schema && (FORM_FORMATS.includes(file.format) || !!file.gameCodec)
}
