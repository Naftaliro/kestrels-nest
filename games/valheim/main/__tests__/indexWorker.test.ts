import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { workerIndex } from '../indexService'

// the worker plumbing with a stand-in worker script (the real one is a build output)
describe('the index worker', () => {
  it('answers requests over messages and reports errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-w-'))
    const file = join(dir, 'w.js')
    writeFileSync(file, `const { parentPort, workerData } = require('worker_threads')
parentPort.on('message', m => {
  if (m.req.kind === 'status') parentPort.postMessage({ id: m.id, ok: true, value: { loaded: false, packages: 0, loading: false, ua: workerData.userAgent } })
  else parentPort.postMessage({ id: m.id, ok: false, error: 'no list here' })
})`)
    const svc = workerIndex(file, { cacheDir: dir, userAgent: 'GameHub/test' }, 1000)
    expect(await svc.status()).toMatchObject({ loaded: false, ua: 'GameHub/test' })
    await expect(svc.search({ text: 'x' })).rejects.toThrow('no list here')
    svc.dispose()
  })
})
