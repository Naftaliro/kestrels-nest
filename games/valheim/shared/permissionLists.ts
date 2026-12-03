// adminlist.txt / bannedlist.txt / permittedlist.txt in the server save dir.
// One "Platform User ID" per line, format [Platform]_[UserID], case sensitive
// (manual). The server creates each file with a single "// ..." comment line
// and CRLF line endings on Windows. Adding anyone to permittedlist.txt locks
// out everyone else.

import type { PermissionListFile } from './constants';

export const LIST_HEADERS: Record<PermissionListFile, string> = {
  'adminlist.txt': '// List admin players ID  ONE per line',
  'bannedlist.txt': '// List banned players ID  ONE per line',
  'permittedlist.txt': '// List permitted players ID ONE per line',
};

export type PlatformIdKind = 'Steam' | 'PlayFab' | 'Xbox' | 'PS' | 'Unknown';

export interface ParsedList {
  /** Lines in file order; comments and blanks are kept so a round trip is lossless. */
  lines: Array<{ kind: 'comment' | 'blank'; text: string } | { kind: 'id'; id: string; text: string }>;
  eol: '\r\n' | '\n';
  trailingNewline: boolean;
}

export function parsePermissionList(text: string): ParsedList {
  const eol: '\r\n' | '\n' = text.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = /\r?\n$/.test(text);
  const raw = text.length === 0 ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/);
  const lines: ParsedList['lines'] = raw.map((line) => {
    const t = line.trim();
    if (!t) return { kind: 'blank', text: line };
    if (t.startsWith('//') || t.startsWith('#')) return { kind: 'comment', text: line };
    return { kind: 'id', id: t, text: line };
  });
  return { lines, eol, trailingNewline };
}

export function listIds(list: ParsedList): string[] {
  return list.lines.flatMap((l) => (l.kind === 'id' ? [l.id] : []));
}

export function serializePermissionList(list: ParsedList): string {
  const body = list.lines.map((l) => l.text).join(list.eol);
  return list.lines.length && list.trailingNewline ? body + list.eol : body;
}

/** Fresh file content like the server writes it. */
export function emptyPermissionList(file: PermissionListFile, eol: '\r\n' | '\n' = '\r\n'): ParsedList {
  return { lines: [{ kind: 'comment', text: LIST_HEADERS[file] }], eol, trailingNewline: true };
}

export function addId(list: ParsedList, id: string): ParsedList {
  const norm = normalizePlatformId(id);
  if (!norm) throw new Error(`Not a valid player id: "${id}"`);
  if (listIds(list).includes(norm)) return list;
  return { ...list, lines: [...list.lines, { kind: 'id', id: norm, text: norm }] };
}

export function removeId(list: ParsedList, id: string): ParsedList {
  const norm = normalizePlatformId(id) ?? id.trim();
  return { ...list, lines: list.lines.filter((l) => !(l.kind === 'id' && (l.id === norm || l.id === id.trim()))) };
}

export function setIds(list: ParsedList, ids: string[]): ParsedList {
  let out: ParsedList = { ...list, lines: list.lines.filter((l) => l.kind !== 'id') };
  for (const id of ids) out = addId(out, id);
  return out;
}

/**
 * Accepts "Steam_7656...", a bare SteamID64 (17 digits starting 7656119), or
 * other "Platform_id" forms. Returns the canonical "Platform_id" or null.
 */
export function normalizePlatformId(input: string): string | null {
  const t = input.trim();
  if (!t || /\s/.test(t)) return null;
  if (/^7656119\d{10}$/.test(t)) return `Steam_${t}`;
  const m = /^([A-Za-z]+)_(\S+)$/.exec(t);
  if (!m) return null;
  const known: Record<string, string> = { steam: 'Steam', playfab: 'PlayFab', xbox: 'Xbox', ps: 'PS' };
  const platform = known[m[1].toLowerCase()] ?? m[1];
  if (platform === 'Steam' && !/^\d{17}$/.test(m[2])) return null;
  return `${platform}_${m[2]}`;
}

export function platformOf(id: string): PlatformIdKind {
  const p = id.split('_')[0];
  return p === 'Steam' || p === 'PlayFab' || p === 'Xbox' || p === 'PS' ? p : 'Unknown';
}

export interface ListWarnings {
  file: PermissionListFile;
  message: string;
}

/** Cross-list sanity checks for the UI. */
export function checkLists(lists: Partial<Record<PermissionListFile, ParsedList>>): ListWarnings[] {
  const out: ListWarnings[] = [];
  const admins = lists['adminlist.txt'] ? listIds(lists['adminlist.txt']) : [];
  const banned = lists['bannedlist.txt'] ? listIds(lists['bannedlist.txt']) : [];
  const permitted = lists['permittedlist.txt'] ? listIds(lists['permittedlist.txt']) : [];
  if (permitted.length) {
    out.push({ file: 'permittedlist.txt', message: `Only the ${permitted.length} permitted player(s) can join; everyone else is refused.` });
    for (const a of admins) {
      if (!permitted.includes(a)) out.push({ file: 'permittedlist.txt', message: `Admin ${a} is not on the permitted list and cannot join.` });
    }
  }
  for (const b of banned) {
    if (admins.includes(b)) out.push({ file: 'bannedlist.txt', message: `${b} is both admin and banned.` });
  }
  for (const [file, l] of Object.entries(lists) as Array<[PermissionListFile, ParsedList]>) {
    for (const line of l.lines) {
      if (line.kind === 'id' && !normalizePlatformId(line.id)) out.push({ file, message: `"${line.id}" does not look like a player id (expected Steam_7656... or Platform_id).` });
      else if (line.kind === 'id' && /^\d+$/.test(line.id)) out.push({ file, message: `"${line.id}" has no platform prefix; current servers expect Steam_${line.id}.` });
    }
  }
  return out;
}
