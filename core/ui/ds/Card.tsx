// Cards: the one container style. A title row (icon, title, optional line under it, actions on
// the right) and a body. `tone` tints the border for the rare card that IS a status
// (a running server, a problem); `interactive` makes the whole card a button.

import type { HTMLAttributes, ReactNode } from 'react'
import type { Tone } from '../design/tokens'

const PAD = { none: '', sm: 'p-4', md: 'p-5', lg: 'p-6' } as const
const TONE_BORDER: Record<Tone, string> = {
  neutral: 'border-hub-border', accent: 'border-hub-accent/40', success: 'border-hub-success/40',
  warn: 'border-hub-warn/40', danger: 'border-hub-danger/40', info: 'border-hub-info/40', fix: 'border-hub-fix/40',
}

export interface CardProps extends HTMLAttributes<HTMLElement> {
  padding?: keyof typeof PAD
  tone?: Tone
  as?: 'section' | 'div' | 'article'
}

export function Card({ padding = 'md', tone = 'neutral', as: Tag = 'section', className = '', children, ...rest }: CardProps) {
  return <Tag className={`bg-hub-card border rounded-xl ${TONE_BORDER[tone]} ${PAD[padding]} ${className}`} {...rest}>{children}</Tag>
}

export function CardHeader({ icon, title, subtitle, actions, level = 3 }: {
  icon?: ReactNode; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; level?: 2 | 3
}) {
  const H = level === 2 ? 'h2' : 'h3'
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
