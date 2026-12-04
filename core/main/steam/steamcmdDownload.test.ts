// Review L8: SteamCMD's bootstrap download checks the answer's status, has a size limit and
// time limits, and never saves an error page as the archive.
import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), isPackaged: false } }))
const { downloadFile, STEAMCMD_DOWNLOAD } = await import('./steamcmd')

const answer = (status: number, text: string) => async () => ({ status, headers: {}, body: new Uint8Array(Buffer.from(text)), url: 'https://x' })

describe('downloading SteamCMD', () => {
  it('saves the archive on a 200', async () => {
    const dest = join(mkdtempSync(join(tmpdir(), 'gh-scmd-')), 'steamcmd.zip')
    await downloadFile('https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip', dest, answer(200, 'PK-archive'))
    expect(readFileSync(dest, 'utf-8')).toBe('PK-archive')
  })

  it('refuses an error page instead of saving it as the archive', async () => {
    const dest = join(mkdtempSync(join(tmpdir(), 'gh-scmd-')), 'steamcmd.zip')
    await expect(downloadFile('https://x/steamcmd.zip', dest, answer(503, '<html>busy</html>'))).rejects.toThrow(/answered with an error \(503\)/)
    expect(existsSync(dest)).toBe(false)
    await expect(downloadFile('https://x/steamcmd.zip', dest, answer(200, ''))).rejects.toThrow(/empty/)
  })

  it('passes a size limit and an idle timeout, and gives up on a stalled download', async () => {
    const dest = join(mkdtempSync(join(tmpdir(), 'gh-scmd-')), 'steamcmd.zip')
    const seen: unknown[] = []
    await downloadFile('https://x/a', dest, async (_u, req) => { seen.push(req); return answer(200, 'x')() })
    expect(seen[0]).toMatchObject({ maxBytes: STEAMCMD_DOWNLOAD.maxBytes, timeoutMs: STEAMCMD_DOWNLOAD.idleMs })
    const never = () => new Promise<never>(() => {})
    await expect(downloadFile('https://x/a', dest + '2', never as never, { ...STEAMCMD_DOWNLOAD, totalMs: 30 })).rejects.toThrow(/took too long/)
    expect(existsSync(dest + '2')).toBe(false)
  })
})
