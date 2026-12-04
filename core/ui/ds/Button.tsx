// Buttons. One primary per screen; secondary for the other real choices; ghost for quiet
// extras; danger only for things that destroy or stop; link for inline "do this" text.
// Sizes are hit targets: sm 32px (dense lists only), md 40px (default), lg 48px (the one big
// action of an empty state or the wizard).
//
// On a view-only browser (headless host, core/ui/remote/viewOnly.ts) buttons that change
// something are greyed out with the tip "This device can only look"; a click says so instead
// of asking the host. `act` says it for sure; without it, danger buttons and labels that start
// with a doing word count. Buttons that only move around (Next, Open, Cancel) stay usable.

import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { blockedForViewer, tellViewOnly, textOf, useViewOnly, VIEW_ONLY_TIP } from '../remote/viewOnly'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'
export type ButtonSize = 'sm' | 'md' | 'lg'

const BASE = 'inline-flex items-center justify-center gap-2 rounded-lg font-medium select-none whitespace-nowrap transition-colors '
  + 'disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hub-accent focus-visible:ring-offset-2 focus-visible:ring-offset-hub-base'
const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
}
const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-hub-accent text-hub-crust hover:bg-hub-accent-dark disabled:hover:bg-hub-accent',
  secondary: 'border border-hub-border bg-hub-card/40 text-hub-text hover:bg-hub-border/70',
  ghost: 'text-hub-subtext hover:text-hub-text hover:bg-hub-card',
  danger: 'bg-hub-red text-hub-crust hover:bg-mocha-redDark',
  link: 'text-hub-accent hover:underline underline-offset-2 !h-auto !px-0',
}

// the class string, for things that must look like a button but aren't one (a label, an <a>)
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', block = false): string {
  return `${BASE} ${SIZES[size]} ${VARIANTS[variant]}${block ? ' w-full' : ''}`
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
  iconRight?: ReactNode
  // shows a spinner and blocks clicks; the label stays so the button doesn't jump
  loading?: boolean
  block?: boolean
  // the id the setup guide uses to point at this button ("Next step: ...")
  spotlight?: string
  // changes something on the host (true) or only looks/moves around (false); a view-only
  // device greys out the ones that act. Unset: guessed from the variant and the label
  act?: boolean
}

// what a greyed-out button does for a viewer: no click goes through, the tip explains, a click
// says it once more as a toast. aria-disabled (not disabled) so the tip shows on hover
export function viewOnlyProps(blocked: boolean, title: string | undefined): { 'aria-disabled'?: true; title?: string; 'data-view-only'?: true; onClick?: (e: MouseEvent) => void } {
  if (!blocked) return {}
  return {
    'aria-disabled': true, 'data-view-only': true,
    title: title ? `${title} (${VIEW_ONLY_TIP.toLowerCase()})` : VIEW_ONLY_TIP,
    onClick: e => { e.preventDefault(); e.stopPropagation(); tellViewOnly() },
  }
}
const BLOCKED = ' !opacity-40 !cursor-not-allowed'

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconRight, loading, block, spotlight, act, className = '', children, disabled, type = 'button', title, ...rest }, ref,
) {
  const blocked = blockedForViewer(useViewOnly(), { act, variant, label: textOf(children) || String(rest['aria-label'] || '') })
  return (
    <button ref={ref} type={blocked ? 'button' : type} disabled={disabled || loading} aria-busy={loading || undefined} title={title}
      data-spotlight={spotlight} data-variant={variant} className={`${buttonClass(variant, size, block)} ${className}${blocked ? BLOCKED : ''}`} {...rest} {...viewOnlyProps(blocked, title)}>
      {loading ? <Loader2 size={size === 'lg' ? 18 : 14} className="animate-spin motion-reduce:animate-none" aria-hidden /> : icon}
      {children}
      {iconRight}
    </button>
  )
})

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  // required: it's the only name a screen reader (and the tooltip) has for the button
  label: string
  icon: ReactNode
  size?: 'sm' | 'md'
  variant?: 'ghost' | 'secondary'
  // as on Button: unset, guessed from the label
  act?: boolean
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, size = 'md', variant = 'ghost', act, className = '', type = 'button', ...rest }, ref,
) {
  const box = size === 'sm' ? 'h-8 w-8' : 'h-10 w-10'
  const blocked = blockedForViewer(useViewOnly(), { act, variant, label })
  return (
    <button ref={ref} type={blocked ? 'button' : type} aria-label={label} title={label}
      className={`${BASE} ${box} ${VARIANTS[variant]} ${className}${blocked ? BLOCKED : ''}`} {...rest} {...viewOnlyProps(blocked, label)}>
      {icon}
    </button>
  )
})
