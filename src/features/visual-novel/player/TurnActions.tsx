import { useState } from 'react'
import { CornerDownLeft, RotateCcw } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import type { VisualNovelPlayerProps } from './VisualNovelPlayer'

type Props = Pick<VisualNovelPlayerProps, 'onRespond' | 'onContinue' | 'onRegenerate' | 'onFinish' | 'finishPrompt' | 'canExtend'> & {
  busy: boolean
  submit: (action: () => void) => void
}

export function TurnActions({ busy, submit, canExtend = true, onRespond, onContinue, onRegenerate, onFinish, finishPrompt }: Props) {
  const [mode, setMode] = useState<'respond' | 'regenerate' | 'finish' | null>(null)
  const [text, setText] = useState('')

  function cancel() {
    setText('')
    setMode(null)
  }

  if (!mode) return <div className="vn-row vn-choices">
    {canExtend && <>
      <Button disabled={busy} variant="primary" onClick={() => setMode('respond')}>Respond</Button>
      <Button disabled={busy} onClick={() => submit(onContinue)}>Continue</Button>
    </>}
    <Button disabled={busy} variant="ghost" leadingIcon={<RotateCcw />} onClick={() => setMode('regenerate')}>Regenerate</Button>
    {onFinish && <Button disabled={busy} variant="ghost" onClick={() => finishPrompt ? setMode('finish') : submit(onFinish)}>Finish scene</Button>}
  </div>

  if (mode === 'finish' && onFinish) return <div className="vn-composer">
    <span>{finishPrompt}</span>
    <div className="vn-row">
      <Button variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
      <Button variant="primary" disabled={busy} onClick={() => { cancel(); submit(onFinish) }}>Summarize and finish</Button>
    </div>
  </div>

  const reply = mode === 'respond'
  const value = text.trim()
  return <form className="vn-composer" onSubmit={event => {
    event.preventDefault()
    if (reply && !value) return
    submit(() => reply ? onRespond(value) : onRegenerate(value || undefined))
  }}>
    <label>
      {reply ? 'Your words or action' : 'One-time direction for the whole turn (optional)'}
      <textarea rows={2} autoFocus required={reply} disabled={busy} value={text} onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            cancel()
          }
        }} />
    </label>
    <div className="vn-row">
      <Button variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
      <Button type="submit" variant="primary" disabled={busy || (reply && !value)}
        leadingIcon={reply ? <CornerDownLeft /> : <RotateCcw />}>
        {reply ? 'Send reply' : 'Regenerate turn'}
      </Button>
    </div>
  </form>
}
