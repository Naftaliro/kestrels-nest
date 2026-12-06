// An async look-up whose answer is reused for a while: callers at the same time share one
// look-up, and the answer stands for ttlMs (a failed one isn't kept). For things that are
// slow to ask and change rarely, like where Steam is (a reg.exe process each time: the
// library's start asked it about 20 times in its first second). No Electron in here.

export function reuseFor<T>(ttlMs: number, look: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  let last: { at: number; answer: Promise<T> } | null = null
  return () => {
    const t = now()
    if (last && t - last.at < ttlMs) return last.answer
    const answer = look()
    const mine = { at: t, answer }
    last = mine
    answer.catch(() => { if (last === mine) last = null })
    return answer
  }
}
