import { describe, it, expect } from 'vitest'
import { createJsonAdminClient, AdminApiError, basicAuth, waitForAdminApi, isLocalHost } from './adminApi'

const fake = (status: number, body = '') => {
  const calls: Array<{ url: string; headers: Record<string, string>; body?: string }> = []
  const fetch = async (url: string, init: { headers: Record<string, string>; body?: string }) => { calls.push({ url, headers: init.headers, body: init.body }); return { status, text: async () => body } }
  return { fetch, calls }
}

describe('the generic JSON admin client', () => {
  it('sends Basic auth the same way Node does (UTF-8)', () => {
    expect(basicAuth('admin', 'pässwörd')).toBe('Basic ' + Buffer.from('admin:pässwörd', 'utf8').toString('base64'))
  })

  it('supports Bearer tokens and always sends a POST body', async () => {
    const f = fake(200, '')
    const c = createJsonAdminClient({ baseUrl: 'http://127.0.0.1:1/api/', auth: { bearer: 'tok' }, fetch: f.fetch as never })
    await c.post('save')
    expect(f.calls[0]).toMatchObject({ url: 'http://127.0.0.1:1/api/save', body: '{}' })
    expect(f.calls[0].headers.Authorization).toBe('Bearer tok')
  })

  it('refuses public hosts unless allowed, and maps errors to plain messages', async () => {
    expect(() => createJsonAdminClient({ baseUrl: 'http://8.8.8.8:1', fetch: fake(200).fetch as never })).toThrow(AdminApiError)
    expect(isLocalHost('192.168.1.5')).toBe(true)
    const c = createJsonAdminClient({ baseUrl: 'http://localhost:1', fetch: fake(401, 'Unauthorized (X is empty)').fetch as never, bodyMessages: { 'X is empty': 'Set X.' } })
    await expect(c.get('info')).rejects.toMatchObject({ kind: 'auth', message: 'Set X.' })
  })

  it('waits for an API but gives up at once on a wrong password', async () => {
    let n = 0
    const v = await waitForAdminApi(async () => { if (++n < 3) throw new AdminApiError('offline', 'x'); return 'up' }, { timeoutMs: 1000, sleep: async () => undefined })
    expect(v).toBe('up')
    await expect(waitForAdminApi(async () => { throw new AdminApiError('auth', 'no') }, { timeoutMs: 1000, sleep: async () => undefined })).rejects.toMatchObject({ kind: 'auth' })
    const ac = new AbortController(); ac.abort()
    await expect(waitForAdminApi(async () => 'x', { timeoutMs: 1000, signal: ac.signal })).rejects.toMatchObject({ kind: 'offline' })
  })
})
