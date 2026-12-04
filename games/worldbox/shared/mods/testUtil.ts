// Helpers for the mods tests (not a test file itself)
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { layoutFromRoot, type GameInstall } from './detect'
import type { Host, Platform } from './host'

// A worldbox-suite checkout (read only) for the tests against the real mods; they skip without it
export const REPO_ROOT = process.env.WORLDBOX_SUITE_DIR ? path.resolve(process.env.WORLDBOX_SUITE_DIR) : ''
export const HAS_REPO = !!REPO_ROOT && existsSync(path.join(REPO_ROOT, 'mods', 'SuiteHub', 'mod.json'))
export const FIXTURES = path.join(__dirname, '__fixtures__')
// a tiny made-up suite shaped like the repo (mods/ + expansions/), for the tests that run everywhere
export const SUITE_FIXTURE = path.join(FIXTURES, 'suite')
// the real game folder, only when WORLDBOX_GAME_DIR names it (those tests only read)
export const REAL_GAME = process.env.WORLDBOX_GAME_DIR || ''

const made: string[] = []

export function tempDir(prefix = 'wbmods-'): string {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix))
  made.push(d)
  return d
}

export function cleanupTemp(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true })
}

export function write(p: string, content: string | Buffer): void {
  mkdirSync(path.dirname(p), { recursive: true })
  writeFileSync(p, content)
}

export function fakeHost(over: Partial<Host> & { platform: Platform; home: string }): Host {
  return {
    env: {},
    readRegistry: async () => null,
    isGameRunning: async () => false,
    ...over,
  }
}

/** A fake Steam library with WorldBox in it. Returns the game layout. */
/** The Platform this test run is on, so fake installs on the real file system use real paths. */
export function hostPlatform(): Platform {
  return process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux'
}

export function makeGame(library: string, platform: Platform = hostPlatform()): GameInstall {
  const root = path.join(library, 'steamapps', 'common', 'worldbox')
  const g = layoutFromRoot(platform, root)
  // layoutFromRoot uses posix joins for non-Windows; normalize for the real fs on this machine
  const norm = (p: string) => path.normalize(p)
  const install = Object.fromEntries(Object.entries(g).map(([k, v]) => [k, typeof v === 'string' && k !== 'platform' ? norm(v) : v])) as unknown as GameInstall
  mkdirSync(install.nativeModsDir, { recursive: true })
  mkdirSync(install.modsDir, { recursive: true })
  return install
}

export function modJson(name: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ name, author: 'tester', version: '1.0.0', description: `${name} mod`, ...extra }, null, 2)
}

export function addMod(dir: string, name: string, extra: Record<string, unknown> = {}): string {
  write(path.join(dir, 'mod.json'), modJson(name, extra))
  write(path.join(dir, 'Code', 'Main.cs'), `namespace ${name} { class Main {} }`)
  return dir
}
