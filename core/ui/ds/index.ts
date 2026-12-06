// The shared components (the API is written down in docs/UX_NOTES.txt, "Component API").
// Games import from here: `import { Button, EmptyState } from '../../../core/ui/ds'`.

export { Button, IconButton, buttonClass, type ButtonProps, type ButtonVariant, type ButtonSize } from './Button'
export { Card, CardHeader, type CardProps } from './Card'
export { Badge, type BadgeProps } from './Badge'
export { EmptyState, type EmptyStateProps, type ActionSpec } from './EmptyState'
export { Dialog, useFocusTrap, type DialogProps } from './Dialog'
export { Toaster, toast, dismissToast } from './Toast'
export { Stepper, type StepperProps } from './Stepper'
export { ProgressRow, type ProgressRowProps } from './ProgressRow'
export { ErrorPanel, type ErrorPanelProps } from './ErrorPanel'
export { Details } from './Details'
export { LogBox } from './LogBox'
export { progressText, humanBytes, humanDuration, problemsTone, type ProgressInfo, type ProgressState, type ToastInput } from './logic'
export { TONE_HEX, ACCENT_HEX, MOCHA, type Tone } from '../design/tokens'
export { Field, Switch, Segmented, inputClass, INPUT, type FieldProps, type SwitchProps, type SegmentedOption } from './Form'
export { Tabs, type TabItem } from './Tabs'
export { PageHeader } from './PageHeader'
