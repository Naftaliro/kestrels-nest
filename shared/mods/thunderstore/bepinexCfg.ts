// BepInEx 5 .cfg files (BepInEx/config/*.cfg). TOML-like, written by
// BepInEx.Configuration.ConfigFile:
//
//   ## Settings file was created by plugin Foo v1.2.3
//   ## Plugin GUID: com.example.foo
//
//   [Section]
//
//   ## Description (may span several "## " lines)
//   # Setting type: Boolean
//   # Default value: true
//   # Acceptable values: A, B          (enums)
//   # Acceptable value range: From 0 to 10   (ranges)
//   Key = value
//
// This parser keeps every line so edits do not lose comments, ordering,
// unknown lines or line endings. Real files mix CRLF and LF (multi-line
// descriptions are joined with "\n" inside a CRLF file), so each line keeps
// its own terminator.

export type CfgLine = { raw: string; eol?: string } & (
  | { kind: 'blank' }
  | { kind: 'comment' }
  | { kind: 'section'; name: string }
  | { kind: 'entry'; key: string; value: string }
  | { kind: 'other' }
);
type EntryLine = Extract<CfgLine, { kind: 'entry' }>;

export interface CfgDocument {
  lines: CfgLine[];
  /** Dominant line ending, used for lines this module adds. */
  eol: '\r\n' | '\n';
  bom: boolean;
}

export interface CfgEntryInfo {
  section: string;
  key: string;
  value: string;
  description?: string;
  type?: string;
  defaultValue?: string;
  acceptableValues?: string[];
  range?: { min: number; max: number };
  /** Index in doc.lines. */
  line: number;
}

const SECTION_RE = /^\s*\[(.+)\]\s*$/;
const ENTRY_RE = /^([^#=[][^=]*?)\s*=\s?(.*)$/;

function classify(raw: string): CfgLine {
  const t = raw.trim();
  if (!t) return { kind: 'blank', raw };
  if (t.startsWith('#') || t.startsWith(';')) return { kind: 'comment', raw };
  const s = SECTION_RE.exec(raw);
  if (s) return { kind: 'section', raw, name: s[1].trim() };
  const e = ENTRY_RE.exec(t);
  if (e) return { kind: 'entry', raw, key: e[1].trim(), value: e[2] };
  return { kind: 'other', raw };
}

export function parseCfg(text: string): CfgDocument {
  const bom = text.charCodeAt(0) === 0xfeff;
  const body = bom ? text.slice(1) : text;
  const crlf = (body.match(/\r\n/g) ?? []).length;
  const lf = (body.match(/\n/g) ?? []).length - crlf;
  const eol: '\r\n' | '\n' = crlf > 0 && crlf >= lf ? '\r\n' : '\n';
  const parts = body.split(/(\r\n|\n)/);
  const lines: CfgLine[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i];
    const lineEol = parts[i + 1] ?? '';
    if (raw === '' && lineEol === '' && i === parts.length - 1) break; // nothing after the final newline
    lines.push({ ...classify(raw), eol: lineEol });
  }
  return { lines, eol, bom };
}

export function serializeCfg(doc: CfgDocument): string {
  const last = doc.lines.length - 1;
  const body = doc.lines.map((l, i) => l.raw + (l.eol ?? (i === last ? '' : doc.eol))).join('');
  return (doc.bom ? '﻿' : '') + body;
}

export interface CfgHeader {
  pluginName?: string;
  pluginVersion?: string;
  pluginGuid?: string;
}

export function cfgHeader(doc: CfgDocument): CfgHeader {
  const h: CfgHeader = {};
  for (const l of doc.lines) {
    if (l.kind === 'section' || l.kind === 'entry') break;
    if (l.kind !== 'comment') continue;
    const created = /^##\s*Settings file was created by plugin (.+) v(\S+)\s*$/.exec(l.raw.trim());
    if (created) { h.pluginName = created[1]; h.pluginVersion = created[2]; }
    const guid = /^##\s*Plugin GUID:\s*(\S+)/.exec(l.raw.trim());
    if (guid) h.pluginGuid = guid[1];
  }
  return h;
}

export function listEntries(doc: CfgDocument): CfgEntryInfo[] {
  const out: CfgEntryInfo[] = [];
  let section = '';
  let pending: string[] = [];
  doc.lines.forEach((l, i) => {
    if (l.kind === 'section') { section = l.name; pending = []; return; }
    if (l.kind === 'blank') { pending = []; return; }
    if (l.kind === 'comment') { pending.push(l.raw.trim()); return; }
    if (l.kind !== 'entry') return;
    const info: CfgEntryInfo = { section, key: l.key, value: l.value, line: i };
    const desc: string[] = [];
    for (const c of pending) {
      let m: RegExpExecArray | null;
      if (c.startsWith('##')) desc.push(c.replace(/^##\s?/, ''));
      else if ((m = /^#\s*Setting type:\s*(.+)$/.exec(c))) info.type = m[1].trim();
      else if ((m = /^#\s*Default value:\s?(.*)$/.exec(c))) info.defaultValue = m[1];
      else if ((m = /^#\s*Acceptable values:\s*(.+)$/.exec(c))) info.acceptableValues = m[1].split(',').map((s) => s.trim()).filter(Boolean);
      else if ((m = /^#\s*Acceptable value range:\s*From\s+(\S+)\s+to\s+(\S+)/i.exec(c))) info.range = { min: Number(m[1]), max: Number(m[2]) };
    }
    const d = desc.join('\n').trim();
    if (d) info.description = d;
    out.push(info);
    pending = [];
  });
  return out;
}

function findEntry(doc: CfgDocument, section: string, key: string): number {
  let cur = '';
  let ci = -1;
  for (let i = 0; i < doc.lines.length; i++) {
    const l = doc.lines[i];
    if (l.kind === 'section') cur = l.name;
    else if (l.kind === 'entry' && cur === section) {
      if (l.key === key) return i;
      if (ci < 0 && l.key.toLowerCase() === key.toLowerCase()) ci = i;
    }
  }
  return ci;
}

export function getValue(doc: CfgDocument, section: string, key: string): string | undefined {
  const i = findEntry(doc, section, key);
  return i < 0 ? undefined : (doc.lines[i] as EntryLine).value;
}

/** Returns a new document with the value set; adds the key (and section) if missing. */
export function setValue(doc: CfgDocument, section: string, key: string, value: string): CfgDocument {
  if (/[\r\n]/.test(value)) throw new Error('Config values cannot contain line breaks');
  // a key or section that could start a new line, entry or section is refused too
  if (!key || /[\u0000-\u001f\u007f=[\]]/.test(key) || key.trim() !== key) throw new Error('That config setting name cannot be used');
  if (!section || /[\u0000-\u001f\u007f[\]]/.test(section)) throw new Error('That config section name cannot be used');
  const lines = [...doc.lines];
  const i = findEntry(doc, section, key);
  if (i >= 0) {
    const old = lines[i] as EntryLine;
    if (old.value === value) return doc;
    const indent = /^\s*/.exec(old.raw)?.[0] ?? '';
    lines[i] = { kind: 'entry', key: old.key, value, raw: `${indent}${old.key} = ${value}`, eol: old.eol };
    return { ...doc, lines };
  }
  const nl = doc.eol;
  const terminate = (idx: number) => {
    const l = lines[idx];
    if (l && !l.eol) lines[idx] = { ...l, eol: nl };
  };
  const entry: CfgLine = { kind: 'entry', key, value, raw: `${key} = ${value}`, eol: nl };
  const start = lines.findIndex((l) => l.kind === 'section' && l.name === section);
  if (start < 0) {
    terminate(lines.length - 1);
    if (lines.length && lines[lines.length - 1].kind !== 'blank') lines.push({ kind: 'blank', raw: '', eol: nl });
    lines.push({ kind: 'section', name: section, raw: `[${section}]`, eol: nl }, { kind: 'blank', raw: '', eol: nl }, entry);
    return { ...doc, lines };
  }
  let insertAt = start + 1;
  for (let j = start + 1; j < lines.length && lines[j].kind !== 'section'; j++) {
    if (lines[j].kind === 'entry') insertAt = j + 1;
  }
  terminate(insertAt - 1);
  lines.splice(insertAt, 0, { kind: 'blank', raw: '', eol: nl }, entry);
  return { ...doc, lines };
}

export interface CfgChange {
  section: string;
  key: string;
  from?: string;
  to?: string;
}

/** Keys whose values differ between two documents (by section+key). */
export function diffCfg(a: CfgDocument, b: CfgDocument): CfgChange[] {
  const map = (d: CfgDocument) => new Map(listEntries(d).map((e) => [`${e.section}\u0000${e.key}`, e]));
  const ma = map(a);
  const mb = map(b);
  const out: CfgChange[] = [];
  for (const [k, ea] of ma) {
    const eb = mb.get(k);
    if (!eb) out.push({ section: ea.section, key: ea.key, from: ea.value });
    else if (eb.value !== ea.value) out.push({ section: ea.section, key: ea.key, from: ea.value, to: eb.value });
  }
  for (const [k, eb] of mb) if (!ma.has(k)) out.push({ section: eb.section, key: eb.key, to: eb.value });
  return out;
}

/**
 * Applies the values of `source` onto `target`, keeping target's comments and
 * layout. Used to bring a friend's/host's config values into a local file
 * without clobbering local descriptions. `filter` limits which keys are copied.
 */
export function applyValues(
  target: CfgDocument,
  source: CfgDocument,
  opts: { addMissing?: boolean; filter?: (section: string, key: string) => boolean } = {},
): { doc: CfgDocument; changed: CfgChange[] } {
  let doc = target;
  const changed: CfgChange[] = [];
  for (const e of listEntries(source)) {
    if (opts.filter && !opts.filter(e.section, e.key)) continue;
    const cur = getValue(doc, e.section, e.key);
    if (cur === undefined && !opts.addMissing) continue;
    if (cur === e.value) continue;
    doc = setValue(doc, e.section, e.key, e.value);
    changed.push({ section: e.section, key: e.key, from: cur, to: e.value });
  }
  return { doc, changed };
}

/** Typed helpers for the schema-driven editor. */
export function cfgValueToJs(info: Pick<CfgEntryInfo, 'type' | 'value'>): string | number | boolean | string[] {
  const t = (info.type ?? '').toLowerCase();
  const v = info.value.trim();
  if (t === 'boolean') return v.toLowerCase() === 'true';
  if (['int32', 'int64', 'single', 'double', 'byte', 'int16', 'uint32', 'decimal'].includes(t) && v !== '' && !Number.isNaN(Number(v))) return Number(v);
  // Flags enums (e.g. LogLevel "Fatal, Error") are comma lists; plain strings are left alone.
  if (info.type && /,/.test(v) && t !== 'string' && !t.endsWith('[]')) return v.split(',').map((s) => s.trim()).filter(Boolean);
  return info.value;
}

export function jsToCfgValue(v: string | number | boolean | string[]): string {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.join(', ');
  return v;
}

/** Plugin config file names are usually the plugin GUID + ".cfg". */
export function cfgFileNameForGuid(guid: string): string {
  return `${guid}.cfg`;
}
