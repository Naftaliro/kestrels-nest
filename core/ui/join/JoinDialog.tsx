// The Join dialog, mounted once in the shell: opened from the sidebar, an Overview, a game's
// own "paste a code" button, or a clicked join link (the main process hands the link over and
// the dialog opens with the code filled in; the person still has to click "Add it").

import { useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import { useShell } from '../store'
import { Dialog } from '../ds'
import { JoinFlow } from './JoinFlow'

export default function JoinDialog() {
  const { join, closeJoin, openJoin, openGame } = useShell()
  const [fromLink, setFromLink] = useState(false)

  // links: one that started the app, and any clicked while it's open
  useEffect(() => {
    const take = async () => {
      const code = await window.hub.links.take().catch(() => null)
      if (code) { setFromLink(true); openJoin(code) }
    }
    void take()
    return window.hub.links.onJoin(() => void take())
  }, [])

  const close = () => { setFromLink(false); closeJoin() }

  return (
    <Dialog open={join !== null} onClose={close} size="md" initialFocus="#join-code"
      icon={<div className="w-10 h-10 rounded-full bg-hub-accent/15 text-hub-accent flex items-center justify-center"><Link2 size={20} /></div>}
      title="Join a friend" description="One code gives you their exact setup: the same mods and their server's address.">
      {join !== null && (
        <JoinFlow key={join} initialCode={join} fromLink={fromLink} onCancel={close}
          onDone={gameId => { close(); if (gameId) openGame(gameId, 'launch') }} />
      )}
    </Dialog>
  )
}
