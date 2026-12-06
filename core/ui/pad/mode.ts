// Which way the app is being used right now: with a controller, a mouse (or touchpad / touch
// screen) or a keyboard. The controller's button hints and its big focus ring show only while
// it's the controller. Pure: the last state and an input event in, the new state out.

export type InputMode = 'pad' | 'pointer' | 'keys'

export interface ModeState {
  mode: InputMode
  // where the mouse was first seen since the controller took over: it has to really move
  // away from there to count (Chromium sends mouse moves when the page scrolls under a still
  // pointer, and a touchpad resting under a thumb jitters a pixel or two)
  anchor?: { x: number; y: number }
}

export type ModeEvent =
  | { kind: 'pad' }
  | { kind: 'mousemove'; x: number; y: number }
  | { kind: 'mousedown' }
  | { kind: 'wheel' }
  | { kind: 'touch' }
  // trusted: made by a real key, not one the app sent itself. inTextField: focus is in a field
  // you type in (typing there, from a keyboard or Steam's on-screen one, keeps the controller)
  | { kind: 'key'; key: string; trusted: boolean; inTextField: boolean }

// the mouse has to move this far (px) from where it was to take over from the controller
export const MOUSE_SLOP = 8

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'Fn', 'OS'])
// editing keys that belong to typing in a field
const TYPING = new Set(['Backspace', 'Delete', 'Enter', 'Space', ' ', 'Home', 'End'])

export function nextMode(state: ModeState, ev: ModeEvent): ModeState {
  switch (ev.kind) {
    case 'pad':
      return state.mode === 'pad' && !state.anchor ? state : { mode: 'pad' }
    case 'mousemove': {
      if (state.mode !== 'pad') return state
      if (!state.anchor) return { mode: 'pad', anchor: { x: ev.x, y: ev.y } }
      const moved = Math.hypot(ev.x - state.anchor.x, ev.y - state.anchor.y)
      return moved >= MOUSE_SLOP ? { mode: 'pointer' } : state
    }
    case 'mousedown':
    case 'wheel':
    case 'touch':
      return state.mode === 'pointer' ? state : { mode: 'pointer' }
    case 'key': {
      if (!ev.trusted || MODIFIERS.has(ev.key)) return state
      if (state.mode === 'pad' && ev.inTextField && (ev.key.length === 1 || TYPING.has(ev.key))) return state
      return state.mode === 'keys' ? state : { mode: 'keys' }
    }
  }
}
