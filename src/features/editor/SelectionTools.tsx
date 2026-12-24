import { useLayoutEffect, useRef, useState } from 'react'
import type { EditorSelectionInfo, EditorSelectionSnapshot } from './MarkdownEditor'
import { validDescription } from '../placeholders/placeholders'
import { quickTools, selectionWordCount, type QuickTool } from '../writing/quick-tools'

export default function SelectionTools({ selection, open, onAsk, captureIllustration, onConvertPlaceholder, allowVoice }: {
  selection: EditorSelectionInfo
  allowVoice?: boolean
  open: (tool: QuickTool) => void
  onAsk?: () => void
  captureIllustration?: () => (() => void) | undefined
  onConvertPlaceholder?: (snapshot: EditorSelectionSnapshot) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const pending = useRef<(() => void) | undefined>(undefined)
  const [expanded, setExpanded] = useState(false)
  const showAsk = !expanded && Boolean(onAsk)
  const showArt = !expanded && Boolean(captureIllustration)
  const [position, setPosition] = useState({ left: selection.rect.left, top: selection.rect.bottom + 10, maxHeight: 240 })
  useLayoutEffect(() => {
    const place = () => {
      const viewport = window.visualViewport
      const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight
      const below = top + height - selection.rect.bottom - 20
      const above = selection.rect.top - top - 20
      const wanted = expanded ? 240 : showArt ? Math.max(50, (element.current?.scrollHeight ?? 0) + 2) : 46
      const useBelow = below >= wanted || below >= above
      const maxHeight = Math.min(wanted, Math.max(showArt ? wanted : 46, useBelow ? below : above), height - 16)
      const measured = Math.min(element.current?.scrollHeight || wanted, maxHeight)
      const toolWidth = element.current?.offsetWidth || (expanded || showAsk ? 204 : 128)
      const y = useBelow ? selection.rect.bottom + 10 : selection.rect.top - measured - 10
      setPosition({ left: Math.max(left + 8, Math.min(selection.rect.left, left + width - toolWidth - 8)),
        top: Math.max(top + 8, Math.min(y, top + height - measured - 8)), maxHeight })
    }
    place()
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => { window.visualViewport?.removeEventListener('resize', place); window.visualViewport?.removeEventListener('scroll', place) }
  }, [selection, expanded, showAsk, showArt])
  useLayoutEffect(() => { setExpanded(false) }, [selection.snapshot.from, selection.snapshot.to, selection.snapshot.revision])
  const words = selectionWordCount(selection.snapshot.text)
  return <div ref={element} className={`selection-tools ${expanded ? 'expanded' : showAsk ? 'has-ask' : ''}${showArt ? ' has-art' : ''}`} role="toolbar" aria-label="Selection tools" style={position} onPointerDown={(event) => { if (event.pointerType === 'mouse') event.preventDefault() }} onKeyDown={event => { if (event.key === 'Escape') { setExpanded(false); element.current?.querySelector('button')?.focus() } }}>
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Close tools' : 'Rewrite…'}</button>
    {showAsk && <button type="button" aria-haspopup="dialog" onClick={onAsk}>Ask Chat</button>}
    {showArt && <button type="button" onPointerDown={event => {
      // Capture before the software keyboard or toolbar changes focus. Only
      // activate on click so a cancelled touch never navigates away.
      event.preventDefault()
      pending.current = captureIllustration?.()
    }} onPointerCancel={() => { pending.current = undefined }} onClick={() => {
      const illustrate = pending.current ?? captureIllustration?.()
      pending.current = undefined
      illustrate?.()
    }}>Illustrate selection</button>}
    {expanded && !selection.protected && onConvertPlaceholder && validDescription(selection.snapshot.text) &&
      <button type="button" onClick={() => onConvertPlaceholder(selection.snapshot)}>Convert to placeholder</button>}
    {expanded && quickTools.filter(tool => tool.kind === 'voice' ? allowVoice :
      !selection.protected && (!tool.maxWords || (words > 0 && words <= tool.maxWords))
    ).map(tool => <button key={tool.id} type="button" aria-haspopup="dialog" onClick={() => open(tool)}>{tool.label}</button>)}
    {expanded && selection.protected && <span>Select prose outside image, comment and beat blocks.</span>}
  </div>
}
