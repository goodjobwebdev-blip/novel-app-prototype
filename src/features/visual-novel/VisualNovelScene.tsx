import { liveQuery } from 'dexie'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sceneDisplayTitle } from '../../data/outline-order'
import { saveBookNovelProfile, type BookEntity, type StructuralEntity } from '../../data/persistence'
import { advancePlay, choosePlayer, finishPlay, keepEnding, readPlay, removeTurns, type PlaySession } from '../../data/visual-novel'
import Button from '../../shared/ui/Button'
import { draftContinuity } from '../scene-drafts/continuity'
import { sceneDraftKey } from '../scene-drafts/drafts'
import { listDiscoveries } from '../interactive-story/index'
import { BOOK_PROFILE_SELECTIONS_STORAGE_KEY, SETTINGS_PROFILES_EVENT, SETTINGS_PROFILES_STORAGE_KEY } from '../settings/settings-profiles'
import { VisualNovelProfileControls } from '../settings/VisualNovelProfileControls'
import { Discoveries } from './Discoveries'
import type { TurnStatus } from './live/operation'
import { PlayControls } from './PlayControls'
import { EndingActions, ReviewDetails, RestartNotice } from './ReviewNotice'
import { VisualNovelPlayer, type ReviewPosition } from './player/index'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { exampleReply, playDemoTurn } from './scripted-demo'
import { readingView, readSceneSetup, type TurnAction } from './session'
import { finishLiveScene, regenerateEndingSummary } from './live/finish'
import { playLiveTurn } from './live/play'
import { suggestReplies } from './live/suggestions'
import { liveGenerationSettings } from './live/provider'
import { TurnInspector, type TurnAttempt } from './TurnInspector'
import { resolveVisualNovelSetup, VisualNovelSetup } from './setup/index'
import { IllustrationOptions, useIllustrationOptions } from './media/IllustrationOptions'
import { queueTurnShots } from './media/queue'
import { IllustrateMoment } from './media/IllustrateMoment'
import { SceneGallery } from './media/SceneGallery'
import { readSceneGallery } from './media/gallery'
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
  const [actionError, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [characterReload, setCharacterReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'demo' | 'live'>('demo')
  // An accepted opening fixes both the player and the meaning of its history.
  const live = session?.story ? session.story.opening.inputRevision !== 'script-1' : mode === 'live'
  const [generation, setGeneration] = useState<Awaited<ReturnType<typeof liveGenerationSettings>>>()
  const approval = generation?.approval ?? ''
  const suggestions = !!generation?.suggestions
  const [modelError, setModelError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [lastTurn, setLastTurn] = useState<TurnAttempt>()
  const request = useRef<AbortController | null>(null)
  const [stage, setStage] = useState<TurnStatus>()
  const [panel, setPanel] = useState<'settings' | 'changes'>()
  const panelOpen = !!panel
  const [panelConflict, setPanelConflict] = useState(false)
  const art = useIllustrationOptions(book.id, live, refresh)
  const [artError, setArtError] = useState<{ head: string | null; message: string }>()
  const [preparing, setPreparing] = useState<string | null>(null)
  const showDetails = !!art.profile?.visualNovel?.showTurnDetails
  // Going back changes only this reader. The saved cursor still bounds History and the next action.
  const [lookback, setLookback] = useState<{ head: string; position: ReviewPosition }>()
  const review = lookback && lookback.head === session?.state.headTurnId ? lookback.position : undefined
  const liveStory = live ? session?.story : undefined
  const readPictures = useMemo(() => liveStory ? () => readSceneGallery(liveStory) : undefined, [liveStory])
  const { image, request: imageRequest, attempt, held } = useSceneArt(liveStory ?? null, panelOpen && showDetails, review)
  const active = useRef(false)
  const pending = useRef<Promise<boolean> | null>(null)
  const [retry, setRetry] = useState<{ command: Command; message: string }>()
  const error = retry?.message ?? actionError
  const view = useMemo(() => session?.story && readingView(session.story), [session])

  const discoveries = useMemo(() => live && session?.story && view ? listDiscoveries(session.story) : [], [live, session, view])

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

  useLayoutEffect(() => {
    if (panelOpen || !panelConflict) return
    setPanelConflict(false)
    setSession(undefined)
    setReload(value => value + 1)
  }, [panelOpen, panelConflict])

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

  const refreshModels = useCallback(() => {
    setRetry(undefined)
    setLastTurn(undefined)
    setArtError(undefined)
    setRefresh(value => value + 1)
  }, [])

  useEffect(() => {
    if (!live) return
    function storage(event: StorageEvent) {
      if (event.key === SETTINGS_PROFILES_STORAGE_KEY || event.key === BOOK_PROFILE_SELECTIONS_STORAGE_KEY) refreshModels()
    }
    window.addEventListener(SETTINGS_PROFILES_EVENT, refreshModels)
    window.addEventListener('storage', storage)
    return () => {
      window.removeEventListener(SETTINGS_PROFILES_EVENT, refreshModels)
      window.removeEventListener('storage', storage)
    }
  }, [live, refreshModels])

  useEffect(() => {
    if (!live) return
    let disposed = false
    setGeneration(undefined)
    setModelError('')
    liveGenerationSettings(book.id).then(value => {
      if (!disposed) setGeneration(value)
    }).catch(reason => {
      if (!disposed) setModelError(reason instanceof Error ? reason.message : 'Check the Book’s Text profile.')
    })
    return () => { disposed = true }
  }, [live, book.id, book.updatedAt, refresh])

  const suggest = useCallback((signal: AbortSignal) => {
    if (!session || !approval || !suggestions) throw new Error('Suggestions unavailable.')
    return suggestReplies(session.state, approval, signal)
  }, [session, approval, suggestions, refresh])

  // Only one command can be in flight. Navigation awaits the same durable save as the reader.
  function run(command: Command, intent: 'edit' | 'turn' | 'delete' = 'edit') {
    if (pending.current || !active.current) return Promise.resolve(false)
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
        if (panelOpen) {
          // A reload could remove the edited discovery or finish this scene.
          // Let the player copy unsaved text before replacing the session.
          setPanelConflict(true)
          setError('The draft changed elsewhere. Copy any discovery edits, then close play controls to reload.')
          return false
        }
        // Opening this same draft keeps the component mounted. Refresh from
        // storage now, without replaying a rejected command against a new head.
        const latest = await readPlay(key).catch(() => undefined)
        if (!active.current) return false
        setSession(latest)
        if (!latest) setError('Could not reload the draft. Check that it still exists.')
        else setError(intent === 'delete'
          ? 'The draft changed. Check History and confirm the deletion again.'
          : 'The draft changed elsewhere. The latest saved position is shown.')
      } else {
        const message = reason instanceof Error ? reason.message : 'The action could not be saved.'
        // Only player commands belong on the reader's Retry button. Discovery
        // edits and destructive confirmations must come from their own UI.
        if (intent === 'turn') setRetry({ command, message })
        else setError(intent === 'delete' ? 'Could not delete these turns. Review History to try again.' : message)
      }
      return false
    }).finally(() => {
      pending.current = null
      if (active.current) setBusy(false)
    })
    return pending.current
  }

  function runLive(
    command: (signal: AbortSignal) => Promise<PlaySession>, initialStage: TurnStatus = 'waiting', intent: 'turn' | 'edit' = 'turn',
  ) {
    run(async () => {
      if (!approval) throw new Error(modelError || 'Refresh the model in play settings before generating.')
      const controller = new AbortController()
      request.current = controller
      setStage(initialStage)
      try {
        return await command(controller.signal)
      } catch (reason) {
        controller.signal.throwIfAborted()
        throw reason
      } finally {
        request.current = null
        if (active.current) setStage(undefined)
      }
    }, intent)
  }

  function generate(action: TurnAction) {
    if (!session) return
    if (live) {
      runLive(async signal => {
        const approved = art.approved.current
        const attempt = { head: session.state.headTurnId, approval, action: action.kind }
        setLastTurn(undefined)
        const { saved, cachedTokens, details } = await playLiveTurn(session.state, action, signal, approval, setStage, snapshot => {
          if (active.current && !signal.aborted) setLastTurn({ ...attempt, status: 'Sending', details: snapshot })
        }).catch(reason => {
          if (active.current) setLastTurn(previous => previous && {
            ...previous, status: signal.aborted ? 'Cancelled' : 'Failed',
          })
          throw reason
        })
        if (active.current) setLastTurn({ ...attempt, head: saved.state.headTurnId, status: 'Saved', cachedTokens, details })
        // Queue only after the new head is durable. Navigation, resume and
        // individual line changes never enter this path or wait on a job.
        if (approved && approved === art.approved.current && saved.story && active.current) {
          setPreparing(saved.state.headTurnId)
          void queueTurnShots(saved.story, approved).catch(reason => {
            if (active.current) setArtError({
              head: saved.state.headTurnId,
              message: reason instanceof Error ? reason.message : 'Could not queue the scene illustration.',
            })
          }).finally(() => {
            if (active.current) setPreparing(head => head === saved.state.headTurnId ? null : head)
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
    }, 'turn')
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
  const { selected, narration, recoveryHelp, canRestoreArticle, missingOverview } = resolveVisualNovelSetup(setup)
  const title = sceneDisplayTitle(scene)
  const finished = state.phase === 'finished'
  const first = view?.history.length === 0
  const staleRestart = live && !view && continuity?.staleRestart
  const gaps = live ? continuity?.gaps ?? 0 : 0
  const gap = continuity?.firstGap
  const reviewId = live && continuity?.noticeId

  const last = lastTurn?.approval === approval && lastTurn.head === state.headTurnId ? lastTurn : undefined
  const illustrating = image?.status === 'pending'
  const imageError = !illustrating && !attempt && !review && artError?.head === state.headTurnId ? artError.message : undefined
  // Manual progress lives on the button that opens Stop generation. Only
  // automatic work needs the play bar's activity timer.
  const imageActivity = !illustrating || attempt ? undefined : imageRequest?.status === 'queued' ? 'queued' : 'visualizing'
  const imageStatus = imageActivity === 'queued' ? 'Image queued'
    : imageActivity === 'visualizing' ? 'Generating image'
    : illustrating ? 'Illustrating…'
    : attempt?.status === 'cancelled' ? 'Image stopped'
    : attempt && !attempt.vnShot?.assetId ? 'Image failed'
    : attempt || imageRequest?.replacement ? 'Replacement failed'
    : image?.status === 'unavailable' ? 'Image failed'
    : held ? 'Previous image'
    : image?.src ? 'Image ready'
    : preparing && preparing === state.headTurnId ? 'Preparing images'
    : imageError ? 'Image failed' : 'No image'
  const progress = live && view ? review
    ? `Rereading · Turn ${review.turnIndex + 1} · Line ${review.elementIndex + 1} of ${view.history[review.turnIndex]?.elements.length ?? view.turn.elementCount}`
    : `Turn ${view.history.length + 1} · Line ${view.elementIndex + 1} of ${view.turn.elementCount}` : undefined
  const pendingSaves = discoveries.filter(item => !item.entryId && item.saveOnFinish).length
  return <div className="vn-demo">
    {!view && <div className="vn-setup-title">{title}</div>}
    {staleRestart && reviewId ? <RestartNotice key={reviewId} draft={key} noticeId={reviewId}
      onView={() => setPanel('changes')} /> : gaps > 0 ? <p className="vn-continuity" role="status">
      <strong>{gaps === 1 ? 'One earlier scene has' : gaps + ' earlier scenes have'} no current ending.</strong>
      {gap && <> {gap.chapter} · Scene {gap.number} “{gap.title}” {gap.status === 'unfinished'
        ? 'is unfinished. Finish its main draft to include the ending.'
        : 'is unavailable. Check its main draft in the Outline.'}</>}
    </p> : live && continuity === null && <p className="vn-continuity" role="status">
      Could not check earlier scenes. Review the Outline before continuing.
    </p>}
    {!playerLocked && <div className="vn-mode">
      <SegmentedControl label="Turn source" value={mode} disabled={busy} fullWidth
        options={[{ value: 'demo', label: 'Scripted demo' }, { value: 'live', label: 'Live AI' }]}
        onChange={value => { setError(''); setRetry(undefined); setMode(value) }} />
    </div>}
    {(view || live) && <PlayControls
      label={view ? 'Playing as ' + (selected?.title ?? 'unavailable character') : 'Play settings'}
      progress={progress}
      activity={stage ?? imageActivity}
      hint={live && view && !illustrating ? !finished && modelError ? 'Set up AI' : !finished && art.enabled && art.error ? 'Art paused' : imageStatus : undefined}
      gallery={live && session.story && <SceneGallery story={session.story} busy={busy} />}
      illustrated={!finished && art.enabled && !!art.model} discoveryCount={discoveries.length}
      open={panelOpen} onChange={open => setPanel(open ? 'settings' : undefined)}>{leave => <>
      {stage && <Button onClick={() => request.current?.abort()}>Cancel generation</Button>}
      {error && <span role="alert">{error}</span>}
      {live && review && <small>Return to the latest line to inspect the saved turn.</small>}
      {live && !review && <TurnInspector story={session.story} last={last} image={imageRequest} imageStatus={imageStatus}
        imageError={imageError} enabled={showDetails} disabled={busy || art.saving || panelConflict}
        onChange={art.profile && !finished ? value => run(async () => {
          await saveBookNovelProfile(book.id, art.profile!, { showTurnDetails: value })
          return session
        }) : undefined} />}
      {reviewId && session.story && <ReviewDetails noticeId={reviewId} story={session.story}
        expanded={panel === 'changes'} restart={!!staleRestart}>
        {finished && session.result && <EndingActions main={!!continuity?.main} disabled={busy || panelConflict}
          model={generation?.summary ?? ''} modelError={modelError}
          onAcknowledge={() => run(() => keepEnding(state, reviewId))}
          onRegenerate={() => runLive(signal => regenerateEndingSummary(state, reviewId, signal, approval), 'summarizing', 'edit')} />}
      </ReviewDetails>}
      {view && <div className="vn-play-identity">
        <span>{live ? 'Live AI' : 'Scripted demo'}{narration && ' · ' + narration}</span>
        <Button size="small" variant="ghost" disabled={busy} onClick={() => leave(onNewDraft)}>
          {finished ? 'Start new draft' : 'Play as someone else'}
        </Button>
      </div>}
      {finished && session.result && <details className="vn-result">
        <summary>Scene summary</summary>
        <p>{session.result.summary}</p>
        <small>Saved with this draft · Discoveries {session.result.discoveries.length} · Progressions {session.result.progressions.length}</small>
      </details>}
      {live && view && <Discoveries session={session} discoveries={discoveries} disabled={busy || panelConflict} run={run}
        onOpenCodex={id => leave(() => props.onOpenCodex(id))} />}
      {live && !finished && <VisualNovelProfileControls bookId={book.id} disabled={busy || art.saving} onChange={refreshModels} />}
      {live && <IllustrationOptions options={art} busy={busy} finished={finished} />}
      {live && !finished && <>
        <div className="vn-model">
          <span role="status">{generation ? <><strong>Turns</strong> · {generation.turn}</> : modelError || 'Reading the Book’s Text profile…'}</span>
          {last?.cachedTokens !== undefined && <span>{last.cachedTokens.toLocaleString()} cached tokens</span>}
          <Button size="small" disabled={busy || art.saving} variant="ghost" onClick={refreshModels}>Refresh models</Button>
        </div>
        {generation && <div className="vn-generation-summary">
          <span><strong>Memory and endings</strong> · {generation.summary}</span>
          {generation.suggestions && <span><strong>Suggested replies</strong> · {generation.suggestions}</span>}
          <span><strong>Context cap</strong> · {generation.context}</span>
        </div>}
        <small>Each turn may cost credits. Long scenes may use extra credits to summarize earlier turns. History keeps every line.</small>
      </>}
    </>}</PlayControls>}
    {live && !view && modelError && <p role="alert">{modelError}</p>}
    {live && !view && art.enabled && art.error && <p role="status">Illustrations paused. Check play settings.</p>}
    {imageError && <p role="status">Text saved. {imageError}</p>}
    {!characters && <p role="alert">Could not load the characters. You can still read saved lines.</p>}
    {!characters && <Button disabled={busy} onClick={() => setCharacterReload(value => value + 1)}>Reload characters</Button>}
    {!view ? <>
      <p className="vn-intro">{live
        ? 'Generate sends the scene, visible lore and player actions to the selected model. Turns and summaries may cost credits.' +
          (art.enabled && art.model ? ' Automatic illustrations are on and may cost extra credits.' : '')
        : 'Two scripted turns. No AI calls or changes to the Book’s story.'}</p>
      <VisualNovelSetup {...setup} live={live} generating={busy} generationBlocked={live && (!approval || art.loading || art.saving || (playerLocked && !continuity) || staleRestart)} generationError={error}
        onPlayerChange={(_, id) => run(() => choosePlayer(state, id))}
        onGenerate={(_draft, _player, direction) => generate({ kind: 'start', direction })}
        onOpenBookSettings={props.onOpenBookSettings} onCreateCharacter={props.onCreateCharacter}
        onOpenBookChat={props.onOpenBookChat} onOpenCodex={(_, id) => props.onOpenCodex(id)}
        onNewDraft={onNewDraft} />
    </> : <>
      {!finished && missingOverview && <Button onClick={props.onOpenBookSettings}>Add a Book Overview</Button>}
      {characters && recoveryHelp && !canRestoreArticle && <p role="status">{recoveryHelp}</p>}
      {characters && canRestoreArticle && playerEntryId && <Button onClick={() => props.onOpenCodex(playerEntryId)}>Restore character in Codex</Button>}
      {!live && !finished && !review && view.elementIndex === view.turn.elementCount - 1 &&
        <p>{first ? 'Try replying “' + exampleReply + '” or choose Continue.' : 'End of demo. Finish to save this ending locally.'}</p>}
      {error && <p role="alert">{error}</p>}
      <VisualNovelPlayer image={image} title={title} history={view.history} turn={view.turn} elementIndex={view.elementIndex}
        illustrate={liveStory ? (turnId, index) => <IllustrateMoment key={JSON.stringify([state.revision, turnId, index])}
          state={state} turnId={turnId} elementIndex={index} attempt={attempt} busy={busy} /> : undefined}
        review={review} onReview={position => setLookback(position && { head: view.turn.id, position })} readPictures={readPictures}
        status={busy ? 'pending' : finished ? 'finished' : retry ? 'failed' : 'idle'} canExtend={live || first}
        onNext={() => run(() => advancePlay(state), 'turn')}
        live={live ? {
          reply: (parts, editing) => generate(editing ? { kind: 'edit', parts } : { kind: 'respond', parts }),
          guide: direction => generate({ kind: 'guide', direction }),
          suggest: suggestions && approval && !panelOpen ? suggest : undefined,
        } : undefined}
        onRespond={text => generate({ kind: 'respond', text })}
        onContinue={() => generate({ kind: 'continue' })}
        onRegenerate={direction => generate({ kind: 'regenerate', direction })}
        finishPrompt={live ? 'Summarize your playthrough and finish the scene? Long scenes may use several requests and cost extra credits.' +
          (pendingSaves === 1 ? ' One checked discovery will become a Codex draft.'
            : pendingSaves ? ' ' + pendingSaves + ' checked discoveries will become Codex drafts.' : '') : undefined}
        onFinish={live ? () => runLive(signal => finishLiveScene(state, signal, approval), 'summarizing') : () => run(() => finishPlay(state), 'turn')}
        onDeleteFromHere={id => {
          const preview = view.previews.get(id)!
          run(() => removeTurns({ ...preview, confirmed: true }), 'delete')
        }}
        onDismissRetry={retry ? () => setRetry(undefined) : undefined}
        onRetry={() => { if (retry) run(retry.command, 'turn') }} />
    </>}
  </div>
}
