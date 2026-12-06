// Empty states: what this place is for, and the one thing to do next. Always give `action`
// (the rule: no empty state without a way forward); `secondary` is for the honest alternative
// ("Paste a code instead").

import type { ReactNode } from 'react'
import { Button } from './Button'
import { useCardDepth } from './Card'

export interface ActionSpec {
  label: string
  onClick: () => void
  icon?: ReactNode
  // the setup guide's id for this action (see Button.spotlight)
  spotlight?: string
  disabled?: boolean
  // primary unless the view already has its main button elsewhere (one primary per view)
  variant?: 'primary' | 'secondary'
}

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  body?: ReactNode
  action?: ActionSpec
  secondary?: ActionSpec
  // inside a card or a list: smaller. Either way it sits at the top of its place, never
  // centred down the page (one look for every game)
  compact?: boolean
  children?: ReactNode
}

export function EmptyState({ icon, title, body, action, secondary, compact, children }: EmptyStateProps) {
  // on the page: under its title (h2); in a card: under the card's title
  const depth = useCardDepth()
  const H = `h${Math.min(6, depth ? depth + 2 : 2)}` as 'h2'
  return (
    <div className={`flex flex-col items-center text-center ${compact ? 'gap-3 py-6 px-4' : 'gap-5 p-8'}`}>
      {icon && (
        <div aria-hidden className={`${compact ? 'w-12 h-12' : 'w-16 h-16'} rounded-2xl bg-hub-accent/10 border border-hub-accent/25 text-hub-accent flex items-center justify-center`}>
          {icon}
        </div>
      )}
      <div className="space-y-1.5 max-w-md">
        <H className={`${compact ? 'text-base' : 'text-xl'} font-semibold text-hub-text`}>{title}</H>
        {body && <div className="text-sm text-hub-subtext">{body}</div>}
      </div>
      {(action || secondary) && (
        <div className="flex items-center gap-3 flex-wrap justify-center">
          {action && <Button variant={action.variant || 'primary'} size={compact ? 'md' : 'lg'} icon={action.icon} spotlight={action.spotlight} disabled={action.disabled} onClick={action.onClick}>{action.label}</Button>}
          {secondary && <Button variant="secondary" size={compact ? 'md' : 'lg'} icon={secondary.icon} spotlight={secondary.spotlight} disabled={secondary.disabled} onClick={secondary.onClick}>{secondary.label}</Button>}
        </div>
      )}
      {children}
    </div>
  )
}
