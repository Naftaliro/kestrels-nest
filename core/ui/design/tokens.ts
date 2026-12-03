// The design tokens, in one place: Catppuccin Mocha (dark only, https://catppuccin.com/palette),
// what each colour is FOR (surfaces, text, tones), each game's accent, and the spacing and type
// scale the screens use. tailwind.config.mjs reads the same mocha.json, so a class like
// `text-hub-muted` and `TEXT.muted` here are always the same colour.

import MOCHA from './mocha.json'
import type { GameArt } from '../../../shared/games/types'

export { MOCHA }
export type MochaName = keyof typeof MOCHA

// Surfaces, back to front. Pages sit on base, the sidebars on mantle, cards on surface0
export const SURFACE = {
  crust: MOCHA.crust,     // title bar shadow, code blocks, dialog backdrop tint
  mantle: MOCHA.mantle,   // sidebars, inputs
  base: MOCHA.base,       // the page
  card: MOCHA.surface0,   // cards, dialogs
  raised: MOCHA.surface1, // borders, hover on cards
  strong: MOCHA.surface2, // dividers that must show, disabled fills
} as const

// Text, most to least important. `muted` is overlay2, not overlay0: overlay0 is only 2.6:1 on a
// card, too faint for the helper lines it was used for. overlay0 is `faint`, for decoration only
export const TEXT = {
  primary: MOCHA.text,
  secondary: MOCHA.subtext0,
  muted: MOCHA.overlay2,
  faint: MOCHA.overlay0,
} as const

// Tones: what a colour means. One meaning per colour across the app
export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info' | 'fix'
export const TONE_HEX: Record<Tone, string> = {
  neutral: MOCHA.subtext0,
  accent: MOCHA.mauve,   // the app's own colour: primary buttons, focus, selection
  success: MOCHA.green,  // installed, running, saved
  warn: MOCHA.yellow,    // needs attention, coming soon
  danger: MOCHA.red,     // failed, stop, delete
  info: MOCHA.blue,      // Proton, tips, planned
  fix: MOCHA.peach,      // "Our fix": workarounds we made (always labeled, opt-in)
}

// Each game's accent (descriptor art.accent), for its placeholder art and page header
export const ACCENT_HEX: Record<GameArt['accent'], string> = {
  mauve: MOCHA.mauve, red: MOCHA.red, peach: MOCHA.peach, yellow: MOCHA.yellow, green: MOCHA.green,
  teal: MOCHA.teal, blue: MOCHA.blue, pink: MOCHA.pink, lavender: MOCHA.lavender, sky: MOCHA.sky,
}

// Spacing: a 4px grid (Tailwind's 1 = 4px). Use these steps, not in-betweens
export const SPACE = {
  inline: 2,  // icon to label, badge padding           (8px)
  stack: 3,   // lines inside a card                     (12px)
  card: 5,    // card padding                            (20px)
  section: 6, // between sections, page padding >= 1280  (24px)
  page: 8,    // empty states and wizard                 (32px)
} as const

// Type: Tailwind's sizes, nothing below 12px (it's unreadable on a Steam Deck)
export const TYPE = {
  caption: 'text-xs',      // 12px: helper lines, badges
  body: 'text-sm',         // 14px: everything by default
  lead: 'text-base',       // 16px: the line under a page title, wizard choices
  title: 'text-lg',        // 18px: card and dialog titles
  page: 'text-xl',         // 20px: page titles
  hero: 'text-2xl',        // 24px: wizard and empty-state headlines
} as const

// Hit targets: the smallest a clickable thing may be (px). 32 for dense lists, 40 by default
export const HIT = { min: 32, default: 40, large: 48 } as const

// ── Contrast (WCAG 2.x), so the token choices above stay readable ────────────

function channel(v: number): number {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) throw new Error(`not a colour: ${hex}`)
  const n = parseInt(m[1], 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

export function contrast(a: string, b: string): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

// a colour at some opacity over a background, for tinted fills (badges are tone/15 on a card)
export function over(hex: string, alpha: number, bg: string): string {
  const p = (h: string) => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
  const [a, b] = [p(hex), p(bg)]
  return '#' + a.map((c, i) => Math.round(c * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')
}
