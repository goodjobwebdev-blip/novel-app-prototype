import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Palette, RotateCcw } from 'lucide-react'
import { createCodexDependency, updateCodexDependency, type CodexDependencyEdge, type CodexEntryEntity } from '../../data/persistence'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import IllustrationModal from '../images/IllustrationModal'
import '../images/illustrations.css'
import './relationship-editor.css'

type Props = {
  bookId: string
  entries: CodexEntryEntity[]
  dependencies: CodexDependencyEdge[]
  sourceId: string
  edge?: CodexDependencyEdge
  onClose: () => void
  onBeforeChange: () => Promise<void>
  onSaved: (edge: CodexDependencyEdge) => Promise<void>
}

const swatches = { Lake: '#6287ab', Sage: '#659585', Amber: '#b28950', Rose: '#b26b7a' }

function entryLabel(entry: CodexEntryEntity) {
  return `${entry.title} · ${entry.category}${entry.worldId ? ' · World' : ''}`
}

export default function RelationshipEditor({ bookId, entries, dependencies, sourceId, edge, onClose, onBeforeChange, onSaved }: Props) {
  const formId = useId()
  // Keep the draft's identity even if a refresh removes the original edge.
  const [original] = useState(edge)
  const [from, setFrom] = useState(original?.sourceId ?? sourceId)
  const [expectedSourceOwnerId, setSourceOwner] = useState(() => original?.bookId ?? entries.find(entry => entry.id === from)?.bookId)
  const [to, setTo] = useState(original?.targetId ?? '')
  const [label, setLabel] = useState(original?.relationLabel ?? '')
  const [color, setColor] = useState(original?.color && /^#[0-9a-f]{6}$/i.test(original.color) ? original.color : undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<CodexDependencyEdge>()
  const pending = useRef(false)
  const mounted = useRef(false)
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  // Keep large native option lists stable while typing a label or adjusting the color.
  const { source, targets, linked, sourceOptions, targetOptions } = useMemo(() => {
    const source = entries.find(entry => entry.id === from)
    const linked = new Set(dependencies.filter(item => item.sourceId === from && item.id !== original?.id).map(item => item.targetId))
    const sources = original ? [] : [...entries].sort((a, b) => a.title.localeCompare(b.title))
    const targets = (original ? entries : sources).filter(entry => entry.id !== from &&
      (!source?.worldId || (entry.worldId === source.worldId && entry.bookId === source.bookId)))
    const sourceOptions = sources.map(entry => <option key={entry.id} value={entry.id}>{entryLabel(entry)}</option>)
    const targetOptions = !original && targets.map(entry => <option key={entry.id} value={entry.id} disabled={linked.has(entry.id)}>
      {entryLabel(entry)}{linked.has(entry.id) && ' · Already connected'}
    </option>)
    return { source, targets, linked, sourceOptions, targetOptions }
  }, [entries, dependencies, from, original])
  const target = targets.find(entry => entry.id === to)
  const removed = original && !dependencies.some(item => item.id === original.id && item.sourceId === from && item.targetId === to)
  const blocked = removed || !source || (to && !target) ? 'This relationship or one of its entries is no longer available.'
    : source.bookId !== expectedSourceOwnerId ? 'The relationship source changed owner. Reopen it before sharing changes.'
    : linked.has(to) ? 'This relationship already exists. Tap its line on the map to edit it.'
    : !targets.some(entry => !linked.has(entry.id)) ? 'No more entries can be connected from this source. Choose another source or add a Codex entry.'
    : ''
  const disabled = busy || Boolean(saved)

  async function save() {
    if (pending.current || (!saved && (blocked || !target))) return
    pending.current = true
    setBusy(true)
    setError('')
    let result = saved
    try {
      if (!result) {
        await onBeforeChange()
        if (!mounted.current) return
        result = original
          ? await updateCodexDependency(original.id, {
            ...(label !== original.relationLabel && { relationLabel: label }),
            ...(color !== original.color && { color: color ?? null }),
          }, { workspaceId: bookId, expected: original, from: 'map' })
          : await createCodexDependency(bookId, from, to, label, { includeWithSource: false, color, expectedSourceOwnerId })
        if (!mounted.current) return
        setSaved(result)
      }
      await onSaved(result)
    } catch (reason) {
      // A failed refresh must never resubmit a committed create.
      setError(result ? 'Relationship saved. Refresh the map to see your changes.'
        : reason instanceof Error ? reason.message : 'Could not save this relationship. Try again.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const dismiss = () => { if (!pending.current) onClose() }
  const action = saved ? 'Refresh map' : original ? 'Save changes' : 'Create relationship'
  return <IllustrationModal title={original ? 'Edit relationship' : 'New relationship'} onClose={dismiss} footer={<>
    <Button variant="ghost" onClick={dismiss} disabled={busy}>{saved ? 'Close' : 'Cancel'}</Button>
    <Button type="submit" form={formId} variant="primary" loading={busy} disabled={!saved && (Boolean(blocked) || !target)}>{action}</Button>
  </>}>
    <form className="relationship-editor" id={formId} onSubmit={event => { event.preventDefault(); void save() }}>
      {original ? <div className="relationship-editor-direction">
        <span><small>From</small><strong>{source?.title ?? 'Unavailable'}</strong></span>
        <ArrowRight aria-hidden="true" />
        <span><small>To</small><strong>{target?.title ?? 'Unavailable'}</strong></span>
      </div> : <>
        <Select label="From" aria-label="Relationship source" disabled={disabled} value={source ? from : ''}
          onChange={event => {
            setFrom(event.target.value)
            setSourceOwner(entries.find(entry => entry.id === event.target.value)?.bookId)
            setTo(''); setError('')
          }}>
          {!source && <option value="" disabled>Choose a source</option>}
          {sourceOptions}
        </Select>
        <Select label="To" aria-label="Relationship target" disabled={disabled || !source} value={target ? to : ''}
          onChange={event => { setTo(event.target.value); setError('') }}>
          <option value="" disabled>Choose an entry</option>
          {targetOptions}
        </Select>
      </>}
      {source?.worldId && <p>World entries can only link to entries in the same World. Changes apply to every linked Book.</p>}
      <Input label="Relationship label" aria-label="Relationship label" placeholder="Optional, e.g. works for" value={label}
        onChange={event => setLabel(event.target.value)} disabled={disabled} />
      <fieldset disabled={disabled}>
        <legend className="arc-field__label">Line color</legend>
        <div className="relationship-editor-colors">
          <IconButton aria-label="Use default color" aria-pressed={!color} onClick={() => setColor(undefined)}><RotateCcw /></IconButton>
          {Object.entries(swatches).map(([name, value]) => <IconButton key={name} aria-label={name}
            aria-pressed={color?.toLowerCase() === value} onClick={() => setColor(value)}>
            <i style={{ backgroundColor: value }} />
          </IconButton>)}
          <label title="Custom color" className="relationship-editor-picker">
            {color ? <i style={{ backgroundColor: color }} /> : <Palette aria-hidden="true" />}
            <input type="color" aria-label="Relationship color" value={color ?? '#73819e'} onChange={event => setColor(event.target.value)} />
          </label>
        </div>
      </fieldset>
      <p>{original ? 'Editing the label or color keeps the current AI context setting.' : 'New relationships leave automatic AI inclusion off.'} Manage it in the source article under Dependencies.</p>
      {(error || (!saved && blocked)) && <p role="alert">{error || blocked}</p>}
    </form>
  </IllustrationModal>
}
