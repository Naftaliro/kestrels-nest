// Runs electron-builder (after tsc and vite build, see package.json scripts).
//
// Why a wrapper: on Linux the .deb and pacman packages install to /opt/<productName>, and the
// desktop file's Exec line is that path. A product name with a space or apostrophe ("Kestrel's
// Nest") makes electron-builder quote the path, and xdg-open's generic mode (Hyprland, sway, i3
// and other desktops it doesn't know) can't read a quoted Exec: join links and the start-at-login
// entry stop working there (docs/LINUX_TEST.txt). electron-builder has no per-platform productName
// and refuses an Exec override, so Linux builds get a plain productName here. People still see
// "Kestrel's Nest": the desktop entry's Name comes from build.linux.desktop.entry.Name, and the
// app names itself from shared/brand.ts at startup (core/main/paths.ts).
//
// Usage: node scripts/build.mjs [--win] [--linux] [other electron-builder args]
// No platform flag = this machine's platform, like electron-builder itself.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const LINUX_PRODUCT_NAME = 'kestrels-nest'

const args = process.argv.slice(2)
const isFlag = (a, names) => names.includes(a)
const win = args.some(a => isFlag(a, ['--win', '-w', '--windows']))
const linux = args.some(a => isFlag(a, ['--linux', '-l']))
const rest = args.filter(a => !isFlag(a, ['--win', '-w', '--windows', '--linux', '-l']))

const runs = []
if (win) runs.push(['--win'])
if (linux) runs.push(['--linux', `-c.productName=${LINUX_PRODUCT_NAME}`])
if (!win && !linux) runs.push(process.platform === 'linux' ? [`-c.productName=${LINUX_PRODUCT_NAME}`] : [])

// The plain name must stay something xdg-open reads without quotes
if (!/^[0-9A-Za-z._-]+$/.test(LINUX_PRODUCT_NAME)) throw new Error('LINUX_PRODUCT_NAME must be letters, digits, dot, dash or underscore')
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
if (!pkg.build?.linux?.desktop?.entry?.Name) throw new Error('package.json build.linux.desktop.entry.Name is missing: the menu would show the plain Linux name')

// from node_modules/.bin, so it also works when this script is run with plain `node` (no npm PATH)
const bin = fileURLToPath(new URL(`../node_modules/.bin/electron-builder${process.platform === 'win32' ? '.cmd' : ''}`, import.meta.url))
for (const platformArgs of runs) {
  // a .cmd needs the shell on Windows; quote the path in case the folder has spaces
  const win32 = process.platform === 'win32'
  const r = spawnSync(win32 ? `"${bin}"` : bin, [...platformArgs, ...rest], { stdio: 'inherit', shell: win32 })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
