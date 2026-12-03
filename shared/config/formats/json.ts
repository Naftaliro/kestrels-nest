// JSON config files with settings at the top level (or one object deep, as "a.b"). Values
// come out as strings for the schema engine and go back in as the JSON type they had (or a
// number/boolean when the string is one, for new keys). Key order is kept; the file is
// re-indented with the indent it had.

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

function indentOf(text: string): string | number {
  const m = text.match(/\n([ \t]+)"/)
  return m ? m[1] : 2
}

export function parseFlatJson(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  let data: Json
  try { data = JSON.parse(text.replace(/^\uFEFF/, '') || '{}') } catch { return out }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return out
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v)) if (v2 === null || typeof v2 !== 'object') out[`${k}.${k2}`] = String(v2)
    } else if (Array.isArray(v)) {
      out[k] = v.map(String).join(',')
    } else {
      out[k] = String(v)
    }
  }
  return out
}

function typed(raw: string, before: Json | undefined): Json {
  if (typeof before === 'number') return Number(raw)
  if (typeof before === 'boolean') return raw === 'true'
  if (typeof before === 'string') return raw
  if (Array.isArray(before)) return raw === '' ? [] : raw.split(',')
  if (/^(true|false)$/.test(raw)) return raw === 'true'
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw)
  return raw
}

export function updateFlatJson(text: string, changes: Record<string, string>): string {
  let data: { [k: string]: Json }
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/, '') || '{}')
    data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    throw new Error("The file isn't valid JSON, so it can only be changed in the raw editor.")
  }
  for (const [key, raw] of Object.entries(changes)) {
    const dot = key.indexOf('.')
    const top = dot > 0 ? key.slice(0, dot) : key
    if (dot > 0 && data[top] && typeof data[top] === 'object' && !Array.isArray(data[top])) {
      const obj = data[top] as { [k: string]: Json }
      obj[key.slice(dot + 1)] = typed(raw, obj[key.slice(dot + 1)])
    } else {
      data[key] = typed(raw, data[key])
    }
  }
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  return JSON.stringify(data, null, indentOf(text)).replace(/\n/g, eol) + (/\r?\n$/.test(text) ? eol : '')
}
