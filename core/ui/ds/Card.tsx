// Cards: the one container style. A title row (icon, title, optional line under it, actions on
// the right) and a body. `tone` tints the border for the rare card that IS a status
// (a running server, a problem); `interactive` makes the whole card a button.

import { createContext, useContext, type HTMLAttributes, type ReactNode } from 'react'
import type { Tone } from '../design/tokens'

const PAD = { none: '', sm: 'p-4', md: 'p-5', lg: 'p-6' } as const
const TONE_BORDER: Record<Tone, string> = {
  neutral: 'border-hub-border', accent: 'border-hub-accent/40', success: 'border-hub-success/40',
  warn: 'border-hub-warn/40', danger: 'border-hub-danger/40', info: 'border-hub-info/40', fix: 'border-hub-fix/40',
}

// how many cards are around this point. A card's title is one heading level below what is
// around it: h2 for a card on the page (the page's title is the h1), h3 for a card in a card.
// EmptyState uses it too, so "No server yet" in a card sits under that card's title.
const CardDepth = createContext(0)
export const useCardDepth = () => useContext(CardDepth)
const level = (depth: number) => Math.min(6, Math.max(2, depth + 1)) as 2 | 3 | 4 | 5 | 6

export interface CardProps extends HTMLAttributes<HTMLElement> {
  padding?: keyof typeof PAD
  tone?: Tone
  as?: 'section' | 'div' | 'article'
}

export function Card({ padding = 'md', tone = 'neutral', as: Tag = 'section', className = '', children, ...rest }: CardProps) {
  const depth = useContext(CardDepth)
  return (
    <Tag className={`bg-hub-card border rounded-xl ${TONE_BORDER[tone]} ${PAD[padding]} ${className}`} {...rest}>
      <CardDepth.Provider value={depth + 1}>{children}</CardDepth.Provider>
    </Tag>
  )
}

export function CardHeader({ icon, title, subtitle, actions, level: fixed }: {
  icon?: ReactNode; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode
  // only where the card's place says otherwise; by default it follows how deep the card is
  level?: 2 | 3
}) {
  const depth = useContext(CardDepth)
  const H = `h${fixed ?? level(depth)}` as 'h2'
  return (
    <div className="flex items-start gap-3 mb-3">
      {icon && <div className="mt-0.5 text-hub-accent flex-shrink-0" aria-hidden>{icon}</div>}
      <div className="min-w-0 flex-1">
        <H className="text-base font-semibold text-hub-text leading-snug">{title}</H>
        {subtitle && <p className="text-sm text-hub-subtext mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-shrink-0">{actions}</div>}
    </div>
  )
}
