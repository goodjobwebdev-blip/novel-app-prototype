import { characterCount } from './novelai-composition'
import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Crosshair, Plus, UsersRound, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import CharacterStudio from '../studio/CharacterStudio'
import { castText, type Cast } from '../studio/studio-service'
import IllustrationModal from './IllustrationModal'
import type { StandaloneDraft } from './media-composer'
import { characterCards, gridValue, middle, onGrid, type CharacterCard } from './novelai-characters'
import { novelAiCapabilities } from './novelai-capabilities'
import './novelai-characters.css'

type Props = {
  bookId?: string; model: string; size: string; draft: StandaloneDraft; cast: Cast
  suggested: string[]; change: (draft: StandaloneDraft) => void
}

function Positions({ cards, names, size, grid, update, close }: {
  cards: CharacterCard[]; names: string[]; size: string; grid: boolean
  update: (cards: CharacterCard[]) => void; close: () => void
}) {
  const [active, select] = useState(0)
  const point = cards[active].center ?? middle
  const value = (n: number) => grid ? gridValue(n) : Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000
  function place(x: number, y: number) {
    update(cards.map((card, i) => i === active ? { ...card, center: { x: value(x), y: value(y) } } : card))
  }
  const offGrid = grid && cards.some(item => item.center && !onGrid(item.center))
  const step = grid ? 0.2 : 0.01
  const [width, height] = size.split('x').map(Number)
  const overlap = cards.some(({ center = middle }, i) => i !== active && center.x === point.x && center.y === point.y)
  return <IllustrationModal title="Character positions" onClose={close}
    footer={<><small>{grid ? 'V4.5 · 5 × 5 grid' : 'V5 · Free placement'}</small><Button variant="primary" onClick={close}>Done</Button></>}>
    <div className="media-sheet-body nai-positions">
      <Select label="Place character" value={active} onChange={event => select(Number(event.target.value))}>
        {names.map((name, i) => <option key={cards[i].id} value={i}>{i + 1} · {name}</option>)}
      </Select>
      <small>Tap {grid ? 'a cell in the 5 × 5 grid' : 'anywhere in the frame'} or use the arrow keys. Positions guide the model.</small>
      <button type="button" aria-label={'Position character ' + (active + 1)} className="arc-button nai-map" data-grid={grid}
        style={{ aspectRatio: width / height, maxWidth: 360 * width / height }}
        onClick={event => {
          if (!event.detail) return
          const bounds = event.currentTarget.getBoundingClientRect()
          place((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height)
        }}
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
          event.preventDefault()
          place(point.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
            point.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0))
        }}>
        {cards.map(({ center = middle, id }, i) =>
          <span key={id} aria-hidden="true" data-active={active === i}
            style={{ left: center.x * 100 + '%', top: center.y * 100 + '%' }}>{i + 1}</span>)}
      </button>
      <small aria-live="polite">Character {active + 1} · X {point.x} · Y {point.y}{overlap && ' · Shared position'}</small>
      {offGrid && <Button onClick={() => update(cards.map(({ center = middle, ...card }) =>
        ({ ...card, center: { x: gridValue(center.x), y: gridValue(center.y) } })))}>Snap all to V4.5 grid</Button>}
    </div>
  </IllustrationModal>
}

export default function NovelAiCharacters({ bookId, model, size, draft, change, cast, suggested }: Props) {
  const [open, show] = useState(false)
  const [expanded, expand] = useState<string>()
  const [studio, select] = useState<string>()
  const [replace, setReplace] = useState<string>()
  const [duplicate, setDuplicate] = useState(false)
  const [positions, place] = useState(false)
  const cards = characterCards(draft)
  const custom = draft.novelaiCharacters?.custom ?? false
  const capabilities = novelAiCapabilities(model)
  if (!capabilities) return null
  const limit = capabilities.characterLimit
  const grid = capabilities.positioning === 'grid-5x5'
  const rows = cards.map(card => {
    const member = cast.find(item => item.member.entryId === card.entryId)
    const source = member?.entry && !member.issue ? castText([member], [])[0] : undefined
    const stale = card.entryId && card.positive !== undefined && source !== card.sourceText
    const name = card.entryId ? member?.entry?.title ?? 'Studio character' : card.positive?.trim().slice(0, 48) || 'New character'
    return { name, member, source, stale }
  })
  function update(next: CharacterCard[], position = custom) {
    change({ ...draft, novelaiCharacters: next.length ? { cards: next, custom: position } : undefined })
  }
  function move(index: number, by: number) {
    const next = [...cards]
    next.splice(index + by, 0, ...next.splice(index, 1))
    update(next)
  }
  function remove(card: CharacterCard) {
    const next = cards.filter(item => item !== card)
    if (!card.entryId) return update(next)
    // Removing a text prompt never removes an already attached image.
    const rest = draft.cast?.filter(item => item.entryId !== card.entryId)
    const preset = draft.preset && draft.studioSubject === draft.preset.subject && card.entryId === draft.cast?.[0].entryId
      ? { ...draft.preset, subject: cast[1]?.entry?.title ?? '' } : draft.preset
    change({ ...draft, cast: rest, preset, studioSubject: preset !== draft.preset ? preset?.subject : draft.studioSubject,
      novelaiCharacters: next.length ? { cards: next, custom } : undefined })
  }
  return <>
    <Button className="media-context-row" leadingIcon={<UsersRound />} trailingIcon={<ChevronRight />} onClick={() => show(true)}>
      <strong>Character prompts{cards.length > 0 && ' · ' + cards.length}</strong>
      <small>{rows.length ? rows.map(row => row.name).join(', ') : bookId ? 'Add manually or from Character Studio' : 'Add a character to the scene'}</small>
    </Button>
    {open && <IllustrationModal title="Character prompts" onClose={() => show(false)}
      footer={<><small>{cards.length} / {limit}</small><Button variant="primary" onClick={() => show(false)}>Done</Button></>}>
      <div className="media-sheet-body nai-cast">
        <small>Put the scene, style and subject count in the main prompt. Order characters from top to bottom, left to right.</small>
        <div className="nai-actions">
          <Button disabled={cards.length >= limit} leadingIcon={<Plus />} onClick={() => {
            const id = crypto.randomUUID()
            update([...cards, { id, positive: '', negative: '' }])
            expand(id)
          }}>Add manually</Button>
          {bookId && <Button disabled={cards.length >= limit} leadingIcon={<UsersRound />} onClick={() => select('')}>From Studio</Button>}
        </div>
        {!!cards.length && <>
          <SegmentedControl label="Positioning" fullWidth value={custom ? 'custom' : 'auto'}
            options={[{ value: 'auto', label: 'Auto placement' }, { value: 'custom', label: 'Custom' }]}
            onChange={mode => {
              if (mode === 'auto') return update(cards, false)
              update(cards.map((card, i) => {
                const columns = cards.length > 5 ? Math.ceil(Math.sqrt(cards.length)) : cards.length
                const position = (n: number) => grid ? gridValue(n) : Math.round(1000 * n) / 1000
                const x = position((i % columns + 1) / (columns + 1))
                const y = position((Math.floor(i / columns) + 1) / (Math.ceil(cards.length / columns) + 1))
                return { ...card, center: card.center ?? { x, y } }
              }), true)
              place(true)
            }} />
          {custom && <Button leadingIcon={<Crosshair />} onClick={() => place(true)}>Edit positions · {grid ? '5 × 5 grid' : 'Free placement'}</Button>}
        </>}
        {cards.length > limit && <small role="alert">Remove extra characters or switch back to V5.</small>}
        {cards.map((card, i) => {
          const { source, stale, name, member } = rows[i]
          const editing = expanded === card.id
          const patch = (fields: Partial<CharacterCard>) => update(cards.map(row => row === card ? { ...row, ...fields } : row))
          const info = member?.issue || (stale ? 'Review Studio changes' : member ? member.look?.name ?? 'Base identity' : 'Manual')
          const center = card.center ?? middle
          return <section key={card.id} className="nai-card">
            <div className="nai-heading">
              <button type="button" className="arc-button" aria-expanded={editing} onClick={() => expand(editing ? undefined : card.id)}>
                <b>{i + 1}</b>
                <span><strong>{name}</strong><small>{info}{custom && ' · ' + center.x + ', ' + center.y}</small></span>
                {editing ? <ChevronDown /> : <ChevronRight />}
              </button>
              {cards.length > 1 && <>
                <IconButton disabled={!i} aria-label={'Move character ' + (i + 1) + ' up'} onClick={() => move(i, -1)}><ArrowUp /></IconButton>
                <IconButton disabled={i === cards.length - 1} aria-label={'Move character ' + (i + 1) + ' down'} onClick={() => move(i, 1)}><ArrowDown /></IconButton>
              </>}
            </div>
            {editing && <div className="nai-edit preset-fields" ref={element => { if (element && !card.positive && !card.entryId) element.scrollIntoView?.({ block: 'nearest' }) }}>
              {bookId && !card.entryId && <Button onClick={() => { setDuplicate(false); setReplace(card.id); select('') }}>Replace from Studio</Button>}
              {duplicate && !card.entryId && <small role="alert">That Studio character is already in this draft. Choose another.</small>}
              {card.entryId && <Button disabled={!member?.entry} onClick={() => select(card.entryId)}>Change Look or details</Button>}
              {member?.issue && <small role="alert">{member.issue}</small>}
              {source && card.positive !== undefined && <>
                {stale && <><small role="alert">The identity or Look changed. Review the current Studio text.</small>
                  <blockquote>{source}</blockquote>
                  <Button onClick={() => patch({ sourceText: source })}>Keep my edit</Button></>}
                <Button onClick={() => patch({ positive: undefined, sourceText: undefined })}>Use Studio text</Button>
              </>}
              {(!card.entryId || source) && <>
                <label>Positive prompt
                  <textarea rows={4} value={card.positive ?? source} placeholder="Short red hair, green scarf…"
                    onChange={event => patch({ positive: event.target.value, sourceText: source })} />
                </label>
                <small>{characterCount(card.positive ?? source)} positive · {characterCount(card.negative)} negative chars</small>
                <label>Negative prompt (optional)
                  <textarea rows={2} value={card.negative} placeholder="What to leave out for this character"
                    onChange={event => patch({ negative: event.target.value })} />
                </label>
              </>}
              <Button variant="ghost" leadingIcon={<X />} onClick={() => remove(card)}>Remove character</Button>
            </div>}
          </section>
        })}
        {positions && <Positions cards={cards} names={rows.map(row => row.name)} size={size} grid={grid} update={update} close={() => place(false)} />}
        {studio !== undefined && bookId && <CharacterStudio bookId={bookId} initial={studio || undefined} attach suggested={suggested} draft={draft}
          close={() => { select(undefined); setReplace(undefined) }} apply={next => {
            const added = next.cast?.find(row => !draft.cast?.some(old => old.entryId === row.entryId))
            if (added) expand('studio:' + added.entryId)
            if (replace && added) {
              const replacements = cards.map(card => card.id === replace
                ? { id: 'studio:' + added.entryId, entryId: added.entryId, negative: card.negative, center: card.center } : card)
              change({ ...next, novelaiCharacters: { custom, cards: replacements } })
            } else if (!replace) change(next)
            else setDuplicate(true)
            setReplace(undefined)
            select(undefined)
          }} />}
      </div>
    </IllustrationModal>}
  </>
}
