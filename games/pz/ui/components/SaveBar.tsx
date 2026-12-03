// The bar that floats at the bottom of an editor while there's something to save (or a result to
// read): what happened, Undo, Save. Shared by Server options and World & zombies.

import { Save, CheckCircle, AlertTriangle } from 'lucide-react'
import { Button } from '../../../../core/ui/ds'

export default function SaveBar({ note, dirty, dirtyLabel = 'Unsaved changes', saving, onUndo, onSave }: {
  note: { tone: 'ok' | 'error'; text: string } | null
  dirty: boolean
  dirtyLabel?: string
  saving: boolean
  onUndo: () => void
  onSave: () => void
}) {
  if (!dirty && !note) return null
  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-hub-card border border-hub-accent/40 rounded-xl pl-4 pr-3 py-2.5 shadow-2xl flex items-center gap-3 max-w-[calc(100vw-3rem)] fade-in">
      {note && (
        <span role={note.tone === 'ok' ? 'status' : 'alert'} className={`text-sm flex items-center gap-2 ${note.tone === 'ok' ? 'text-hub-success' : 'text-hub-danger'}`}>
          {note.tone === 'ok' ? <CheckCircle size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />} {note.text}
        </span>
      )}
      {dirty && (
        <>
          {!note && <span className="text-sm text-hub-text whitespace-nowrap">{dirtyLabel}</span>}
          <Button variant="ghost" onClick={onUndo}>Undo</Button>
          <Button variant="primary" loading={saving} icon={<Save size={16} />} onClick={onSave}>Save</Button>
        </>
      )}
    </div>
  )
}
