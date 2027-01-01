import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LITELLM_BASE_URL, switchProviderProfile } from '../src/features/settings/provider-profiles.ts'
const initialAiSettings = { provider: 'nanogpt', baseUrl: 'https://nano-gpt.com/api/v1', codexModel: '', codexEffectiveContextLimit: '' }
test('provider profiles isolate credentials and restore model choices after a persistence round trip', () => {
  const original = { ...initialAiSettings, apiKey: 'nano-test-key', mainModel: 'writer', supportModel: 'helper', chatModel: 'assistant', chatModelContextLength: 64000, mainModelContextLength: 32000, mainEffectiveContextLimit: '16k' }
  const openai = switchProviderProfile(original, 'openai')
  assert.equal(openai.apiKey, '')
  assert.equal(openai.mainModel, '')
  assert.equal(openai.chatModel, '')
  assert.equal(openai.chatModelContextLength, undefined)
  assert.equal(openai.mainModelContextLength, undefined)
  const configured = { ...openai, apiKey: 'openai-test-key', mainModel: 'second-writer' }
  const restored = switchProviderProfile(JSON.parse(JSON.stringify(configured)), 'nanogpt')
  assert.equal(restored.apiKey, original.apiKey)
  assert.equal(restored.mainModel, 'writer')
  assert.equal(restored.supportModel, 'helper')
  assert.equal(restored.chatModel, 'assistant')
  assert.equal(restored.chatModelContextLength, 64000)
  assert.equal(restored.mainModelContextLength, 32000)
  assert.equal(restored.mainEffectiveContextLimit, '16k')
  assert.equal(switchProviderProfile(restored, 'openai').apiKey, 'openai-test-key')
  assert.equal(switchProviderProfile(restored, 'fake').apiKey, '')
  assert.equal(original.providerProfiles, undefined)
})

test('LiteLLM starts with the hosted default and preserves its URL, key, and models independently', () => {
  const original = { ...initialAiSettings, apiKey: 'nano-key', mainModel: 'nano-writer', supportModel: 'nano-helper', chatModel: 'nano-chat' }
  const litellm = switchProviderProfile(original, 'litellm')
  assert.equal(litellm.baseUrl, DEFAULT_LITELLM_BASE_URL)
  assert.equal(litellm.apiKey, '')
  const configured = { ...litellm, baseUrl: 'https://gateway.example/v1', prunaGatewayUrl: 'https://gateway.example/integrations/pruna', apiKey: 'virtual-key', mainModel: 'llm-writer', supportModel: 'llm-helper', chatModel: 'llm-chat' }
  const nano = switchProviderProfile(configured, 'nanogpt')
  assert.equal(nano.prunaGatewayUrl, undefined)
  assert.equal(nano.providerProfiles.litellm.prunaGatewayUrl, configured.prunaGatewayUrl)
  assert.equal(nano.apiKey, 'nano-key')
  assert.equal(nano.mainModel, 'nano-writer')
  const restored = switchProviderProfile(JSON.parse(JSON.stringify(nano)), 'litellm')
  assert.equal(restored.baseUrl, 'https://gateway.example/v1')
  assert.equal(restored.prunaGatewayUrl, configured.prunaGatewayUrl)
  assert.equal(restored.apiKey, 'virtual-key')
  assert.equal(restored.mainModel, 'llm-writer')
  assert.equal(restored.supportModel, 'llm-helper')
  assert.equal(restored.chatModel, 'llm-chat')
})

test('legacy provider profiles clear the outgoing Chat choice', () => {
  const switched = switchProviderProfile({
    ...initialAiSettings, chatModel: 'assistant', chatModelContextLength: 64000,
    apiKey: 'outgoing-key', providerProfiles: { openai: { mainModel: 'legacy-writer' } },
  }, 'openai')
  assert.equal(switched.apiKey, '')
  assert.equal(switched.baseUrl, 'https://api.openai.com/v1')
  assert.equal(switched.chatModel, '')
  assert.equal(switched.chatModelContextLength, undefined)
})

test('role routing keeps model IDs and isolates connection keys, including cleared and missing providers', async () => {
  const { forTextRole, effectiveProvider, normalizeRoleProviders } = await import('../src/features/settings/provider-profiles.ts')
  const settings = {
    provider: 'novelai', apiKey: '', mainModel: 'glm-4-6', supportModel: 'helper', chatModel: 'tool-model', codexModel: '', characterModel: '',
    providerProfiles: { novelai: { apiKey: 'inactive-old-key' }, openrouter: { apiKey: 'router-key', mainModel: 'other' } },
    roleProviders: { chat: 'openrouter', codex: 'openrouter', support: 'openai' },
  }
  const chat = forTextRole(settings, 'chat')
  assert.equal(chat.provider, 'openrouter')
  assert.equal(chat.apiKey, 'router-key')
  assert.equal(chat.baseUrl, 'https://openrouter.ai/api/v1')
  assert.equal(chat.mainModel, 'glm-4-6')
  assert.equal(forTextRole(settings, 'support').apiKey, '')
  assert.equal(forTextRole(settings, 'codex').apiKey, '')
  assert.equal(effectiveProvider(settings, 'codex'), 'novelai')
  assert.equal(effectiveProvider({ ...settings, codexModel: 'specific' }, 'codex'), 'openrouter')
  assert.equal(effectiveProvider({ ...settings, roleProviders: { main: 'openai' } }, 'character'), 'openai')
  assert.equal(settings.provider, 'novelai')
  assert.throws(() => normalizeRoleProviders({ chat: { apiKey: 'bad' } }), /Invalid/)
  assert.throws(() => normalizeRoleProviders({ main: 'unsupported' }), /Invalid/)
  assert.throws(() => normalizeRoleProviders({ apiKey: 'openrouter' }), /Invalid/)
})
