// Valve's KeyValues text format (libraryfolders.vdf, appmanifest_*.acf, localconfig.vdf).
// Pure. Moved here from the Valheim module so the core and every game use one parser.

export type VdfValue = string | VdfObject;
export interface VdfObject { [key: string]: VdfValue }

/** Minimal KeyValues parser: quoted/unquoted tokens, { }, // comments, \\ \" \n \t escapes. Keys are kept as written. */
export function parseVdf(text: string): VdfObject {
  const tokens: Array<{ t: 'str' | '{' | '}'; v?: string }> = [];
  let i = 0;
  const s = text.replace(/^\uFEFF/, '');
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '{' || c === '}') { tokens.push({ t: c }); i++; continue; }
    if (c === '"') {
      let v = '';
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length) {
          const n = s[i + 1];
          v += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          i += 2;
        } else v += s[i++];
      }
      i++;
      tokens.push({ t: 'str', v });
      continue;
    }
    let v = '';
    while (i < s.length && !/[\s{}"]/.test(s[i])) v += s[i++];
    tokens.push({ t: 'str', v });
  }
  let p = 0;
  const parseObj = (top: boolean): VdfObject => {
    const o: VdfObject = {};
    while (p < tokens.length) {
      const tk = tokens[p++];
      if (tk.t === '}') { if (top) throw new Error('Unexpected } in VDF'); return o; }
      if (tk.t !== 'str') throw new Error('Expected key in VDF');
      const next = tokens[p++];
      if (!next) throw new Error(`Missing value for ${tk.v} in VDF`);
      if (next.t === '{') o[tk.v!] = parseObj(false);
      else if (next.t === 'str') o[tk.v!] = next.v!;
      else throw new Error('Unexpected } in VDF');
    }
    if (!top) throw new Error('Unclosed { in VDF');
    return o;
  };
  return parseObj(true);
}

export function vdfGet(o: VdfObject | undefined, key: string): VdfValue | undefined {
  if (!o) return undefined;
  const k = Object.keys(o).find((x) => x.toLowerCase() === key.toLowerCase());
  return k === undefined ? undefined : o[k];
}
