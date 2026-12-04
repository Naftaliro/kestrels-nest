// A view-only browser on a headless host (docs/HEADLESS.md "Roles"): it can look at everything
// but change nothing. The host refuses every call that acts; this is the window's side, so
// the buttons say so before anyone presses them:
//   - the shared Button, IconButton and Switch (core/ui/ds) read useViewOnly() and grey out
//     the ones that act, with the tip "This device can only look"
//   - which buttons act: `act` on the button when a screen says so, else danger buttons and
//     labels that start with a doing word (Start, Save, Install, Delete...). Navigation (Next,
//     Back, Open, Details, Cancel) stays usable
//   - anything this misses still reaches the host, which refuses it; the transport
//     (install.ts) turns that into the same friendly toast (the Shell listens)
// The role can't change while the page is open: the host reconnects the device's windows and
// the page reloads (install.ts). No Node in here (core/ui/windowBundle.test.ts).

import { isValidElement, type ReactNode } from 'react'

export const VIEW_ONLY_TIP = 'This device can only look'
export const VIEW_ONLY_TEXT = 'This device can only look. Changes need a device with full access.'
// the window event the Shell turns into a toast
export const VIEW_ONLY_EVENT = 'kn-view-only'

export function isViewOnly(): boolean {
  if (typeof window === 'undefined') return false
  const hub = (window as { hub?: { platform?: { remote?: { role?: string } | null } } }).hub
  return hub?.platform?.remote?.role === 'view'
}

// a hook so the components read it the React way; it never changes while the page is open
export function useViewOnly(): boolean {
  return isViewOnly()
}

// someone pressed something this device can't do: the Shell shows one toast
export function tellViewOnly(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(VIEW_ONLY_EVENT))
}

// labels of buttons that change something on the host
const DOING = /^(start|stop|restart|save|install|reinstall|update|delete|remove|uninstall|create|add|restore|snapshot|back ?up|import|apply|turn (on|off)|enable|disable|kick|ban|unban|send|say|announce|rename|duplicate|fix|undo|roll ?back|wipe|reset|replace|clear|test|trust|set|change|use|switch|play with|download|upload|copy it to|make|new|keep|mark|repair|accept|kill|force|run without|unpair|forget|allow)\b/i

export function looksLikeAction(label: string): boolean {
  return DOING.test(label.trim())
}

// the words of a button (its children, as far as they are text)
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children)
  return ''
}

// Should this control be greyed out on this device? act: what the screen says (true / false),
// undefined: guessed from the variant and the label
export function blockedForViewer(viewOnly: boolean, o: { act?: boolean; variant?: string; label: string }): boolean {
  if (!viewOnly) return false
  if (o.act !== undefined) return o.act
  return o.variant === 'danger' || looksLikeAction(o.label)
}
