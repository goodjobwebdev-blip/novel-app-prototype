import { useMemo, useState, type ReactNode } from 'react'
import Checkbox from '../../shared/ui/Checkbox'
import { replay, type LoreRef, type Story } from '../interactive-story/index'
import { lastShotIndex, shotFocus } from '../interactive-story/illustrations'
import { channelLabels } from '../interactive-story/participants'
import type { TurnAction } from './session'
import type { TurnDetails } from './live/provider'
import type { ImageRequest } from './media/queue'

export type TurnAttempt = {
  head: string | null
  approval: string
  action: TurnAction['kind']
  status: 'Sending' | 'Saved' | 'Failed' | 'Cancelled'
  cachedTokens?: number
  details?: TurnDetails
}

const actions = { start: 'Opening', respond: 'Reply', continue: 'Continue', guide: 'Guide', edit: 'Edit reply', regenerate: 'Regenerate' }
const modes = { cinematic: 'Cinematic', speaker: 'Speaker focused', turn: 'Every turn', line: 'Every line' }

// Read the saved decisions, never today's profile or a regenerated prompt.
// Only inspect the selected path up to the reader's cursor.
function describeTurn(story: Story) {
  const { history, discoveries, currentElement: line, situation, canReveal, elementCount } = replay(story)
  const current = history.at(-1)
  if (!current || !line) return
  const record = story.turns.find(turn => turn.id === current.id)!
  const index = current.elements.length - 1
  const name = (ref: LoreRef) => (ref.kind === 'codex'
    ? story.entries.find(entry => entry.entryId === ref.entryId)?.title
    : discoveries.find(item => item.localId === ref.localId)?.title) || 'Unknown'
  const changes = []
  for (const { atElement, value } of record.changes) {
    if (atElement > index) break
    let text: string
    if (value.kind === 'introduce') text = 'Introduced ' + name({ kind: 'local', localId: value.localId })
    else if (value.kind === 'progress') text = name(value.target) + ' · ' + value.change
    else {
      const { location, time, present, remote } = value.value
      text = [location && name(location), time, present.length ? 'Present · ' + present.map(name).join(', ') : 'No one present',
        ...(remote ?? []).map(item => channelLabels[item.channel] + ' · ' + name(item.character))].filter(Boolean).join(' · ')
    }
    changes.push({ line: atElement + 1, text })
  }
  const reply = current.action.kind === 'respond' && 'parts' in current.action && index < current.action.parts.length
  const focus = shotFocus(line, situation.location)
  const mode = record.illustrationMode
  const limit = lastShotIndex(current)
  let shots = 0, reused = 0
  for (const [i, element] of current.elements.entries()) {
    if (!element.shot || i > limit) continue
    if (element.shot.reuse !== undefined) reused++
    else shots++
  }
  const decision = reply ? 'Player replies are text-only.'
    : line.shot && index > limit ? 'Skipped by the first shot per turn limit.'
    : line.shot?.reuse !== undefined ? 'Reusing the portrait from line ' + (line.shot.reuse + 1) + '.'
    : !mode ? 'No automatic illustration mode was saved for this turn.'
    : line.channel && line.shot ? 'The caller stays off screen. Show the local scene.'
    : line.shot ? (focus ? 'Focus on ' + name(focus) + '.' : 'Wide view of the scene.')
    : mode === 'speaker' ? 'No new local speaker. Keep the previous image.'
    : 'No new shot requested. Keep the previous image.'
  return {
    number: history.length, line: index + 1, elementCount, canReveal, speaker: line.speakerLabel,
    action: record.direction && current.action.kind === 'continue' ? 'Guide' : actions[current.action.kind],
    decision, mode: mode && modes[mode], changes, shots, reused,
  }
}

// Keep large prompt histories and spoiler text out of the DOM until opened.
function InspectText({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>
    {open && children}
  </details>
}

function RequestDetails({ attempt, unread }: { attempt: TurnAttempt; unread: boolean }) {
  const { details, status, action, cachedTokens } = attempt
  if (!details) return null
  return <section className="vn-request">
    <strong>{actions[action]} · {status}</strong>
    <div>{details.provider} · {details.model}
      {details.elapsedMs !== undefined && ` · ${(details.elapsedMs / 1000).toFixed(1)} s`}
      {details.finishReason && ' · Finish reason ' + details.finishReason}</div>
    <div>{[
      details.inputTokens !== undefined && details.inputTokens.toLocaleString() + ' input tokens',
      details.outputTokens !== undefined && details.outputTokens.toLocaleString() + ' output tokens',
      cachedTokens !== undefined && cachedTokens.toLocaleString() + ' cached tokens',
    ].filter(Boolean).join(' · ')}</div>
    <InspectText label="Prompt sent">
      <div className="vn-messages">{details.messages.map(({ role, content }, index) =>
        <div key={index}><strong>{index + 1} · {role}</strong><pre>{content}</pre></div>)}</div>
    </InspectText>
    {status === 'Sending' ? <p>{details.response ? 'Checking the response…' : 'Waiting for a complete response…'}</p>
    : unread ? <p>Finish reading this turn to see the full response and any provider reasoning.</p> : <>
      {details.response !== undefined
        ? <InspectText label="Model response"><pre>{details.response}</pre></InspectText>
        : <p>No complete response received.</p>}
      {details.reasoning ? <details>
        <summary>Provider reasoning · May contain spoilers</summary>
        <pre>{details.reasoning}</pre>
      </details> : details.response !== undefined && <p>The provider shared no reasoning for this turn.</p>}
    </>}
  </section>
}

type Props = {
  story: Story | null
  last?: TurnAttempt
  image?: ImageRequest
  imageStatus?: string
  imageError?: string
  enabled: boolean
  disabled: boolean
  onChange?: (enabled: boolean) => void
}

export function TurnInspector({ story, last, image, imageStatus, imageError, enabled, disabled, onChange }: Props) {
  const turn = useMemo(() => story && describeTurn(story), [story])
  return <section className="vn-inspector">
    {turn && <>
      <div className="vn-turn-position"><strong>Turn {turn.number} · Line {turn.line} of {turn.elementCount}</strong>
        <span>{turn.speaker}</span></div>
      <div role="status">{imageStatus && <strong>{imageStatus} · </strong>}{turn.mode && turn.mode + ' · '}{turn.decision}</div>
      {(imageError || image?.error) && <div role="alert">{imageError || image?.error}</div>}
    </>}
    <details className="vn-turn-details">
      <summary>Turn details</summary>
      {turn && <section>
        <strong>What happened</strong>
        <div>{last?.status === 'Saved' ? actions[last.action] : turn.action} saved · {turn.line} of {turn.elementCount} lines revealed</div>
        {turn.mode && <div>On revealed lines · {turn.shots} new shot{turn.shots === 1 ? '' : 's'} planned · {turn.reused} reused</div>}
        {turn.changes.length > 0 && <ul>{turn.changes.map((item, index) =>
          <li key={index}>Line {item.line} · {item.text}</li>)}</ul>}
      </section>}
      {enabled && last?.details && <RequestDetails key={last.head} attempt={last} unread={last.status === 'Saved' && !!turn?.canReveal} />}
      {enabled && turn && !last?.details && <p>No text request was captured for this turn in this session.</p>}
      {image && <section>
        <strong>{image.replacement ? 'Replacement image' : 'Image request'} · {image.status}</strong>
        <div>{image.provider} · {image.model} · {image.size} · {image.references} reference{image.references === 1 ? '' : 's'}</div>
        {enabled && image.prompt && <InspectText label="Image prompt"><pre>{image.prompt}</pre></InspectText>}
      </section>}
      {onChange && <Checkbox label="Show turn details" checked={enabled} disabled={disabled}
        description="Capture the next AI prompt and response for this Book. Only the latest request stays in memory. Details can contain spoilers."
        onChange={event => onChange(event.target.checked)} />}
    </details>
  </section>
}
