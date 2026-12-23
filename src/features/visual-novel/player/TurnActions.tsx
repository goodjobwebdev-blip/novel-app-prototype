import { useId, useState } from 'react'
import { CornerDownLeft, RotateCcw } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import ExpandableTextInput from '../../../shared/ui/ExpandableTextInput'
import { LiveReplies } from './LiveReplies'
import type { ReplyPart } from '../../interactive-story/types'
import type { VisualNovelPlayerProps } from './VisualNovelPlayer'

type Props = Pick<VisualNovelPlayerProps, 'live' | 'onRespond' | 'onContinue' | 'onRegenerate' | 'onFinish' | 'finishPrompt' | 'canExtend' | 'onDismissRetry'> & {
  original?: ReplyPart[]
  busy: boolean
  submit: (action: () => void) => void
}

export function TurnActions({ live, original, busy, submit, canExtend = true, onRespond, onContinue, onRegenerate, onFinish, finishPrompt, onDismissRetry }: Props) {
  const [mode, setMode] = useState<'respond' | 'regenerate' | 'finish' | null>(null)
  const [text, setText] = useState('')
  const inputId = useId()

  function changeMode(next: typeof mode) {
    onDismissRetry?.()
    setText('')
    setMode(next)
  }

  if (!mode && live) return <LiveReplies live={live} busy={busy} submit={submit} original={original}
    onDismissRetry={onDismissRetry} onContinue={onContinue} regenerate={() => changeMode('regenerate')}
    finish={onFinish && (() => finishPrompt ? changeMode('finish') : submit(onFinish))} />

  if (!mode) return <div className="vn-row vn-choices">
    {canExtend && <>
      <Button disabled={busy} variant="primary" onClick={() => changeMode('respond')}>Respond</Button>
      <Button disabled={busy} onClick={() => submit(onContinue)}>Continue</Button>
    </>}
    <Button disabled={busy} variant="ghost" leadingIcon={<RotateCcw />} onClick={() => changeMode('regenerate')}>Regenerate</Button>
    {onFinish && <Button disabled={busy} variant="ghost" onClick={() => finishPrompt ? changeMode('finish') : submit(onFinish)}>Finish scene</Button>}
  </div>

  if (mode === 'finish' && onFinish) return <div className="vn-composer">
    <span>{finishPrompt}</span>
    <div className="vn-row">
      <Button variant="ghost" disabled={busy} onClick={() => changeMode(null)}>Cancel</Button>
      <Button variant="primary" disabled={busy} onClick={() => { changeMode(null); submit(onFinish) }}>Summarize and finish</Button>
    </div>
  </div>

  const reply = mode === 'respond'
  const label = reply ? 'Your words or action' : 'One-time direction for the whole turn (optional)'
  const value = text.trim()
  return <form className="vn-composer" onSubmit={event => {
    event.preventDefault()
    if (reply && !value) return
    submit(() => reply ? onRespond(value) : onRegenerate(value || undefined))
  }}>
    <label htmlFor={inputId}>{label}</label>
    <ExpandableTextInput className="arc-input" id={inputId} aria-label={label} dialogTitle={reply ? 'Respond' : 'Regeneration direction'}
      rows={2} autoFocus required={reply} disabled={busy} value={text}
      onChange={value => { onDismissRetry?.(); setText(value) }}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          changeMode(null)
        }
      }} />
    <div className="vn-row">
      <Button variant="ghost" disabled={busy} onClick={() => changeMode(null)}>Cancel</Button>
      <Button type="submit" variant="primary" disabled={busy || (reply && !value)}
        leadingIcon={reply ? <CornerDownLeft /> : <RotateCcw />}>
        {reply ? 'Send reply' : 'Regenerate turn'}
      </Button>
    </div>
  </form>
}
