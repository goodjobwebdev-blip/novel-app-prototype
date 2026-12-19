import { useLayoutEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import type { ReplyPart } from '../../interactive-story/types'

type Props = {
  request: (signal: AbortSignal) => Promise<ReplyPart[]>
  choose: (part: ReplyPart) => void
}

export function ReplySuggestions({ request, choose }: Props) {
  const active = useRef<AbortController | null>(null)
  const [rows, setRows] = useState<ReplyPart[]>()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  // A change of profile, model or saved position invalidates a request even
  // if the provider ignores abort. Suggestions never own the turn lock.
  useLayoutEffect(() => {
    setPending(false)
    setRows(undefined)
    setFailed(false)
    return () => { active.current?.abort(); active.current = null }
  }, [request])

  function dismiss() {
    active.current?.abort()
    active.current = null
    setPending(false)
    setRows(undefined)
    setFailed(false)
  }

  async function load() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setFailed(false)
    setPending(true)
    try {
      const options = await request(controller.signal)
      if (!controller.signal.aborted) setRows(options)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (active.current === controller) {
        active.current = null
        setPending(false)
      }
    }
  }

  return <div className="vn-suggestions" aria-live="polite">
    {rows?.map((row, i) => <Button variant="ghost" key={i} onClick={() => { dismiss(); choose(row) }}>
      <strong>{row.kind === 'say' ? 'Say' : 'Do'}</strong> · {row.text}
    </Button>)}
    {pending || rows ? <Button variant="ghost" onClick={dismiss}>{pending ? 'Cancel suggestions' : 'Dismiss suggestions'}</Button>
      : <div><Button variant="ghost" leadingIcon={<Sparkles />} onClick={load}>Suggest replies</Button>
        <small>{failed ? 'Unavailable. Type your own reply or try again.' : 'Uses the turn model. May cost credits.'}</small></div>}
  </div>
}
