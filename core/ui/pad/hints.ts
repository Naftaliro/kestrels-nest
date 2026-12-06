// The controller hints along the bottom ("A Select  B Back  LB RB Tabs ..."): which buttons do
// something right now, and what. Pure: a description of the screen in, the hints out. The
// screen side (pad/dom.ts) works out the description.

export type Glyph = 'dpad' | 'dpadX' | 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'menu' | 'view' | 'steam'

export interface Hint { glyphs: Glyph[]; label: string; joiner?: '+' }

// what has focus: nothing; a button, link, tab or card; a field you type in; a drop-down list;
// a slider; an on/off switch or tick box
export type FocusKind = 'none' | 'button' | 'text' | 'select' | 'range' | 'toggle'

export interface HintContext {
  focus: FocusKind
  // a dialog, menu or the setup guide is open
  modal: boolean
  // B does something outside a dialog (a page to go back from, or the library to go back to)
  back: 'back' | 'library' | null
  // the names of the buttons X and Y press right now ("Play", "Share"), if any
  x?: string | null
  y?: string | null
  tabs: boolean
  scroll: boolean
  view: 'library' | 'game' | 'settings'
  // Steam's Game Mode or Big Picture: its keyboard is STEAM + X
  steamKeyboard: boolean
  // a message (toast) with a button is showing: View goes to it
  message?: boolean
}

const A_LABEL: Record<FocusKind, string> = {
  none: 'Select', button: 'Select', text: 'Type', select: 'Choose', range: 'Select', toggle: 'Turn on or off',
}

// longest a button's name gets in a hint before it's cut ("Get it on Steam" fits)
export const HINT_NAME_MAX = 22

export function shortName(text: string | null | undefined): string | null {
  const t = (text || '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  return t.length > HINT_NAME_MAX ? `${t.slice(0, HINT_NAME_MAX - 1).trimEnd()}…` : t
}

export function hintsFor(c: HintContext): Hint[] {
  const out: Hint[] = [{ glyphs: ['dpad'], label: 'Move' }]
  if (c.focus === 'range') out.push({ glyphs: ['dpadX'], label: 'Adjust' })
  else out.push({ glyphs: ['A'], label: A_LABEL[c.focus] })
  if (c.modal) out.push({ glyphs: ['B'], label: 'Close' })
  else if (c.back) out.push({ glyphs: ['B'], label: c.back === 'library' ? 'Library' : 'Back' })
  const x = shortName(c.x)
  const y = shortName(c.y)
  if (x) out.push({ glyphs: ['X'], label: x })
  if (y && y !== x) out.push({ glyphs: ['Y'], label: y })
  if (c.tabs) out.push({ glyphs: ['LB', 'RB'], label: 'Tabs' })
  if (c.scroll) out.push({ glyphs: ['LT', 'RT'], label: 'Scroll' })
  if (c.focus === 'text' && c.steamKeyboard) out.push({ glyphs: ['steam', 'X'], label: 'Keyboard', joiner: '+' })
  if (!c.modal) {
    if (c.message) out.push({ glyphs: ['view'], label: 'Go to message' })
    else if (c.view !== 'library') out.push({ glyphs: ['view'], label: 'Library' })
    out.push({ glyphs: ['menu'], label: c.view === 'settings' ? 'Close settings' : 'Settings' })
  }
  return out
}
