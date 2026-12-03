// "Are you sure?" for the Knox-era screens. Same props as before; it's the shared Dialog now
// (Escape closes, focus stays inside, the safe choice is focused first for danger).

import { AlertTriangle } from 'lucide-react'
import { Dialog } from '../ds/Dialog'
import { Button } from '../ds/Button'

interface ConfirmDialogProps {
  isOpen: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export default function ConfirmDialog({
  isOpen, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onConfirm, onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog open={isOpen} onClose={onCancel} size="sm" title={title} description={message}
      initialFocus={danger ? '[data-cancel]' : '[data-confirm]'}
      icon={
        <div className={`w-10 h-10 rounded-full flex items-center justify-center ${danger ? 'bg-hub-danger/15 text-hub-danger' : 'bg-hub-warn/15 text-hub-warn'}`}>
          <AlertTriangle size={20} />
        </div>
      }
      footer={
        <>
          <Button data-cancel onClick={onCancel}>{cancelLabel}</Button>
          <Button data-confirm variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    />
  )
}
