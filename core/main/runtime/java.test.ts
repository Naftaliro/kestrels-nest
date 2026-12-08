import { describe, it, expect } from 'vitest'
import { createHash } from 'crypto'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { JavaRuntimes, pickAsset, majorOf, assetsUrl, JAVA_HOSTS, type JavaDeps } from './java'

const ZIP = new TextEncoder().encode('pretend zip')
const sha = createHash('sha256').update(ZIP).digest('hex')
const asset = (o: Record<string, unknown> = {}) => [{
  release_name: 'jdk-25.0.5.1+2',
  version: { semver: '25.0.5+100000002.0.LTS', major: 25, minor: 0, security: 5 },
  binary: {
    os: 'windows', architecture: 'x64', image_type: 'jre',
    package: { name: 'OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip', link: 'https://github.com/adoptium/temurin25-binaries/releases/download/x.zip', checksum: sha, size: ZIP.length },
    ...o,
  },
}]

function fakeDeps(over: Partial<JavaDeps> = {}) {
  const calls = { downloads: 0 }
  const deps: JavaDeps = {
    getJson: async () => asset(),
    download: async () => { calls.downloads++; return ZIP },
    extract: async (_a, dir) => { mkdirSync(join(dir, 'jdk-25.0.5.1+2-jre', 'bin'), { recursive: true }); writeFileSync(join(dir, 'jdk-25.0.5.1+2-jre', 'bin', 'java.exe'), '') },
    version: async () => 'openjdk version "25.0.5" 2025-10-21 LTS',
    ...over,
  }
  return { deps, calls }
}

describe('java runtime', () => {
  it("asks Adoptium's API for a JRE and only goes to Adoptium and GitHub", () => {
    expect(assetsUrl(25, 'linux', 'x64')).toBe('https://api.adoptium.net/v3/assets/latest/25/hotspot?architecture=x64&image_type=jre&os=linux&vendor=eclipse')
    for (const h of ['api.adoptium.net', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']) expect(JAVA_HOSTS.test(h)).toBe(true)
    expect(JAVA_HOSTS.test('evil.example')).toBe(false)
  })

  it('takes only a checked JRE for this OS', () => {
    expect(pickAsset(asset(), 'windows', 'x64')).toMatchObject({ release: 'jdk-25.0.5.1+2', version: '25.0.5', sha256: sha })
    expect(() => pickAsset(asset(), 'linux', 'x64')).toThrow(/no Java runtime for Linux/)
    expect(() => pickAsset(asset({ package: { ...asset()[0].binary.package, link: 'https://evil.example/x.zip' } }), 'windows', 'x64')).toThrow()
    expect(() => pickAsset(asset({ package: { ...asset()[0].binary.package, checksum: 'nope' } }), 'windows', 'x64')).toThrow()
    expect(() => pickAsset(asset({ image_type: 'jdk' }), 'windows', 'x64')).toThrow()
  })

  it('reads the major version java prints', () => {
    expect(majorOf('openjdk version "25.0.5" 2025-10-21 LTS')).toBe(25)
    expect(majorOf('openjdk version "25" 2025-09-16')).toBe(25)
    expect(majorOf('java version "1.8.0_401"')).toBe(1)
    expect(majorOf('nothing')).toBeNull()
  })

  it('downloads once, checks it, and keeps using it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kn-java-'))
    try {
      const f = fakeDeps()
      const r = new JavaRuntimes(root, 'windows', 'x64', f.deps)
      const lines: string[] = []
      const [a, b] = await Promise.all([r.ensure(25, l => lines.push(l)), r.ensure(25)])
      expect(a.java).toBe(join(root, 'temurin-25', 'jdk-25.0.5.1+2', 'bin', 'java.exe'))
      expect(b).toEqual(a)
      expect(f.calls.downloads).toBe(1)
      expect(lines.at(-1)).toMatch(/ready/)
      expect(readdirSync(join(root, 'temurin-25')).sort()).toEqual(['current.json', 'jdk-25.0.5.1+2'])
      await r.ensure(25)
      expect(f.calls.downloads).toBe(1)
      expect((await r.update(25)).changed).toBe(false)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it("refuses a download that doesn't match the checksum, or isn't the right Java", async () => {
    const root = mkdtempSync(join(tmpdir(), 'kn-java-'))
    try {
      const bad = new JavaRuntimes(root, 'windows', 'x64', fakeDeps({ download: async () => new TextEncoder().encode('changed') }).deps)
      await expect(bad.ensure(25)).rejects.toThrow(/checksum/)
      const old = new JavaRuntimes(root, 'windows', 'x64', fakeDeps({ version: async () => 'openjdk version "21.0.1"' }).deps)
      await expect(old.ensure(25)).rejects.toThrow(/version 21, not 25/)
      expect(existsSync(join(root, 'temurin-25', 'current.json'))).toBe(false)
      expect(readdirSync(join(root, 'temurin-25'))).toEqual([])
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})
