import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context)
  }
  return nextResolve(specifier, context)
} })
const {
  assembleChatGenerationRequest, chatRequestValues, chatWorkspaceInstructionsWarning,
  defaultChatPromptComposition, finalizeChatProviderRequest,
} = await import('../src/features/chat/chat-request.ts')
const context = { summaryContext: '', currentSceneText: '', previousSceneText: '' }
const assemble = (history, extra = {}) => finalizeChatProviderRequest(assembleChatGenerationRequest({
  composition: { systemPrompt: '', predefinedMessages: [] }, book: { title: 'Book' }, context, history, ...extra,
})).messages

const execution = { callId: 'call-1', name: 'propose_book_metadata_update', arguments: '{"title":"The Happy You"}', result: '{"proposal_id":"p1","status":"proposed"}', ok: true }

test('new requests replay persisted assistant tool rounds and matching results in order', () => {
  const failed = { callId: 'call-2', name: 'read_entity', arguments: '{"id":"missing"}', result: '{"error":"Not found"}', ok: false }
  const history = [
    { id: 'u1', role: 'user', content: 'Rename the book' },
    { id: 'a1', role: 'assistant', content: 'I will propose that.', thoughts: 'Saved reasoning', toolExecutions: [execution, failed] },
    { id: 'a2', role: 'assistant', content: 'Please review the proposal.' },
    { id: 'u2', role: 'user', content: 'What did you propose?' },
  ]
  const messages = assemble(history).filter(message => message.role !== 'system')
  assert.deepEqual(messages, [
    { role: 'user', content: 'Rename the book' },
    { role: 'assistant', content: 'I will propose that.', reasoning_content: 'Saved reasoning', tool_calls: [execution, failed].map(item => ({ id: item.callId, type: 'function', function: { name: item.name, arguments: item.arguments } })) },
    { role: 'tool', tool_call_id: 'call-1', content: execution.result },
    { role: 'tool', tool_call_id: 'call-2', content: failed.result },
    { role: 'assistant', content: 'Please review the proposal.' },
    { role: 'user', content: 'What did you propose?' },
  ])
  assert.equal(history[1].toolExecutions[0].result, execution.result)
})

test('application proposal records never become assistant prose and keep current states separate from tool results', () => {
  const history = [{
    id: 'a1', role: 'assistant', content: 'Review these suggestions.', toolExecutions: [execution],
    documentEdits: [{ id: 'd1', entityTitle: 'Opening', status: 'applied', editedValues: { newContent: 'Author revision' } }],
    codexCreations: [{ id: 'c1', title: 'Port', status: 'created' }],
    outlineActions: [{ id: 'o1', action: 'rename', entityTitle: 'Chapter', status: 'rejected' }],
    entityActions: [{ id: 'p1', action: 'update_metadata', entityTitle: 'The Happy You', status: 'proposed' }],
    imageGenerations: [{ id: 'i1', prompt: 'A harbor', status: 'proposed', modelAlias: 'Painter', size: 'square' }],
  }, { id: 'u2', role: 'user', content: 'What happened?' }]
  const messages = assemble(history)
  assert.equal(messages.find(message => message.role === 'assistant').content, 'Review these suggestions.')
  assert.equal(messages.find(message => message.role === 'tool').content, execution.result, 'Original result is not rewritten after approval')
  const record = messages.find(message => message.role === 'system' && message.content.includes('Application-generated proposal state'))
  assert.ok(record, 'Current states are application context, not assistant text')
  assert.match(record.content, /Historical record only/)
  const data = JSON.parse(record.content.slice(record.content.indexOf('\n') + 1))
  assert.equal(data.messageId, 'a1')
  assert.deepEqual(data.documentEdits, [{ id: 'd1', entityTitle: 'Opening', status: 'applied', editedValues: { newContent: 'Author revision' } }])
  assert.equal(data.codexCreations[0].status, 'created')
  assert.equal(data.outlineActions[0].status, 'rejected')
  assert.deepEqual(data.entityActions[0], { id: 'p1', action: 'update_metadata', entityTitle: 'The Happy You', status: 'proposed' })
  assert.equal(data.imageGenerations[0].id, 'i1')
  assert.ok(messages.indexOf(record) > messages.findIndex(message => message.role === 'tool'), 'Do not split a tool-call/result group')
  assert.equal(messages.at(-1).content, 'What happened?')

  const instructions = messages.find(message => message.role === 'system' && message.content.includes('Writing a placeholder'))
  assert.ok(instructions, 'Tool protocol instructions survive an empty editable composition')
  assert.match(instructions.content, /call the appropriate tool/)
  assert.match(instructions.content, /not an applied change/)

  const legacy = assemble([{ ...history[0], toolExecutions: undefined }])
  assert.equal(legacy.some(message => message.tool_calls || message.role === 'tool'), false, 'Never invent native calls for legacy records')
  assert.equal(legacy.find(message => message.role === 'assistant').content, history[0].content)
  assert.ok(legacy.some(message => message.role === 'system' && message.content.includes('"id":"p1"')))
})

test('tool-only rounds survive history assembly and ordinary message text is preserved verbatim', () => {
  const messages = assemble([
    { role: 'assistant', content: '', toolExecutions: [execution] },
    { role: 'assistant', content: 'Literal example: [Entity proposals: Example: rejected]' },
    { role: 'user', content: 'Do not change [Entity proposals: my quotation]', toolExecutions: [execution] },
  ], { tools: [] })
  assert.equal(messages[0].role, 'assistant')
  assert.equal(messages[0].content, null)
  assert.equal(messages[0].tool_calls[0].id, execution.callId)
  assert.equal(messages[1].role, 'tool')
  assert.equal(messages[2].content, 'Literal example: [Entity proposals: Example: rejected]')
  assert.deepEqual(messages[3], { role: 'user', content: 'Do not change [Entity proposals: my quotation]' })
  assert.equal(messages.some(message => message.role === 'system'), false, 'No tool protocol instruction when tools are disabled')
})

test('finalized payload preserves exact chronology and its diagnostic snapshot survives input mutation', () => {
  const normalized = {
    providerMessages: [
      { role: 'system', content: 'Stable prefix' },
      { role: 'user', content: 'Current turn' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read_entity', arguments: '{"id":"scene-1"}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: 'Tool result' },
    ],
    providerTools: [{ type: 'function', function: { name: 'read_entity', description: 'Read one entity', parameters: { type: 'object' } } }],
  }
  const finalized = finalizeChatProviderRequest(normalized)
  const sentBody = JSON.stringify({ messages: finalized.messages, tools: finalized.tools })
  assert.equal(finalized.diagnosticText, sentBody)
  assert.deepEqual(finalized.messages.map((message) => message.role), ['system', 'user', 'assistant', 'tool'])

  normalized.providerMessages[0].content = `${normalized.providerMessages[0].content} hidden transport mutation`
  assert.equal(finalized.messages[0].content, 'Stable prefix')
  assert.equal(finalized.diagnosticText, sentBody)
})

test('Chat sends ordered context once, omits writing-only variables and respects disabled instructions', () => {
  const book = { title: 'Harbor', responseLength: 'WRITING ONLY' }
  const sources = {
    ...context, summaryContext: 'Earlier story', currentSceneText: 'At sea', previousSceneText: 'Fallback',
    automaticCodexContext: 'North star', automaticSources: [{ sourceId: 'star', content: 'North star' }],
    additionalSources: [{ sourceId: 'star', content: 'Duplicate' }, { sourceId: 'note', content: 'A chart' }],
  }
  const values = chatRequestValues(book, sources)
  for (const name of ['scene.before_cursor', 'scene.after_cursor', 'response.length']) assert.equal(Object.hasOwn(values, name), false)
  assert.equal(values['scene.previous_text'], '')
  assert.equal(chatRequestValues(book, { ...sources, currentSceneText: '' })['scene.previous_text'], 'Fallback')
  const composition = structuredClone(defaultChatPromptComposition)
  const history = [{ id: 'turn', role: 'user', content: 'Where next?' }]
  const request = assembleChatGenerationRequest({ composition, book, context: sources, history })
  assert.deepEqual(request.parts.slice(0, 4).map(part => part.name), ['System prompt', 'Workspace tools', 'Book', 'Book context'])
  assert.equal(request.parts.at(-1).ownership, 'current-turn')
  const text = request.providerMessages[3].content
  assert.match(text, /Earlier story[\s\S]*At sea[\s\S]*North star[\s\S]*A chart/)
  assert.doesNotMatch(text, /Duplicate|Fallback|WRITING ONLY/)
  assert.ok(request.providerTools.length)
  assert.equal(chatWorkspaceInstructionsWarning(composition), '')
  composition.predefinedMessages[0].enabled = false
  assert.ok(chatWorkspaceInstructionsWarning(composition))
  const without = assemble(history, { composition, book, context: sources })
  assert.ok(!without.some(message => message.content === request.providerMessages[1].content))
})
