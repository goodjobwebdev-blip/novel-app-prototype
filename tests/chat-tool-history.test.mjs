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
const { assembleChatGenerationRequest, finalizeChatProviderRequest } = await import('../src/features/chat/chat-request.ts')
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
