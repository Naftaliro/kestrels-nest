import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron'
import { STEAM_IMAGE_HOSTS } from './shared/steam/workshopItem'
import { THUNDERSTORE_ICON_SOURCE } from './shared/thunderstore/images'
import { BRAND } from './shared/brand'

// What the app's page may load: its own files, Google's font, mod pictures from Steam's image
// servers and Thunderstore's icon folder, and the Steam Workshop in the mod browser's webview.
// Nothing else, so a picture link
// (or anything worse) slipped into a mod list or a share code can't reach out anywhere.
// A <meta> tag because the packaged app loads the page from a file, which has no headers.
// `npm run dev` also needs Vite's inline React refresh script and its live-reload socket
function contentSecurityPolicy(dev: boolean): string {
  return [
    "default-src 'none'",
    `script-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    // JetBrains Mono is bundled (@fontsource, OFL): no font requests leave the PC
    "font-src 'self'",
    `img-src 'self' data: ${STEAM_IMAGE_HOSTS.map(h => `https://${h}`).join(' ')} ${THUNDERSTORE_ICON_SOURCE}`,
    `connect-src 'self'${dev ? ' ws://localhost:* http://localhost:*' : ''}`,
    'frame-src https://steamcommunity.com https://store.steampowered.com',
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}

function csp(): Plugin {
  let dev = false
  return {
    name: 'app-csp',
    configResolved(config) { dev = config.command === 'serve' },
    transformIndexHtml: () => [{
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(dev) },
      injectTo: 'head-prepend',
    }],
  }
}

// the page title comes from the brand too, so a rename is one file
function brandTitle(): Plugin {
  return {
    name: 'app-brand-title',
    transformIndexHtml: (html) => html.replace(/<title>.*<\/title>/, `<title>${BRAND.name}</title>`),
  }
}

export default defineConfig({
  plugins: [
    csp(),
    brandTitle(),
    react(),
    electron([
      {
        entry: 'core/main/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            sourcemap: true,
            // Electron's built-in unpatched fs (no asar magic), provided at runtime
            rollupOptions: { external: ['original-fs'] },
          },
        },
      },
      // each mod site index (Thunderstore games) runs in a worker thread of its own (big list, kept out
      // of the main process's memory)
      {
        entry: { modIndex: 'core/main/mods/indexWorker.ts' },
        vite: { build: { outDir: 'dist-electron', sourcemap: true } },
      },
      // WorldBox's save slots are parsed, checked and restored in a worker thread of their own
      // (a big world takes a few hundred milliseconds to read)
      {
        entry: { worldboxSlots: 'games/worldbox/main/slotsWorkerEntry.ts' },
        vite: { build: { outDir: 'dist-electron', sourcemap: true } },
      },
      {
        entry: 'core/main/preload.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            sourcemap: true,
          },
        },
        onstart(options) {
          options.reload()
        },
      },
    ]),
  ],
  build: {
    outDir: 'dist',
    // fonts stay files (never data: URLs), so the content policy's font-src can be 'self' only
    assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/i.test(file) ? false : undefined),
  },
})
