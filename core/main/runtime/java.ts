// A Java runtime the app keeps for games whose servers run on Java (Hytale needs Java 25;
// Minecraft next). Eclipse Temurin, the build the Hytale server manual recommends, from
// Adoptium's own API: the newest JRE of a major version for this OS and CPU, downloaded from
// Adoptium's GitHub releases, checked against the sha256 the API gives, unpacked next to the
// old one and switched to only when it runs. Kept in <userData>/runtimes/temurin-<major>/,
// with current.json saying which folder is in use. Nothing is installed system-wide, and the
// PATH and JAVA_HOME are left alone: the app starts servers with the full path.

import { createHash, randomBytes } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'

export type JavaOs = 'windows' | 'linux'
export type JavaArch = 'x64' | 'aarch64'

// where the API and its downloads may go (GitHub's release files redirect to its asset hosts)
export const JAVA_HOSTS = /^(api\.adoptium\.net|github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)$/

export function assetsUrl(major: number, os: JavaOs, arch: JavaArch): string {
  return `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${arch}&image_type=jre&os=${os}&vendor=eclipse`
}

export interface JavaAsset {
  // the release, e.g. "jdk-25.0.5.1+2": also the folder name it gets
  release: string
  version: string
  fileName: string
  url: string
  sha256: string
  size: number
}

/** The JRE in Adoptium's answer, checked. Throws a plain sentence when there isn't a usable one. */
export function pickAsset(json: unknown, os: JavaOs, arch: JavaArch): JavaAsset {
  const list = Array.isArray(json) ? json : []
  for (const raw of list) {
    const b = raw?.binary
    const p = b?.package
    if (b?.os !== os || b?.architecture !== arch || b?.image_type !== 'jre') continue
    const url = typeof p?.link === 'string' ? p.link : ''
    const sha256 = typeof p?.checksum === 'string' ? p.checksum.toLowerCase() : ''
    const fileName = typeof p?.name === 'string' ? p.name : ''
    const release = typeof raw?.release_name === 'string' ? raw.release_name : ''
    if (!/^https:\/\/github\.com\/adoptium\/[^\s]+$/.test(url)) continue
    if (!/^[0-9a-f]{64}$/.test(sha256)) continue
    if (!/^[A-Za-z0-9._+-]{1,120}\.(zip|tar\.gz)$/.test(fileName) || fileName.endsWith('.zip') !== (os === 'windows')) continue
    if (!/^[A-Za-z0-9._+-]{1,64}$/.test(release)) continue
    const v = raw?.version
    const version = [v?.major, v?.minor, v?.security].every(Number.isInteger) ? `${v.major}.${v.minor}.${v.security}` : release
    return { release, version, fileName, url, sha256, size: Number(p?.size) || 0 }
  }
  throw new Error(`Adoptium has no Java runtime for ${os === 'windows' ? 'Windows' : 'Linux'} on this kind of processor right now.`)
}

export function javaExe(home: string, os: JavaOs): string {
  return join(home, 'bin', os === 'windows' ? 'java.exe' : 'java')
}

/** "openjdk version "25.0.5" ..." (java -version prints it on stderr) -> 25 */
export function majorOf(versionText: string): number | null {
  const m = versionText.match(/version "(\d+)(?:[.\-+"])/)
  return m ? Number(m[1]) : null
}

export interface JavaDeps {
  getJson(url: string): Promise<unknown>
  download(url: string, onProgress: (got: number, total: number | null) => void): Promise<Uint8Array>
  // unpack the archive (zip on Windows, tar.gz on Linux) into an empty folder
  extract(archive: string, dir: string): Promise<void>
  // what `java -version` prints, or throws when it doesn't run
  version(javaPath: string): Promise<string>
}

export interface JavaRuntime { home: string; java: string; release: string }

interface Current { release: string; home: string }

export class JavaRuntimes {
  // one download per major version at a time: a second caller waits for the first
  private busy = new Map<number, Promise<JavaRuntime>>()

  constructor(private root: string, private os: JavaOs, private arch: JavaArch, private deps: JavaDeps) {}

  private dirOf(major: number) { return join(this.root, `temurin-${major}`) }

  /** The runtime in use for `major`, when there is one that's still all there. */
  installed(major: number): JavaRuntime | null {
    try {
      const cur = JSON.parse(readFileSync(join(this.dirOf(major), 'current.json'), 'utf-8')) as Current
      if (!/^[A-Za-z0-9._+-]{1,64}$/.test(cur.release) || typeof cur.home !== 'string') return null
      const home = join(this.dirOf(major), cur.home)
      if (!home.startsWith(this.dirOf(major)) || !existsSync(javaExe(home, this.os))) return null
      return { home, java: javaExe(home, this.os), release: cur.release }
    } catch { return null }
  }

  /** The runtime for `major`, downloaded first when it isn't here. */
  async ensure(major: number, say: (line: string) => void = () => undefined): Promise<JavaRuntime> {
    return this.installed(major) || this.once(major, () => this.install(major, say))
  }

  private once(major: number, job: () => Promise<JavaRuntime>): Promise<JavaRuntime> {
    const running = this.busy.get(major)
    if (running) return running
    const p = job().finally(() => this.busy.delete(major))
    this.busy.set(major, p)
    return p
  }

  /** Downloads the newest runtime for `major` when it's newer than the one here (or none is). */
  async update(major: number, say: (line: string) => void = () => undefined): Promise<{ runtime: JavaRuntime; changed: boolean }> {
    const asset = pickAsset(await this.deps.getJson(assetsUrl(major, this.os, this.arch)), this.os, this.arch)
    const have = this.installed(major)
    if (have && have.release === asset.release) return { runtime: have, changed: false }
    return { runtime: await this.once(major, () => this.installAsset(major, asset, say)), changed: true }
  }

  private async install(major: number, say: (line: string) => void): Promise<JavaRuntime> {
    say(`Finding Java ${major}...`)
    const asset = pickAsset(await this.deps.getJson(assetsUrl(major, this.os, this.arch)), this.os, this.arch)
    return this.installAsset(major, asset, say)
  }

  private async installAsset(major: number, asset: JavaAsset, say: (line: string) => void): Promise<JavaRuntime> {
    const dir = this.dirOf(major)
    mkdirSync(dir, { recursive: true })
    let last = -1
    const body = await this.deps.download(asset.url, (got, total) => {
      const step = total ? Math.floor((got / total) * 10) : -1
      if (step !== last) { last = step; say(`Downloading Java ${asset.version}${total ? `: ${step * 10}%` : '...'}`) }
    })
    const sum = createHash('sha256').update(body).digest('hex')
    if (sum !== asset.sha256) throw new Error("The Java download didn't match Adoptium's checksum, so it wasn't used. Try again; if it keeps happening, your connection may be changing downloads.")
    const tag = randomBytes(4).toString('hex')
    const archive = join(dir, `.download-${tag}-${asset.fileName}`)
    const staging = join(dir, `.unpack-${tag}`)
    try {
      writeFileSync(archive, body)
      mkdirSync(staging)
      say(`Unpacking Java ${asset.version}...`)
      await this.deps.extract(archive, staging)
      // the archive holds one folder (jdk-25.0.5.1+2-jre)
      const inner = readdirSync(staging).filter(n => statSync(join(staging, n)).isDirectory())
      const top = inner.length === 1 ? join(staging, inner[0]) : staging
      if (!existsSync(javaExe(top, this.os))) throw new Error("The Java download didn't have the java program in it.")
      const v = await this.deps.version(javaExe(top, this.os))
      if (majorOf(v) !== major) throw new Error(`The downloaded Java says it's version ${majorOf(v) ?? 'unknown'}, not ${major}.`)
      const target = join(dir, asset.release)
      rmSync(target, { recursive: true, force: true })
      renameSync(top, target)
      writeFileSync(join(dir, 'current.json'), JSON.stringify({ release: asset.release, home: asset.release, version: asset.version, installedAt: new Date().toISOString() }, null, 2))
      // older releases go; one a running server still uses (Windows keeps it locked) waits
      for (const n of readdirSync(dir)) {
        if (n === asset.release || n === 'current.json' || n.startsWith('.download-')) continue
        try { rmSync(join(dir, n), { recursive: true, force: true }) } catch { /* in use: next time */ }
      }
      say(`Java ${asset.version} is ready.`)
      return { home: target, java: javaExe(target, this.os), release: asset.release }
    } finally {
      rmSync(archive, { force: true })
      rmSync(staging, { recursive: true, force: true })
    }
  }
}
