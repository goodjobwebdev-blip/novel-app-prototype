import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sceneDisplayTitle } from '../../data/outline-order'
import type { BookEntity, CodexEntryEntity, StructuralEntity } from '../../data/persistence'
import { advancePlay, choosePlayer, finishPlay, readPlay, removeTurns, type PlaySession } from '../../data/visual-novel'
import Button from '../../shared/ui/Button'
import { sceneDraftKey } from '../scene-drafts/drafts'
import { VisualNovelPlayer } from './player/index'
import { exampleReply, playDemoTurn, readingView, readSceneSetup, type DemoAction } from './scripted-demo'
import { resolveVisualNovelSetup, VisualNovelSetup } from './setup/index'
import './scene.css'

type Props = {
  book: BookEntity
  scene: StructuralEntity
  draftId: string
  registerFlush: (flush: (() => Promise<boolean>) | null) => void
  onOpenBookSettings: () => void
  onOpenBookChat: () => void
  onCreateCharacter: () => void
  onOpenCodex: (entryId: string) => void
  onNewDraft: () => void
}

type Command = () => Promise<PlaySession>

export default function VisualNovelScene(props: Props) {
  // Reset the composer, confirmation dialog and outstanding work together on a draft switch.
  return <Demo key={JSON.stringify(sceneDraftKey(props.scene, props.draftId))} {...props} />
}

function Demo(props: Props) {
  const { book, scene, draftId, registerFlush, onNewDraft } = props
  const [key] = useState(() => sceneDraftKey(scene, draftId))
  const [session, setSession] = useState<PlaySession>()
  const [entries, setEntries] = useState<CodexEntryEntity[]>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const pending = useRef<Promise<boolean> | null>(null)
  const [retry, setRetry] = useState<Command>()
  const view = useMemo(() => session?.story && readingView(session.story), [session])

  useLayoutEffect(() => {
    active.current = true
    registerFlush(() => pending.current ?? Promise.resolve(true))
    return () => {
      active.current = false
      registerFlush(null)
    }
  }, [registerFlush])

  useEffect(() => {
    let cancelled = false
    setError('')
    Promise.all([readPlay(key), readSceneSetup(key).catch(() => null)]).then(([saved, setup]) => {
      if (cancelled) return
      setSession(saved)
      if (setup) setEntries(setup.entries)
      else setError('Could not load the characters for this scene. You can still read saved lines.')
    }).catch(() => {
      if (!cancelled) setError('Could not open this Visual Novel draft. Check that the draft still exists.')
    })
    return () => { cancelled = true }
  }, [key, reload])

  // Only one command can be in flight. Navigation awaits the same durable save as the reader.
  function run(command: Command, deleting = false) {
    if (pending.current || !active.current) return
    setBusy(true)
    setError('')
    setRetry(undefined)
    pending.current = command().then(saved => {
      if (active.current) setSession(saved)
      return true
    }).catch(async reason => {
      if (!active.current) return false
      if (reason?.code === 'DOCUMENT_CONFLICT') {
        // Opening this same draft keeps the component mounted. Refresh from
        // storage now, without replaying a rejected command against a new head.
        const latest = await readPlay(key).catch(() => undefined)
        if (!active.current) return false
        setSession(latest)
        if (!latest) setError('Could not reload the draft. Check that it still exists.')
        else setError(deleting
          ? 'The draft changed. Check History and confirm the deletion again.'
          : 'The draft changed elsewhere. The latest saved position is shown.')
      } else {
        if (!deleting) setRetry(() => command)
        setError(deleting ? 'Could not delete these turns. Review History to try again.'
          : reason instanceof Error ? reason.message : 'The action could not be saved.')
      }
      return false
    }).finally(() => {
      pending.current = null
      if (active.current) setBusy(false)
    })
  }

  function generate(action: DemoAction) {
    if (!session) return
    run(async () => {
      const current = await readSceneSetup(key)
      if (!active.current) throw new Error('The draft was closed.')
      setEntries(current.entries)
      return playDemoTurn(session, current, action)
    })
  }

  if (!session) return error ? <div role="alert">
    {error} <Button onClick={() => setReload(value => value + 1)}>Retry</Button>
  </div> : <p role="status">Opening Visual Novel…</p>

  const { state } = session
  const { playerEntryId, playerLocked } = state
  const setup = { book, scene, draftId, entries: entries ?? [], playerEntryId, playerLocked }
  const { selected, unavailable, missingOverview } = resolveVisualNovelSetup(setup)
  const title = sceneDisplayTitle(scene)
  const finished = state.phase === 'finished'
  const first = view?.history.length === 0

  return <div className="vn-demo">
    <div className="vn-demo-bar">
      <span><strong>Scripted demo</strong> · {view ? 'Playing as ' + (selected?.title ?? 'unavailable character') : title}</span>
      {view && <Button size="small" variant="ghost" disabled={busy} onClick={onNewDraft}>Play as someone else</Button>}
    </div>
    {!entries && <Button disabled={busy} onClick={() => run(async () => {
      const current = await readSceneSetup(key)
      if (active.current) setEntries(current.entries)
      return session
    })}>Reload characters</Button>}
    {!view ? <>
      <p>Two scripted turns. No AI calls or changes to the Book’s story.</p>
      <VisualNovelSetup {...setup} generating={busy} generationError={error}
        onPlayerChange={(_, id) => run(() => choosePlayer(state, id))}
        onGenerate={() => generate({ kind: 'start' })}
        onOpenBookSettings={props.onOpenBookSettings} onCreateCharacter={props.onCreateCharacter}
        onOpenBookChat={props.onOpenBookChat} onOpenCodex={(_, id) => props.onOpenCodex(id)}
        onNewDraft={onNewDraft} />
    </> : <>
      {!finished && missingOverview && <Button onClick={props.onOpenBookSettings}>Add a Book Overview</Button>}
      {!finished && unavailable && playerEntryId && <Button onClick={() => props.onOpenCodex(playerEntryId)}>Restore character in Codex</Button>}
      {!finished && view.elementIndex === view.turn.elementCount - 1 &&
        <p>{first ? 'Try replying “' + exampleReply + '” or choose Continue.' : 'End of demo. Finish to save this ending locally.'}</p>}
      {error && <p role="alert">{error}</p>}
      <VisualNovelPlayer title={title} history={view.history} turn={view.turn} elementIndex={view.elementIndex}
        status={busy ? 'pending' : finished ? 'finished' : retry ? 'failed' : 'idle'} canExtend={first}
        onNext={() => run(() => advancePlay(state))}
        onRespond={text => generate({ kind: 'respond', text })}
        onContinue={() => generate({ kind: 'continue' })}
        onRegenerate={direction => generate({ kind: 'regenerate', direction })}
        onFinish={() => run(() => finishPlay(state))}
        onDeleteFromHere={id => {
          const preview = view.previews.get(id)!
          run(() => removeTurns({ ...preview, confirmed: true }), true)
        }}
        onRetry={() => { if (retry) run(retry) }} />
    </>}
  </div>
}
