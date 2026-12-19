import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import IllustrationModal from '../images/IllustrationModal'
import type { ReferenceSlot } from './visual-references'
import './visual-references.css'

export default function ReferenceSlotsEditor({ title, initial, reserved, onSave, onClose }: {
  title: string
  initial: ReferenceSlot[]
  reserved: ReferenceSlot[]
  onSave: (slots: ReferenceSlot[]) => Promise<void>
  onClose: () => void
}) {
  const [slots, setSlots] = useState(initial)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function move(index: number, delta: number) {
    const next = [...slots]
    next.splice(index + delta, 0, ...next.splice(index, 1))
    setSlots(next)
  }
  const add = () => ({ slotId: `slot-${crypto.randomUUID()}`, name: name.trim() })
  async function save() {
    setError('')
    setBusy(true)
    try {
      const next = slots.map(slot => ({ ...slot, name: slot.name.trim() }))
      if (name.trim()) next.push(add())
      await onSave(next)
      onClose()
    } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }
  return <IllustrationModal title={title} onClose={() => { if (!busy) onClose() }} footer={<>
    <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
    <Button variant="primary" loading={busy} onClick={() => void save()}>Save slots</Button>
  </>}>
    {reserved.length > 0 && <p className="illustration-help">Available slots · {reserved.map(slot => slot.name).join(', ')}</p>}
    <p className="illustration-help">Removing a custom slot keeps its saved images on each entry until you move or remove them.</p>
    <fieldset className="reference-fields" disabled={busy}>
      {slots.map((slot, index) => <div className="reference-slot-field" key={slot.slotId}>
        <Input aria-label={`Slot ${index + 1} name`} value={slot.name} maxLength={80}
          onChange={event => setSlots(slots.map(item => item === slot ? { ...item, name: event.target.value } : item))} />
        <IconButton aria-label={`Move ${slot.name} up`} disabled={!index} onClick={() => move(index, -1)}><ArrowUp /></IconButton>
        <IconButton aria-label={`Move ${slot.name} down`} disabled={index === slots.length - 1} onClick={() => move(index, 1)}><ArrowDown /></IconButton>
        <IconButton aria-label={`Remove slot ${slot.name}`} onClick={() => setSlots(slots.filter(item => item !== slot))}><Trash2 /></IconButton>
      </div>)}
      <Input label="New slot name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <Button leadingIcon={<Plus />} disabled={!name.trim()} onClick={() => { setSlots([...slots, add()]); setName('') }}>Add slot</Button>
    </fieldset>
    {error && <p className="illustration-error" role="alert">{error}</p>}
  </IllustrationModal>
}
