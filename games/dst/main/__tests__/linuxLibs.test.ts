// The Linux library check before a DST start: ldd's output (fake here, in the shape of the real
// one from WSL2 Ubuntu 26.04, docs/DST.md section 11), the distro, and the message people see.
import { describe, it, expect } from 'vitest'
import { lddMissing, libsProblem, curlGnutlsAdvice, CURL_GNUTLS, LIBS_PROBLEM_ID } from '../../shared/linuxLibs'
import { parseOsRelease } from '../../../../shared/platform'
import { realLibDeps, serverLibsProblem, type LibDeps } from '../linuxLibs'

const LDD_OK = [
  '\tlinux-vdso.so.1 (0x000078b946cc3000)',
  '\tlibSDL2-2.0.so.0 => ./lib64/libSDL2-2.0.so.0 (0x000078b94650d000)',
  '\tlibcurl-gnutls.so.4 => /usr/lib/x86_64-linux-gnu/libcurl-gnutls.so.4 (0x000078b946420000)',
  '\tlibfmodevent64.so => ./lib64/libfmodevent64.so (0x000078b946000000)',
  '\tlibsteam_api.so => ./lib64/libsteam_api.so (0x000078b946c47000)',
  '\tlibc.so.6 => /usr/lib/x86_64-linux-gnu/libc.so.6 (0x000078b945400000)',
  '\t/lib64/ld-linux-x86-64.so.2 (0x000078b946cc5000)',
].join('\n')
const LDD_NO_CURL = LDD_OK.replace(/libcurl-gnutls\.so\.4 => \S+ \(0x[0-9a-f]+\)/, 'libcurl-gnutls.so.4 => not found')

const OS = {
  cachyos: 'NAME="CachyOS Linux"\nPRETTY_NAME="CachyOS"\nID=cachyos\nID_LIKE=arch\n',
  arch: 'NAME="Arch Linux"\nID=arch\n',
  ubuntu: 'PRETTY_NAME="Ubuntu 26.04 LTS"\nID=ubuntu\nID_LIKE=debian\n',
  fedora: 'NAME="Fedora Linux"\nID=fedora\n',
  other: 'ID=solus\n',
}

const fake = (ldd: string | null, osRelease: string, simulate = false): LibDeps & { calls: Array<[string, string]> } => {
  const calls: Array<[string, string]> = []
  return { calls, simulate, osRelease: () => osRelease, ldd: async (exe, lib) => { calls.push([exe, lib]); return ldd } }
}

describe('DST on Linux: missing libraries', () => {
  it('reads what ldd could not find', () => {
    expect(lddMissing(LDD_OK)).toEqual([])
    expect(lddMissing(LDD_NO_CURL)).toEqual([CURL_GNUTLS])
    expect(lddMissing('\tlibfoo.so.1 => not found\r\n\tlibfoo.so.1 => not found\n\tlibbar.so.2 => not found')).toEqual(['libfoo.so.1', 'libbar.so.2'])
    expect(lddMissing('')).toEqual([])
  })

  it('gives the install command for the distro', () => {
    expect(curlGnutlsAdvice(parseOsRelease(OS.cachyos)).command).toBe('sudo pacman -S libcurl-gnutls')
    expect(curlGnutlsAdvice(parseOsRelease(OS.arch)).command).toBe('sudo pacman -S libcurl-gnutls')
    expect(curlGnutlsAdvice(parseOsRelease(OS.ubuntu)).command).toBe('sudo apt install libcurl3-gnutls')
    // Fedora has no official package: no command to copy, the message says why
    const f = curlGnutlsAdvice(parseOsRelease(OS.fedora))
    expect(f.command).toBeUndefined()
    expect(f.message).toMatch(/Fedora doesn't ship it/)
    const o = curlGnutlsAdvice(parseOsRelease(OS.other))
    expect(o.command).toBeUndefined()
    expect(o.message).toMatch(/libcurl-gnutls\.so\.4/)
  })

  it('turns it into a pre-start problem that blocks the start', () => {
    expect(libsProblem([], parseOsRelease(OS.cachyos))).toBeNull()
    const p = libsProblem([CURL_GNUTLS], parseOsRelease(OS.cachyos))!
    expect(p).toMatchObject({ id: LIBS_PROBLEM_ID, level: 'error', command: 'sudo pacman -S libcurl-gnutls' })
    expect(p.message).toMatch(/needs libcurl-gnutls/)
    expect(p.details).toBeUndefined()
    expect(libsProblem([CURL_GNUTLS, 'libSDL2-2.0.so.0'], parseOsRelease(OS.ubuntu))!.details).toEqual(['Also missing: libSDL2-2.0.so.0'])
    const other = libsProblem(['libfoo.so.1'], parseOsRelease(OS.ubuntu))!
    expect(other.command).toBeUndefined()
    expect(other.message).toMatch(/missing a library it needs \(libfoo\.so\.1\)/)
  })

  it('runs ldd on the 64-bit server with its own lib64, on Linux only', async () => {
    const d = fake(LDD_NO_CURL, OS.cachyos)
    const p = await serverLibsProblem({ os: 'linux' }, '/home/a/dst', d)
    expect(d.calls).toEqual([['/home/a/dst/bin64/dontstarve_dedicated_server_nullrenderer_x64', '/home/a/dst/bin64/lib64']])
    expect(p?.command).toBe('sudo pacman -S libcurl-gnutls')
    expect(await serverLibsProblem({ os: 'linux' }, '/home/a/dst', fake(LDD_OK, OS.cachyos))).toBeNull()
    // ldd couldn't run: no guess
    expect(await serverLibsProblem({ os: 'linux' }, '/home/a/dst', fake(null, OS.cachyos))).toBeNull()
    const win = fake(LDD_NO_CURL, OS.cachyos)
    expect(await serverLibsProblem({ os: 'win32' }, 'C:\\DST', win)).toBeNull()
    expect(win.calls).toHaveLength(0)
    // the dev seam runs it anywhere
    expect((await serverLibsProblem({ os: 'win32' }, 'C:\\DST', fake(LDD_NO_CURL, OS.cachyos, true)))?.id).toBe(LIBS_PROBLEM_ID)
  })

  it('the fake ldd seam only works in a dev run', () => {
    expect(realLibDeps({ KN_DST_FAKE_LDD: 'x.txt' }).simulate).toBe(false)
    expect(realLibDeps({ KN_DST_FAKE_LDD: 'x.txt', VITE_DEV_SERVER_URL: 'http://localhost:5173' }).simulate).toBe(true)
    expect(realLibDeps({}).simulate).toBe(false)
  })
})
