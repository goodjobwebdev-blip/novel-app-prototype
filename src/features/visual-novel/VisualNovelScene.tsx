import { liveQuery } from 'dexie'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sceneDisplayTitle } from '../../data/outline-order'
import type { BookEntity, StructuralEntity } from '../../data/persistence'
import { advancePlay, choosePlayer, finishPlay, readPlay, removeTurns, type PlaySession } from '../../data/visual-novel'
import Button from '../../shared/ui/Button'
import { draftContinuity } from '../scene-drafts/continuity'
import { sceneDraftKey } from '../scene-drafts/drafts'
import { VisualNovelPlayer } from './player/index'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { exampleReply, playDemoTurn } from './scripted-demo'
import { readingView, readSceneSetup, type TurnAction } from './session'
import { finishLiveScene } from './live/finish'
import { playLiveTurn } from './live/play'
import { liveModelLabel } from './live/provider'
import { resolveVisualNovelSetup, VisualNovelSetup } from './setup/index'
import { IllustrationOptions } from './media/IllustrationOptions'
import { queueTurnShots } from './media/queue'
import { useSceneArt } from './media/useSceneArt'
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
  return <PlayDraft key={JSON.stringify(sceneDraftKey(props.scene, props.draftId))} {...props} />
}

function PlayDraft(props: Props) {
  const { book, scene, draftId, registerFlush, onNewDraft } = props
  const [key] = useState(() => sceneDraftKey(scene, draftId))
  const [session, setSession] = useState<PlaySession>()
  const [characters, setCharacters] = useState<Awaited<ReturnType<typeof readSceneSetup>> | null>()
  const [continuity, setContinuity] = useState<Awaited<ReturnType<typeof draftContinuity>> | null>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [characterReload, setCharacterReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'demo' | 'live'>('demo')
  // An accepted opening fixes both the player and the meaning of its history.
  const live = session?.story ? session.story.opening.inputRevision !== 'script-1' : mode === 'live'
  const [model, setModel] = useState('')
  const [modelError, setModelError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [cached, setCached] = useState<{ head: string | null; tokens: number }>()
  const request = useRef<AbortController | null>(null)
  const imageModel = useRef<string | null>(null)
  const [artError, setArtError] = useState<{ head: string | null; message: string }>()
  const { image } = useSceneArt(live ? session?.story ?? null : null)
  const approveArt = useCallback((model: string | null) => {
    imageModel.current = model
    if (model) setArtError(undefined)
  }, [])
  const active = useRef(false)
  const pending = useRef<Promise<boolean> | null>(null)
  const [retry, setRetry] = useState<Command>()
  const view = useMemo(() => session?.story && readingView(session.story), [session])

  useLayoutEffect(() => {
    active.current = true
    registerFlush(() => pending.current ?? Promise.resolve(true))
    return () => {
      active.current = false
      request.current?.abort()
      registerFlush(null)
    }
  }, [registerFlush])

  useEffect(() => {
    let cancelled = false
    setError('')
    readPlay(key).then(saved => {
      if (!cancelled) setSession(saved)
    }).catch(() => {
      if (!cancelled) setError('Could not open this Visual Novel draft. Check that the draft still exists.')
    })
    return () => { cancelled = true }
  }, [key, reload])

  // The identity locks, but availability and the current name can change in
  // another tab. Refresh these independently of the cursor and saved lines.
  const savedPlayer = session?.state.playerEntryId
  useEffect(() => {
    if (savedPlayer === undefined) return
    const subscription = liveQuery(async () => await readSceneSetup(key, savedPlayer)).subscribe({
      next: setCharacters,
      error: () => setCharacters(null),
    })
    return () => subscription.unsubscribe()
  }, [key, savedPlayer, characterReload])

  useEffect(() => {
    if (!live) return
    const subscription = liveQuery(async () => await draftContinuity(key)).subscribe({
      next: setContinuity,
      error: () => setContinuity(null),
    })
    return () => subscription.unsubscribe()
  }, [key, live, reload])

  useEffect(() => {
    if (!live) return
    let disposed = false
    setModel('')
    setModelError('')
    liveModelLabel(book.id).then(name => {
      if (!disposed) setModel(name)
    }).catch(reason => {
      if (!disposed) setModelError(reason instanceof Error ? reason.message : 'Check the Book’s Text profile.')
    })
    return () => { disposed = true }
  }, [live, book.id, book.updatedAt, refresh])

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
      if (reason?.name === 'AbortError') {
        setError('Generation cancelled. The saved story is unchanged.')
      } else if (reason?.code === 'DOCUMENT_CONFLICT') {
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

  function runLive(command: (signal: AbortSignal) => Promise<PlaySession>) {
    run(async () => {
      if (!model) throw new Error('Refresh the Book’s Main model before generating.')
      const controller = new AbortController()
      request.current = controller
      try {
        return await command(controller.signal)
      } catch (reason) {
        controller.signal.throwIfAborted()
        throw reason
      } finally {
        request.current = null
      }
    })
  }

  function generate(action: TurnAction) {
    if (!session) return
    if (live) {
      runLive(async signal => {
        const approved = imageModel.current
        const { saved, cachedTokens } = await playLiveTurn(session.state, action, signal, model)
        if (active.current) {
          setCached(cachedTokens === undefined ? undefined : { head: saved.state.headTurnId, tokens: cachedTokens })
        }
        // Queue only after the new head is durable. Navigation, resume and
        // individual line changes never enter this path or wait on a job.
        if (approved && saved.story && active.current) {
          void queueTurnShots(saved.story, approved).catch(reason => {
            if (active.current) setArtError({
              head: saved.state.headTurnId,
              message: reason instanceof Error ? reason.message : 'Could not queue the scene illustration.',
            })
          })
        }
        return saved
      })
      return
    }
    run(async () => {
      const current = await readSceneSetup(key, savedPlayer)
      if (!active.current) throw new Error('The draft was closed.')
      setCharacters(current)
      return playDemoTurn(session, current, action)
    })
  }

  if (!session || characters === undefined) return error ? <div role="alert">
    {error} <Button onClick={() => setReload(value => value + 1)}>Retry</Button>
  </div> : <p role="status">Opening Visual Novel…</p>

  const { state } = session
  const { playerEntryId, playerLocked } = state
  const setup = {
    book, scene, draftId, entries: characters?.entries ?? [], playerEntryId, playerLocked,
    previousPlayerEntryId: characters?.previousPlayerEntryId, playerRecovery: characters?.playerRecovery,
  }
  const { selected, recoveryHelp, canRestoreArticle, missingOverview } = resolveVisualNovelSetup(setup)
  const title = sceneDisplayTitle(scene)
  const finished = state.phase === 'finished'
  const first = view?.history.length === 0
  const review = live && continuity?.review
  const staleRestart = live && !view && continuity?.staleRestart
  const gaps = live ? continuity?.gaps ?? 0 : 0

  return <div className="vn-demo">
    <div className="vn-demo-bar">
      <span><strong>{live ? 'Live AI' : 'Scripted demo'}</strong> · {view ? 'Playing as ' + (selected?.title ?? 'unavailable character') : title}</span>
      {view && <Button size="small" variant="ghost" disabled={busy} onClick={onNewDraft}>{review ? 'New draft' : 'Play as someone else'}</Button>}
    </div>
    {staleRestart ? <p className="vn-continuity" role="status">
      <strong>Needs review.</strong> This draft still uses its original opening. Restore the original Book and scene settings
      and earlier endings to restart it, or start a new draft to use the current story.
    </p> : review ? <p className="vn-continuity" role="status">
      <strong>Needs review.</strong> The Book changed since this draft began. You can still read History.
      Later scenes exclude this outcome. Start a new draft to use the current story.
    </p> : gaps > 0 ? <p className="vn-continuity" role="status">
      <strong>{gaps === 1 ? 'One earlier scene has' : gaps + ' earlier scenes have'} no current ending.</strong>
      {' '}Check the Outline before continuing. The model skips these missing events.
    </p> : live && continuity === null && <p className="vn-continuity" role="status">
      Could not check earlier scenes. Review the Outline before continuing.
    </p>}
    {!playerLocked && <div className="vn-mode">
      <SegmentedControl label="Turn source" value={mode} disabled={busy} fullWidth
        options={[{ value: 'demo', label: 'Scripted demo' }, { value: 'live', label: 'Live AI' }]}
        onChange={value => { setError(''); setRetry(undefined); setMode(value) }} />
    </div>}
    {live && !finished && <div className="vn-model">
      <span role="status">{model || modelError || 'Reading the Book’s Text profile…'}</span>
      {cached && cached.head === state.headTurnId && <span>{cached.tokens.toLocaleString()} cached tokens</span>}
      {busy && request.current
        ? <Button size="small" onClick={() => request.current?.abort()}>Cancel generation</Button>
        : <Button size="small" disabled={busy} variant="ghost" onClick={() => {
          setRetry(undefined)
          setRefresh(value => value + 1)
        }}>Refresh model</Button>}
    </div>}
    {live && !finished && <small>Long scenes may use extra credits to summarize earlier turns. History keeps every line.</small>}
    {live && !finished && <IllustrationOptions bookId={book.id} busy={busy} onApproval={approveArt} />}
    {artError && artError.head === state.headTurnId &&
      <p role="status">Text saved. {artError.message}</p>}
    {!characters && <p role="alert">Could not load the characters. You can still read saved lines.</p>}
    {!characters && <Button disabled={busy} onClick={() => setCharacterReload(value => value + 1)}>Reload characters</Button>}
    {!view ? <>
      <p className="vn-intro">{live
        ? 'Generate sends the scene, visible lore and player actions to the selected model. Each turn may cost credits. Only a finished main draft affects later scenes.'
        : 'Two scripted turns. No AI calls or changes to the Book’s story.'}</p>
      <VisualNovelSetup {...setup} generating={busy} generationBlocked={live && (!model || (playerLocked && !continuity) || staleRestart)} generationError={error}
        onPlayerChange={(_, id) => run(() => choosePlayer(state, id))}
        onGenerate={() => generate({ kind: 'start' })}
        onOpenBookSettings={props.onOpenBookSettings} onCreateCharacter={props.onCreateCharacter}
        onOpenBookChat={props.onOpenBookChat} onOpenCodex={(_, id) => props.onOpenCodex(id)}
        onNewDraft={onNewDraft} />
    </> : <>
      {!finished && missingOverview && <Button onClick={props.onOpenBookSettings}>Add a Book Overview</Button>}
      {characters && recoveryHelp && !canRestoreArticle && <p role="status">{recoveryHelp}</p>}
      {characters && canRestoreArticle && playerEntryId && <Button onClick={() => props.onOpenCodex(playerEntryId)}>Restore character in Codex</Button>}
      {!live && !finished && view.elementIndex === view.turn.elementCount - 1 &&
        <p>{first ? 'Try replying “' + exampleReply + '” or choose Continue.' : 'End of demo. Finish to save this ending locally.'}</p>}
      {error && <p role="alert">{error}</p>}
      {finished && session.result && <details className="vn-result">
        <summary>Scene summary</summary>
        <p>{session.result.summary}</p>
        <small>Saved with this draft · Discoveries {session.result.discoveries.length} · Progressions {session.result.progressions.length}</small>
      </details>}
      <VisualNovelPlayer image={image} title={title} history={view.history} turn={view.turn} elementIndex={view.elementIndex}
        status={busy ? 'pending' : finished ? 'finished' : retry ? 'failed' : 'idle'} canExtend={live || first}
        onNext={() => run(() => advancePlay(state))}
        onRespond={text => generate({ kind: 'respond', text })}
        onContinue={() => generate({ kind: 'continue' })}
        onRegenerate={direction => generate({ kind: 'regenerate', direction })}
        finishPrompt={live ? 'Finish this draft here? The selected model will summarize your playthrough. Long scenes may use several requests and cost extra credits.' : undefined}
        onFinish={live ? () => runLive(signal => finishLiveScene(state, signal, model)) : () => run(() => finishPlay(state))}
        onDeleteFromHere={id => {
          const preview = view.previews.get(id)!
          run(() => removeTurns({ ...preview, confirmed: true }), true)
        }}
        onRetry={() => { if (retry) run(retry) }} />
    </>}
  </div>
}
