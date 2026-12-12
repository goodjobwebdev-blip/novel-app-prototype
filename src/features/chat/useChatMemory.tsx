import { useEffect, useMemo, useRef, useState } from 'react'
import { activeMemory, createMemory, historyTokens, memoryCutoff } from './chat-memory'
import { generateChatMemory } from './chat-memory-generation'
import { MemoryDialog } from './ChatMemory'
import { captureCharacterFrame } from './character-chat'
import { saveChatMemory, updateChat, type ChatEntity, type ChatMessageEntity } from './chat-service'

export async function summarizeEarlier(chat: ChatEntity, messages: ChatMessageEntity[], count: number, signal: AbortSignal, incremental: boolean) {
  const prior = incremental ? activeMemory(messages, chat.chatMemory) : undefined
  if (chat.character) await captureCharacterFrame(chat, messages)
  signal.throwIfAborted()
  const text = await generateChatMemory(chat, messages.slice(prior?.count ?? 0, count), prior?.text, signal)
  signal.throwIfAborted()
  return createMemory(messages, count, text)
}

type Editor = {
  source: ChatEntity
  history: ChatMessageEntity[]
  count: number
  text: string
  saved: boolean
  busy: boolean
  error?: string
}

export function useChatMemory(chat: ChatEntity | null, messages: ChatMessageEntity[], closeSettings: () => void,
  onSaved: (chat: ChatEntity) => void, onToast: (message: string) => void) {
  const [editor, setEditor] = useState<Editor>()
  const operation = useRef<AbortController | null>(null)
  const memory = useMemo(() => activeMemory(messages, chat?.chatMemory), [messages, chat?.chatMemory])
  const cutoff = useMemo(() => memoryCutoff(messages), [messages])
  const canCompress = cutoff > (memory?.count ?? 0)
  function close() {
    operation.current?.abort()
    operation.current = null
    setEditor(undefined)
  }
  useEffect(() => {
    setEditor(undefined)
    return () => operation.current?.abort()
  }, [chat?.id])

  async function generate(edit: Editor, incremental: boolean) {
    operation.current?.abort()
    const { signal } = operation.current = new AbortController()
    setEditor({ ...edit, busy: true, error: undefined })
    try {
      const result = await summarizeEarlier(edit.source, edit.history, edit.count, signal, incremental)
      if (!signal.aborted) setEditor({ ...edit, busy: false, text: result.text, saved: false, error: undefined })
    } catch (error) {
      if (!signal.aborted) setEditor({ ...edit, busy: false, error: error instanceof Error ? error.message : 'Summary generation failed.' })
    }
  }

  function open(view: boolean) {
    if (!chat || (view ? !memory : !canCompress)) return
    closeSettings()
    const edit = { source: chat, history: messages, count: view && memory ? memory.count : cutoff,
      text: view && memory ? memory.text : '', saved: view, busy: false }
    if (view) setEditor(edit)
    else void generate(edit, true)
  }

  async function commit(edit: Editor, disable = false) {
    if (edit.busy) return
    const { signal } = operation.current = new AbortController()
    setEditor({ ...edit, busy: true })
    try {
      const next = await saveChatMemory(edit.source, disable ? undefined : createMemory(edit.history, edit.count, edit.text))
      onSaved(next)
      if (!signal.aborted) close()
    } catch (error) {
      if (!signal.aborted) setEditor({ ...edit, error: error instanceof Error ? error.message : 'Could not save chat memory.' })
    }
  }

  const dialog = editor && editor.source.id === chat?.id && <MemoryDialog
    count={editor.count} text={editor.text} saved={editor.saved} error={editor.error} busy={editor.busy}
    before={historyTokens(editor.history, editor.saved ? undefined : memory)}
    after={historyTokens(editor.history, editor)}
    onChange={text => setEditor({ ...editor, text })} onClose={close}
    onSave={() => void commit(editor)}
    onDisable={memory ? () => void commit(editor, true) : undefined}
    onRegenerate={() => void generate(editor, false)} />

  return { dialog, memory, canCompress, onView: memory ? () => open(true) : undefined,
    onCompress: () => open(false),
    onAuto: (enabled: boolean) => {
      if (chat) void updateChat(chat.id, { autoCompressHistory: enabled }).then(onSaved).catch(() => onToast('Could not update automatic compression.'))
    },
  }
}
