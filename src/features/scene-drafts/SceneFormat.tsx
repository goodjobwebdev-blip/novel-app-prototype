import { useId, useState } from 'react'
import { Plus } from 'lucide-react'
import Button from '../../shared/ui/Button'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import DraftDialog from './DraftDialog'
import type { DraftFormat } from './drafts'

export function SceneFormat({ value, onChange, warningId, disabled }: {
  value: DraftFormat
  onChange: (format: DraftFormat) => void
  warningId: string
  disabled?: boolean
}) {
  return <>
    <SegmentedControl<DraftFormat> label="Draft format" fullWidth disabled={disabled}
      value={value} onChange={onChange} options={[
        { value: 'manuscript', label: 'Manuscript' },
        { value: 'visualNovel', label: 'Visual Novel' },
      ]} />
    {value === 'visualNovel' && <p id={warningId} role="status">
      <strong>Scripted demo or live AI.</strong> Choose a character before the first turn.
      {' '}Book backup and sync are unavailable until you remove all Visual Novel drafts.
    </p>}
  </>
}

export function NewSceneButton({ onCreate }: { onCreate: (format: DraftFormat) => void }) {
  const [format, setFormat] = useState<DraftFormat>()
  const warningId = useId()
  const close = () => setFormat(undefined)
  return <>
    <Button size="small" variant="secondary" leadingIcon={<Plus />} aria-haspopup="dialog"
      onClick={() => setFormat('manuscript')}>Add scene</Button>
    {format && <DraftDialog page="scene" title="New scene" onClose={close}>
      <SceneFormat value={format} onChange={setFormat} warningId={warningId} />
      <footer>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" aria-label="Create scene"
          aria-describedby={format === 'visualNovel' ? warningId : undefined}
          onClick={() => { close(); onCreate(format) }}>Create scene</Button>
      </footer>
    </DraftDialog>}
  </>
}
