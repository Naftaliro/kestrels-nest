// Small pieces of Python behavior the Python Studio relied on, so the TypeScript port produces
// the same worlds, the same summaries and the same stitch results.

/** Python's `random.Random` (MT19937, CPython 3.12 algorithms for the methods used here). */
export class PyRandom {
  private mt = new Uint32Array(624)
  private mti = 625

  constructor(seed: number) {
    this.seed(seed)
  }

  /** random.seed(int): init_by_array with the 32-bit words of abs(seed), little end first */
  seed(seed: number): void {
    let n = Math.abs(Math.trunc(seed))
    const key: number[] = []
    if (n === 0) key.push(0)
    while (n > 0) {
      key.push(n % 0x100000000)
      n = Math.floor(n / 0x100000000)
    }
    this.initByArray(key)
  }

  private initGenrand(s: number): void {
    const mt = this.mt
    mt[0] = s >>> 0
    for (let i = 1; i < 624; i++) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = (Math.imul(1812433253, prev) + i) >>> 0
    }
    this.mti = 624
  }

  private initByArray(key: number[]): void {
    const mt = this.mt
    this.initGenrand(19650218)
    let i = 1
    let j = 0
    const len = key.length
    for (let k = Math.max(624, len); k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0
      i++
      j++
      if (i >= 624) {
        mt[0] = mt[623]
        i = 1
      }
      if (j >= len) j = 0
    }
    for (let k = 623; k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30)
      mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0
      i++
      if (i >= 624) {
        mt[0] = mt[623]
        i = 1
      }
    }
    mt[0] = 0x80000000
  }

  /** One 32-bit output (genrand_uint32) */
  uint32(): number {
    const mt = this.mt
    let y: number
    if (this.mti >= 624) {
      let kk = 0
      for (; kk < 624 - 397; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff)
        mt[kk] = mt[kk + 397] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
      }
      for (; kk < 623; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff)
        mt[kk] = mt[kk + (397 - 624)] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
      }
      y = (mt[623] & 0x80000000) | (mt[0] & 0x7fffffff)
      mt[623] = mt[396] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
      this.mti = 0
    }
    y = mt[this.mti++]
    y ^= y >>> 11
    y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 15) & 0xefc60000
    y ^= y >>> 18
    return y >>> 0
  }

  /** random.random(): 53-bit float in [0, 1) */
  random(): number {
    const a = this.uint32() >>> 5
    const b = this.uint32() >>> 6
    return (a * 67108864 + b) / 9007199254740992
  }

  /** getrandbits(k) for 1 <= k <= 32 */
  getrandbits(k: number): number {
    return this.uint32() >>> (32 - k)
  }

  /** _randbelow_with_getrandbits(n), n in [1, 2^32) */
  randbelow(n: number): number {
    const k = bitLength(n)
    let r = this.getrandbits(k)
    while (r >= n) r = this.getrandbits(k)
    return r
  }

  /** randint(a, b), inclusive */
  randint(a: number, b: number): number {
    return a + this.randbelow(b - a + 1)
  }

  uniform(a: number, b: number): number {
    return a + (b - a) * this.random()
  }

  choice<T>(seq: readonly T[]): T {
    return seq[this.randbelow(seq.length)]
  }

  shuffle<T>(arr: T[]): void {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.randbelow(i + 1)
      const t = arr[i]
      arr[i] = arr[j]
      arr[j] = t
    }
  }
}

function bitLength(n: number): number {
  let k = 0
  while (n > 0) {
    k++
    n = Math.floor(n / 2)
  }
  return k
}

/** Python float `a % b` (result takes the sign of b) */
export function pyMod(a: number, b: number): number {
  const r = a % b
  if (r !== 0 && r < 0 !== b < 0) return r + b
  if (r === 0) return b < 0 ? -0 : 0
  return r
}

/** Python `divmod(a, b)` for integers */
export function pyDivmod(a: number, b: number): [number, number] {
  const q = Math.floor(a / b)
  return [q, a - q * b]
}

/**
 * Python's round(x, ndigits): rounds the exact binary value, ties to even.
 * Uses toFixed's exact decimal expansion to tell real ties from near-ties.
 */
export function pyRound(x: number, ndigits: number): number {
  if (!Number.isFinite(x)) return x
  const scaled = Math.abs(x) * 10 ** ndigits
  if (scaled >= 1e15) return x
  // Exact decimal digits of |x| far past the rounding point
  const exact = Math.abs(x).toFixed(Math.min(100, ndigits + 60))
  const dot = exact.indexOf('.')
  const keep = exact.slice(0, dot + 1 + ndigits)
  const rest = exact.slice(dot + 1 + ndigits)
  let base = Number(keep.endsWith('.') ? keep.slice(0, -1) : keep)
  const step = 10 ** -ndigits
  const first = rest.charCodeAt(0) - 48
  const tail = rest.slice(1)
  let up = false
  if (first > 5) up = true
  else if (first === 5) {
    if (/[1-9]/.test(tail)) up = true
    else {
      // exact tie: round half to even on the last kept digit
      const lastDigit = Number(keep.replace('.', '').slice(-1))
      up = lastDigit % 2 === 1
    }
  }
  if (up) base = Number((base + step).toFixed(ndigits))
  const out = Number(base.toFixed(ndigits))
  return x < 0 ? -out : out
}

/** Stable sort, descending by count, ties keep first-seen order (Counter.most_common) */
export function mostCommon(counter: Map<string, number>, n?: number): [string, number][] {
  const items = [...counter.entries()]
  items.sort((a, b) => b[1] - a[1])
  return n === undefined ? items : items.slice(0, n)
}

/** Python's `str < str` ordering (code point order) */
export function pyStrCompare(a: string, b: string): number {
  if (a === b) return 0
  const ai = a[Symbol.iterator]()
  const bi = b[Symbol.iterator]()
  for (;;) {
    const x = ai.next()
    const y = bi.next()
    if (x.done) return y.done ? 0 : -1
    if (y.done) return 1
    const cx = x.value.codePointAt(0)!
    const cy = y.value.codePointAt(0)!
    if (cx !== cy) return cx < cy ? -1 : 1
  }
}

/** Python's `int(x)` for numbers (truncate toward zero) */
export function pyInt(x: unknown, fallback = 0): number {
  if (typeof x === 'number') return Math.trunc(x)
  if (typeof x === 'boolean') return x ? 1 : 0
  if (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x))) return Math.trunc(Number(x))
  return fallback
}

/** Python `isinstance(v, int) and v > 0` for JSON numbers */
export function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0
}
