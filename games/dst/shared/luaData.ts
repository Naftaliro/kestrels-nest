// A small, safe reader for the Lua files Don't Starve Together keeps its data in (modinfo.lua,
// modoverrides.lua, worldgenoverride.lua, dedicated_server_mods_setup.lua). It never runs
// anything: it reads the text, understands literal data (strings, numbers, booleans, nil,
// tables), simple assignments and references to values set earlier, string joins (..) and
// plain arithmetic, and calls it can name (ServerModSetup("123")). Anything else (a function
// call's result, a loop, a condition on something it can't know) is an Unknown value with
// the reason, never a guess. Statements it can't read (if/for/while blocks, functions) are
// skipped by counting their block keywords. Limits on size, tokens and nesting keep a hostile
// file from taking long. Pure: no Node, Electron or DOM.

export interface LuaUnknown { kind: 'unknown'; why: string }
export interface LuaTable { kind: 'table'; entries: Array<{ key: LuaKey; value: LuaValue }> }
export type LuaKey = string | number | boolean
export type LuaScalar = string | number | boolean | null
export type LuaValue = LuaScalar | LuaTable | LuaUnknown

export const MAX_LUA_BYTES = 1024 * 1024
const MAX_TOKENS = 400_000
const MAX_DEPTH = 120

export class LuaReadError extends Error {}

export const unknown = (why: string): LuaUnknown => ({ kind: 'unknown', why })
export const isUnknown = (v: unknown): v is LuaUnknown => !!v && typeof v === 'object' && (v as LuaUnknown).kind === 'unknown'
export const isTable = (v: unknown): v is LuaTable => !!v && typeof v === 'object' && (v as LuaTable).kind === 'table'

// ── tokens ──

type Tok =
  | { t: 'name'; v: string; line: number }
  | { t: 'str'; v: string; line: number }
  | { t: 'num'; v: number; line: number }
  | { t: 'op'; v: string; line: number }
  | { t: 'eof'; line: number }

const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while'])
const OPS = ['...', '..', '==', '~=', '<=', '>=', '//', '::', '<<', '>>', '+', '-', '*', '/', '%', '^', '#', '&', '~', '|', '<', '>', '=', '(', ')', '{', '}', '[', ']', ';', ':', ',', '.']

function longBracket(src: string, i: number): { level: number; start: number } | null {
  if (src[i] !== '[') return null
  let j = i + 1
  while (src[j] === '=') j++
  return src[j] === '[' ? { level: j - i - 1, start: j + 1 } : null
}

export function tokenize(src: string): Tok[] {
  if (src.length > MAX_LUA_BYTES) throw new LuaReadError('The file is too big to read.')
  const out: Tok[] = []
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0
  let line = 1
  const push = (tok: Tok) => { out.push(tok); if (out.length > MAX_TOKENS) throw new LuaReadError('The file is too long to read.') }
  const readLong = (at: number, level: number): { text: string; end: number } => {
    const close = `]${'='.repeat(level)}]`
    const end = src.indexOf(close, at)
    if (end < 0) throw new LuaReadError(`A long string or comment on line ${line} never ends.`)
    let text = src.slice(at, end)
    line += (text.match(/\n/g) || []).length
    // a newline right after the opening bracket isn't part of the string
    text = text.replace(/^\r?\n/, '')
    return { text, end: end + close.length }
  }
  while (i < src.length) {
    const c = src[i]
    if (c === '\n') { line++; i++; continue }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; continue }
    if (c === '-' && src[i + 1] === '-') {
      const lb = longBracket(src, i + 2)
      if (lb) { i = readLong(lb.start, lb.level).end; continue }
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    // a "#!" first line
    if (i === 0 && c === '#' && src[1] === '!') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++
      push({ t: 'name', v: src.slice(i, j), line })
      i = j
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const m = /^0[xX]([0-9a-fA-F]*)(\.[0-9a-fA-F]*)?([pP][+-]?\d+)?/.exec(src.slice(i)) || /^(\d*\.?\d*)([eE][+-]?\d+)?/.exec(src.slice(i))
      const text = m![0]
      const v = /^0[xX]/.test(text) ? parseInt(text, 16) : Number(text)
      if (!Number.isFinite(v)) throw new LuaReadError(`A number on line ${line} can't be read.`)
      push({ t: 'num', v, line })
      i += text.length
      continue
    }
    if (c === '"' || c === "'") {
      const r = readQuoted(src, i, line)
      push({ t: 'str', v: r.text, line })
      line = r.line
      i = r.end
      continue
    }
    const lb = longBracket(src, i)
    if (lb) {
      const startLine = line
      const r = readLong(lb.start, lb.level)
      push({ t: 'str', v: r.text, line: startLine })
      i = r.end
      continue
    }
    const op = OPS.find(o => src.startsWith(o, i))
    if (!op) throw new LuaReadError(`Line ${line} has a character that isn't Lua (${JSON.stringify(c)}).`)
    push({ t: 'op', v: op, line })
    i += op.length
  }
  out.push({ t: 'eof', line })
  return out
}

function readQuoted(src: string, start: number, line: number): { text: string; end: number; line: number } {
  const q = src[start]
  let i = start + 1
  let s = ''
  while (i < src.length) {
    const c = src[i]
    if (c === q) return { text: s, end: i + 1, line }
    if (c === '\n') throw new LuaReadError(`A string on line ${line} never ends.`)
    if (c === '\\') {
      const n = src[i + 1]
      const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '\\': '\\', '"': '"', "'": "'", '\n': '\n' }
      if (n in simple) { s += simple[n]; if (n === '\n') line++; i += 2; continue }
      if (n === 'z') { i += 2; while (i < src.length && /\s/.test(src[i])) { if (src[i] === '\n') line++; i++ } continue }
      if (n === 'x') { const h = src.slice(i + 2, i + 4); if (!/^[0-9a-fA-F]{2}$/.test(h)) throw new LuaReadError(`Line ${line}: a bad \\x escape.`); s += String.fromCharCode(parseInt(h, 16)); i += 4; continue }
      if (/[0-9]/.test(n)) { const m = /^[0-9]{1,3}/.exec(src.slice(i + 1))![0]; s += String.fromCharCode(Math.min(255, Number(m))); i += 1 + m.length; continue }
      if (n === 'u' && src[i + 2] === '{') {
        const end = src.indexOf('}', i + 3)
        const cp = parseInt(src.slice(i + 3, end), 16)
        if (end < 0 || !Number.isFinite(cp) || cp > 0x10ffff) throw new LuaReadError(`Line ${line}: a bad \\u escape.`)
        s += String.fromCodePoint(cp)
        i = end + 1
        continue
      }
      throw new LuaReadError(`Line ${line}: an escape Lua doesn't know (\\${n}).`)
    }
    s += c
    i++
  }
  throw new LuaReadError(`A string on line ${line} never ends.`)
}

// ── reading ──

export interface LuaCall { name: string; args: LuaValue[]; line: number }

export interface LuaChunk {
  // every global assigned at the top level, last value wins (inside a skipped block: unknown)
  globals: Record<string, LuaValue>
  // what a top-level `return` gave (modoverrides.lua, worldgenoverride.lua)
  returned?: LuaValue
  // top-level calls to plain names, with their arguments (ServerModSetup("123"))
  calls: LuaCall[]
  // things it read past without understanding, one line each
  skipped: string[]
}

export interface ReadOptions {
  // names the file may read that come from outside (modinfo: locale, folder_name): unknown
  // unless given here
  env?: Record<string, LuaValue>
}

class Reader {
  private p = 0
  private depth = 0
  // locals and globals, innermost scope last; a skipped block's assignments make names unknown
  private scope: Map<string, LuaValue>[] = []
  globals: Record<string, LuaValue> = {}
  calls: LuaCall[] = []
  skipped: string[] = []
  returned?: LuaValue

  constructor(private toks: Tok[], env: Record<string, LuaValue>) {
    this.scope.push(new Map(Object.entries(env)))
  }

  private get tok(): Tok { return this.toks[this.p] }
  private eof(): boolean { return this.toks[this.p].t === 'eof' }
  private peek(n = 1): Tok { return this.toks[Math.min(this.p + n, this.toks.length - 1)] }
  private next(): Tok { const t = this.toks[this.p]; if (this.p < this.toks.length - 1) this.p++; return t }
  private isOp(v: string, t: Tok = this.tok) { return t.t === 'op' && t.v === v }
  private isKw(v: string, t: Tok = this.tok) { return t.t === 'name' && t.v === v }
  private expectOp(v: string) {
    if (!this.isOp(v)) throw new LuaReadError(`Line ${this.tok.line}: expected "${v}".`)
    this.next()
  }
  private deeper<T>(f: () => T): T {
    if (++this.depth > MAX_DEPTH) throw new LuaReadError('The file nests too deep to read.')
    try { return f() } finally { this.depth-- }
  }

  private lookup(name: string): LuaValue {
    for (let i = this.scope.length - 1; i >= 0; i--) if (this.scope[i].has(name)) return this.scope[i].get(name)!
    if (name in this.globals) return this.globals[name]
    return unknown(`${name} comes from the game`)
  }

  chunk() {
    while (this.tok.t !== 'eof') {
      if (this.isOp(';')) { this.next(); continue }
      if (this.isKw('return')) {
        this.next()
        this.returned = this.isOp(';') || this.eof() ? null : this.expr()
        if (this.isOp(',')) { while (this.isOp(',')) { this.next(); this.expr() } }
        if (this.isOp(';')) this.next()
        if (!this.eof()) this.skipped.push(`Line ${this.tok.line}: something after return`)
        return
      }
      this.statement()
    }
  }

  private statement() {
    const t = this.tok
    if (this.isKw('local')) {
      this.next()
      if (this.isKw('function')) { this.next(); const name = this.next(); this.funcBody(); if (name.t === 'name') this.scope[this.scope.length - 1].set(name.v, unknown(`${name.v} is a function`)); return }
      const names: string[] = []
      do {
        const n = this.next()
        if (n.t !== 'name') throw new LuaReadError(`Line ${n.line}: expected a name after local.`)
        names.push(n.v)
        if (this.isOp('<')) { this.next(); this.next(); this.expectOp('>') }
      } while (this.isOp(',') && this.next())
      let values: LuaValue[] = []
      if (this.isOp('=')) { this.next(); values = this.exprList() }
      const sc = this.scope[this.scope.length - 1]
      names.forEach((n, i) => sc.set(n, i < values.length ? values[i] : values.length ? unknown(`${n} comes from a list`) : null))
      return
    }
    if (this.isKw('function')) {
      this.next()
      let name = ''
      while (this.tok.t === 'name' || this.isOp('.') || this.isOp(':')) name += String((this.next() as { v: string }).v)
      this.funcBody()
      if (/^[A-Za-z_]\w*$/.test(name)) this.globals[name] = unknown(`${name} is a function`)
      return
    }
    if (this.isKw('if') || this.isKw('while') || this.isKw('for') || this.isKw('do') || this.isKw('repeat')) {
      this.skipBlock()
      this.skipped.push(`Line ${t.line}: a ${t.t === 'name' ? t.v : ''} block`)
      return
    }
    if (this.isKw('goto') || this.isKw('break')) { this.next(); if (this.tok.t === 'name') this.next(); return }
    if (this.isOp('::')) { this.next(); this.next(); this.expectOp('::'); return }
    // an assignment or a call
    const targets: Array<{ name?: string; path?: string[] }> = []
    const first = this.target()
    if (first.call) {
      if (first.call.name) this.calls.push({ name: first.call.name, args: first.call.args, line: t.line })
      return
    }
    targets.push(first)
    while (this.isOp(',')) { this.next(); targets.push(this.target()) }
    this.expectOp('=')
    const values = this.exprList()
    targets.forEach((tg, i) => {
      const v = i < values.length ? values[i] : null
      if (tg.name && !tg.path) this.assign(tg.name, v)
      else if (tg.name && tg.path) this.assignField(tg.name, tg.path, v)
    })
  }

  private assign(name: string, v: LuaValue) {
    for (let i = this.scope.length - 1; i >= 1; i--) if (this.scope[i].has(name)) { this.scope[i].set(name, v); return }
    if (this.scope[0].has(name) && !(name in this.globals)) { this.scope[0].delete(name) }
    this.globals[name] = v
  }

  // t.a.b = v on a table we know: keep it in step
  private assignField(name: string, path: string[], v: LuaValue) {
    let cur = this.lookup(name)
    for (let i = 0; i < path.length - 1; i++) cur = isTable(cur) ? tableGet(cur, path[i]) ?? null : null
    if (!isTable(cur)) return
    const key = path[path.length - 1]
    const e = cur.entries.find(x => x.key === key)
    if (e) e.value = v; else cur.entries.push({ key, value: v })
  }

  // what's on the left of = (or a call statement)
  private target(): { name?: string; path?: string[]; call?: { name?: string; args: LuaValue[] } } {
    const n = this.next()
    let name: string | undefined
    if (n.t === 'name' && !KEYWORDS.has(n.v)) name = n.v
    else if (n.t === 'op' && n.v === '(') { this.expr(); this.expectOp(')') }
    else throw new LuaReadError(`Line ${n.line}: a statement Lua doesn't have.`)
    const path: string[] = []
    let plain = true
    for (;;) {
      if (this.isOp('.')) { this.next(); const f = this.next(); if (f.t !== 'name') throw new LuaReadError(`Line ${f.line}: expected a field name.`); path.push(f.v); continue }
      if (this.isOp('[')) { this.next(); const k = this.expr(); this.expectOp(']'); if (typeof k === 'string') path.push(k); else plain = false; continue }
      if (this.isOp(':')) { this.next(); this.next(); const args = this.callArgs(); if (this.isOp('=') || this.isOp(',')) throw new LuaReadError(`Line ${this.tok.line}: can't assign to a call.`); if (!this.continuesSuffix()) return { call: { args } }; plain = false; continue }
      if (this.isOp('(') || this.tok.t === 'str' || this.isOp('{')) {
        const args = this.callArgs()
        if (!this.continuesSuffix()) return { call: { ...(name && !path.length && plain ? { name } : {}), args } }
        plain = false
        continue
      }
      break
    }
    return plain ? { ...(name ? { name } : {}), ...(path.length ? { path } : {}) } : {}
  }

  private continuesSuffix() { return this.isOp('.') || this.isOp('[') || this.isOp(':') || this.isOp('(') || this.isOp('{') || this.tok.t === 'str' }

  private callArgs(): LuaValue[] {
    if (this.tok.t === 'str') return [(this.next() as { v: string }).v]
    if (this.isOp('{')) return [this.table()]
    this.expectOp('(')
    const args = this.isOp(')') ? [] : this.exprList()
    this.expectOp(')')
    return args
  }

  // a function's parameters and body, read past
  private funcBody() {
    this.expectOp('(')
    while (!this.isOp(')')) { if (this.eof()) throw new LuaReadError('A function never ends.'); this.next() }
    this.next()
    this.skipUntilEnd()
  }

  // skips to the `end` that closes the block we're in (counting nested blocks)
  private skipUntilEnd() {
    let depth = 1
    while (depth > 0) {
      const t = this.next()
      if (t.t === 'eof') throw new LuaReadError('A block never ends (a missing "end").')
      if (t.t !== 'name') continue
      // while/for blocks open with their `do`
      if (t.v === 'function' || t.v === 'if' || t.v === 'do') depth++
      else if (t.v === 'repeat') this.skipUntilUntil()
      else if (t.v === 'end') depth--
    }
  }

  private skipTo(kw: string) {
    for (;;) {
      const t = this.next()
      if (t.t === 'eof') throw new LuaReadError(`Expected "${kw}".`)
      if (t.t === 'name' && t.v === 'function') this.skipFunctionExpr()
      if (t.t === 'name' && t.v === kw) return
    }
  }

  private skipFunctionExpr() {
    this.expectOp('(')
    while (!this.isOp(')')) { if (this.eof()) throw new LuaReadError('A function never ends.'); this.next() }
    this.next()
    this.skipUntilEnd()
  }

  private skipUntilUntil() {
    let depth = 1
    while (depth > 0) {
      const t = this.next()
      if (t.t === 'eof') throw new LuaReadError('A repeat block never ends.')
      if (t.t !== 'name') continue
      if (t.v === 'repeat') depth++
      else if (t.v === 'until') depth--
      else if (t.v === 'function' || t.v === 'if') this.skipUntilEnd()
      else if (t.v === 'while' || t.v === 'for') { this.skipTo('do'); this.skipUntilEnd() }
      else if (t.v === 'do') this.skipUntilEnd()
    }
    this.expr()
  }

  // if/while/for/do/repeat at statement level: read past, and anything assigned inside
  // becomes unknown (it depends on something we didn't run)
  private skipBlock() {
    const startTok = this.p
    const kw = this.next() as { v: string }
    if (kw.v === 'repeat') this.skipUntilUntil()
    else {
      if (kw.v === 'while' || kw.v === 'for') this.skipTo('do')
      else if (kw.v === 'if') this.skipTo('then')
      this.skipUntilEnd()
    }
    for (let i = startTok; i < this.p - 1; i++) {
      const a = this.toks[i], b = this.toks[i + 1]
      if (a.t === 'name' && !KEYWORDS.has(a.v) && b.t === 'op' && b.v === '=' && !(this.toks[i - 1]?.t === 'op' && ['.', ',', '{'].includes((this.toks[i - 1] as { v: string }).v))) {
        // a value set before stays (the usual case: an English default, then "if locale == ..."),
        // a name only set inside becomes unknown
        if (isUnknown(this.lookup(a.v))) this.assign(a.v, unknown(`${a.v} is set inside a condition or loop`))
      }
    }
  }

  // ── expressions ──

  private exprList(): LuaValue[] {
    const out = [this.expr()]
    while (this.isOp(',')) { this.next(); out.push(this.expr()) }
    return out
  }

  expr(minPrec = 0): LuaValue {
    return this.deeper(() => {
      let left = this.unary()
      for (;;) {
        const op = this.binop()
        if (!op || PREC[op][0] < minPrec) return left
        this.next()
        const right = this.expr(PREC[op][1])
        left = binary(op, left, right)
      }
    })
  }

  private binop(): string | null {
    const t = this.tok
    if (t.t === 'op' && t.v in PREC) return t.v
    if (t.t === 'name' && (t.v === 'and' || t.v === 'or')) return t.v
    return null
  }

  private unary(): LuaValue {
    if (this.isKw('not')) { this.next(); const v = this.expr(12); return isUnknown(v) ? v : !truthy(v) }
    if (this.isOp('-')) { this.next(); const v = this.expr(12); return typeof v === 'number' ? -v : isUnknown(v) ? v : unknown('a minus on something that isn\'t a number') }
    if (this.isOp('#')) { this.next(); const v = this.expr(12); return typeof v === 'string' ? v.length : isTable(v) ? arrayOf(v).length : unknown('a length of something unknown') }
    if (this.isOp('~')) { this.next(); this.expr(12); return unknown('bit operations aren\'t read') }
    return this.suffixed()
  }

  private suffixed(): LuaValue {
    let v = this.primary()
    for (;;) {
      if (this.isOp('.')) { this.next(); const f = this.next(); if (f.t !== 'name') throw new LuaReadError(`Line ${f.line}: expected a field name.`); v = isTable(v) ? tableGet(v, f.v) ?? null : isUnknown(v) ? v : unknown(`a field of something that isn't a table`); continue }
      if (this.isOp('[')) { this.next(); const k = this.expr(); this.expectOp(']'); v = isTable(v) && !isUnknown(k) && k !== null && !isTable(k) ? tableGet(v, k) ?? null : unknown('a field looked up by something unknown'); continue }
      if (this.isOp(':')) { this.next(); this.next(); this.callArgs(); v = unknown('the result of a call'); continue }
      if (this.isOp('(') || this.isOp('{') || this.tok.t === 'str') { this.callArgs(); v = unknown('the result of a call'); continue }
      return v
    }
  }

  private primary(): LuaValue {
    const t = this.next()
    if (t.t === 'num') return t.v
    if (t.t === 'str') return t.v
    if (t.t === 'name') {
      if (t.v === 'nil') return null
      if (t.v === 'true') return true
      if (t.v === 'false') return false
      if (t.v === 'function') { this.skipFunctionExpr(); return unknown('a function') }
      if (KEYWORDS.has(t.v)) throw new LuaReadError(`Line ${t.line}: "${t.v}" where a value should be.`)
      return this.lookup(t.v)
    }
    if (t.t === 'op') {
      if (t.v === '{') { this.p--; return this.table() }
      if (t.v === '(') { const v = this.expr(); this.expectOp(')'); return v }
      if (t.v === '...') return unknown('the arguments of the file')
    }
    throw new LuaReadError(`Line ${t.line}: something that isn't a value.`)
  }

  table(): LuaTable {
    return this.deeper(() => {
      this.expectOp('{')
      const entries: LuaTable['entries'] = []
      let n = 1
      const set = (key: LuaKey, value: LuaValue) => {
        const e = entries.find(x => x.key === key)
        if (e) e.value = value; else entries.push({ key, value })
      }
      while (!this.isOp('}')) {
        if (this.eof()) throw new LuaReadError('A table never ends (a missing "}").')
        if (this.isOp('[')) {
          this.next()
          const k = this.expr()
          this.expectOp(']')
          this.expectOp('=')
          const v = this.expr()
          if (typeof k === 'string' || typeof k === 'number' || typeof k === 'boolean') set(k, v)
          else this.skipped.push(`Line ${this.tok.line}: a table key that isn't plain`)
        } else if (this.tok.t === 'name' && !KEYWORDS.has(this.tok.v) && this.isOp('=', this.peek())) {
          const k = (this.next() as { v: string }).v
          this.next()
          set(k, this.expr())
        } else {
          set(n++, this.expr())
        }
        if (this.isOp(',') || this.isOp(';')) { this.next(); continue }
        if (!this.isOp('}')) throw new LuaReadError(`Line ${this.tok.line}: expected "," or "}" in a table.`)
      }
      this.next()
      return { kind: 'table', entries }
    })
  }
}

// [left binding power, right binding power] (right-associative: .. and ^)
const PREC: Record<string, [number, number]> = {
  or: [1, 2], and: [2, 3],
  '<': [3, 4], '>': [3, 4], '<=': [3, 4], '>=': [3, 4], '~=': [3, 4], '==': [3, 4],
  '|': [4, 5], '~': [5, 6], '&': [6, 7], '<<': [7, 8], '>>': [7, 8],
  '..': [9, 8], '+': [10, 11], '-': [10, 11],
  '*': [11, 12], '/': [11, 12], '//': [11, 12], '%': [11, 12],
  '^': [14, 13],
}

const truthy = (v: LuaValue) => v !== null && v !== false

function binary(op: string, a: LuaValue, b: LuaValue): LuaValue {
  if (op === 'and') return isUnknown(a) ? a : truthy(a) ? b : a
  if (op === 'or') return isUnknown(a) ? (isUnknown(b) ? b : unknown(`one of two values (${a.why})`)) : truthy(a) ? a : b
  if (isUnknown(a)) return a
  if (isUnknown(b)) return b
  if (op === '..') {
    const s = (v: LuaValue) => (typeof v === 'string' ? v : typeof v === 'number' ? numText(v) : null)
    const x = s(a), y = s(b)
    return x !== null && y !== null ? x + y : unknown('joining something that isn\'t text')
  }
  if (op === '==') return isTable(a) || isTable(b) ? unknown('comparing tables') : a === b
  if (op === '~=') return isTable(a) || isTable(b) ? unknown('comparing tables') : a !== b
  if (['<', '>', '<=', '>='].includes(op)) {
    if (!((typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string'))) return unknown('comparing different kinds of values')
    return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b
  }
  if (typeof a !== 'number' || typeof b !== 'number') return unknown('arithmetic on something that isn\'t a number')
  switch (op) {
    case '+': return a + b
    case '-': return a - b
    case '*': return a * b
    case '/': return a / b
    case '//': return Math.floor(a / b)
    case '%': return a - Math.floor(a / b) * b
    case '^': return a ** b
    default: return unknown('bit operations aren\'t read')
  }
}

const numText = (n: number) => (Number.isInteger(n) ? String(n) : String(n))

export function readLua(src: string, o: ReadOptions = {}): LuaChunk {
  const r = new Reader(tokenize(src), o.env || {})
  r.chunk()
  return { globals: r.globals, ...(r.returned !== undefined ? { returned: r.returned } : {}), calls: r.calls, skipped: r.skipped }
}

// ── table helpers ──

export function tableGet(t: LuaTable, key: LuaKey): LuaValue | undefined {
  return t.entries.find(e => e.key === key)?.value
}

// the positional part (1..n without gaps)
export function arrayOf(t: LuaTable): LuaValue[] {
  const out: LuaValue[] = []
  for (let i = 1; ; i++) {
    const e = t.entries.find(x => x.key === i)
    if (!e || e.value === null) return out
    out.push(e.value)
  }
}

// true when nothing in it is unknown
export function fullyKnown(v: LuaValue): boolean {
  if (isUnknown(v)) return false
  if (isTable(v)) return v.entries.every(e => fullyKnown(e.value))
  return true
}

export function firstUnknown(v: LuaValue, at = ''): string | null {
  if (isUnknown(v)) return `${at || 'the value'}: ${v.why}`
  if (isTable(v)) for (const e of v.entries) { const u = firstUnknown(e.value, at ? `${at}.${String(e.key)}` : String(e.key)); if (u) return u }
  return null
}

export function luaTable(obj: Record<string, LuaValue> | LuaValue[]): LuaTable {
  if (Array.isArray(obj)) return { kind: 'table', entries: obj.map((value, i) => ({ key: i + 1, value })) }
  return { kind: 'table', entries: Object.entries(obj).map(([key, value]) => ({ key, value })) }
}

// ── writing ──

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

export function luaString(s: string): string {
  let out = '"'
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (ch === '"') out += '\\"'
    else if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (c < 32 || c === 127) out += `\\${String(c).padStart(3, '0')}`
    else out += ch
  }
  return `${out}"`
}

export function luaKey(k: LuaKey): string {
  if (typeof k === 'string') return IDENT.test(k) && !KEYWORDS.has(k) ? k : `[${luaString(k)}]`
  if (typeof k === 'number') return `[${luaNumber(k)}]`
  return `[${k}]`
}

function luaNumber(n: number): string {
  if (!Number.isFinite(n)) throw new LuaReadError("A number that can't be written.")
  return Number.isInteger(n) ? String(n) : String(n)
}

// Lua source for a value; tables one entry per line, indented with tabs (DST's own style)
export function writeLua(v: LuaValue, indent = 0): string {
  if (v === null) return 'nil'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') return luaNumber(v)
  if (typeof v === 'string') return luaString(v)
  if (isUnknown(v)) throw new LuaReadError(`Can't write a value that wasn't read (${v.why}).`)
  if (!v.entries.length) return '{}'
  const pad = '\t'.repeat(indent + 1)
  const arr = arrayOf(v)
  const lines = v.entries.map(e => {
    const positional = typeof e.key === 'number' && Number.isInteger(e.key) && e.key >= 1 && e.key <= arr.length
    return `${pad}${positional ? '' : `${luaKey(e.key)} = `}${writeLua(e.value, indent + 1)},`
  })
  return `{\n${lines.join('\n')}\n${'\t'.repeat(indent)}}`
}

// A plain JS view of a fully known value (for the window): tables become arrays when they're
// only positional, objects otherwise
export type PlainLua = string | number | boolean | null | PlainLua[] | { [k: string]: PlainLua }
export function toPlain(v: LuaValue): PlainLua | undefined {
  if (isUnknown(v)) return undefined
  if (!isTable(v)) return v
  const arr = arrayOf(v)
  if (arr.length === v.entries.length) { const out: PlainLua[] = []; for (const x of arr) { const p = toPlain(x); if (p === undefined) return undefined; out.push(p) } return out }
  const out: Record<string, PlainLua> = {}
  for (const e of v.entries) { const p = toPlain(e.value); if (p === undefined) return undefined; out[String(e.key)] = p }
  return out
}

export function fromPlain(p: PlainLua): LuaValue {
  if (p === null || typeof p !== 'object') return p
  if (Array.isArray(p)) return luaTable(p.map(fromPlain))
  return luaTable(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, fromPlain(v)])))
}
