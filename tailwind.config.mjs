/** @type {import('tailwindcss').Config} */
// Catppuccin Mocha palette, https://catppuccin.com/palette. Dark only.
// The colours come from core/ui/design/mocha.json, the same file core/ui/design/tokens.ts reads,
// so the classes here and the tokens in code never drift. What each colour is for is written
// down in tokens.ts and docs/UX_NOTES.txt.
// The `pz-*` names come from Knox Launcher, whose screens the Project Zomboid module reuses;
// `hub-*` are the same colours under neutral names for the shell and new screens.
import { readFileSync } from 'node:fs'

const mocha = JSON.parse(readFileSync(new URL('./core/ui/design/mocha.json', import.meta.url), 'utf-8'))

export default {
  content: [
    './index.html',
    './core/ui/**/*.{js,ts,jsx,tsx}',
    './games/*/ui/**/*.{js,ts,jsx,tsx}',
    './games/*/module.ts',
  ],
  theme: {
    extend: {
      colors: {
        // Knox names (the PZ screens use these)
        'pz-dark':    mocha.base,
        'pz-darker':  mocha.mantle,
        'pz-card':    mocha.surface0,
        'pz-border':  mocha.surface1,
        'pz-green':      mocha.mauve, // Knox's primary accent (mauve, the name is historical)
        'pz-green-dark': mocha.mauveDark,
        'pz-red':        mocha.red,
        'pz-red-dark':   mocha.redDark,
        'pz-yellow':     mocha.yellow,
        'pz-blue':       mocha.blue,
        'pz-teal':       mocha.teal,
        'pz-text':  mocha.text,
        // overlay2, not overlay0: overlay0 is too faint for text on a card (2.6:1)
        'pz-muted': mocha.overlay2,
        'pz-subtext': mocha.subtext0,

        // neutral names for the shell
        'hub-base':    mocha.base,
        'hub-mantle':  mocha.mantle,
        'hub-crust':   mocha.crust,
        'hub-card':    mocha.surface0,
        'hub-border':  mocha.surface1,
        'hub-surface2': mocha.surface2,
        'hub-accent':  mocha.mauve,
        'hub-accent-dark': mocha.mauveDark,
        'hub-red':     mocha.red,
        'hub-yellow':  mocha.yellow,
        'hub-green':   mocha.green,
        'hub-blue':    mocha.blue,
        'hub-teal':    mocha.teal,
        'hub-peach':   mocha.peach,
        'hub-text':    mocha.text,
        'hub-muted':   mocha.overlay2,
        'hub-faint':   mocha.overlay0,
        'hub-subtext': mocha.subtext0,

        // tones: what a colour means (see tokens.ts TONE_HEX)
        'hub-success': mocha.green,
        'hub-warn':    mocha.yellow,
        'hub-danger':  mocha.red,
        'hub-info':    mocha.blue,
        'hub-fix':     mocha.peach,

        // the whole palette under its own names, for game accents and art
        mocha,
      },
      fontFamily: {
        // The UI font (the body uses it too, core/ui/index.css). Windows: Segoe UI, as always.
        // Linux: system-ui is the desktop's own UI font from its GTK settings (Ubuntu Sans on
        // Ubuntu, Adwaita Sans or Cantarell on GNOME, Noto Sans on KDE and the Steam Deck),
        // else fontconfig's default. Without it Chromium skipped straight to sans-serif, which
        // is DejaVu Sans on Ubuntu and Debian: about 16% wider than Segoe UI, and with no
        // semibold. Measured in docs/LINUX_TEST.txt, "Linux look". Roboto and sans-serif are
        // for browsers without system-ui (a paired remote browser)
        sans: ['-apple-system', 'BlinkMacSystemFont', "'Segoe UI'", 'system-ui', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
      keyframes: {
        'hub-toast-in': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'none' },
        },
      },
      animation: {
        'toast-in': 'hub-toast-in 180ms ease-out',
      },
    },
  },
  plugins: [],
}
