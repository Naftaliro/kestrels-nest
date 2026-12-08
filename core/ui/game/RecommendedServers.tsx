// "Recommended by the admin": community servers the app's maker plays on
// (GameDescriptor.recommendedServers). Not ads: nothing is paid for, and the card says so.
// Pictures come from games/recommendedArt.ts; the server's own claims (player counts, "#1")
// are never shown.
import { useState } from 'react'
import { Copy, Check, ExternalLink, MessageCircle, Star } from 'lucide-react'
import type { GameDescriptor, RecommendedServer } from '../../../shared/games/types'
import { RECOMMENDED_ART } from '../../../games/recommendedArt'
import { Button, Card } from '../ds'

export function RecommendedServers({ game }: { game: GameDescriptor }) {
  const list = game.recommendedServers || []
  if (!list.length) return null
  return <>{list.map(s => <ServerCard key={s.id} server={s} />)}</>
}

function ServerCard({ server }: { server: RecommendedServer }) {
  const art = RECOMMENDED_ART[server.id] || {}
  const color = server.color || '#cba6f7'
  const [copied, setCopied] = useState(false)
  const copy = async () => { await navigator.clipboard.writeText(server.address); setCopied(true); setTimeout(() => setCopied(false), 2000) }
  return (
    <Card padding="none" className="overflow-hidden lg:col-span-2" style={{ borderColor: `${color}99` }}>
      <div className="relative h-36 bg-hub-mantle">
        {art.banner && <img src={art.banner} alt="" className="absolute inset-0 w-full h-full object-cover" />}
        <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, rgba(17,17,27,0.1) 0%, rgba(17,17,27,0.85) 100%)' }} />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 h-6 px-2 rounded-md text-xs font-semibold text-white shadow"
          style={{ background: color }}>
          <Star size={12} aria-hidden />Recommended by the admin
        </span>
        <div className="absolute bottom-3 left-4 right-4 flex items-end gap-3">
          {art.logo && <img src={art.logo} alt={`${server.name} logo`} className="w-16 h-16 rounded-lg border border-white/20 shadow-lg" />}
          <div className="min-w-0">
            <p className="text-lg font-semibold text-white drop-shadow">{server.name}</p>
            <p className="font-mono text-sm text-white/90 select-text">{server.address}</p>
          </div>
        </div>
      </div>
      <div className="p-4 space-y-3">
        <p className="text-sm text-hub-text">{server.blurb}</p>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="primary" icon={copied ? <Check size={16} /> : <Copy size={16} />} onClick={copy}>{copied ? 'Copied' : 'Copy address'}</Button>
          {server.discord && <Button variant="secondary" icon={<MessageCircle size={16} />} onClick={() => window.hub.shell.openExternal(server.discord!)}>Join their Discord</Button>}
          {server.website && <Button variant="ghost" icon={<ExternalLink size={16} />} onClick={() => window.hub.shell.openExternal(server.website!)}>Website</Button>}
        </div>
        <p className="text-xs text-hub-muted">A community server the person who makes this app plays on. Nobody paid for this spot; it isn't run by us or by Hypixel.</p>
      </div>
    </Card>
  )
}
