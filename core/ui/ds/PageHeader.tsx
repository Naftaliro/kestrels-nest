// The strip at the top of a page inside a tab (a server, an editor): a back button when the
// page was opened from another one, the title and one line under it, actions on the right.
// Children go under the title row (a tab bar). Actions wrap under the title on narrow windows.

import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { IconButton } from './Button'

export function PageHeader({ title, subtitle, onBack, backLabel = 'Back', actions, children, className = '' }: {
  title: ReactNode
  subtitle?: ReactNode
  onBack?: () => void
  backLabel?: string
  actions?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={`px-6 max-[1279px]:px-4 border-b border-hub-border bg-hub-mantle/40 flex-shrink-0 ${children ? 'pt-4' : 'py-4'} ${className}`}>
      <div className="flex items-center gap-3 flex-wrap">
        {onBack && <IconButton label={backLabel} data-pad-back icon={<ArrowLeft size={18} />} onClick={onBack} className="-ml-2" />}
        <div className="flex-1 min-w-[12rem]">
          <h2 className="text-lg font-semibold text-hub-text leading-tight truncate">{title}</h2>
          {subtitle && <div className="text-sm text-hub-subtext mt-0.5 truncate">{subtitle}</div>}
        </div>
        {actions && <div className="flex items-center gap-2 flex-wrap justify-end">{actions}</div>}
      </div>
      {children && <div className="mt-2">{children}</div>}
    </div>
  )
}
