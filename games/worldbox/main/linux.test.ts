// WorldBox on a real Linux file system and process table, without the game (runs on Linux only;
// the same logic is tested with fake trees on any OS elsewhere). The app's real code paths, not
// the test hook: a throwaway HOME with Steam where Linux keeps it.
//   - the native build: the game in ~/.local/share/Steam (reached through ~/.steam/steam), its
//     data in ~/.config/unity3d/mkarpenko/WorldBox (and under XDG_CONFIG_HOME when set)
//   - the Windows build through Proton: the game on a second library, its data inside the
//     prefix (compatdata/1206560/pfx/.../LocalLow/mkarpenko/WorldBox); the Library card's
//     "(Proton)" comes from the prefix the detection reports
//   - "is WorldBox running" through the real `ps`: a real process whose name is
//     worldbox.x86_64 (15 characters, the most `ps -o comm` shows) and one called worldbox.exe
//     (what Proton's Wine shows)
//   - WorldBox Studio's data in ~/.config/worldbox-studio (or "WorldBox Studio") and its
//     program in /opt (the folder list; the real /opt is checked by hand, see docs/WORLDBOX.md)
//   - the save slots with world facts through the slot worker built from slotsWorkerEntry.ts
//     when KN_WORLDBOX_SLOTS_WORKER points at a built dist-electron/worldboxSlots.js

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { spawn, type ChildProcess } from 'child_process'
import { tmpdir } from 'os'
import { join } from 'path'

const onLinux = process.platform === 'linux'
let tmp = ''

vi.mock('electron', () => ({
  app: { getPath: () => join(tmp, 'userdata'), getVersion: () => '0.1.0', isPackaged: false },
  shell: { openPath: async () => '', openExternal: async () => undefined },
  dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
}))

const APP = '1206560'
const acf = (installdir: string) => `"AppState"\n{\n\t"appid"\t\t"${APP}"\n\t"name"\t\t"WorldBox - God Simulator"\n\t"installdir"\t\t"${installdir}"\n\t"buildid"\t\t"777"\n\t"StateFlags"\t\t"4"\n}\n`

function gameIn(lib: string, exe: string) {
  const root = join(lib, 'steamapps', 'common', 'worldbox')
  mkdirSync(join(root, 'worldbox_Data', 'StreamingAssets', 'mods'), { recursive: true })
  mkdirSync(join(root, 'worldbox_Data', 'Managed'), { recursive: true })
  writeFileSync(join(root, exe), '')
  writeFileSync(join(lib, 'steamapps', `appmanifest_${APP}.acf`), acf('worldbox'))
  return root
}

const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME }
const kids: ChildProcess[] = []

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kn-wb-linux-')))
  vi.resetModules()
  delete process.env.XDG_CONFIG_HOME
  delete process.env.XDG_DATA_HOME
})
afterEach(() => {
  for (const k of kids.splice(0)) { try { k.kill('SIGKILL') } catch { /* gone */ } }
  process.env.HOME = saved.HOME
  for (const k of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME'] as const) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
  rmSync(tmp, { recursive: true, force: true })
})

// a native Steam in ~/.local/share/Steam with ~/.steam/steam pointing at it, and a second library
function steamHome() {
  const home = join(tmp, 'home')
  const native = join(home, '.local', 'share', 'Steam')
  const disk2 = join(tmp, 'mnt', 'games', 'SteamLibrary')
  mkdirSync(join(native, 'steamapps'), { recursive: true })
  mkdirSync(join(disk2, 'steamapps'), { recursive: true })
  mkdirSync(join(home, '.steam'), { recursive: true })
  symlinkSync(native, join(home, '.steam', 'steam'))
  writeFileSync(join(native, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${native}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${disk2}"\n\t}\n}\n`)
  process.env.HOME = home
  return { home, native, disk2 }
}

const ctxFor = () => ({ os: 'linux' as const, dataDir: join(tmp, 'userdata', 'games', 'worldbox'), steamcmdDir: join(tmp, 'steamcmd'), log: { info: () => undefined, warn: () => undefined, error: () => undefined } })

// a real process whose name (comm) is `name`: the kernel names a script after its file (a copy
// of sleep doesn't do: some distributions ship coreutils as one program that goes by its name)
function runAs(name: string): ChildProcess {
  const dir = join(tmp, 'bin')
  mkdirSync(dir, { recursive: true })
  const exe = join(dir, name)
  writeFileSync(exe, '#!/bin/sh\nwhile :; do sleep 1; done\n', { mode: 0o755 })
  const k = spawn(exe, [], { stdio: 'ignore' })
  kids.push(k)
  return k
}

describe.skipIf(!onLinux)('WorldBox on a real Linux file system', () => {
  it('finds the native build and its data in ~/.config/unity3d (and under XDG_CONFIG_HOME)', async () => {
    const { native } = steamHome()
    const root = gameIn(native, 'worldbox.x86_64')
    const data = join(process.env.HOME!, '.config', 'unity3d', 'mkarpenko', 'WorldBox')
    mkdirSync(join(data, 'saves'), { recursive: true })
    const { makeWbHost } = await import('./host')
    const wb = makeWbHost({}, process.env)
    const g = await wb.game()
    expect(g?.root).toBe(root)
    expect(g?.libraryDir).toBe(native)
    expect(g?.manifest?.buildId).toBe('777')
    const ud = await wb.userData()
    expect(ud).toMatchObject({ dir: data, saves: join(data, 'saves'), playerLog: join(data, 'Player.log'), exists: true })
    const { worldboxMain } = await import('./index')
    const d = await worldboxMain.detect(ctxFor() as never)
    expect(d).toMatchObject({ dir: root, library: native, buildId: '777' })
    expect(d?.proton).toBeUndefined()
    const { detectFromDescriptor } = await import('../../../core/main/steam/detect')
    const { worldboxGame } = await import('../module')
    const core = await detectFromDescriptor(worldboxGame, 'linux')
    expect(core).toMatchObject({ dir: root })
    expect(core?.proton).toBeUndefined()

    // XDG_CONFIG_HOME moves Unity's data folder
    vi.resetModules()
    const xdg = join(tmp, 'xdg-config')
    process.env.XDG_CONFIG_HOME = xdg
    mkdirSync(join(xdg, 'unity3d', 'mkarpenko', 'WorldBox'), { recursive: true })
    const h2 = (await import('./host')).makeWbHost({}, process.env)
    expect((await h2.userData()).dir).toBe(join(xdg, 'unity3d', 'mkarpenko', 'WorldBox'))
  })

  it('finds the Windows build through Proton on another library, with its data inside the prefix', async () => {
    const { disk2 } = steamHome()
    const root = gameIn(disk2, 'worldbox.exe')
    const pfx = join(disk2, 'steamapps', 'compatdata', APP, 'pfx')
    const data = join(pfx, 'drive_c', 'users', 'steamuser', 'AppData', 'LocalLow', 'mkarpenko', 'WorldBox')
    mkdirSync(join(data, 'saves'), { recursive: true })
    const { makeWbHost } = await import('./host')
    const wb = makeWbHost({}, process.env)
    expect((await wb.game())?.root).toBe(root)
    expect(await wb.userData()).toMatchObject({ dir: data, exists: true })
    const { worldboxMain } = await import('./index')
    const d = await worldboxMain.detect(ctxFor() as never)
    expect(d).toMatchObject({ dir: root, library: disk2 })
    expect(d?.proton).toEqual({ prefix: pfx, userDir: join(pfx, 'drive_c', 'users', 'steamuser') })
    const { detectFromDescriptor } = await import('../../../core/main/steam/detect')
    const { worldboxGame } = await import('../module')
    const core = await detectFromDescriptor(worldboxGame, 'linux')
    expect(core?.proton?.prefix).toBe(pfx)
  })

  it('sees WorldBox running through the real ps: worldbox.x86_64 (15 characters) and worldbox.exe', async () => {
    const { defaultHost, GAME_PROCESS_NAMES } = await import('../shared/mods/host')
    const host = defaultHost()
    expect(host.platform).toBe('linux')
    const wait = () => new Promise(r => setTimeout(r, 300))
    expect(await host.isGameRunning()).toBe(false)
    for (const name of ['worldbox.x86_64', 'worldbox.exe', 'worldbox']) {
      expect(GAME_PROCESS_NAMES.linux).toContain(name)
      const k = runAs(name)
      await wait()
      const { execFileSync } = await import('child_process')
      const comm = execFileSync('ps', ['-o', 'comm=', '-p', String(k.pid)], { encoding: 'utf-8' }).trim()
      expect(comm).toBe(name)
      expect(await host.isGameRunning()).toBe(true)
      k.kill('SIGKILL')
      await wait()
      expect(await host.isGameRunning()).toBe(false)
    }
    // a longer name is cut to 15 characters by the kernel; one that only starts the same isn't the game
    const k = runAs('worldbox.x86_64-helper')
    await wait()
    const { execFileSync } = await import('child_process')
    expect(execFileSync('ps', ['-o', 'comm=', '-p', String(k.pid)], { encoding: 'utf-8' }).trim()).toBe('worldbox.x86_64')
    // (that one would count: the kernel shows the same 15 characters; nothing else is named like that)
    expect(await host.isGameRunning()).toBe(true)
  })

  it('finds WorldBox Studio\'s data in ~/.config and looks for its program in /opt', async () => {
    const { home } = steamHome()
    const { wbPaths } = await import('./env')
    const p = wbPaths(process.env, 'linux', home)
    expect(p.studioDataDirs).toEqual([join(home, '.config', 'worldbox-studio'), join(home, '.config', 'WorldBox Studio')])
    expect(p.studioProgramDirs).toEqual(['/opt/WorldBox Studio', '/opt/worldbox-studio'])
    mkdirSync(join(home, '.config', 'worldbox-studio'), { recursive: true })
    writeFileSync(join(home, '.config', 'worldbox-studio', 'settings.json'), JSON.stringify({ autoUpdateMods: false }))
    const { studioInfo } = await import('./studioLink')
    // no program in /opt on this box: the data alone doesn't count as installed
    const info = studioInfo(p)
    if (!existsSync('/opt/WorldBox Studio') && !existsSync('/opt/worldbox-studio')) {
      expect(info).toMatchObject({ installed: false, dataDir: join(home, '.config', 'worldbox-studio'), programDir: null })
    }
    // the same lookup with the program somewhere we can write (what a /opt install looks like)
    const opt = join(tmp, 'opt', 'WorldBox Studio')
    mkdirSync(join(opt, 'resources', 'mod-packs', 'mods'), { recursive: true })
    writeFileSync(join(opt, 'worldbox-studio'), '')
    expect(studioInfo({ ...p, studioProgramDirs: [opt] })).toMatchObject({ installed: true, programDir: opt, dataDir: join(home, '.config', 'worldbox-studio'), autoUpdate: false })
  })

  it.skipIf(!process.env.KN_WORLDBOX_SLOTS_WORKER)('reads the slots through the built slot worker', async () => {
    const { native } = steamHome()
    gameIn(native, 'worldbox.x86_64')
    const saves = join(process.env.HOME!, '.config', 'unity3d', 'mkarpenko', 'WorldBox', 'saves')
    mkdirSync(saves, { recursive: true })
    const { generateTemplateWorld, writeSlot } = await import('../shared/wbox')
    writeSlot(saves, 4, generateTemplateWorld('template:archipelago'), { snapshotsRoot: join(tmp, 'ignored') })
    const { makeWbHost } = await import('./host')
    const { slotsView, setSlotsWorkerFile, snapshotNow, restoreSnapshot } = await import('./slots')
    setSlotsWorkerFile(process.env.KN_WORLDBOX_SLOTS_WORKER!)
    const wb = makeWbHost({}, process.env)
    const d = { savesDir: saves, autosavesDir: join(saves, '..', 'autosaves'), snapshotsRoot: join(tmp, 'snaps'), keep: 20 }
    const v = await slotsView(wb, d, {})
    expect(v.slots.map(s => [s.slot, s.name])).toEqual([[4, 'Template: Island Archipelago']])
    // snapshots and restores go through the worker
    const snap = await snapshotNow(wb, d, 4)
    expect(snap.snapshot).toMatch(/^save4\//)
    const { readFileSync } = await import('fs')
    const before = readFileSync(join(saves, 'save4', 'map.wbox'))
    writeSlot(saves, 4, generateTemplateWorld('template:pangaea'), { snapshotsRoot: join(tmp, 'ignored') })
    await restoreSnapshot(wb, d, snap.snapshot, 4, false)
    expect(readFileSync(join(saves, 'save4', 'map.wbox')).equals(before)).toBe(true)
  })
})
