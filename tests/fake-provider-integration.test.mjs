import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isTextProvider, textProviders } from '../src/features/settings/provider-profiles.ts'

const aiSettings = readFileSync(new URL('../src/shared/ai/ai-settings.ts', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8')
const profiles = readFileSync(new URL('../src/features/settings/SettingsProfilesPanel.tsx', import.meta.url), 'utf8')
const workspace = readFileSync(new URL('../src/app/Workspace.tsx', import.meta.url), 'utf8')
const chatApi = readFileSync(new URL('../src/features/chat/chat-api.ts', import.meta.url), 'utf8')
const chatService = readFileSync(new URL('../src/features/chat/chat-service.ts', import.meta.url), 'utf8')
const chatFeature = readFileSync(new URL('../src/features/chat/ChatFeature.tsx', import.meta.url), 'utf8')
const autotitle = readFileSync(new URL('../src/features/writing/autotitle-service.ts', import.meta.url), 'utf8')
const textProvider = readFileSync(new URL('../src/shared/ai/text-provider.ts', import.meta.url), 'utf8')

test('Fake is a text-only provider and clears text connection credentials in normalized settings', () => {
  assert.match(aiSettings, /export type AiProvider = [^\n]*'fake'/)
  assert.match(aiSettings, /function textProviderSupportsGeneration[^}]*return isTextProvider\(provider\)/)
  assert.equal(isTextProvider('fake'), true)
  assert.match(aiSettings, /export type SpeechProvider = 'nanogpt'/)
  assert.match(aiSettings, /apiKey: value\?\.provider === 'fake' \? ''/)
  assert.match(aiSettings, /baseUrl: value\?\.provider === 'fake' \? ''/)
  assert.match(aiSettings, /settings\.provider === 'fake'.*settings\.mainModel\.trim\(\) === 'fake\/test'/s)
})

test('AI settings expose one local Fake model without credentials and retain local-only status and trace controls', () => {
  assert.equal(textProviders.fake, 'Fake (testing)')
  assert.match(app, /settings\.provider === 'fake' \? \{ models: \[FAKE_PROVIDER_MODEL\] \}/)
  assert.match(app, /if \(requestSettings\.provider === 'fake'\) \{[\s\S]*publish\(\[FAKE_PROVIDER_MODEL\]\)[\s\S]*No network request was made/)
  assert.match(profiles, /\(editedProvider === 'compatible' \|\| editedProvider === 'litellm'\) && <Input[\s\S]*'Endpoint URL'/)
  assert.match(profiles, /editedProvider !== 'fake' && <Input label=\{`API key for \$\{providers\[editedProvider\]\}`\}/)
  assert.match(profiles, /editedProvider === 'fake' && <>[\s\S]*<div className="status success" role="note">[\s\S]*No text-AI network request is sent\./)
  assert.match(profiles, /<Disclosure[^>]*aria-label="Fake provider request trace"/)
  assert.match(profiles, /Session only · last 20 requests\./)
  assert.match(profiles, /<Button[\s\S]*disabled=\{!fakeTrace\.length\}[\s\S]*onClick=\{clearFakeProviderTrace\}[\s\S]*>Clear trace<\/Button>/)
})

test('Story, Codex, and Summary use the shared text provider boundary and diagnostics serialize that same message representation', () => {
  assert.match(workspace, /fetchTextProviderModelContextLength/)
  assert.match(workspace, /const normalizedRequestText = textProviderRequestText\(\{ systemPrompt, contextMessage, userMessage, messages \}\)/)
  assert.match(workspace, /streamTextProviderCompletion\(\{[\s\S]*task: isCodex \? 'codex' : 'story'/)
  assert.match(workspace, /streamTextProviderCompletion\(\{[\s\S]*task: 'summary'/)
  assert.match(textProvider, /return JSON\.stringify\(\{ messages: textProviderMessages\(request\) \}\)/)
  assert.match(textProvider, /nanoGPTCompletionMessages\(request\)/)
})

test('Autotitle accepts LiteLLM and Fake through the shared text provider boundary', () => {
  assert.match(autotitle, /textProviderSupportsGeneration\(settings\.provider\)/)
  assert.match(autotitle, /fetchTextProviderModelContextLength/)
  assert.match(autotitle, /streamTextProviderCompletion\(\{[\s\S]*task: 'autotitle'/)
})

test('Chat loads Fake locally, skips key validation, and dispatches Fake before any fetch', () => {
  assert.match(chatService, /if \(settings\.provider === 'fake'\) return \[\{ \.\.\.FAKE_PROVIDER_MODEL \}\]/)
  assert.match(chatFeature, /settings\.provider !== 'fake' && !settings\.apiKey\.trim\(\)/)
  const fakeBranch = chatApi.indexOf("if (request.provider === 'fake')")
  const networkFetch = chatApi.indexOf('const response = await fetchCompletionResponse(')
  assert.ok(fakeBranch >= 0 && networkFetch > fakeBranch)
  assert.match(chatApi, /const providerMessages = request\.messages[\s\S]*streamFakeProvider\(\{[\s\S]*messages: providerMessages,[\s\S]*tools: request\.tools,[\s\S]*thinking: request\.thinking/)
  assert.doesNotMatch(chatApi, /cacheFriendlyMessages|reorderSelectedBookContext/)
})

test('LiteLLM routes Story, Codex, and Summary through the shared OpenAI-compatible chat transport', () => {
  const branch = textProvider.match(/if \(([^{}]+)\) \{\s*return streamChatCompletion\(\{/m)
  assert.ok(branch)
  for (const provider of ['litellm', 'novelai', 'openai', 'openrouter', 'compatible']) {
    assert.ok(branch[1].includes("request.provider === '" + provider + "'"), provider)
  }
  assert.match(textProvider, /messages: textProviderMessages\(request\) as ChatCompletionMessage\[\]/)
  assert.match(workspace, /textProviderSupportsGeneration\(settings\.provider\)/)
})
