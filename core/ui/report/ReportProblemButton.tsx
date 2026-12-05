// The one way in to "Report a problem" (Settings > Help, error screens, crash pop-ups): opens
// the form about a game (and server) when it's known. A view-only device can't make a report
// (it quotes logs), so the button is greyed out there.

import { LifeBuoy } from 'lucide-react'
import { Button, type ButtonProps } from '../ds/Button'
import { useShell } from '../store'

export default function ReportProblemButton({ gameId, serverId, onOpen, ...rest }: Omit<ButtonProps, 'onClick'> & { gameId?: string | null; serverId?: string | null; onOpen?: () => void }) {
  const open = () => {
    if (onOpen) onOpen()
    else useShell.getState().openReport({ gameId: gameId ?? null, serverId: serverId ?? null })
  }
  return <Button act icon={<LifeBuoy size={16} />} {...rest} onClick={open}>Report a problem</Button>
}
