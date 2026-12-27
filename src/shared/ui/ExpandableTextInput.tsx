import Button, { IconButton } from './Button'
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ForwardedRef,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react'
import { Expand, Mic, Square, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { SttStatus } from '../../features/speech/stt-service'

export type ExpandableTextInputDictationTarget = {
  element: HTMLTextAreaElement
  value: string
  selectionStart: number
  selectionEnd: number
  isValid: () => boolean
  setValue: (value: string) => boolean
  reportError: (message: string) => void
  focus: (cursor: number) => void
}

type ExpandableTextInputProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  value: string
  onChange: (value: string) => void
  dialogTitle?: string
  /** Opt in to restoring in-progress edits after a reload. Cancel restores the opening value. */
  liveDraft?: boolean
  expandedNotice?: ReactNode
  confirmDiscard?: boolean
  /** Distinguish typing in the expanded field from rolling back on Cancel. Dictation has no input caret. */
  onLiveDraftInput?: (value: string, field: HTMLTextAreaElement | null) => void
  onOpenChange?: (open: boolean) => void
  onDictate?: (target: ExpandableTextInputDictationTarget) => Promise<boolean>
  dictationError?: string
  dictationStatus?: SttStatus
  dictationDisabled?: boolean
  onStopDictation?: () => void
  onCancelDictation?: () => void
}

function assignRef(ref: ForwardedRef<HTMLTextAreaElement>, value: HTMLTextAreaElement | null) {
  if (typeof ref === 'function') ref(value)
  else if (ref) ref.current = value
}

const ExpandableTextInput = forwardRef<HTMLTextAreaElement, ExpandableTextInputProps>(function ExpandableTextInput({
  value,
  onChange,
  dialogTitle = 'Edit prompt',
  onOpenChange,
  liveDraft = false,
  expandedNotice,
  confirmDiscard = false,
  onLiveDraftInput,
  onDictate,
  dictationStatus = 'idle',
  dictationError,
  dictationDisabled = false,
  onStopDictation,
  onCancelDictation,
  'aria-label': ariaLabel = 'Generation prompt',
  ...textareaProps
}, forwardedRef) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const openingValue = useRef(value)
  const edited = useRef(false)
  function editDraft(text: string, field: HTMLTextAreaElement | null = null) {
    setDraft(text)
    edited.current = true
    if (!liveDraft) return
    if (onLiveDraftInput) onLiveDraftInput(text, field)
    else onChange(text)
  }
  // A rewrite preview can keep streaming behind the expanded editor.
  // Follow it until the writer starts a local edit. Never apply an older
  // snapshot over a newer value supplied by the owner.
  const changedBehindDraft = !liveDraft && edited.current && value !== openingValue.current && value !== draft
  const blocked = changedBehindDraft || textareaProps.disabled || textareaProps.readOnly
  useEffect(() => {
    if (!open || liveDraft || edited.current) return
    openingValue.current = value
    setDraft(value)
  }, [open, liveDraft, value])
  useEffect(() => {
    // A pending send may commit while the expanded editor is already open.
    if (!liveDraft || !open || value === draft) return
    edited.current = false
    openingValue.current = value
    setDraft(value)
  }, [liveDraft, open, value, draft])
  const [expandedDictation, setExpandedDictation] = useState(false)
  const [error, setError] = useState('')
  const attemptedDictationRef = useRef(false)
  const compactRef = useRef<HTMLTextAreaElement | null>(null)
  const expandedRef = useRef<HTMLTextAreaElement | null>(null)
  const dialogRef = useRef<HTMLElement | null>(null)
  const backdropRef = useRef<HTMLDialogElement | null>(null)
  const cancelDictationRef = useRef<HTMLButtonElement | null>(null)
  const openRef = useRef(false)
  const expandedDictationRef = useRef(false)
  const onCancelDictationRef = useRef(onCancelDictation)
  onCancelDictationRef.current = onCancelDictation
  const titleId = useId()
  const dictationActive = expandedDictation && ['requesting-permission', 'recording', 'recording-live', 'stopping', 'transcribing', 'finalizing'].includes(dictationStatus)
  const recording = dictationStatus === 'recording' || dictationStatus === 'recording-live'

  useEffect(() => {
    if (!open) return
    // The native top layer sits above both custom popups and other modal
    // dialogs. A body portal with a z-index can remain hidden or inert there.
    const modal = backdropRef.current!
    modal.showModal()
    return () => modal.close()
  }, [open])

  useEffect(() => {
    if (!open) return
    const viewport = window.visualViewport
    const resize = () => {
      backdropRef.current?.style.setProperty('--expanded-viewport-height', `${viewport?.height ?? window.innerHeight}px`)
      backdropRef.current?.style.setProperty('--expanded-viewport-top', `${viewport?.offsetTop ?? 0}px`)
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      expandedRef.current?.focus()
      expandedRef.current?.setSelectionRange(draft.length, draft.length)
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    // React events still bubble to the input's parent through a portal.
    // Keep the parent popup's Escape handler and focus trap out of this one.
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      closeDialog()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), textarea:not([disabled])') ?? [])]
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  useEffect(() => {
    // Only a service status change can end an attempt. A restart may still see
    // the previous terminal status while its caller loads speech settings.
    if (expandedDictationRef.current && ['cancelled', 'failed', 'completed'].includes(dictationStatus)) setExpandedDictationOwned(false)
    if (openRef.current && attemptedDictationRef.current && dictationStatus === 'failed' && dictationError) setError(dictationError)
  }, [dictationStatus, dictationError])

  useEffect(() => () => {
    if (expandedDictationRef.current) onCancelDictationRef.current?.()
  }, [])

  function setExpandedDictationOwned(active: boolean) {
    expandedDictationRef.current = active
    setExpandedDictation(active)
  }

  function returnFocus() {
    requestAnimationFrame(() => compactRef.current?.focus())
  }

  function openDialog() {
    edited.current = false
    openingValue.current = value
    setDraft(value)
    setError('')
    attemptedDictationRef.current = false
    openRef.current = true
    onOpenChange?.(true)
    setOpen(true)
  }

  function closeDialog() {
    if (confirmDiscard && edited.current && draft !== openingValue.current &&
      !window.confirm('Discard your changes to this field? Choose Cancel to keep editing.')) return
    // Retyping an identical label can still have detached its reference.
    if (liveDraft && value === draft && (value !== openingValue.current || (onLiveDraftInput && edited.current))) onChange(openingValue.current)
    openRef.current = false
    onOpenChange?.(false)
    if (expandedDictationRef.current) onCancelDictation?.()
    setExpandedDictationOwned(false)
    setOpen(false)
    returnFocus()
  }

  function applyDraft() {
    if (expandedDictationRef.current || blocked) return
    if (!liveDraft && edited.current && value !== draft) onChange(draft)
    openRef.current = false
    onOpenChange?.(false)
    setOpen(false)
    returnFocus()
  }

  async function startExpandedDictation() {
    const element = expandedRef.current
    if (!element || !onDictate || dictationDisabled) return
    setError('')
    attemptedDictationRef.current = true
    const target: ExpandableTextInputDictationTarget = {
      element,
      value: draft,
      selectionStart: element.selectionStart,
      selectionEnd: element.selectionEnd,
      isValid: () => openRef.current && expandedRef.current === element,
      setValue: (nextValue) => {
        if (!openRef.current || expandedRef.current !== element) return false
        editDraft(nextValue)
        return true
      },
      reportError: (message) => { if (openRef.current) setError(message) },
      focus: (cursor) => {
        requestAnimationFrame(() => {
          if (!openRef.current || expandedRef.current !== element) return
          element.focus()
          element.setSelectionRange(cursor, cursor)
        })
      },
    }
    setExpandedDictationOwned(true)
    try {
      if (!await onDictate(target)) setExpandedDictationOwned(false)
    } catch (cause) {
      target.reportError(cause instanceof Error ? cause.message : 'Could not start dictation.')
      setExpandedDictationOwned(false)
    }
  }

  function stopExpandedDictation() {
    onStopDictation?.()
    requestAnimationFrame(() => cancelDictationRef.current?.focus())
  }

  function cancelExpandedDictation() {
    onCancelDictation?.()
    requestAnimationFrame(() => expandedRef.current?.focus())
  }

  function dictationLabel() {
    if (dictationStatus === 'recording' || dictationStatus === 'recording-live') return 'Listening…'
    if (dictationStatus === 'transcribing') return 'Transcribing…'
    if (dictationStatus === 'finalizing') return 'Finalizing…'
    if (dictationStatus === 'stopping') return 'Stopping…'
    return 'Connecting…'
  }

  return <>
    <div className="expandable-text-input">
      <textarea
        {...textareaProps}
        ref={(element) => {
          compactRef.current = element
          assignRef(forwardedRef, element)
        }}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
      />
      <IconButton className="expandable-text-trigger" type="button" disabled={textareaProps.disabled} onClick={openDialog} aria-label={`Expand ${ariaLabel}`} title={`Expand ${ariaLabel}`}>
        <Expand aria-hidden="true" />
      </IconButton>
    </div>
    {open && createPortal(
      <dialog
        ref={backdropRef}
        className="expandable-text-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleDialogKeyDown}
        onCancel={(event) => { event.preventDefault(); event.stopPropagation(); closeDialog() }}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => {
          event.stopPropagation()
          if (event.target === event.currentTarget) closeDialog()
        }}
      >
        <section ref={dialogRef} className="expandable-text-dialog">
          <header>
            <h2 id={titleId}>{dialogTitle}</h2>
            <IconButton type="button" onClick={closeDialog} aria-label="Close expanded editor" title="Close expanded editor">
              <X aria-hidden="true" />
            </IconButton>
          </header>
          {expandedNotice}
          <textarea ref={expandedRef} value={draft} onChange={(event) => editDraft(event.currentTarget.value, event.currentTarget)} aria-label={`Expanded ${ariaLabel}`} placeholder={textareaProps.placeholder} maxLength={textareaProps.maxLength} readOnly={textareaProps.readOnly || expandedDictation} disabled={textareaProps.disabled} spellCheck={textareaProps.spellCheck} />
          {changedBehindDraft && <p className="expandable-dictation-error" role="alert">This field changed while you were editing. Copy your draft before closing to review the latest text.</p>}
          {error && <p className="expandable-dictation-error" role="alert">{error}</p>}
          <footer>
            {onDictate && (expandedDictation ? <div className="expandable-dictation-status" role="status" aria-live="polite">
              <span><Mic aria-hidden="true" />{dictationLabel()}</span>
              {recording && <IconButton className="expandable-dictation-stop" type="button" onClick={stopExpandedDictation} aria-label="Stop dictation"><Square aria-hidden="true" fill="currentColor" /></IconButton>}
              {dictationActive && <IconButton ref={cancelDictationRef} className="expandable-dictation-cancel" type="button" onClick={cancelExpandedDictation} aria-label="Cancel dictation"><X aria-hidden="true" /></IconButton>}
            </div> : <Button leadingIcon={<Mic />} onClick={() => { void startExpandedDictation() }} disabled={dictationDisabled || textareaProps.disabled || textareaProps.readOnly}>Dictation</Button>)}
            <Button variant="primary" onClick={applyDraft} disabled={expandedDictation || blocked}>Apply</Button>
          </footer>
        </section>
      </dialog>,
      document.body,
    )}
  </>
})

export default ExpandableTextInput
