import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ImageGenerationSpec } from './image-generation-types'
import { novelAiCaptions } from './novelai-characters'
import { characterCount, promptGuide, splitLettering, type NovelAiComposition } from './novelai-composition'

export function ReviewSection({ title, summary, children, open }: {
  title: string; summary?: string; children: ReactNode; open?: boolean
}) {
  return <details className="media-review-section" open={open}>
    <summary><ChevronRight size={16} aria-hidden /><span>{title}</span><small>{summary}</small></summary>
    <div>{children}</div>
  </details>
}

export function PromptLength({ model, prompt, characters = [], lettering, partial }: {
  model: string; prompt: string; characters?: ImageGenerationSpec['novelaiCharacters']; lettering?: string; partial?: boolean
}) {
  const guide = promptGuide(model)
  const letters = characterCount((lettering ?? splitLettering(prompt).lettering).replace(/^Text: ?/, ''))
  const base = characterCount(prompt)
  const cast = characters.reduce((total, row) => total + characterCount(row.positive), 0)
  return <div className="nai-length">
    <span>{partial ? 'Draft' : 'Base'} · {base} chars{cast > 0 && ' + ' + cast + ' in character prompts'}</span>
    <small>{guide.budget}. Local counts use characters. Token usage varies.</small>
    {letters > 0 && <small className={letters > guide.lettering ? 'nai-warning' : undefined}>
      Lettering · {letters} / {guide.lettering} chars{letters > guide.lettering && ' · Exceeds guidance. All text is kept.'}
      {guide.lettering === 118 && ' · English only'}
    </small>}
  </div>
}

function wording(text?: string) {
  return text ? <p dir="auto">{text}</p> : <small>None</small>
}

export default function NovelAiReview({ spec, parts, styleMode, children }: {
  spec: ImageGenerationSpec; parts?: NovelAiComposition; styleMode?: string; children: ReactNode
}) {
  const rows = spec.novelaiCharacters ?? []
  const { body: scene, lettering } = parts ? { body: parts.scene, lettering: parts.lettering } : splitLettering(spec.prompt)
  const negatives = rows.reduce((count, row) => count + characterCount(row.negative), characterCount(spec.novelaiNegativePrompt))
  return <>
    <PromptLength model={spec.model} prompt={spec.prompt} characters={rows} lettering={lettering} />
    <div className="media-review-sections">
      <ReviewSection title="Scene and composition" summary={parts?.context.length ? 'With context' : undefined}>
        {wording(scene)}
        {!!parts?.context.length && <><small>Approved scene context</small>{wording(parts.context.join('\n\n'))}</>}
      </ReviewSection>
      <ReviewSection title="Preset instructions" summary={spec.preset?.definition.name ?? 'None'}>
        {wording(parts?.preset)}
      </ReviewSection>
      <ReviewSection title="Book art direction" summary={styleMode}>
        {wording(parts?.style)}
      </ReviewSection>
      <ReviewSection title="Characters and positions" summary={rows.length ? rows.length + (rows[0].center ? ' · Custom' : ' · Auto') : 'None'}>
        {!rows.length && <small>No separate characters</small>}
        {rows.map(({ positive, center }, index) => <div key={index}>
          <small>Character {index + 1} · {characterCount(positive)} chars · {center ? 'X ' + center.x + ' · Y ' + center.y : 'Auto placement'}</small>
          {wording(positive)}
        </div>)}
      </ReviewSection>
      <ReviewSection title="Negative prompts" summary={negatives ? negatives + ' chars' : 'None'}>
        <small>Base · {characterCount(spec.novelaiNegativePrompt)} chars</small>
        {wording(spec.novelaiNegativePrompt)}
        {rows.map(({ negative }, index) => <div key={index}>
          <small>Character {index + 1} · {characterCount(negative)} chars</small>
          {negative && wording(negative)}
        </div>)}
      </ReviewSection>
      <ReviewSection title="Requested lettering" summary={lettering ? 'At end' : 'None'}>
        {wording(lettering)}
        {lettering && <small>A blank line separates inscriptions. Spaces and line breaks count.</small>}
      </ReviewSection>
      {children}
      <ReviewSection title="Final composed prompt" open>
        <p className="nai-final" dir="auto">{spec.prompt}</p>
      </ReviewSection>
      <ReviewSection title="Advanced details" summary="JSON">
        <small>Exact NovelAI prompt JSON</small>
        <blockquote>{JSON.stringify(novelAiCaptions(spec), null, 2)}</blockquote>
      </ReviewSection>
    </div>
  </>
}
