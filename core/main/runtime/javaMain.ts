// The app's Java runtimes (java.ts) with the real network, unpacking and process calls.
// Windows unpacks zips with its own tar (bsdtar, in System32 since Windows 10).
import { execFile } from 'child_process'
import { join } from 'path'
import { httpRequest } from '../net/http'
import { userDataDir } from '../paths'
import { BRAND } from '../../../shared/brand'
import { JAVA_HOSTS, JavaRuntimes, type JavaArch, type JavaDeps, type JavaOs } from './java'

export function realJavaDeps(userAgent = `${BRAND.shortName}`): JavaDeps {
  return {
    getJson: async url => {
      const r = await httpRequest(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' }, allowHosts: JAVA_HOSTS, maxBytes: 4 * 1024 * 1024, timeoutMs: 30_000 })
      if (r.status !== 200) throw new Error(`Adoptium answered ${r.status}. Try again in a few minutes.`)
      return JSON.parse(Buffer.from(r.body).toString('utf-8'))
    },
    download: async (url, onProgress) => {
      const r = await httpRequest(url, { headers: { 'User-Agent': userAgent }, allowHosts: JAVA_HOSTS, maxBytes: 200 * 1024 * 1024, timeoutMs: 120_000, onProgress })
      if (r.status !== 200) throw new Error(`The Java download failed (${new URL(r.url || url).hostname} answered ${r.status}).`)
      return r.body
    },
    extract: (archive, dir) => new Promise((resolve, reject) => {
      const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe') : 'tar'
      const args = process.platform === 'win32' ? ['-xf', archive, '-C', dir] : ['-xzf', archive, '-C', dir]
      execFile(tar, args, { timeout: 300_000, windowsHide: true }, err => (err ? reject(new Error(`Java couldn't be unpacked (${err.message})`)) : resolve()))
    }),
    version: javaPath => new Promise((resolve, reject) => {
      execFile(javaPath, ['-version'], { timeout: 30_000, windowsHide: true }, (err, stdout, stderr) => (err ? reject(new Error(`The downloaded Java didn't start (${err.message})`)) : resolve(`${stderr}${stdout}`)))
    }),
  }
}

export function hostJava(): { os: JavaOs; arch: JavaArch } | null {
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : null
  const arch = process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'aarch64' : null
  return os && arch ? { os, arch } : null
}

let runtimes: JavaRuntimes | null = null
/** The app's runtimes, in <userData>/runtimes. Throws on an OS or CPU Adoptium doesn't build for. */
export function javaRuntimes(): JavaRuntimes {
  if (runtimes) return runtimes
  const h = hostJava()
  if (!h) throw new Error("Java servers can't run on this kind of computer yet.")
  runtimes = new JavaRuntimes(join(userDataDir(), 'runtimes'), h.os, h.arch, realJavaDeps())
  return runtimes
}
