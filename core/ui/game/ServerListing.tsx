// "Who can find this server?": one question for every game's new-server flow and server
// settings, drawn from the descriptor's server.listing (shared/games/types.ts ServerListing).
//   choice  two big choices, "Just friends" first and picked by default
//   always  no question: one plain line saying the game lists every online server
//   none    no question: one line saying the game has no public list
// The game keeps the value and maps it to its own setting (games/<id>/shared/listing.ts).

import { useState } from 'react'
import { Globe, Info, Users, Eye } from 'lucide-react'
import { Card, CardHeader, Segmented } from '../ds'
import { LISTING_WORDS } from '../../../shared/games/listing'
import type { ServerListing, ServerVisibility } from '../../../shared/games/types'

export interface ServerListingChoiceProps {
  listing: ServerListing | undefined
  value: ServerVisibility
  onChange: (v: ServerVisibility) => void
  // how friends get in for this particular server, when it depends on its other settings
  // (Valheim: join code with crossplay, address without). Default: listing.friendsJoin
  friendsJoin?: string
  // a problem with the current choice (Valheim: a listed server needs a password)
  problem?: string
  disabled?: boolean
  // false inside a card that already asks the question in its title
  showQuestion?: boolean
  className?: string
}

export function ServerListingChoice({ listing, value, onChange, friendsJoin, problem, disabled, showQuestion = true, className = '' }: ServerListingChoiceProps) {
  if (!listing) return null
  if (listing.kind !== 'choice') return <ServerListingNote listing={listing} showQuestion={showQuestion} className={className} />
  const join = friendsJoin || listing.friendsJoin
  return (
    <fieldset className={className} disabled={disabled} data-listing={value}>
      {showQuestion && <legend className="text-sm font-semibold text-hub-text mb-2">{LISTING_WORDS.question}</legend>}
      <Segmented<ServerVisibility> label={LISTING_WORDS.question} value={value} onChange={onChange} options={[
        { id: 'friends', label: LISTING_WORDS.friends, icon: <Users size={16} />, description: `${LISTING_WORDS.friendsShort} Friends still get in.` },
        { id: 'everyone', label: LISTING_WORDS.everyone, icon: <Globe size={16} />, description: LISTING_WORDS.everyoneShort },
      ]} />
      <p className="text-xs text-hub-subtext mt-2" aria-live="polite">
        {value === 'friends' ? join : listing.everyone}
      </p>
      {value === 'friends' && listing.caveat && <p className="text-xs text-hub-muted mt-1">{listing.caveat}</p>}
      {problem && <p className="text-xs text-hub-danger mt-1.5" role="alert">{problem}</p>}
    </fieldset>
  )
}

// always / none: the one line instead of the question (games may show it on its own too)
export function ServerListingNote({ listing, showQuestion = true, className = '' }: { listing: ServerListing | undefined; showQuestion?: boolean; className?: string }) {
  if (!listing || listing.kind === 'choice') return null
  return (
    <div className={`flex items-start gap-2 text-sm text-hub-subtext ${className}`} data-listing={listing.kind}>
      <Info size={16} className="text-hub-info mt-0.5 flex-shrink-0" aria-hidden />
      <p>{showQuestion && <span className="font-semibold text-hub-text">{LISTING_WORDS.question} </span>}{listing.why}</p>
    </div>
  )
}

// The same question for an existing server's settings. Changing it calls onChange straight
// away (the game saves it and says when it takes effect); nothing changes without a click.
export function ServerListingCard({ listing, value, onChange, friendsJoin, problem, footnote }: {
  listing: ServerListing | undefined
  value: ServerVisibility
  onChange: (v: ServerVisibility) => Promise<unknown> | void
  friendsJoin?: string
  problem?: string
  // e.g. "Takes effect when the server starts again."
  footnote?: string
}) {
  const [busy, setBusy] = useState(false)
  if (!listing) return null
  const pick = async (v: ServerVisibility) => {
    if (v === value || busy) return
    setBusy(true)
    try { await onChange(v) } finally { setBusy(false) }
  }
  return (
    <Card data-card="listing">
      <CardHeader icon={<Eye size={18} />} title={LISTING_WORDS.question} />
      {listing.kind === 'choice'
        ? <ServerListingChoice listing={listing} value={value} onChange={pick} friendsJoin={friendsJoin} problem={problem} disabled={busy} showQuestion={false} />
        : <ServerListingNote listing={listing} showQuestion={false} className="" />}
      {listing.kind === 'choice' && footnote && <p className="text-xs text-hub-muted mt-2">{footnote}</p>}
    </Card>
  )
}
