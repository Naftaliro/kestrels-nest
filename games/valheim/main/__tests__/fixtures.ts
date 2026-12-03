// A fake Thunderstore for the main side's tests: a few packages, their zips, an index served
// by a fake fetch, and a CoreContext in a temp folder.

import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gzipSync } from 'zlib'
import type { CoreContext } from '../../../../shared/games/types'
import type { TsApiPackage } from '../../shared/thunderstore'
import type { HttpFetch } from '../../shared/thunderstore'
import { writeZip } from '../../shared/zip'
import { IndexHost } from '../modIndex'
import { inProcessIndex } from '../indexService'
import type { ModDeps } from '../mods'

const enc = (s: string) => new TextEncoder().encode(s)

export function pkg(owner: string, name: string, versions: Array<[string, string[]]>, categories: string[] = []): TsApiPackage {
  return {
    name, full_name: `${owner}-${name}`, owner, package_url: '', donation_link: null, date_created: '2026-01-01T00:00:00Z', date_updated: '2026-06-01T00:00:00Z',
    uuid4: `${owner}-${name}`, rating_score: 5, is_pinned: false, is_deprecated: false, has_nsfw_content: false, categories,
    versions: versions.map(([v, deps]) => ({
      name, full_name: `${owner}-${name}-${v}`, description: `${name} does things`, icon: '', version_number: v, dependencies: deps,
      download_url: '', downloads: 100, date_created: '2026-01-01T00:00:00Z', website_url: '', is_active: true, uuid4: v, file_size: 1000,
    })),
  }
}

export const BEP = 'denikson-BepInExPack_Valheim'

export const PACKAGES: TsApiPackage[] = [
  pkg('denikson', 'BepInExPack_Valheim', [['5.4.2333', []], ['5.4.2202', []]], ['Libraries']),
  pkg('ValheimModding', 'Jotunn', [['2.20.0', [`${BEP}-5.4.2202`]], ['2.19.0', [`${BEP}-5.4.2202`]]], ['Libraries']),
  pkg('Azumatt', 'Sleepover', [['1.1.0', [`${BEP}-5.4.2202`]], ['1.0.0', [`${BEP}-5.4.2202`]]], ['Server-side', 'Client-side']),
  pkg('Smoothbrain', 'Minimap', [['3.0.0', [`${BEP}-5.4.2202`, 'ValheimModding-Jotunn-2.19.0']]], ['Client-side']),
  pkg('Admin', 'ServerTools', [['1.0.0', [`${BEP}-5.4.2202`]]], ['Server-side']),
]

export function zipOf(fullName: string, version: string): Uint8Array {
  if (fullName === BEP) {
    return writeZip([
      { name: 'manifest.json', data: enc(JSON.stringify({ name: 'BepInExPack_Valheim', version_number: version })) },
      { name: 'BepInExPack_Valheim/winhttp.dll', data: enc('proxy') },
      { name: 'BepInExPack_Valheim/doorstop_config.ini', data: enc('[General]\nenabled=true\n') },
      { name: 'BepInExPack_Valheim/doorstop_libs/libdoorstop_x64.so', data: enc('so') },
      { name: 'BepInExPack_Valheim/start_server_bepinex.sh', data: enc('#!/bin/sh') },
      { name: 'BepInExPack_Valheim/BepInEx/core/BepInEx.Preloader.dll', data: enc(`preloader ${version}`) },
      { name: 'BepInExPack_Valheim/BepInEx/config/BepInEx.cfg', data: enc('[Logging]\nEnabled = true\n') },
    ])
  }
  const name = fullName.split('-').slice(1).join('-')
  return writeZip([
    { name: 'manifest.json', data: enc(JSON.stringify({ name, version_number: version })) },
    { name: `${name}.dll`, data: enc(`${fullName} ${version}`) },
    { name: 'README.md', data: enc('# readme') },
  ])
}

const CHUNK = 'https://gcdn.thunderstore.io/live/blob/sha256/' + 'c'.repeat(64) + '.json.gz'

export function fakeFetch(packages = PACKAGES): HttpFetch & { calls: string[] } {
  const calls: string[] = []
  const f = (async (url: string) => {
    calls.push(url)
    if (url.endsWith('/package-listing-index/')) return { status: 200, headers: {}, body: gzipSync(enc(JSON.stringify([CHUNK]))), url }
    if (url === CHUNK) return { status: 200, headers: {}, body: gzipSync(enc(JSON.stringify(packages))), url }
    return { status: 404, headers: {}, body: new Uint8Array(), url }
  }) as HttpFetch & { calls: string[] }
  f.calls = calls
  return f
}

export function tempCtx(os: CoreContext['os'] = process.platform === 'win32' ? 'win32' : 'linux'): CoreContext {
  const base = mkdtempSync(join(tmpdir(), 'gh-vh-'))
  return { os, dataDir: join(base, 'data'), steamcmdDir: join(base, 'steamcmd'), log: { info() {}, warn() {}, error() {} } }
}

export function fakeModDeps(ctx: CoreContext, gameDir: string, serverDir = gameDir) {
  const downloads: string[] = []
  const index = inProcessIndex(new IndexHost({ cacheDir: join(ctx.dataDir, 'cache'), userAgent: 'test', fetch: fakeFetch() }))
  const d: ModDeps = {
    os: ctx.os,
    dirOf: (ref) => join(ctx.dataDir, ref.kind === 'server' ? 'servers' : 'profiles', ref.id, ...(ref.kind === 'server' ? ['mods'] : [])),
    gameDirOf: (ref) => (ref.kind === 'server' ? serverDir : gameDir),
    index,
    download: async (n, v) => { downloads.push(`${n}-${v}`); return zipOf(n, v) },
    undoDir: join(ctx.dataDir, 'undo'),
  }
  return { d, downloads }
}
