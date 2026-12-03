/** @type {import('tailwindcss').Config} */
// Catppuccin Mocha palette, https://catppuccin.com/palette. Dark only.
// The `pz-*` names come from Knox Launcher, whose screens the Project Zomboid module reuses;
// `hub-*` are the same colours under neutral names for the shell and new screens.
const mocha = {
  base: '#1e1e2e',
  mantle: '#181825',
  crust: '#11111b',
  surface0: '#313244',
  surface1: '#45475a',
  surface2: '#585b70',
  overlay0: '#6c7086',
  subtext0: '#a6adc8',
  text: '#cdd6f4',
  mauve: '#cba6f7',
  mauveDark: '#a57fdb',
  red: '#f38ba8',
  redDark: '#e06c8a',
  yellow: '#f9e2af',
  green: '#a6e3a1',
  blue: '#89b4fa',
  teal: '#94e2d5',
  peach: '#fab387',
}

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
        'pz-muted': mocha.overlay0,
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
        'hub-muted':   mocha.overlay0,
        'hub-subtext': mocha.subtext0,
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
}
