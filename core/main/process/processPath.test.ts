import { describe, it, expect } from 'vitest'
import { processPath } from './processPath'

describe('the program behind a PID', () => {
  it('finds this test process itself and nothing for a bad PID', async () => {
    const p = await processPath(process.pid)
    expect(p?.toLowerCase()).toBe(process.execPath.toLowerCase())
    expect(await processPath(0)).toBeNull()
    expect(await processPath(-5)).toBeNull()
  }, 30_000)
})
