import { useNovelAiBilling } from './NovelAiBilling'
import { selectedMediaPrompt } from './media-prompt'
import { useRef, useState } from 'react'
import type { ChatMessageEntity } from '../chat/chat-service'
import type { ChatImageProposal } from './image-generation-types'
import { useImageQuery, useImageSettings } from './image-hooks'
import ImageGenerationControls, { type ImageDraft } from './ImageGenerationControls'
import AreaEditButton from './AreaEditor'
import IllustrationModal from './IllustrationModal'
import ImageJobs from './ImageResults'
import type { ChatImageAttach } from './chat-image-types'
import { enqueueImageProposal, getEntity, listImageJobs, saveImageProposalDraft, setImageProposal } from './image-store'
import { generationTaskNames } from './image-settings'
import './image-generation.css'

const proposalDraft = (value: ChatImageProposal): ImageDraft => structuredClone(value.draft ?? { prompt: value.prompt, alias: value.modelAlias, size: value.size, task: value.task ?? 'text-to-image', sources: [] })
export default function ImageProposalCard({ message, proposal, onResolved, onAttach }: { message: ChatMessageEntity; proposal: ChatImageProposal; onResolved?: () => void; onAttach?: ChatImageAttach }) {
  const { data: current, error: readError } = useImageQuery(() => getEntity<ChatMessageEntity>(message.id), [message.id], message as ChatMessageEntity | undefined)
  const value = current?.imageGenerations?.find(p => p.id === proposal.id) ?? proposal
  const settings = useImageSettings(message.bookId)
  const { data: jobs } = useImageQuery(listImageJobs, [], [])
  const ownedJobs = jobs.filter(job => job.bookId === message.bookId && job.chatId === message.parentId && job.messageId === message.id && job.proposalId === proposal.id && !job.hiddenInChat)
  const [draft, setDraft] = useState<ImageDraft>(() => proposalDraft(value))
  const [expanded, setExpanded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const novelAiOnly = message.directImageRequest?.proposalId === proposal.id
  const favorite = settings.favorites.find(model => model.alias === draft.alias)
  const billing = useNovelAiBilling(expanded ? favorite : undefined, draft.size, true, draft.novelaiSampling)
  const editable = !value.novelAiApproved && ['proposed', 'accepted'].includes(value.status)
  const busyRef = useRef(false)
  const pendingSave = useRef<Promise<unknown>>(Promise.resolve())
  const origin = { bookId: message.bookId, chatId: message.parentId, messageId: message.id, proposalId: value.id }
  const action = async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setError('')
    try { await fn() } catch (reason) { setError(reason instanceof Error ? reason.message : 'Image action failed.') }
    finally { busyRef.current = false; setBusy(false) }
  }
  const changeDraft = (next: ImageDraft) => {
    setDraft(next)
    const save = saveImageProposalDraft(origin, next)
    pendingSave.current = save
    void save.catch(reason => setError(reason instanceof Error ? reason.message : 'Draft could not be saved.'))
  }
  const close = () => { void action(async () => { await pendingSave.current; setExpanded(false) }) }
  const open = () => { void action(async () => {
    await pendingSave.current
    const latest = await getEntity<ChatMessageEntity>(message.id)
    const saved = latest?.imageGenerations?.find(item => item.id === proposal.id)
    if (!saved || saved.novelAiApproved || !['proposed', 'accepted'].includes(saved.status)) throw new Error('This media proposal is no longer editable.')
    setDraft(proposalDraft(saved)); setExpanded(true)
  }) }
  const generate = async () => {
    const snapshot = structuredClone(draft)
    const displayedSettings = settings
    await pendingSave.current
    await enqueueImageProposal(snapshot, { ...origin, submissionId: crypto.randomUUID(),
      novelAiReview: billing && { fingerprint: billing.fingerprint, allowed: billing.allowed } }, displayedSettings)
    if (billing) setExpanded(false)
    onResolved?.()
  }
  const latestJob = ownedJobs.at(-1)
  const active = ownedJobs.filter(job => ['queued', 'running'].includes(job.status))
  return <section className="image-proposal image-ui chat-media-card">
    <header><strong>{generationTaskNames[value.draft?.task ?? value.task ?? 'text-to-image']}</strong><span role="status">{active.length ? `${active.length} queued / generating` : latestJob?.status === 'awaiting-confirmation' ? 'Needs confirmation' : latestJob?.status ?? value.status}</span></header>
    <small>{value.draft?.alias ?? value.modelAlias}</small>
    <p className="image-prompt-preview">{value.draft ? selectedMediaPrompt(value.draft) : value.prompt}</p>
    {editable && <button type="button" disabled={busy} onClick={open}>Open generation tool</button>}
    {message.role === 'user' && draft.task === 'image-to-image' && draft.sources?.[0] && value.status !== 'rejected' &&
      <AreaEditButton bookId={message.bookId} source={draft.sources[0]} initialAlias={draft.alias} disabled={busy}
        initialPrompt={draft.prompt === value.prompt ? message.content : draft.prompt} />}
    {(error || readError) && <p role="alert">{error || readError}</p>}
    {(!expanded || !editable) && <ImageJobs proposalId={proposal.id} messageId={message.id} onAttach={onAttach} />}
    {expanded && editable && <IllustrationModal title="Generation tool" onClose={close} footer={<div className="image-actions">
      <button type="button" disabled={busy} onClick={close}>Close tool</button>
      {value.status === 'proposed' && <button type="button" disabled={busy} onClick={() => { void action(async () => { await pendingSave.current; await setImageProposal(message.id, value.id, 'rejected'); setExpanded(false); onResolved?.() }) }}>Reject</button>}
      <button type="button" className="image-primary" disabled={busy || settings.loading || Boolean(settings.error) || !favorite || (novelAiOnly && !billing) || billing?.blocked || !selectedMediaPrompt(draft).trim()} onClick={() => { void action(generate) }}>{busy ? 'Saving…' : 'Generate'}</button>
    </div>}>
      <div className="image-ui"><ImageGenerationControls novelAiOnly={novelAiOnly} review={billing} bookId={message.bookId} value={draft} onChange={changeDraft} disabled={busy} galleryBookId={message.bookId} />
      <p className="image-help">{billing
        ? 'Generate approves one NovelAI image with these settings. With spending protection on, check your allowance first.'
        : 'Generate approves and queues the shown prompt, model, options, and source images. You can keep editing and queue another generation while earlier requests run.'}</p>
      {error && <p role="alert">{error}</p>}
      <section className="image-proposal-queue" aria-label="Proposal generation queue">
        <h3>Generation queue</h3>
        {!ownedJobs.length && <p className="image-help">Your queued generations and results will appear here.</p>}
        <ImageJobs proposalId={proposal.id} messageId={message.id} showPrompt onAttach={onAttach && (async (asset, mode) => {
          await onAttach(asset, mode)
          close()
        })} />
      </section></div>
    </IllustrationModal>}
  </section>
}
