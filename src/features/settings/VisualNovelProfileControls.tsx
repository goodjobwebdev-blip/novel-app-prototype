import { useEffect, useState } from 'react'
import { saveBookProfileSelections, type NovelProfileLinks } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import { SETTINGS_PROFILES_EVENT, SETTINGS_PROFILES_STORAGE_KEY, BOOK_PROFILE_SELECTIONS_STORAGE_KEY, type SettingsProfile } from './settings-profiles'
import { readNovelProfiles, saveNovelPrompt } from './visual-novel-profiles'
import { templateError, visualNovelKinds, type VisualNovelKind, type VisualNovelPromptKind } from './visual-novel-profile-schema'
import { NovelPromptFields } from './VisualNovelProfileFields'
import { NovelProfileScope } from './NovelProfileScope'

type Props = { bookId: string; onChange: () => void; disabled?: boolean }
type Edit = { baseline: SettingsProfile; kind: VisualNovelPromptKind; template: string; shared?: NovelProfileLinks }
const labels = { visualNovel: 'Visual Novel profile', vnPrompt: 'Turn prompt', vnImagePrompt: 'Image prompt' }

export function VisualNovelProfileControls(props: Props) {
  return <details className="vn-quick-profiles">
    <summary>Profiles &amp; prompts</summary>
    <QuickSelectors key={props.bookId} {...props} />
  </details>
}

function QuickSelectors({ bookId, onChange, disabled }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof readNovelProfiles>>>()
  const [edit, setEdit] = useState<Edit>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let version = 0
    function reload() {
      const current = ++version
      readNovelProfiles(bookId).then(value => {
        if (version === current) setData(value)
      }).catch(failure => {
        if (version === current) setError(failure instanceof Error ? failure.message : 'Could not load profiles.')
      })
    }
    function storage(event: StorageEvent) {
      if (event.key === SETTINGS_PROFILES_STORAGE_KEY || event.key === BOOK_PROFILE_SELECTIONS_STORAGE_KEY) reload()
    }
    reload()
    window.addEventListener(SETTINGS_PROFILES_EVENT, reload)
    window.addEventListener('storage', storage)
    return () => {
      version++
      window.removeEventListener(SETTINGS_PROFILES_EVENT, reload)
      window.removeEventListener('storage', storage)
    }
  }, [bookId])

  async function save(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      setEdit(undefined)
      onChange()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save your changes.')
    } finally { setBusy(false) }
  }
  function choose(kind: VisualNovelKind, id: string) {
    if (!data) return
    const { selections } = data
    void save(() => saveBookProfileSelections(bookId, { ...selections, [kind]: id }, { kind, previous: selections[kind] }))
  }
  return <fieldset className="vn-profile-fields" disabled={busy || disabled}
    data-unsaved={edit && edit.template !== edit.baseline.template || undefined}>
    {!data && !error && <span role="status">Loading profiles…</span>}
    {data && !edit && <>
      {visualNovelKinds.map(kind => <div className="vn-profile-row" key={kind}>
        <Select label={labels[kind]} value={data.selections[kind]} onChange={event => choose(kind, event.target.value)}>
          {data.profiles.filter(item => item.kind === kind).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
        {kind !== 'visualNovel' && <Button size="small" aria-label={`Edit ${labels[kind].toLowerCase()}`} onClick={() => {
          const baseline = data.selected(kind)
          setEdit({ baseline, kind, template: baseline.template! })
          setError('')
        }}>Edit</Button>}
      </div>)}
      <small>Selections apply to this Book from the next generation. Manage shared profiles in Settings.</small>
    </>}
    {edit && <>
      <NovelProfileScope profile={edit.baseline} shared={edit.shared} onChange={shared => setEdit({ ...edit, shared })} />
      <NovelPromptFields kind={edit.kind} value={edit.template} onChange={template => setEdit({ ...edit, template })} />
      <div className="vn-template-tokens">
        <Button size="small" variant="primary" disabled={edit.template === edit.baseline.template || Boolean(templateError(edit.kind, edit.template))}
          onClick={() => void save(() => saveNovelPrompt(bookId, edit.baseline, edit.template, edit.shared))}>
          {edit.shared ? 'Save shared prompt' : 'Save Book prompt'}
        </Button>
        <Button size="small" onClick={() => { setEdit(undefined); setError('') }}>Cancel</Button>
      </div>
    </>}
    {error && <span role="alert">{error}</span>}
  </fieldset>
}
