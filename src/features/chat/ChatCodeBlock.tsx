import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ElementContent } from 'hast'
import type { ExtraProps } from 'react-markdown'
import { Check, Copy, ImagePlus, WrapText } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'
import { copyChatText } from './DraftRecovery'

const wrapKey = 'arc:chat-code-wrap'
type Actions = { onUseAsImagePrompt: (text: string) => void; onToast: (message: string) => void }
const CodeActions = createContext<(Actions & { wrap: boolean; toggleWrap: () => void }) | null>(null)

export function ChatCodeBlockProvider({ children, onUseAsImagePrompt, onToast }: Actions & { children: ReactNode }) {
  const [wrap, setWrap] = useState(() => {
    try { return localStorage.getItem(wrapKey) !== 'false' } catch { return true }
  })
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === wrapKey || event.key === null) setWrap(event.newValue !== 'false')
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const actions = useMemo(() => ({
    wrap, onUseAsImagePrompt, onToast,
    toggleWrap() {
      setWrap(!wrap)
      try { localStorage.setItem(wrapKey, String(!wrap)) } catch { /* Keep the choice in this view. */ }
    },
  }), [wrap, onUseAsImagePrompt, onToast])
  return <CodeActions.Provider value={actions}>{children}</CodeActions.Provider>
}

// Find may split the code into text and <mark> nodes. Keep the original spacing.
function plainText(node: ElementContent): string {
  if (node.type === 'text') return node.value
  return node.type === 'element' ? node.children.map(plainText).join('') : ''
}

export function ChatCodeBlock({ node, children }: ExtraProps & { children?: ReactNode }) {
  const actions = useContext(CodeActions)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  if (!actions || !node) return <pre>{children}</pre>

  const code = node.children[0]
  const classes = code?.type === 'element' ? code.properties.className : undefined
  const language = Array.isArray(classes) && classes.find(name => String(name).startsWith('language-'))
  // Markdown appends one newline to nonempty code. Never trim the writer's text.
  const text = plainText(node).replace(/\n$/, '')
  async function copy() {
    try {
      await copyChatText(text)
      setCopied(true)
    } catch {
      actions?.onToast('Could not copy this code block to the clipboard.')
    }
  }
  return <div className="chat-code-block" data-wrap={actions.wrap}>
    <div className="chat-code-actions" role="group" aria-label="Code block actions">
      {language && <span>{String(language).slice('language-'.length)}</span>}
      <IconButton aria-label="Soft wrap" aria-pressed={actions.wrap} onClick={actions.toggleWrap}><WrapText /></IconButton>
      <IconButton aria-label={copied ? 'Copied code' : 'Copy code'} title={copied ? 'Copied' : 'Copy'}
        disabled={!text} onClick={copy}>{copied ? <Check /> : <Copy />}</IconButton>
      <IconButton aria-label="Use as image prompt" disabled={!text.trim()} onClick={() => actions.onUseAsImagePrompt(text)}><ImagePlus /></IconButton>
    </div>
    <pre>{children}</pre>
  </div>
}
