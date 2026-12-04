// The Join dialog, mounted once in the shell: opened from the sidebar, an Overview, a game's
// own "paste a code" button, or a clicked join link (the main process hands the link over and
// the dialog opens with the code filled in; the person still has to click "Add it").

import { useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import { useShell } from '../store'
import { Dialog } from '../ds'
import { JoinFlow } from './JoinFlow'

export default function JoinDialog() {
  const { join, joinFromLink: fromLink, closeJoin, openGame } = useShell()

  // links clicked while the app is open (the one that started it is taken by the shell, before
  // it decides whether to open the setup guide)
  useEffect(() => window.hub.links.onJoin(() => void takeJoinLink()), [])

  const close = closeJoin
  // the game can say what its kind of code gives (a WorldBox co-op invite is a world, not a setup)
  const [description, setDescription] = useState<string | undefined>()
  useEffect(() => { if (join === null) setDescription(undefined) }, [join])

  return (
    <Dialog open={join !== null} onClose={close} size="md" initialFocus="#join-code"
      icon={<div className="w-10 h-10 rounded-full bg-hub-accent/15 text-hub-accent flex items-center justify-center"><Link2 size={20} /></div>}
      title="Join a friend" description={description || "One code gives you their exact setup: the same mods and their server's address."}>
      {join !== null && (
        <JoinFlow key={join} initialCode={join} fromLink={fromLink} onCancel={close} onDescription={setDescription}
          onDone={gameId => { close(); if (gameId) openGame(gameId, 'launch') }} />
      )}
    </Dialog>
  )
}

// the link the main process is holding, if any, into the Join dialog. True when there was one
export async function takeJoinLink(): Promise<boolean> {
  const code = await window.hub.links.take().catch(() => null)
  if (code) useShell.getState().openJoin(code, true)
  return !!code
}
