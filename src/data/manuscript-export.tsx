import { Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { proseText } from '../features/editor/document-projection'
import { readBookContinuity } from '../features/scene-drafts/continuity.ts'
import { isPlayableMain, readBookScene, sceneGap } from '../features/scene-drafts/scene-reader.ts'
import { orderedBookOutline } from './outline-order'
import { database, type ArcEntity, type BookEntity, type StructuralEntity } from './persistence'

export type ManuscriptFormat = 'md' | 'html'
type ManuscriptScene = { text: string; label?: string }
type ManuscriptChapter = { title: string; scenes: ManuscriptScene[] }

function markdownHeading(title: string) {
  // Escape ASCII punctuation so a literal title cannot introduce Markdown or HTML.
  return title.replace(/\s+/g, ' ').trim().replace(/[!-/:-@\[-`{-~]/g, '\\$&')
}

function markdownWord(word: string) {
  // GFM detects links again after decoding character references. Inline code
  // keeps addresses literal, even if they contain Markdown or backticks.
  if (/:\/\/|www\.|@/i.test(word)) {
    let fence = '`'
    for (const run of word.match(/`+/g) ?? []) if (run.length >= fence.length) fence = run + '`'
    return fence + ' ' + word + ' ' + fence
  }
  return word.replace(/[!-/;-@\[-`{-~]/g, c => c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : '\\' + c)
}

function markdownScene({ label, text }: ManuscriptScene) {
  if (!label) return text
  // Player responses can contain editor comments, raw HTML, links and even
  // closing fences. Escape every line, including indentation and hard breaks.
  const literal = text.replace(/\r\n?/g, '\n')
    .replace(/\S+/g, markdownWord)
    .replace(/^[ \t]+/gm, spaces => spaces.replace(/ /g, '&#32;').replace(/\t/g, '&#9;'))
    .replace(/([^\n])\n(?=[^\n])/g, '$1  \n')
  return `### ${markdownHeading(label)}\n\n${literal}`
}

function renderMarkdown(title: string, chapters: ManuscriptChapter[], wholeBook: boolean) {
  const sections = [`# ${markdownHeading(title)}`]
  for (const chapter of chapters) {
    if (wholeBook) sections.push(`## ${markdownHeading(chapter.title)}`)
    if (chapter.scenes.length) sections.push(chapter.scenes.map(markdownScene).join('\n\n* * *\n\n'))
  }
  return sections.join('\n\n') + '\n'
}

function renderHtml(title: string, chapters: ManuscriptChapter[], wholeBook: boolean) {
  const page = <html>
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title}</title>
      <style>{`
        body {
          max-width: 68ch;
          margin: 3rem auto;
          padding: 0 1.25rem;
          font: 1.125rem/1.65 Georgia, serif;
          color: #222;
          background: #fff;
        }
        hr { width: 4em; margin: 2em auto; }
        table { border-collapse: collapse; }
        td, th { padding: .25em .6em; border: 1px solid; }
        pre { white-space: pre-wrap; }
        @media print {
          body { margin: 0; max-width: none; }
          section + section { break-before: page; }
        }
      `}</style>
    </head>
    <body>
      <main>
        <h1>{title}</h1>
        {chapters.map((chapter, index) => <section key={index}>
          {wholeBook && <h2>{chapter.title}</h2>}
          {chapter.scenes.map((scene, index) => <Fragment key={index}>
            {index > 0 && <hr />}
            {scene.label
              ? <><h3>{scene.label}</h3><div style={{ whiteSpace: 'pre-wrap' }}>{scene.text}</div></>
              : <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{scene.text}</ReactMarkdown>}
          </Fragment>)}
        </section>)}
      </main>
    </body>
  </html>
  return `<!doctype html>\n${renderToStaticMarkup(page)}\n`
}

export async function exportManuscript(bookId: string, chapterId: string, format: ManuscriptFormat) {
  const db = await database()
  const table = db.table('entities')
  const { book, outline }: { book: BookEntity; outline: StructuralEntity[] } = await db.transaction('r', table, async () => {
    const book = await table.get(bookId) as BookEntity | undefined
    if (book?.type !== 'book') throw new Error('This book is no longer available.')
    const outline = await table.where('bookId').equals(bookId)
      .filter((entity: ArcEntity) => ['act', 'chapter', 'scene'].includes(entity.type)).toArray() as StructuralEntity[]
    return { book, outline }
  })
  const ordered = orderedBookOutline(bookId, outline)
  const selected = ordered.filter(entity => entity.type === 'chapter' && (!chapterId || entity.id === chapterId))
  if (!selected.length) throw new Error(chapterId ? 'The selected chapter is no longer available.' : 'Add a chapter before exporting this manuscript.')

  const warnings: string[] = []
  const scenesByChapter = new Map<string, ManuscriptScene[]>()
  const selectedIds = new Set(selected.map(chapter => chapter.id))
  // One snapshot for the export prevents two chapters from using different
  // endings and avoids loading every playable history once per exported scene.
  const scenes = ordered.filter(row => row.type === 'scene' && selectedIds.has(row.parentId))
  const continuity = scenes.some(isPlayableMain) ? await readBookContinuity(bookId) : undefined
  for (const scene of scenes) {
    const body = await readBookScene(scene, continuity)
    const siblings = scenesByChapter.get(scene.parentId) ?? []
    if (body.status !== 'ready') {
      const text = sceneGap(body.status)
      warnings.push(`${scene.title} — ${text}`)
      siblings.push({ label: `Visual Novel gap — ${scene.title}`, text })
    } else if (body.format === 'visualNovel') {
      siblings.push({ label: `Visual Novel transcript — ${scene.title}`, text: body.text })
    } else {
      const text = proseText(body.text).replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g, '')
      if (!text.trim()) continue
      siblings.push({ text })
    }
    scenesByChapter.set(scene.parentId, siblings)
  }
  const chapters = selected.map(chapter => ({ title: chapter.title, scenes: scenesByChapter.get(chapter.id) ?? [] }))
  const title = chapterId ? chapters[0].title : book.title
  const filename = (chapterId ? `${book.title} - ${title}` : title).replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'Manuscript'
  const text = format === 'html'
    ? renderHtml(title, chapters, !chapterId)
    : renderMarkdown(title, chapters, !chapterId)
  const type = format === 'html' ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8'
  return { file: new Blob([text], { type }), filename: `${filename}.${format}`, warnings }
}
