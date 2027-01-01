import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'

import { renderToStaticMarkup } from 'react-dom/server'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://arc.test', pretendToBeVisual: true })
for (const key of ['window', 'document', 'localStorage', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'MutationObserver', 'CustomEvent', 'Event', 'Node', 'Window', 'Text', 'Range']) globalThis[key] = dom.window[key]
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = clearTimeout
globalThis.getComputedStyle = window.getComputedStyle
window.Range.prototype.getClientRects = () => []
window.Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
window.confirm = () => true
const { createRoot } = await import('react-dom/client')
const compiled = await build({
  stdin: { contents: `export { VisualNovelProfileControls } from './src/features/settings/VisualNovelProfileControls.tsx'; export { IllustrationOptions } from './src/features/visual-novel/media/IllustrationOptions.tsx'; export { default as App } from './src/app/App.tsx'; export { default as Panel, BookProfilesPanel, profileLabels, profileCatalogSettings, withoutProfileCredentials } from './src/features/settings/SettingsProfilesPanel.tsx'; export { UiSettingsPanel } from './src/features/settings/UiSettingsPortal.tsx'; export * as profiles from './src/features/settings/settings-profiles.ts'; export * as ai from './src/shared/ai/ai-settings.ts'; export * as ui from './src/features/settings/ui-settings.ts'; export * as media from './src/features/images/image-settings.ts'; export * as persistence from './src/data/persistence.ts'; export * as chats from './src/features/chat/chat-service.ts'; export * as catalog from './src/shared/ai/model-catalog.ts'; export * as fake from './src/shared/ai/fake-provider.ts';`, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react-dom', 'react-dom/client', 'react-dom/server'], jsx: 'automatic', loader: { '.css': 'empty' },
})
const module = { exports: {} }
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
const { App, Panel, VisualNovelProfileControls, BookProfilesPanel, profileLabels, UiSettingsPanel, profiles, ai, ui, media, persistence, chats, catalog, fake, profileCatalogSettings, withoutProfileCredentials } = module.exports
await persistence.ensurePrototypeSeed('demo')
const fixture = await persistence.createBook(ai.initialAiSettings, 'Linked test book')
const library = () => profiles.loadSettingsProfiles()
const profile = id => library().profiles.find(item => item.id === id)
const defaults = profiles.defaultBookProfileSelections
const delay = () => new Promise(resolve => setTimeout(resolve, 15))
async function settle() { await act(async () => { await delay(); await delay() }) }
async function waitForProfileUsage(host) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const summary = host.querySelector('details.profile-usage summary')
    if (summary) return summary.textContent.trim()
    if (host.querySelector('.profile-header-meta [role="alert"]')) break
    await act(async () => { await delay() })
  }
  assert.fail(`Linked-book usage did not finish loading: ${host.querySelector('.profile-header-meta')?.textContent ?? 'Missing profile metadata'}`)
}
async function waitForProfileSave(host) {
  // Saving checks linked Books asynchronously. Observe completion before reading the profile.
  const saveStatus = () => host.querySelector('.profile-save-bar [role="status"]')?.textContent
  for (let attempt = 0; attempt < 200 && saveStatus() === 'Saving…'; attempt++) {
    await act(async () => { await delay() })
  }
  assert.equal(saveStatus(), 'Saved', host.querySelector('.settings-profiles-panel > [role="alert"]')?.textContent ?? 'Profile save did not finish')
}
async function mount(t, Component, props = {}) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  t.after(cleanup)
  let closed = false
  async function cleanup() {
    if (closed) return
    closed = true
    try { await act(async () => root.unmount()) } finally { host.remove() }
  }
  await act(async () => { root.render(React.createElement(Component, props)); await delay() })
  await settle()
  return { host, root, close: cleanup }
}
function button(host, label) {
  const found = [...host.querySelectorAll('button')].find(element => element.textContent.trim() === label)
  assert.ok(found, `Missing button: ${label}`)
  return found
}
async function click(element) { await act(async () => { element.click(); await delay() }); await settle() }
async function key(element, value) {
  assert.ok(element, `Missing keyboard target for ${value}`)
  await act(async () => { element.dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })); await delay() })
  await settle()
}
async function openProfileMenu(host) {
  const trigger = host.querySelector('button[aria-label="Actions for profile"]')
  assert.ok(trigger, 'Missing profile Actions trigger')
  if (trigger.getAttribute('aria-expanded') !== 'true') await click(trigger)
  const menu = document.body.querySelector('[role="menu"][aria-label="Actions for profile"]')
  assert.ok(menu, 'Missing body-portaled profile menu after opening Actions')
  assert.equal(host.contains(menu), false)
  return menu
}
async function profileAction(host, label) {
  const menu = await openProfileMenu(host)
  const action = button(menu, label)
  assert.equal(action.getAttribute('role'), 'menuitem')
  assert.equal(action.disabled, false, `${label} should be available`)
  await click(action)
  assert.equal(Boolean(document.body.querySelector('[role="menu"][aria-label="Actions for profile"]')), false)
}
async function openRename(host) {
  await profileAction(host, 'Rename')
  const input = field(host, 'Profile name')
  assert.ok(input.closest('.profile-management-fields'), 'Rename belongs to inline management fields')
  return input
}
function assertNoManagementFields(host) {
  assert.equal(Boolean(host.querySelector('.profile-management-fields')), false)
  assert.equal([...host.querySelectorAll('label')].some(label => /^(?:Profile name|New profile name)$/.test(label.querySelector('.arc-field__label')?.textContent.trim() ?? label.textContent.trim())), false)
}
function assertBreadcrumbs(host, expected) {
  const nav = host.querySelector('nav.settings-breadcrumbs[aria-label="Settings location"]')
  assert.ok(nav, 'Missing accessible Settings location breadcrumb')
  const items = [...nav.querySelectorAll('ol > li')]
  assert.equal(JSON.stringify(items.map(item => item.textContent.trim())), JSON.stringify(expected))
  assert.equal(items.at(-1)?.getAttribute('aria-current'), 'page')
  assert.equal(items.slice(0, -1).some(item => item.hasAttribute('aria-current')), false)
}
function field(host, label) {
  const found = [...host.querySelectorAll('label')].find(element => element.textContent.includes(label))
  assert.ok(found, `Missing field: ${label}`)
  return found.querySelector('input, select, textarea')
}
async function change(element, value) {
  const prototype = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    await delay()
  })
}
const panelProps = extra => ({ section: 'ai', renderEditor: () => React.createElement('p', null, 'Controlled model editor'), application: null, sync: null, ...extra })
function assertNoActiveTextProvider(host) {
  assert.equal([...host.querySelectorAll('.arc-field__label')].some(label => label.textContent.trim() === 'Active text provider'), false)
  assert.equal(host.querySelectorAll('.text-provider-controls').length, 0)
}
function preserveLocalStorage(t, getMounted) {
  const entries = Array.from({ length: localStorage.length }, (_, index) => {
    const key = localStorage.key(index)
    return [key, localStorage.getItem(key)]
  })
  t.after(async () => {
    try { await getMounted()?.close() }
    finally {
      localStorage.clear()
      for (const [key, value] of entries) localStorage.setItem(key, value)
    }
  })
}

for (const conflict of [false, true]) {
  test(`B6: defaults save ${conflict ? 'rejects same-field conflict' : 'preserves unedited other-tab defaults'}`, async t => {
    let mounted
    preserveLocalStorage(t, () => mounted)
    const text = profiles.createSettingsProfile('text', 'Draft text default')
    const otherText = profiles.createSettingsProfile('text', 'Other tab text default')
    const image = profiles.createSettingsProfile('image', 'Other tab image default')
    mounted = await mount(t, Panel, panelProps({ section: 'application' }))
    await change(field(mounted.host, 'Default Text models'), text.id)
    await act(async () => { profiles.setDefaultSettingsProfile(conflict ? 'text' : 'image', conflict ? otherText.id : image.id) })
    await settle()
    await click(button(mounted.host, 'Save defaults'))
    assert.equal(library().defaults.image, conflict ? field(mounted.host, 'Default Images').value : image.id)
    assert.equal(library().defaults.text, conflict ? otherText.id : text.id)
    if (conflict) {
      assert.match(mounted.host.querySelector('[role="alert"]')?.textContent ?? '', /changed.*another|conflict/i)
      assert.equal(field(mounted.host, 'Default Text models').value, text.id)
    } else assert.equal(button(mounted.host, 'Save defaults').disabled, true)
    await mounted.close()
  })
}

test('book Profiles renders twelve live selections and Edit links, without detailed editors or credentials', () => {
  const html = renderToStaticMarkup(React.createElement(BookProfilesPanel, { library: library(), selections: defaults(), busy: false, error: '', onChange() {}, onEdit() {}, onRetry() {} }))
  assert.equal((html.match(/<select/g) || []).length, 12)
  for (const kind of ['text', 'story', 'codex', 'summary', 'tts', 'stt', 'image', 'video', 'ui', 'visualNovel', 'vnPrompt', 'vnImagePrompt']) {
    assert.ok(html.includes(`aria-label="Edit ${profileLabels[kind]} profile"`), `Missing book assignment for ${kind}`)
  }
  assert.equal((html.match(/aria-label="Edit [^"]+ profile"/g) || []).length, 12)
  assert.match(html, /snapshot this book/)
  assert.doesNotMatch(html, /type="password"|Exact model ID|textarea|Chat prompt preset|Character chat prompt preset/)
})

test('App book navigation is only Profiles and Context; Home, Global Settings and Close remain adjacent', async (t) => {
  let globalSettingsOpened = 0
  const mounted = await mount(t, App, { book: { id: fixture.book.id, title: fixture.book.title }, onHome() {}, onBack() {}, onGlobalSettings() { globalSettingsOpened++ } })
  assert.equal([...mounted.host.querySelectorAll('.settings-rail nav button')].map(item => item.textContent.trim()).join('|'), 'Profiles|Context')
  const header = mounted.host.querySelector('.rail-header')
  assert.equal([...header.querySelectorAll('button')].map(item => item.getAttribute('aria-label')).join('|'), 'Back to library|Global Settings|Close settings')
  const globalSettings = header.querySelector('button[aria-label="Global Settings"]')
  assert.equal(globalSettings.textContent.trim(), '')
  assert.equal(globalSettings.title, 'Global Settings')
  assert.equal(globalSettings.disabled, false)
  assert.ok(globalSettings.querySelector('svg.lucide-settings[aria-hidden="true"]'), 'Global Settings uses a decorative settings gear icon')
  await click(globalSettings)
  assert.equal(globalSettingsOpened, 1)
  await mounted.close()
})

test('global App navigation, last-book return, and prompt deep links select the exact profile', async (t) => {
  const custom = profiles.createSettingsProfile('summary', 'Summary deep link')
  const mounted = await mount(t, App, { initialProfileId: custom.id, lastBookTitle: 'Last Book', onLastBook() {}, onHome() {} })
  assert.equal([...mounted.host.querySelectorAll('.settings-rail nav button')].map(item => item.textContent.trim()).join('|'), 'AI|UI|Application|Sync')
  assert.ok(button(mounted.host, 'Back to last book · Last Book'))
  assert.equal(field(mounted.host, 'Profile / preset').value, custom.id)
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Writing', profileLabels.summary, custom.name])
  assert.ok(mounted.host.querySelector('.response-length-setting'))
  assert.equal(Boolean(mounted.host.querySelector('.models-card')), false)
  await mounted.close()
})

test('global settings groups breadcrumbs and compact return actions in one scope card', async (t) => {
  let returned = 0
  const mounted = await mount(t, App, { lastBookTitle: 'Last Book', onLastBook() { returned++ } })
  const card = mounted.host.querySelector('.settings-global-scope')
  assert.ok(card, 'Global breadcrumbs need a bordered scope card like book settings')
  assert.ok(card.querySelector('.settings-breadcrumbs'))
  const returns = card.querySelector('.global-settings-return')
  assert.ok(returns, 'Return actions belong below breadcrumbs inside the card')
  assert.equal(card.firstElementChild.className, 'settings-breadcrumbs')
  const action = button(returns, 'Back to last book · Last Book')
  assert.ok(action.classList.contains('settings-return-link'))
  assert.equal(action.classList.contains('arc-button'), false)
  await click(action)
  assert.equal(returned, 1)
  await mounted.close()
})

test('global settings without a book still has a scope card but no empty return row', async (t) => {
  const mounted = await mount(t, App)
  assert.ok(mounted.host.querySelector('.settings-global-scope .settings-breadcrumbs'))
  assert.equal(mounted.host.querySelector('.global-settings-return'), null)
  await mounted.close()
})

test('book-origin global settings keeps both return actions inside the breadcrumb card', async (t) => {
  const mounted = await mount(t, App, { book: { id: fixture.book.id, title: fixture.book.title }, onBack() {} })
  await click(mounted.host.querySelector('[aria-label="Edit Text models profile"]'))
  const card = mounted.host.querySelector('.settings-global-scope')
  assert.ok(card)
  assert.equal(card.querySelectorAll('.settings-return-link').length, 2)
  await click(button(card, `Back to Profiles · ${fixture.book.title}`))
  assert.ok(mounted.host.querySelector('.settings-book-scope'))
  assert.equal(mounted.host.querySelector('.settings-global-scope'), null)
  await mounted.close()
})

test('Writing and Chat share one text profile and split its six roles, caps and prompt selections', async (t) => {
  const mounted = await mount(t, App)
  const id = field(mounted.host, 'Profile / preset').value
  assert.equal(mounted.host.querySelectorAll('.model-role-setting').length, 4)
  assert.ok(mounted.host.querySelector('#main-model-heading').closest('section').textContent.includes('Story / Main context cap'))
  assert.ok(mounted.host.querySelector('#codex-model-heading').closest('section').textContent.includes('Codex model context cap'))
  await click(button(mounted.host, 'Chat'))
  assert.equal(field(mounted.host, 'Profile / preset').value, id)
  assert.equal(mounted.host.querySelectorAll('.model-role-setting').length, 2)
  assert.ok(field(mounted.host, 'Chat prompt preset'))
  assert.ok(field(mounted.host, 'Character chat prompt preset'))
  assert.equal(Boolean(mounted.host.querySelector('[aria-label="Text reveal speed"]')), false)
  assert.ok(![...mounted.host.querySelectorAll('label')].some(label => label.textContent.includes('Custom reveal speed')), 'Reveal speed controls belong to the UI profile')
  assert.equal(Boolean(mounted.host.querySelector('input[type="password"]')), false)
  await mounted.close()
})

test('Active text provider belongs beside Reload in Text models, not other models, prompts, UI or Connections', async (t) => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'fake', apiKey: '', baseUrl: '' })
  mounted = await mount(t, App)
  const card = mounted.host.querySelector('.models-card')
  const controls = card.querySelector('.text-provider-controls')
  assert.ok(controls, 'Text Models owns the provider/reload controls')
  assert.ok(card.querySelector('.card-heading').nextElementSibling === controls, 'Provider/reload controls directly follow the Models heading')
  assert.ok(controls.contains(field(card, 'Active text provider')), 'The active-provider selector is inside the Models controls')
  assert.ok(controls.contains(button(card, 'Reload model list')), 'Reload sits beside the provider selector, not after the roles')
  assert.equal([...mounted.host.querySelectorAll('.arc-field__label')].filter(label => label.textContent.trim() === 'Active text provider').length, 1)
  assert.equal([...card.querySelectorAll('button')].filter(item => item.textContent.trim() === 'Reload model list').length, 1)
  assert.equal(controls.nextElementSibling?.getAttribute('role'), 'status')
  assert.ok(controls.nextElementSibling?.nextElementSibling?.classList.contains('model-role-settings'), 'Catalog status precedes the model roles')
  assert.match(controls.textContent, /(?:all|every) text profiles?/i)
  assert.match(controls.textContent, /roles/i)
  assert.match(controls.textContent, /existing chats/i)
  assert.match(controls.textContent, /Connections/)
  assert.equal(card.querySelectorAll('input[type="password"]').length, 0)
  const groups = {
    Speech: ['tts', 'stt'], Media: ['image', 'video'], Writing: ['text', 'story', 'codex', 'summary'],
    Chat: ['text', 'chat', 'character'], 'Visual Novel': ['visualNovel', 'vnPrompt', 'vnImagePrompt'],
  }
  for (const [task, kinds] of Object.entries(groups)) {
    await click(button(mounted.host, task))
    assert.deepEqual([...field(mounted.host, 'Edit settings').options].map(option => option.value), kinds)
    for (const kind of kinds) {
      await change(field(mounted.host, 'Edit settings'), kind)
      assert.equal(field(mounted.host, 'Edit settings').value, kind)
      if (kind === 'text') assert.ok(field(mounted.host, 'Active text provider'))
      else assertNoActiveTextProvider(mounted.host)
    }
  }
  await click(button(mounted.host, 'Connections'))
  assertNoActiveTextProvider(mounted.host)
  assert.ok(field(mounted.host, 'Connection provider'))
  assert.equal(ai.loadAiSettings().provider, 'fake')
  await click(button(mounted.host, 'UI'))
  assert.ok(field(mounted.host, 'UI profile'))
  assertNoActiveTextProvider(mounted.host)
})

test('NovelAI output limits belong to the selected text profile and leave the context cap unchanged', async t => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'novelai', apiKey: 'test-only-novelai-key' })
  const first = profiles.createSettingsProfile('text', 'Long NovelAI replies')
  profiles.saveSettingsProfile({ ...first, settings: { ...first.settings, mainModel: 'glm-4-6', mainEffectiveContextLimit: '8192' } })
  mounted = await mount(t, App, { initialProfileId: first.id })
  await waitForProfileUsage(mounted.host)
  const label = 'NovelAI output limit'
  assert.equal(field(mounted.host, label).value, '1000')
  await change(field(mounted.host, label), '2048')
  assert.equal(profile(first.id).settings.novelaiMaxTokens, 1000)
  await click(button(mounted.host, 'Save profile'))
  const saved = profiles.resolveProfileSettings({ ...defaults(), text: first.id })
  assert.equal(saved.novelaiMaxTokens, 2048)
  assert.equal(saved.mainEffectiveContextLimit, '8192')
  await change(field(mounted.host, 'Active text provider'), 'fake')
  assert.ok(!mounted.host.textContent.includes(label))
  await change(field(mounted.host, 'Active text provider'), 'novelai')
  assert.equal(field(mounted.host, label).value, '2048')
})

test('Text Models saves or discards the global provider without replacing profile roles, and labels combined drafts explicitly', async (t) => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'fake', apiKey: '', baseUrl: '', providerProfiles: {
    openai: { apiKey: 'provider-only-openai-key', baseUrl: 'https://api.openai.com/v1', mainModel: 'stale-provider-main', supportModel: 'stale-provider-support', mainThinkingEffort: 'high', mainEffectiveContextLimit: '9999' },
  } })
  const first = profiles.createSettingsProfile('text', 'Global provider first')
  const second = profiles.createSettingsProfile('text', 'Global provider second')
  profiles.saveSettingsProfile({ ...first, settings: { ...first.settings,
    mainModel: 'owned/main', supportModel: 'owned/support', codexModel: 'owned/codex', chatModel: 'owned/chat', characterModel: 'owned/character',
    mainThinkingEffort: 'low', mainEffectiveContextLimit: '8192', codexEffectiveContextLimit: '4096',
    autocomplete: { enabled: false, model: 'owned/autocomplete', delayMs: 1200, length: 'sentence' },
  } })
  const profilesBefore = JSON.stringify(library())
  const connectionBefore = JSON.stringify(ai.loadAiSettings())
  const bookSelectionsBefore = JSON.stringify(await persistence.getBookProfileSelections(fixture.book.id))
  mounted = await mount(t, App, { initialProfileId: first.id })
  const roleIds = () => JSON.stringify([...mounted.host.querySelectorAll('.model-role-setting')].map(role => field(role, 'Exact model ID').value))
  const modelIdsBefore = roleIds()
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
  assert.equal(button(mounted.host, 'Discard').disabled, true)
  await change(field(mounted.host, 'Active text provider'), 'openai')
  assert.equal(field(mounted.host, 'Active text provider').value, 'openai')
  assert.equal(roleIds(), modelIdsBefore)
  assert.equal(field(mounted.host, 'Story / Main context cap').value, '8192')
  assert.equal(JSON.stringify(ai.loadAiSettings()), connectionBefore, 'Provider selection remains a global draft until explicit Save')
  assert.equal(JSON.stringify(library()), profilesBefore)
  assert.equal(button(mounted.host, 'Save text provider').disabled, false)
  assert.equal(button(mounted.host, 'Discard').disabled, false)
  await click(button(mounted.host, 'Discard'))
  assert.equal(field(mounted.host, 'Active text provider').value, 'fake')
  assert.equal(roleIds(), modelIdsBefore)
  assert.equal(JSON.stringify(ai.loadAiSettings()), connectionBefore)
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
  await change(field(mounted.host, 'Active text provider'), 'openai')
  await click(button(mounted.host, 'Save text provider'))
  assert.equal(ai.loadAiSettings().provider, 'openai')
  assert.equal(ai.loadAiSettings().apiKey, 'provider-only-openai-key')
  assert.equal(JSON.stringify(library()), profilesBefore, 'Provider-only Save never writes a profile or changes defaults')
  assert.equal(roleIds(), modelIdsBefore)
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
  assert.equal(button(mounted.host, 'Discard').disabled, true)
  for (const id of [first.id, second.id]) {
    const effective = profiles.resolveProfileSettings({ ...defaults(), text: id })
    assert.equal(effective.provider, 'openai', 'One saved connection serves every text profile')
    assert.equal(effective.apiKey, 'provider-only-openai-key')
    assert.equal(effective.mainModel, profile(id).settings.mainModel)
  }
  assert.equal(JSON.stringify(await persistence.getBookProfileSelections(fixture.book.id)), bookSelectionsBefore)
  const savedSettings = JSON.stringify(profile(first.id).settings)
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Discard combined draft')
  await change(field(mounted.host, 'Active text provider'), 'fake')
  assert.equal(button(mounted.host, 'Save profile & provider').disabled, false)
  await click(button(mounted.host, 'Discard'))
  assert.equal(field(mounted.host, 'Profile name').value, first.name)
  assert.equal(field(mounted.host, 'Active text provider').value, 'openai')
  assert.equal(JSON.stringify(library()), profilesBefore)
  await change(field(mounted.host, 'Profile name'), 'Saved combined draft')
  await change(field(mounted.host, 'Active text provider'), 'fake')
  await click(button(mounted.host, 'Save profile & provider'))
  assert.equal(profile(first.id).name, 'Saved combined draft')
  assert.equal(JSON.stringify(profile(first.id).settings), savedSettings)
  assert.equal(ai.loadAiSettings().provider, 'fake')
  assert.equal(roleIds(), modelIdsBefore)
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
})

test('provider-only drafts guard profile and tab navigation through Keep editing, Discard and Save', async (t) => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'fake', apiKey: '', baseUrl: '' })
  const first = profiles.createSettingsProfile('text', 'Provider navigation first')
  const second = profiles.createSettingsProfile('text', 'Provider navigation second')
  const profilesBefore = JSON.stringify(library())
  mounted = await mount(t, App, { initialProfileId: first.id })
  await change(field(mounted.host, 'Active text provider'), 'openai')
  await change(field(mounted.host, 'Profile / preset'), second.id)
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
  assert.equal(field(mounted.host, 'Profile / preset').value, first.id)
  assert.equal(ai.loadAiSettings().provider, 'fake')
  await click(button(mounted.host, 'Keep editing'))
  assert.equal(mounted.host.querySelectorAll('[role="alertdialog"]').length, 0)
  assert.equal(field(mounted.host, 'Active text provider').value, 'openai')
  await click(button(mounted.host, 'UI'))
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'), 'The global section guard also sees provider-only changes')
  assert.equal(mounted.host.querySelectorAll('.ui-settings-panel').length, 0)
  await click(button(mounted.host, 'Keep editing'))
  await click(button(mounted.host, 'Connections'))
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
  assert.ok(mounted.host.querySelector('.models-card'), 'The dirty Models pane stays mounted until an explicit choice')
  await click(button(mounted.host, 'Discard and continue'))
  assert.ok(mounted.host.querySelector('.profile-connections-panel'))
  assertNoActiveTextProvider(mounted.host)
  assert.equal(ai.loadAiSettings().provider, 'fake')
  await click(button(mounted.host, 'Writing'))
  await change(field(mounted.host, 'Profile / preset'), first.id)
  assert.equal(field(mounted.host, 'Active text provider').value, 'fake')
  await change(field(mounted.host, 'Active text provider'), 'openai')
  await change(field(mounted.host, 'Profile / preset'), second.id)
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
  await click(button(mounted.host, 'Save and continue'))
  assert.equal(mounted.host.querySelectorAll('[role="alertdialog"]').length, 0)
  assert.equal(field(mounted.host, 'Profile / preset').value, second.id)
  assert.equal(field(mounted.host, 'Active text provider').value, 'openai')
  assert.equal(ai.loadAiSettings().provider, 'openai')
  assert.equal(JSON.stringify(library()), profilesBefore)
  await click(button(mounted.host, 'UI'))
  assert.equal(mounted.host.querySelectorAll('[role="alertdialog"]').length, 0)
  assertNoActiveTextProvider(mounted.host)
})

test('profile drafts do not autosave; dirty navigation requires Save or Discard and failures keep the draft', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Draft test')
  const ref = React.createRef()
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id, ref }))
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Unsaved rename')
  assert.equal(profile(custom.id).name, 'Draft test')
  let left = false
  await act(async () => ref.current.requestLeave(() => { left = true }))
  assert.equal(left, false)
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
  await click(button(mounted.host, 'Keep editing'))
  assert.equal(field(mounted.host, 'Profile name').value, 'Unsaved rename')
  const originalSet = window.Storage.prototype.setItem
  window.Storage.prototype.setItem = function(key, value) { if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) throw new Error('Profile disk full'); return originalSet.call(this, key, value) }
  await click(button(mounted.host, 'Save profile'))
  assert.match(mounted.host.textContent, /Profile disk full/)
  assert.equal(field(mounted.host, 'Profile name').value, 'Unsaved rename')
  assert.equal(profile(custom.id).name, 'Draft test')
  window.Storage.prototype.setItem = originalSet
  await act(async () => ref.current.requestLeave(() => { left = true }))
  await click(button(mounted.host, 'Discard and continue'))
  assert.equal(left, true)
  assert.equal(profile(custom.id).name, 'Draft test')
  await mounted.close()
})

test('Save warns with linked book titles; cancellation retains the draft and acceptance saves it', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Linked profile')
  await persistence.saveBookProfileSelections(fixture.book.id, { ...defaults(), text: custom.id })
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id }))
  assert.match(mounted.host.textContent, /Used in 1 book/)
  assert.equal(button(await openProfileMenu(mounted.host), 'Delete').disabled, true)
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Linked rename')
  let confirmation = ''
  window.confirm = message => { confirmation = message; return false }
  await click(button(mounted.host, 'Save profile'))
  assert.match(confirmation, /Linked test book/)
  assert.equal(profile(custom.id).name, 'Linked profile')
  assert.equal(field(mounted.host, 'Profile name').value, 'Linked rename')
  window.confirm = () => true
  await click(button(mounted.host, 'Save profile'))
  assert.equal(profile(custom.id).name, 'Linked rename')
  await mounted.close()
})

test('default profiles are protected; Duplicate creates an independent editable entry', async (t) => {
  const mounted = await mount(t, Panel, panelProps())
  const menu = await openProfileMenu(mounted.host)
  assert.equal(button(menu, 'Delete').disabled, true)
  assert.equal(button(menu, 'Set as default').disabled, true)
  await key(menu, 'Escape')
  await click(button(mounted.host, 'Duplicate'))
  const id = field(mounted.host, 'Profile / preset').value
  assert.notEqual(id, library().defaults.text)
  assert.ok(profile(id).name.endsWith('copy'))
  assert.equal(button(await openProfileMenu(mounted.host), 'Delete').disabled, false)
  await mounted.close()
})

test('catalog settings use the global active text connection; profiles strip all credential fields', () => {
  const global = { ...ai.initialAiSettings, provider: 'openai', apiKey: 'global-key', baseUrl: 'https://local.test/v1', speech: { ...ai.initialAiSettings.speech, apiKey: 'speech-key', openaiApiKey: 'stt-key' }, providerProfiles: { nanogpt: { apiKey: 'other-key' } } }
  const effective = profileCatalogSettings(profile(library().defaults.text).settings, global)
  assert.equal(effective.provider, 'openai')
  assert.equal(effective.apiKey, 'global-key')
  assert.equal(effective.speech.apiKey, 'speech-key')
  const clean = withoutProfileCredentials(effective)
  assert.equal(clean.apiKey, '')
  assert.equal(clean.baseUrl, '')
  assert.equal(clean.providerProfiles, undefined)
  assert.equal(clean.speech.apiKey, '')
  assert.equal(clean.speech.openaiApiKey, '')
})

test('Connections owns speech/media keys, saves explicitly, and preserves media favorites', async (t) => {
  const originalMedia = media.loadImageSettings()
  const mounted = await mount(t, Panel, panelProps())
  await click(button(mounted.host, 'Connections'))
  await change(field(mounted.host, 'Connection provider'), 'nanogpt')
  assert.ok(field(mounted.host, 'NanoGPT Speech API key'))
  await change(field(mounted.host, 'Connection provider'), 'openai')
  assert.ok(field(mounted.host, 'OpenAI media API key'))
  await change(field(mounted.host, 'OpenAI media API key'), 'local-media-key')
  assert.equal(media.loadImageSettings().keys.openai, originalMedia.keys.openai)
  await click(button(mounted.host, 'Save connections'))
  assert.equal(media.loadImageSettings().keys.openai, 'local-media-key')
  assert.equal(JSON.stringify(media.loadImageSettings().favorites), JSON.stringify(originalMedia.favorites))
  await mounted.close()
})

test('Connection provider selects the complete credential group without activating it', async (t) => {
  const originalConnection = ai.loadAiSettings()
  let mounted
  t.after(async () => { await mounted?.close(); ai.saveAiSettings(originalConnection) })
  ai.saveAiSettings({ ...originalConnection, provider: 'nanogpt', apiKey: 'active-nano', providerProfiles: {} })
  mounted = await mount(t, Panel, panelProps())
  await click(button(mounted.host, 'Connections'))
  const panel = mounted.host.querySelector('.profile-connections-panel')
  assertNoActiveTextProvider(panel)
  assert.ok(field(panel, 'Connection provider').closest('.arc-field').nextElementSibling?.classList.contains('profile-connection-fields'), 'Connection provider directly precedes its credential group')
  const cases = [
    ['openai', 'OpenAI', ['API key for OpenAI', 'OpenAI Speech API key', 'OpenAI media API key']],
    ['nanogpt', 'NanoGPT', ['API key for NanoGPT', 'NanoGPT Speech API key', 'NanoGPT media API key']],
    ['litellm', 'LiteLLM', ['API key for LiteLLM', 'LiteLLM base URL', 'Pruna gateway URL', 'Pruna / LiteLLM media API key']],
    ['openrouter', 'OpenRouter', ['API key for OpenRouter']],
    ['deepseek', 'DeepSeek Origin', ['API key for DeepSeek Origin']],
    ['novelai', 'NovelAI', ['API key for NovelAI']],
    ['compatible', 'OpenAI-compatible', ['API key for OpenAI-compatible', 'Endpoint URL']],
    ['fake', 'Fake (testing)', []],
    ['leonardo', 'Leonardo.AI', ['Leonardo.AI media API key']],
  ]
  for (const [provider, name, labels] of cases) {
    await change(field(panel, 'Connection provider'), provider)
    const group = panel.querySelector('.profile-connection-fields')
    assert.equal(group.getAttribute('aria-label'), `${name} connection`)
    assert.equal(group.querySelector('h3').textContent, `${name} connection`)
    assert.equal(JSON.stringify([...group.querySelectorAll('.arc-field__label')].map(label => label.textContent)), JSON.stringify(labels))
    assertNoActiveTextProvider(panel)
    assert.equal(ai.loadAiSettings().provider, 'nanogpt', 'Editing a group never activates or saves it')
    assert.equal(Boolean(group.querySelector('[aria-label="Fake provider request trace"]')), provider === 'fake')
    assert.equal(group.querySelectorAll('input[type="password"]').length, labels.filter(label => label.includes('API key')).length)
    assert.equal(panel.querySelectorAll('.profile-connection-fields').length, 1, 'Only the selected connection is displayed')
    assert.equal(panel.querySelector('[aria-label="Media-only connections"]'), null)
  }
})

test('provider credential drafts survive switching groups and Save/Discard preserve provider ownership', async (t) => {
  const originalConnection = ai.loadAiSettings(), originalMedia = media.loadImageSettings()
  let mounted
  t.after(async () => { await mounted?.close(); ai.saveAiSettings(originalConnection); media.saveImageSettings(originalMedia) })
  ai.saveAiSettings({ ...originalConnection, provider: 'nanogpt', apiKey: 'saved-nano-text', providerProfiles: {}, speech: { ...originalConnection.speech, apiKey: '', openaiApiKey: '' } })
  const storedConnection = JSON.stringify(ai.loadAiSettings()), storedMedia = JSON.stringify(media.loadImageSettings())
  mounted = await mount(t, Panel, panelProps())
  await click(button(mounted.host, 'Connections'))
  const edits = [
    ['openai', [['API key for OpenAI', 'openai-text-draft'], ['OpenAI Speech API key', 'openai-speech-draft'], ['OpenAI media API key', 'openai-media-draft']]],
    ['nanogpt', [['API key for NanoGPT', 'nano-text-draft'], ['NanoGPT Speech API key', 'nano-speech-draft'], ['NanoGPT media API key', 'nano-media-draft']]],
    ['litellm', [['API key for LiteLLM', 'litellm-text-draft'], ['LiteLLM base URL', 'https://gateway.example/v1'], ['Pruna gateway URL', 'https://gateway.example/integrations/pruna'], ['Pruna / LiteLLM media API key', 'pruna-media-draft']]],
    ['novelai', [['API key for NovelAI', 'novelai-token-draft']]],
    ['deepseek', [['API key for DeepSeek Origin', 'deepseek-text-draft']]],
    ['leonardo', [['Leonardo.AI media API key', 'leonardo-media-draft']]],
  ]
  for (const [provider, fields] of edits) {
    await change(field(mounted.host, 'Connection provider'), provider)
    for (const [label, value] of fields) await change(field(mounted.host, label), value)
  }
  for (const [provider, fields] of edits) {
    await change(field(mounted.host, 'Connection provider'), provider)
    for (const [label, value] of fields) assert.equal(field(mounted.host, label).value, value)
  }
  assert.equal(JSON.stringify(ai.loadAiSettings()), storedConnection, 'All connection edits remain drafts until Save')
  assert.equal(JSON.stringify(media.loadImageSettings()), storedMedia, 'Hidden provider media keys are not autosaved')
  await click(button(mounted.host, 'Save connections'))
  const saved = ai.loadAiSettings(), savedMedia = media.loadImageSettings()
  assert.equal(saved.provider, 'nanogpt')
  assert.equal(saved.apiKey, 'nano-text-draft')
  assert.equal(saved.providerProfiles.openai.apiKey, 'openai-text-draft')
  assert.equal(saved.providerProfiles.litellm.apiKey, 'litellm-text-draft')
  assert.equal(saved.providerProfiles.litellm.baseUrl, 'https://gateway.example/v1')
  assert.equal(saved.providerProfiles.litellm.prunaGatewayUrl, 'https://gateway.example/integrations/pruna')
  assert.equal(saved.providerProfiles.novelai.apiKey, 'novelai-token-draft')
  assert.equal(saved.providerProfiles.deepseek.apiKey, 'deepseek-text-draft')
  assert.equal(saved.providerProfiles.deepseek.baseUrl, 'https://api.deepseek.com')
  assert.equal(saved.speech.apiKey, 'nano-speech-draft')
  assert.equal(saved.speech.openaiApiKey, 'openai-speech-draft')
  assert.equal(savedMedia.keys.nanogpt, 'nano-media-draft')
  assert.equal(savedMedia.keys.openai, 'openai-media-draft')
  assert.equal(savedMedia.keys.pruna, 'pruna-media-draft')
  assert.equal(savedMedia.keys.leonardo, 'leonardo-media-draft')
  assert.equal(saved.providerProfiles.leonardo, undefined, 'Media-only provider does not create a text connection')
  assert.equal(JSON.stringify(savedMedia.favorites), JSON.stringify(originalMedia.favorites))
  for (const [provider, fields] of edits) {
    await change(field(mounted.host, 'Connection provider'), provider)
    for (const [label] of fields) await change(field(mounted.host, label), label.includes('URL') ? 'https://discard.example/v1' : 'discard-me')
  }
  await click(button(mounted.host, 'Discard'))
  for (const [provider, fields] of edits) {
    await change(field(mounted.host, 'Connection provider'), provider)
    for (const [label, value] of fields) assert.equal(field(mounted.host, label).value, value)
  }
  assert.equal(button(mounted.host, 'Save connections').disabled, true)
  assert.equal(JSON.stringify(ai.loadAiSettings()), JSON.stringify(saved))
  assert.equal(JSON.stringify(media.loadImageSettings()), JSON.stringify(savedMedia))
})

test('controlled UI editor reports changes without autosaving or applying document theme', async (t) => {
  const savedBefore = localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY)
  const themeBefore = document.documentElement.getAttribute('data-ui-theme')
  let changed
  const mounted = await mount(t, UiSettingsPanel, { value: structuredClone(ui.defaultUiSettings), onChange: value => { changed = value } })
  await click(button(mounted.host, 'Editor'))
  await click(mounted.host.querySelector('input[type="checkbox"]'))
  assert.ok(changed)
  assert.equal(localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY), savedBefore)
  assert.equal(document.documentElement.getAttribute('data-ui-theme'), themeBefore)
  await click(button(mounted.host, 'Theme'))
  await click(button(mounted.host, 'Reset to readable theme'))
  assert.equal(document.documentElement.getAttribute('data-ui-theme'), themeBefore)
  assert.equal(localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY), savedBefore)
  await mounted.close()
})

test('image/video/UI deep links select independent controlled editors', async (t) => {
  for (const kind of ['image', 'video', 'ui']) {
    const custom = profiles.createSettingsProfile(kind, `${kind} deep link`)
    const mounted = await mount(t, App, { initialProfileId: custom.id })
    const picker = field(mounted.host, kind === 'ui' ? 'UI profile' : 'Profile / preset')
    assert.equal(picker.value, custom.id)
    assertBreadcrumbs(mounted.host, kind === 'ui'
      ? ['Global Settings', 'Appearance', custom.name]
      : ['Global Settings', 'AI', 'Media', profileLabels[kind], custom.name])
    assert.equal(Boolean(mounted.host.querySelector('input[type="password"]')), false)
    assert.match(mounted.host.textContent, kind === 'ui' ? /Custom reveal speed/ : kind === 'image' ? /Image models/ : /Video models/)
    await mounted.close()
  }
})

test('book Edit opens the selected global profile and dirty Back to Profiles requires explicit Discard', async (t) => {
  const mounted = await mount(t, App, { book: { id: fixture.book.id, title: fixture.book.title }, onBack() {} })
  const selected = (await persistence.getBookProfileSelections(fixture.book.id)).text
  await click(mounted.host.querySelector('[aria-label="Edit Text models profile"]'))
  assert.equal(field(mounted.host, 'Profile / preset').value, selected)
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Not applied')
  await click(button(mounted.host, `Back to Profiles · ${fixture.book.title}`))
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
  await click(button(mounted.host, 'Discard and continue'))
  assert.equal([...mounted.host.querySelectorAll('.settings-rail nav button')].map(item => item.textContent.trim()).join('|'), 'Profiles|Context')
  assert.notEqual(profile(selected).name, 'Not applied')
  await mounted.close()
})

test('Application Context defaults remain global even when entering Global Settings from a book', async (t) => {
  const before = await persistence.getBookContextSettings(fixture.book.id)
  const mounted = await mount(t, App, { book: { id: fixture.book.id, title: fixture.book.title } })
  await click(mounted.host.querySelector('button[aria-label="Global Settings"]'))
  await click(button(mounted.host, 'Application'))
  await change(field(mounted.host, 'Previous Scenes to scan for Codex triggers'), '7')
  assert.equal(persistence.loadDefaultBookContextSettings().previousScenesForCodexTriggers, 7)
  assert.equal(JSON.stringify(await persistence.getBookContextSettings(fixture.book.id)), JSON.stringify(before))
  assert.ok(mounted.host.querySelector('.tts-cache-settings'))
  await mounted.close()
})

test('new deep-link props cannot replace an unsaved profile without an explicit choice', async (t) => {
  const first = profiles.createSettingsProfile('text', 'First deep link')
  const second = profiles.createSettingsProfile('summary', 'Second deep link')
  const mounted = await mount(t, App, { initialProfileId: first.id })
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Unsaved deep link name')
  await act(async () => mounted.root.render(React.createElement(App, { initialProfileId: second.id })))
  await settle()
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
  assert.equal(field(mounted.host, 'Profile / preset').value, first.id)
  await click(button(mounted.host, 'Discard and continue'))
  assert.equal(field(mounted.host, 'Profile / preset').value, second.id)
  await mounted.close()
})

test('corrupt shared library shows a recoverable error without replacing saved data', async (t) => {
  const original = localStorage.getItem(profiles.SETTINGS_PROFILES_STORAGE_KEY)
  t.after(() => {
    if (original === null) localStorage.removeItem(profiles.SETTINGS_PROFILES_STORAGE_KEY)
    else localStorage.setItem(profiles.SETTINGS_PROFILES_STORAGE_KEY, original)
  })
  localStorage.setItem(profiles.SETTINGS_PROFILES_STORAGE_KEY, '{broken')
  const mounted = await mount(t, App, { onBack() {} })
  assert.match(mounted.host.textContent, /Settings unavailable/)
  assert.equal(localStorage.getItem(profiles.SETTINGS_PROFILES_STORAGE_KEY), '{broken')
  localStorage.setItem(profiles.SETTINGS_PROFILES_STORAGE_KEY, original)
  await click(button(mounted.host, 'Retry loading'))
  assert.ok(mounted.host.querySelector('.model-role-settings'))
  await mounted.close()
})

test('dirty profile switching and Set as default require an explicit Save or Discard', async (t) => {
  const first = profiles.createSettingsProfile('text', 'Switch first')
  const second = profiles.createSettingsProfile('text', 'Switch second')
  const oldDefault = library().defaults.text
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: first.id }))
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Discarded first name')
  await change(field(mounted.host, 'Profile / preset'), second.id)
  assert.equal(field(mounted.host, 'Profile / preset').value, first.id)
  await click(button(mounted.host, 'Keep editing'))
  await profileAction(mounted.host, 'Set as default')
  assert.equal(library().defaults.text, oldDefault)
  await click(button(mounted.host, 'Save and continue'))
  assert.equal(profile(first.id).name, 'Discarded first name')
  assert.equal(library().defaults.text, first.id)
  const menu = await openProfileMenu(mounted.host)
  assert.equal(button(menu, 'Set as default').disabled, true)
  assert.equal(button(menu, 'Delete').disabled, true)
  await mounted.close()
})

test('Application default selections are explicit drafts, guarded on navigation, and failures retain selections', async (t) => {
  const replacement = profiles.createSettingsProfile('text', 'New default')
  profiles.saveSettingsProfile({ ...replacement, settings: { ...replacement.settings, mainModel: 'profile-default-model' } })
  const legacy = ai.loadAiSettings()
  ai.saveAiSettings({ ...legacy, mainModel: 'legacy-model-must-not-win' })
  const originalDefault = library().defaults.text
  let notified
  const ref = React.createRef()
  const mounted = await mount(t, Panel, panelProps({ section: 'application', ref, onSaved: value => { notified = value } }))
  await change(field(mounted.host, 'Default Text models'), replacement.id)
  assert.equal(library().defaults.text, originalDefault)
  let navigated = false
  await act(async () => ref.current.requestLeave(() => { navigated = true }))
  assert.equal(navigated, false)
  await click(button(mounted.host, 'Keep editing'))
  const originalSet = window.Storage.prototype.setItem
  window.Storage.prototype.setItem = function(key, value) { if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) throw new Error('Defaults disk full'); return originalSet.call(this, key, value) }
  try {
    await click(button(mounted.host, 'Save defaults'))
    assert.match(mounted.host.textContent, /Defaults disk full/)
    assert.equal(field(mounted.host, 'Default Text models').value, replacement.id)
    assert.equal(library().defaults.text, originalDefault)
    assert.equal(notified, undefined)
  } finally { window.Storage.prototype.setItem = originalSet }
  await click(button(mounted.host, 'Save defaults'))
  assert.equal(library().defaults.text, replacement.id)
  assert.equal(notified.mainModel, 'profile-default-model')
  await mounted.close()
})

test('failed Set as default does not change protection or discard a profile', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Fail default button')
  const oldDefault = library().defaults.text
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id }))
  const originalSet = window.Storage.prototype.setItem
  window.Storage.prototype.setItem = function(key, value) { if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) throw new Error('Default button failure'); return originalSet.call(this, key, value) }
  try {
    await profileAction(mounted.host, 'Set as default')
    assert.match(mounted.host.textContent, /Default button failure/)
    assert.equal(library().defaults.text, oldDefault)
    assert.equal(field(mounted.host, 'Profile / preset').value, custom.id)
    assert.equal(button(await openProfileMenu(mounted.host), 'Delete').disabled, false)
  } finally { window.Storage.prototype.setItem = originalSet }
  await mounted.close()
})

test('editing another provider connection never activates it or replaces profile models; Save callback resolves defaults', async (t) => {
  const originalConnection = ai.loadAiSettings()
  ai.saveAiSettings({ ...originalConnection, provider: 'nanogpt', apiKey: 'active-nano-key', mainModel: 'legacy-unused-main' })
  const profilesBefore = library().profiles
  let saved
  const mounted = await mount(t, Panel, panelProps({ onSaved: value => { saved = value } }))
  await click(button(mounted.host, 'Connections'))
  await change(field(mounted.host, 'Connection provider'), 'openai')
  await change(mounted.host.querySelector('[aria-label="Text API key"]'), 'global-openai-key')
  assertNoActiveTextProvider(mounted.host)
  assert.equal(ai.loadAiSettings().provider, 'nanogpt')
  assert.equal(JSON.stringify(library().profiles), JSON.stringify(profilesBefore))
  await click(button(mounted.host, 'Save connections'))
  assert.equal(ai.loadAiSettings().provider, 'nanogpt')
  assert.equal(ai.loadAiSettings().apiKey, 'active-nano-key')
  assert.equal(ai.loadAiSettings().providerProfiles.openai.apiKey, 'global-openai-key')
  assert.equal(saved.mainModel, profile(library().defaults.text).settings.mainModel)
  assert.notEqual(saved.mainModel, 'legacy-unused-main')
  assert.equal(JSON.stringify(library().profiles), JSON.stringify(profilesBefore))
  await mounted.close()
})

test('UI to AI navigation is guarded and never renders a UI kind in the Models pane', async (t) => {
  const mounted = await mount(t, App, { initialProfileId: library().defaults.ui })
  await click(button(mounted.host, 'Editor'))
  await change(field(mounted.host, 'Custom reveal speed'), '72')
  await click(button(mounted.host, 'AI'))
  assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
  assert.ok(mounted.host.querySelector('.ui-settings-panel'))
  await click(button(mounted.host, 'Discard and continue'))
  assert.equal(field(mounted.host, 'Edit settings').value, 'text')
  assert.equal(Boolean(mounted.host.querySelector('.ui-settings-panel')), false)
  assert.equal(mounted.host.querySelectorAll('#ai-panel-writing').length, 1)
  assert.equal(mounted.host.querySelector('#ai-panel-writing').getAttribute('aria-labelledby'), 'ai-tab-writing')
  await mounted.close()
})

test('the UI profile header follows the active tab and reveal speed stays inside Editor', async t => {
  const custom = profiles.createSettingsProfile('ui', 'Tabbed appearance')
  const { host } = await mount(t, App, { initialProfileId: custom.id })
  await waitForProfileUsage(host)
  function checkSection(section) {
    const active = host.querySelector('.ui-settings-panel [role="tabpanel"]:not([hidden])')
    assert.equal(active?.id, `appearance-panel-${section}`)
    assert.equal(host.querySelectorAll('.profile-library-controls').length, 1)
    assert.equal(field(active, 'UI profile').value, custom.id)
    assert.equal(Boolean(button(host, 'Reset to readable theme').closest('[hidden]')), section !== 'theme')
    for (const control of [host.querySelector('[aria-label="Text reveal speed"]'), field(host, 'Custom reveal speed'), button(host, 'Preview speed')]) {
      assert.equal(control?.closest('[role="tabpanel"]')?.id, 'appearance-panel-editor')
      assert.equal(Boolean(control.closest('[hidden]')), section !== 'editor')
    }
  }
  checkSection('theme')
  await click(button(host, 'Editor'))
  checkSection('editor')
  await click(button(host, 'Fast'))
  assert.equal(field(host, 'Custom reveal speed').value, '10')
  await change(field(host, 'Custom reveal speed'), '87')
  await click(button(host, 'Typography'))
  checkSection('typography')
  await click(button(host, 'Editor'))
  assert.equal(field(host, 'Custom reveal speed').value, '87')
  await click(button(host, 'Save profile'))
  checkSection('editor')
  assert.equal(profile(custom.id).settings.generationWordDelayMs, '87')
  await change(field(host, 'Custom reveal speed'), '2001')
  await click(button(host, 'Theme'))
  await click(button(host, 'Save profile'))
  checkSection('editor')
  assert.equal(field(host, 'Custom reveal speed').getAttribute('aria-invalid'), 'true')
  await click(button(host, 'Discard'))
  checkSection('editor')
  assert.equal(field(host, 'Custom reveal speed').value, '87')
})

test('focus mode is a UI profile draft with automatic-only delay and independent visibility choices', async t => {
  const custom = profiles.createSettingsProfile('ui', 'Mobile drafting')
  const { host } = await mount(t, App, { initialProfileId: custom.id })
  await click(button(host, 'Editor'))
  const mode = field(host, 'Focus mode'), delay = field(host, 'Activation delay')
  assert.equal(mode.value, 'automatic')
  assert.equal(delay.value, '2')
  assert.deepEqual(Array.from(delay.options, option => option.value), ['1', '2', '3', '5'])
  assert.equal(field(host, 'Session word count').checked, true)
  for (const label of ['Keep visible in Focus mode', 'Include AI-generated words', 'Save indicator', 'Generate button']) assert.equal(field(host, label).checked, false)
  await click(field(host, 'Session word count'))
  assert.equal(field(host, 'Keep visible in Focus mode').disabled, true)
  assert.equal(field(host, 'Include AI-generated words').disabled, true)
  await click(field(host, 'Session word count'))
  await change(delay, '5')
  await change(mode, 'off')
  assert.equal(delay.disabled, true)
  await change(mode, 'manual')
  assert.equal(delay.disabled, true)
  await click(field(host, 'Keep visible in Focus mode'))
  await click(field(host, 'Include AI-generated words'))
  await click(field(host, 'Generate button'))
  assert.equal(profile(custom.id).ui.focusMode.mode, 'automatic')
  await click(button(host, 'Save profile'))
  assert.equal(profile(custom.id).ui.includeAIWords, true)
  assert.equal(profile(custom.id).ui.showSessionWordCount, true)
  assert.deepEqual(profile(custom.id).ui.focusMode, {
    mode: 'manual', delaySeconds: 5, keepWordCount: true, keepSaveIndicator: false, keepGenerate: true,
  })
  await change(field(host, 'Focus mode'), 'automatic')
  assert.equal(field(host, 'Activation delay').disabled, false)
  assert.equal(field(host, 'Activation delay').value, '5')
})

test('scene generation options save together in the selected UI profile', async t => {
  const custom = profiles.createSettingsProfile('ui', 'Inline prose')
  const { host } = await mount(t, App, { initialProfileId: custom.id })
  await click(button(host, 'Editor'))
  const newLine = field(host, 'Start generation on a new line')
  const trim = field(host, 'Trim generated prose')
  assert.equal(newLine.checked, true)
  assert.equal(trim.value, 'off')
  await click(newLine)
  await change(trim, 'sentence')
  assert.deepEqual(profile(custom.id).ui.sceneGeneration, { startOnNewLine: true, trim: 'off' })
  await click(button(host, 'Save profile'))
  await waitForProfileSave(host)
  assert.deepEqual(profile(custom.id).ui.sceneGeneration, { startOnNewLine: false, trim: 'sentence' })
  await change(field(host, 'Trim generated prose'), 'paragraph')
  await click(button(host, 'Discard'))
  assert.equal(field(host, 'Trim generated prose').value, 'sentence')
})

test('typewriter scrolling shows the position only when enabled and saves to the chosen UI profile', async t => {
  const custom = profiles.createSettingsProfile('ui', 'Typewriter')
  const { host } = await mount(t, App, { initialProfileId: custom.id })
  await click(button(host, 'Editor'))
  const mode = field(host, 'Typewriter scrolling')
  assert.equal(mode.value, 'off')
  assert.equal(host.querySelectorAll('.ui-typewriter-options select').length, 1)
  await change(mode, 'focus')
  assert.equal(field(host, 'Cursor position').value, 'center')
  await change(field(host, 'Cursor position'), 'upper')
  await change(mode, 'off')
  assert.equal(host.querySelectorAll('.ui-typewriter-options select').length, 1)
  await change(mode, 'always')
  assert.equal(field(host, 'Cursor position').value, 'upper')
  assert.equal(profile(custom.id).ui.typewriter.mode, 'off')
  await click(button(host, 'Save profile'))
  assert.deepEqual(profile(custom.id).ui.typewriter, { mode: 'always', position: 'upper' })
  await change(mode, 'focus')
  await change(field(host, 'Cursor position'), 'lower')
  await click(button(host, 'Discard'))
  assert.equal(field(host, 'Typewriter scrolling').value, 'always')
  assert.equal(field(host, 'Cursor position').value, 'upper')
})

test('controlled UI profile Save failures retain flags and speed, without touching legacy UI storage', async (t) => {
  const custom = profiles.createSettingsProfile('ui', 'UI failed save')
  const originalUi = profile(custom.id).ui
  const storedUi = localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY)
  const mounted = await mount(t, App, { initialProfileId: custom.id })
  await click(button(mounted.host, 'Editor'))
  await click(mounted.host.querySelector('.ui-editor-settings input[type="checkbox"]'))
  await change(field(mounted.host, 'Custom reveal speed'), '73')
  const originalSet = window.Storage.prototype.setItem
  window.Storage.prototype.setItem = function(key, value) { if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) throw new Error('UI profile save failed'); return originalSet.call(this, key, value) }
  try {
    await click(button(mounted.host, 'Save profile'))
    assert.match(mounted.host.textContent, /UI profile save failed/)
    assert.equal(field(mounted.host, 'Custom reveal speed').value, '73')
    assert.equal(mounted.host.querySelector('.ui-editor-settings input[type="checkbox"]').checked, !originalUi.highlightDialogue)
    assert.equal(JSON.stringify(profile(custom.id).ui), JSON.stringify(originalUi))
    assert.equal(localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY), storedUi)
  } finally { window.Storage.prototype.setItem = originalSet }
  await click(button(mounted.host, 'Save profile'))
  assert.equal(profile(custom.id).settings.generationWordDelayMs, '73')
  assert.equal(profile(custom.id).ui.highlightDialogue, !originalUi.highlightDialogue)
  assert.equal(localStorage.getItem(ui.UI_SETTINGS_STORAGE_KEY), storedUi)
  await mounted.close()
})

test('Save-in-flight blocks double writes, profile switching and late editor changes', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Save gate')
  const ref = React.createRef()
  let edit
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id, ref, renderEditor: props => { edit = props; return null } }))
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Save gate committed')
  let left = false, writes = 0
  const originalSet = window.Storage.prototype.setItem
  window.Storage.prototype.setItem = function(key, value) { if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) writes += 1; return originalSet.call(this, key, value) }
  try {
    await act(async () => {
      button(mounted.host, 'Save profile').click()
      button(mounted.host, 'Save profile').click()
      ref.current.requestLeave(() => { left = true })
      edit.onChange({ ...edit.settings, mainModel: 'late-unwanted-change' })
      await delay()
    })
    await settle()
    assert.equal(left, false)
    assert.equal(writes, 1)
    assert.equal(profile(custom.id).name, 'Save gate committed')
    assert.notEqual(profile(custom.id).settings.mainModel, 'late-unwanted-change')
  } finally { window.Storage.prototype.setItem = originalSet }
  await mounted.close()
})

test('Fake connection preserves local-only notice and accessible request-trace details', async (t) => {
  ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'fake', apiKey: '', baseUrl: '' })
  fake.clearFakeProviderTrace()
  t.after(() => fake.clearFakeProviderTrace())
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Fake should stay local'))
  assert.deepEqual((await chats.fetchAvailableChatModels(ai.loadAiSettings())).map(model => model.id), ['fake/test'])
  const mounted = await mount(t, App)
  await click(button(mounted.host, 'Reload model list'))
  assert.match(mounted.host.textContent, /No network request was made/)
  await click(button(mounted.host, 'Connections'))
  assert.match(mounted.host.textContent, /No text-AI network request is sent/)
  const trace = mounted.host.querySelector('[aria-label="Fake provider request trace"]')
  assert.ok(trace)
  assert.match(trace.textContent, /Session only · last 20 requests/)
  assert.equal(button(trace, 'Clear trace').disabled, true)
  await act(async () => {
    await fake.streamFakeProvider({
      task: 'chat', model: 'fake/test', messages: [{ role: 'user', content: '[DELAY_MS:0]Local' }],
    }, {}, new AbortController().signal)
  })
  assert.equal(button(trace, 'Clear trace').disabled, false)
  await click(button(trace, 'Clear trace'))
  assert.equal(fake.getFakeProviderTrace().length, 0)
  assert.equal(button(trace, 'Clear trace').disabled, true)
  assert.equal(network.mock.callCount(), 0)
  assert.equal(Boolean(mounted.host.querySelector('[aria-label="Text API key"]')), false)
  await mounted.close()
})

test('Chat Context preview keeps chat model/prompt snapshots and loads the selected book media profile', async (t) => {
  const selections = await persistence.getBookProfileSelections(fixture.book.id)
  const text = profile(selections.text)
  const prompt = profiles.createSettingsProfile('chat', 'Preview snapshot prompt')
  profiles.saveSettingsProfile({ ...prompt, settings: ai.withPromptSystemPrompt(prompt.settings, 'assistant', 'CHAT SNAPSHOT MARKER') })
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, chatModel: 'snapshot-model', chatPromptPresetId: prompt.id } })
  const chat = await chats.createChat(fixture.book.id, 'Preview snapshot chat')
  profiles.saveSettingsProfile({ ...profile(prompt.id), settings: ai.withPromptSystemPrompt(profile(prompt.id).settings, 'assistant', 'LIVE PRESET MUST NOT REPLACE SNAPSHOT') })
  profiles.saveSettingsProfile({ ...profile(text.id), settings: { ...profile(text.id).settings, chatModel: 'live-model-must-not-win' } })
  const image = profiles.createSettingsProfile('image', 'Book preview media')
  const favorite = { ...media.imageFavorite(media.documentedImageModels.find(model => model.provider === 'openai'), []), alias: 'book-preview-only-alias' }
  profiles.saveSettingsProfile({ ...image, media: { favorites: [favorite], defaultAlias: favorite.alias, defaultAliases: { 'text-to-image': favorite.alias } } })
  await persistence.saveBookProfileSelections(fixture.book.id, { ...selections, image: image.id })
  const mounted = await mount(t, App, { initialTab: 'context', book: { id: fixture.book.id, title: fixture.book.title, contextType: 'chat', chatId: chat.id } })
  await settle()
  assert.match(mounted.host.textContent, /CHAT SNAPSHOT MARKER/)
  assert.match(mounted.host.textContent, /snapshot-model/)
  assert.match(mounted.host.textContent, /book-preview-only-alias/)
  assert.doesNotMatch(mounted.host.textContent, /LIVE PRESET MUST NOT REPLACE SNAPSHOT|live-model-must-not-win/)
  await mounted.close()
})

test('dirty profile picker remembers its requested destination through Save and Discard', async (t) => {
  const first = profiles.createSettingsProfile('text', 'Picker source')
  const second = profiles.createSettingsProfile('text', 'Picker destination')
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: first.id }))
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Saved picker source')
  await change(field(mounted.host, 'Profile / preset'), second.id)
  await click(button(mounted.host, 'Save and continue'))
  assert.equal(profile(first.id).name, 'Saved picker source')
  assert.equal(field(mounted.host, 'Profile / preset').value, second.id)
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Discarded picker destination')
  await change(field(mounted.host, 'Profile / preset'), first.id)
  await click(button(mounted.host, 'Discard and continue'))
  assert.equal(field(mounted.host, 'Profile / preset').value, first.id)
  assert.equal(profile(second.id).name, 'Picker destination')
  await mounted.close()
})

function ControlledThemeHarness({ initial = ui.defaultUiSettings }) {
  const [value, onChange] = React.useState(() => structuredClone(initial))
  return React.createElement(React.Fragment, null,
    React.createElement(UiSettingsPanel, { value, onChange }),
    React.createElement('pre', { 'data-theme-value': true }, JSON.stringify(value)))
}
const themeValue = host => JSON.parse(host.querySelector('[data-theme-value]').textContent)

test('replacing a controlled theme draft discards the abandoned copy but preserves unrelated UI edits', async (t) => {
  const mounted = await mount(t, ControlledThemeHarness)
  await click(button(mounted.host, 'Create theme'))
  const abandoned = themeValue(mounted.host).activeThemeId
  await change(field(mounted.host, 'Theme name'), 'Abandoned copy')
  await click(button(mounted.host, 'Editor'))
  await click(mounted.host.querySelector('.ui-editor-settings input[type="checkbox"]'))
  await click(button(mounted.host, 'Theme'))
  await click(mounted.host.querySelector('[aria-label="Copy Warm Paper to customize"]'))
  const current = themeValue(mounted.host)
  assert.notEqual(current.activeThemeId, abandoned)
  assert.equal(current.customThemes.some(theme => theme.id === abandoned), false)
  assert.equal(current.highlightDialogue, true)
  await click(button(mounted.host, 'Cancel changes'))
  assert.equal(themeValue(mounted.host).customThemes.length, 0)
  assert.equal(themeValue(mounted.host).highlightDialogue, true)
  await mounted.close()
})

test('controlled theme reset and delete cannot resurrect stale cancel snapshots', async (t) => {
  const initial = ui.createCustomTheme({ ...ui.defaultUiSettings, activeThemeId: 'warm-paper' }, 'warm-paper')
  const oldTheme = initial.customThemes[0]
  const mounted = await mount(t, ControlledThemeHarness, { initial })
  await click(button(mounted.host, 'Edit active'))
  await click(mounted.host.querySelector(`[aria-label="Delete ${oldTheme.name}"]`))
  await click(button(mounted.host, 'Create theme'))
  await click(button(mounted.host, 'Cancel changes'))
  assert.equal(themeValue(mounted.host).customThemes.some(theme => theme.id === oldTheme.id), false)
  await click(button(mounted.host, 'Create theme'))
  await click(button(mounted.host, 'Reset to readable theme'))
  await click(button(mounted.host, 'Create theme'))
  await click(button(mounted.host, 'Cancel changes'))
  assert.equal(themeValue(mounted.host).activeThemeId, 'very-dark')
  await mounted.close()
})

test('successful UI profile Save ends palette editing without retaining an obsolete Cancel snapshot', async (t) => {
  const custom = profiles.createSettingsProfile('ui', 'Saved palette profile')
  const mounted = await mount(t, App, { initialProfileId: custom.id })
  await click(button(mounted.host, 'Create theme'))
  await change(field(mounted.host, 'Theme name'), 'Saved palette')
  assert.ok(mounted.host.querySelector('.ui-theme-editor'))
  await click(button(mounted.host, 'Save profile'))
  assert.equal(profile(custom.id).ui.customThemes.at(-1).name, 'Saved palette')
  assert.equal(Boolean(mounted.host.querySelector('.ui-theme-editor')), false)
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
  await click(button(mounted.host, 'Edit active'))
  await change(field(mounted.host, 'Theme name'), 'Unsaved palette name')
  await click(button(mounted.host, 'Cancel changes'))
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
  assert.equal(profile(custom.id).ui.customThemes.at(-1).name, 'Saved palette')
  await mounted.close()
})

test('Application defaults Save is atomic and retains every draft change after storage failure', async (t) => {
  const text = profiles.createSettingsProfile('text', 'Atomic default text')
  const story = profiles.createSettingsProfile('story', 'Atomic default story')
  const previousDefaults = { ...library().defaults }
  const mounted = await mount(t, Panel, panelProps({ section: 'application' }))
  await change(field(mounted.host, 'Default Text models'), text.id)
  await change(field(mounted.host, 'Default Story prompt'), story.id)
  const originalSet = window.Storage.prototype.setItem
  let writes = 0
  window.Storage.prototype.setItem = function(key, value) {
    if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) { writes++; throw new Error('Default selections write failed') }
    return originalSet.call(this, key, value)
  }
  try {
    await click(button(mounted.host, 'Save defaults'))
    assert.match(mounted.host.textContent, /Default selections write failed/)
    assert.deepEqual(library().defaults, previousDefaults, 'neither changed assignment is committed on failure')
    assert.equal(writes, 1, 'changed assignments use one durable library write')
    assert.equal(field(mounted.host, 'Default Text models').value, text.id)
    assert.equal(field(mounted.host, 'Default Story prompt').value, story.id)
    assert.equal(button(mounted.host, 'Save defaults').disabled, false)
  } finally { window.Storage.prototype.setItem = originalSet }
  await click(button(mounted.host, 'Save defaults'))
  assert.equal(library().defaults.text, text.id)
  assert.equal(library().defaults.story, story.id)
  assert.equal(button(mounted.host, 'Save defaults').disabled, true)
  await mounted.close()
})

test('text catalog reload keeps cached models on failure and ignores stale results after switching profiles', async (t) => {
  const connection = ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'openai', apiKey: 'catalog-test-key' })
  catalog.saveModelCatalog(connection, [{ id: 'cached-catalog-model' }])
  const first = profiles.createSettingsProfile('text', 'Catalog first')
  const second = profiles.createSettingsProfile('text', 'Catalog second')
  const originalFetch = globalThis.fetch
  const mounted = await mount(t, App, { initialProfileId: first.id })
  try {
    globalThis.fetch = async () => { throw new Error('Catalog offline') }
    await click(button(mounted.host, 'Reload model list'))
    assert.match(mounted.host.textContent, /Refresh failed; keeping 1 cached models\. Catalog offline/)
    let complete, signal
    globalThis.fetch = (_url, options) => { signal = options.signal; return new Promise(resolve => { complete = resolve }) }
    await click(button(mounted.host, 'Reload model list'))
    await change(field(mounted.host, 'Profile / preset'), second.id)
    assert.equal(signal.aborted, true)
    await act(async () => { complete({ ok: true, json: async () => ({ data: [{ id: 'stale-catalog-model' }] }) }); await delay() })
    assert.equal(catalog.getCachedModelCatalog(connection).models.map(model => model.id).join('|'), 'cached-catalog-model')
    assert.doesNotMatch(mounted.host.textContent, /stale-catalog-model/)
  } finally { globalThis.fetch = originalFetch; await mounted.close() }
})

test('switching the Models provider aborts a stale catalog request and uses the draft connection catalog without saving', async (t) => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  const connection = ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'openai', apiKey: 'stale-openai-key', baseUrl: 'https://api.openai.com/v1', providerProfiles: {
    nanogpt: { apiKey: 'draft-nano-key', baseUrl: 'https://nano-gpt.com/api/v1', mainModel: 'stale-nano-role-model' },
  } })
  const nextConnection = { ...connection, provider: 'nanogpt', apiKey: 'draft-nano-key', baseUrl: 'https://nano-gpt.com/api/v1' }
  catalog.saveModelCatalog(connection, [{ id: 'old-provider-cached-model' }])
  catalog.saveModelCatalog(nextConnection, [{ id: 'draft-provider-cached-model' }, { id: 'draft-provider-second-model' }])
  const custom = profiles.createSettingsProfile('text', 'Provider catalog cancellation')
  const profilesBefore = JSON.stringify(library())
  mounted = await mount(t, App, { initialProfileId: custom.id })
  const mainRole = () => mounted.host.querySelector('#main-model-heading').closest('section')
  const modelBefore = field(mainRole(), 'Exact model ID').value
  assert.match(mounted.host.querySelector('.models-card [role="status"]').textContent, /1 cached models available/)
  let complete, signal, requestedUrl, authorization, calls = 0
  const response = { ok: true, json: async () => ({ data: [{ id: 'stale-switched-provider-model' }] }) }
  t.after(async () => { await mounted.close(); await act(async () => { complete?.(response); await delay() }) })
  globalThis.fetch = (url, options) => {
    calls++
    requestedUrl = url; authorization = options.headers.Authorization; signal = options.signal
    return new Promise(resolve => { complete = resolve })
  }
  await click(button(mounted.host, 'Reload model list'))
  assert.equal(requestedUrl, catalog.providerModelEndpoint(connection))
  assert.equal(authorization, 'Bearer stale-openai-key')
  assert.ok(signal, 'Catalog reload owns an abort signal')
  assert.equal(signal.aborted, false)
  await change(field(mounted.host, 'Active text provider'), 'nanogpt')
  await settle()
  assert.equal(signal.aborted, true)
  assert.equal(ai.loadAiSettings().provider, 'openai', 'Only the draft catalog changes before Save')
  assert.equal(calls, 1, 'Switching providers uses the cached catalog without an automatic network request')
  assert.equal(field(mainRole(), 'Exact model ID').value, modelBefore)
  assert.match(mounted.host.querySelector('.models-card [role="status"]').textContent, /2 cached models available/)
  assert.equal(button(mounted.host, 'Reload model list').disabled, false)
  await act(async () => { complete(response); await delay() })
  await settle()
  assert.equal(catalog.getCachedModelCatalog(connection).models.map(model => model.id).join('|'), 'old-provider-cached-model')
  assert.equal(catalog.getCachedModelCatalog(nextConnection).models.map(model => model.id).join('|'), 'draft-provider-cached-model|draft-provider-second-model')
  assert.match(mounted.host.querySelector('.models-card [role="status"]').textContent, /2 cached models available/)
  await click(mainRole().querySelector('button[aria-haspopup="listbox"]'))
  const optionLabels = [...mounted.host.querySelectorAll('[role="option"]')].map(option => option.textContent).join('|')
  assert.match(optionLabels, /draft-provider-cached-model/)
  assert.doesNotMatch(optionLabels, /old-provider-cached-model|stale-switched-provider-model/)
  assert.equal(JSON.stringify(library()), profilesBefore)
})

test('speech catalog credentials fall back to each global provider without activating it', () => {
  const connection = { ...ai.initialAiSettings, provider: 'nanogpt', apiKey: 'active-nano', speech: { ...ai.initialAiSettings.speech, apiKey: '', openaiApiKey: '' }, providerProfiles: { openai: { apiKey: 'inactive-openai' } } }
  const effective = profileCatalogSettings(profile(library().defaults.tts).settings, connection)
  assert.equal(effective.provider, 'nanogpt')
  assert.equal(effective.speech.apiKey, 'active-nano')
  assert.equal(effective.speech.openaiApiKey, 'inactive-openai')
  assert.equal(withoutProfileCredentials(effective).speech.apiKey, '')
})

test('profile changed during the asynchronous linked-book check is not overwritten by Save', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Concurrent save profile')
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id }))
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Local retained draft')
  await act(async () => {
    button(mounted.host, 'Save profile').click()
    profiles.saveSettingsProfile({ ...profile(custom.id), name: 'External saved name' })
    await delay()
  })
  await settle()
  assert.equal(profile(custom.id).name, 'External saved name')
  assert.equal(field(mounted.host, 'Profile name').value, 'Local retained draft')
  assert.match(mounted.host.textContent, /changed in another editor/)
  await mounted.close()
})

test('compact profile headers show loaded usage, kind-specific shared effects and body-portaled management actions', async (t) => {
  for (const kind of ['text', 'ui', 'chat']) {
    const id = library().defaults[kind]
    let used = await persistence.listSettingsProfileUsage(id)
    if (!used.length) {
      const created = await persistence.createBook(ai.initialAiSettings, `${kind} shared header book`)
      const selections = await persistence.getBookProfileSelections(created.book.id)
      if (kind === 'chat') {
        const text = profiles.createSettingsProfile('text', 'Chat header Text models')
        profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, chatPromptPresetId: id } })
        await persistence.saveBookProfileSelections(created.book.id, { ...selections, text: text.id })
      } else {
        await persistence.saveBookProfileSelections(created.book.id, { ...selections, [kind]: id })
      }
      used = await persistence.listSettingsProfileUsage(id)
    }
    assert.ok(used.length > 0, `${kind} shared effects must be checked with a linked book`)
    const mounted = await mount(t, Panel, panelProps({ section: kind === 'ui' ? 'appearance' : 'ai', initialProfileId: id }))
    assert.equal(await waitForProfileUsage(mounted.host), `Used in ${used.length} book${used.length === 1 ? '' : 's'}`)
    const header = mounted.host.querySelector('.profile-header-main')
    assert.ok(header, 'Missing compact profile header')
    assert.equal(field(header, kind === 'ui' ? 'UI profile' : 'Profile / preset').value, id)
    assert.ok(button(header, 'Duplicate'))
    assert.ok(header.querySelector('button[aria-label="Actions for profile"]'))
    assertNoManagementFields(mounted.host)
    assert.equal([...header.querySelectorAll('button')].some(item => ['Rename', 'Create', 'Delete', 'Set as default'].includes(item.textContent.trim())), false)
    const meta = mounted.host.querySelector('.profile-header-meta')
    assert.ok(meta, 'Missing profile metadata')
    assert.match(meta.textContent, /Shared profile/)
    assert.match(meta.textContent, /Default/)
    const warning = mounted.host.querySelector('.profile-linked-warning')
    assert.ok(warning)
    assert.match(warning.textContent, new RegExp(`\\b${used.length}\\s+linked books?\\b`))
    if (kind === 'ui') {
      assert.match(warning.textContent, /appearance/i)
      assert.match(warning.textContent, /immediately/i)
      assert.match(warning.textContent, /active/i)
      assert.doesNotMatch(warning.textContent, /next operation|new chats/i)
    } else if (kind === 'chat') {
      assert.match(warning.textContent, /new chats/i)
      assert.doesNotMatch(warning.textContent, /next operation|immediately/i)
    } else {
      assert.match(warning.textContent, /next operation/i)
      assert.doesNotMatch(warning.textContent, /immediately|new chats/i)
    }
    const menu = await openProfileMenu(mounted.host)
    assert.equal(JSON.stringify([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent.trim())), JSON.stringify(['Rename', 'Create new profile', 'Set as default', 'Delete']))
    assert.equal(button(menu, 'Set as default').disabled, true)
    assert.equal(button(menu, 'Delete').disabled, true)
    await mounted.close()
    assert.equal(document.body.querySelectorAll('[role="menu"][aria-label="Actions for profile"]').length, 0)
  }
})

test('profile toolbar contains type and profile selectors, with linked-book warnings only on dirty drafts', async t => {
  const id = library().defaults.text
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: id }))
  await waitForProfileUsage(mounted.host)
  const toolbar = mounted.host.querySelector('.profile-header-main')
  assert.ok(field(toolbar, 'Edit settings'), 'Profile type is part of the compact toolbar')
  assert.equal(field(toolbar, 'Profile / preset').value, id)
  const about = mounted.host.querySelector('.profile-about')
  assert.equal(about.open, false)
  assert.match(about.textContent, /shared global profile/i)
  assert.equal(mounted.host.querySelector('.profile-linked-warning').hidden, true, 'Saved profiles do not need a permanent warning banner')
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Density dirty draft')
  assert.equal(mounted.host.querySelector('.profile-linked-warning').hidden, false, 'Editing exposes linked-book impact before Save')
  assert.match(mounted.host.querySelector('.profile-linked-warning').textContent, /linked books?/)
  await click(button(mounted.host, 'Discard'))
  assert.equal(mounted.host.querySelector('.profile-linked-warning').hidden, true)
  assert.equal(profile(id).name, field(mounted.host, 'Profile / preset').selectedOptions[0].textContent.replace(' · Default', ''))
  await mounted.close()
})

test('profile Actions opens by keyboard and Escape returns focus to its trigger', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Keyboard actions')
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id }))
  const trigger = mounted.host.querySelector('button[aria-label="Actions for profile"]')
  assert.ok(trigger)
  assert.equal(trigger.getAttribute('aria-haspopup'), 'menu')
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  for (const openingKey of ['ArrowDown', 'ArrowUp']) {
    trigger.focus()
    await key(trigger, openingKey)
    const menu = document.body.querySelector('[role="menu"][aria-label="Actions for profile"]')
    assert.ok(menu, `${openingKey} should open the menu`)
    assert.equal(mounted.host.contains(menu), false)
    assert.equal(trigger.getAttribute('aria-expanded'), 'true')
    assert.equal(trigger.getAttribute('aria-controls'), menu.id)
    assert.ok(document.activeElement === button(menu, 'Rename'), 'First enabled action receives focus')
    await key(document.activeElement, 'ArrowDown')
    assert.ok(document.activeElement === button(menu, 'Create new profile'), 'ArrowDown moves to the next action')
    await key(document.activeElement, 'Escape')
    assert.equal(document.body.querySelectorAll('[role="menu"][aria-label="Actions for profile"]').length, 0)
    assert.equal(trigger.getAttribute('aria-expanded'), 'false')
    assert.ok(document.activeElement === trigger, 'Escape restores focus to Actions')
  }
})

test('Rename focuses its inline input; Done closes management without saving the draft', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Explicit rename')
  let saves = 0
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id, onSaved: () => { saves += 1 } }))
  const input = await openRename(mounted.host)
  assert.ok(document.activeElement === input, 'Rename focuses the profile name input')
  await change(input, 'Renamed draft')
  assert.equal(profile(custom.id).name, 'Explicit rename')
  await click(button(mounted.host.querySelector('.profile-management-fields'), 'Done'))
  assertNoManagementFields(mounted.host)
  assert.equal(profile(custom.id).name, 'Explicit rename')
  assert.equal(saves, 0)
  assert.equal(button(mounted.host, 'Save profile').disabled, false)
  assert.match(mounted.host.querySelector('.profile-save-bar').textContent, /Unsaved draft/)
  const reopened = await openRename(mounted.host)
  assert.equal(reopened.value, 'Renamed draft')
  await click(button(mounted.host, 'Done'))
  await click(button(mounted.host, 'Save profile'))
  assert.equal(profile(custom.id).name, 'Renamed draft')
  assert.equal(saves, 1)
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
})

test('Create new profile reveals inline creation fields; Cancel creates nothing and clears the name', async (t) => {
  const source = profiles.createSettingsProfile('text', 'Creation source')
  const beforeDefaults = JSON.stringify(library().defaults)
  const beforeIds = JSON.stringify(library().profiles.map(item => item.id))
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: source.id }))
  const picker = mounted.host.querySelector('.profile-header-main .profile-selection select')
  assert.ok(picker)
  await profileAction(mounted.host, 'Create new profile')
  const management = mounted.host.querySelector('.profile-management-fields')
  assert.ok(management)
  const input = field(management, 'New profile name')
  assert.equal(management.querySelectorAll('input').length, 1)
  assert.ok(button(management, 'Create'))
  await change(input, 'Cancelled profile')
  await click(button(management, 'Cancel'))
  assertNoManagementFields(mounted.host)
  assert.equal(JSON.stringify(library().profiles.map(item => item.id)), beforeIds)
  assert.equal(field(mounted.host, 'Profile / preset').value, source.id)
  await profileAction(mounted.host, 'Create new profile')
  assert.equal(field(mounted.host, 'New profile name').value, '')
  await change(field(mounted.host, 'New profile name'), 'Created inline profile')
  await click(button(mounted.host.querySelector('.profile-management-fields'), 'Create'))
  assert.equal(picker.disabled, false)
  assert.ok(document.activeElement === picker, 'Successful creation focuses the persistent profile picker after busy clears')
  const createdId = field(mounted.host, 'Profile / preset').value
  assert.notEqual(createdId, source.id)
  assert.equal(profile(createdId).name, 'Created inline profile')
  assert.equal(library().profiles.length, JSON.parse(beforeIds).length + 1)
  assert.equal(JSON.stringify(library().defaults), beforeDefaults)
  assertNoManagementFields(mounted.host)
  assert.equal(button(mounted.host, 'Save profile').disabled, true)
})

test('Settings breadcrumbs follow AI tabs, profile kind/picker, draft name and global sections', async (t) => {
  const first = profiles.createSettingsProfile('text', 'Breadcrumb first')
  const second = profiles.createSettingsProfile('text', 'Breadcrumb second')
  const mounted = await mount(t, App, { initialProfileId: first.id })
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Writing', profileLabels.text, first.name])
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile / preset'), second.id)
  await settle()
  assertNoManagementFields(mounted.host)
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Writing', profileLabels.text, second.name])
  await openRename(mounted.host)
  await change(field(mounted.host, 'Profile name'), 'Breadcrumb draft')
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Writing', profileLabels.text, 'Breadcrumb draft'])
  await click(button(mounted.host, 'Done'))
  await click(button(mounted.host, 'Discard'))
  await change(field(mounted.host, 'Edit settings'), 'story')
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Writing', profileLabels.story, profile(library().defaults.story).name])
  await change(field(mounted.host, 'Edit settings'), 'summary')
  await settle()
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Writing', profileLabels.summary, profile(library().defaults.summary).name])
  await click(button(mounted.host, 'Connections'))
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Connections'])
  await click(button(mounted.host, 'UI'))
  assertBreadcrumbs(mounted.host, ['Global Settings', 'Appearance', profile(library().defaults.ui).name])
  await click(button(mounted.host, 'Application'))
  assertBreadcrumbs(mounted.host, ['Global Settings', 'Application'])
  await click(button(mounted.host, 'Sync'))
  assertBreadcrumbs(mounted.host, ['Global Settings', 'Sync'])
})

test('book Edit identifies global shared scope; Duplicate does not reassign the book or change defaults', async (t) => {
  const original = profiles.createSettingsProfile('text', 'Book origin shared profile')
  const created = await persistence.createBook(ai.initialAiSettings, 'Origin contract book')
  await persistence.saveBookProfileSelections(created.book.id, { ...defaults(), text: original.id })
  const beforeSelections = JSON.stringify(await persistence.getBookProfileSelections(created.book.id))
  const beforeDefaults = JSON.stringify(library().defaults)
  const beforeConfiguration = JSON.stringify(profiles.profileConfiguration(profile(original.id)))
  const mounted = await mount(t, App, { book: { id: created.book.id, title: created.book.title } })
  assertBreadcrumbs(mounted.host, ['Book settings', created.book.title, 'Profiles'])
  await click(button(mounted.host, 'Context'))
  assertBreadcrumbs(mounted.host, ['Book settings', created.book.title, 'Context'])
  await click(button(mounted.host, 'Profiles'))
  await click(mounted.host.querySelector('[aria-label="Edit Text models profile"]'))
  assertBreadcrumbs(mounted.host, ['Global Settings', 'AI', 'Writing', profileLabels.text, original.name])
  const origin = mounted.host.querySelector('.profile-origin-note')
  assert.ok(origin)
  assert.equal(origin.textContent.trim(), `Opened from “${created.book.title}”. You are editing a shared global profile, not a book-only override.`)
  assert.equal(await waitForProfileUsage(mounted.host), 'Used in 1 book')
  const warning = mounted.host.querySelector('.profile-linked-warning')
  assert.ok(warning)
  assert.match(warning.textContent, /shared|linked/i)
  assert.match(warning.textContent, /1/)
  assert.equal(button(await openProfileMenu(mounted.host), 'Delete').disabled, true)
  await key(document.body.querySelector('[role="menu"][aria-label="Actions for profile"]'), 'Escape')
  await click(button(mounted.host.querySelector('.profile-header-main'), 'Duplicate'))
  const copyId = field(mounted.host, 'Profile / preset').value
  assert.notEqual(copyId, original.id)
  assert.equal(JSON.stringify(profiles.profileConfiguration(profile(copyId))), beforeConfiguration)
  assert.equal(JSON.stringify(profiles.profileConfiguration(profile(original.id))), beforeConfiguration)
  assert.equal(JSON.stringify(await persistence.getBookProfileSelections(created.book.id)), beforeSelections)
  assert.equal(JSON.stringify(library().defaults), beforeDefaults)
  assert.equal(await waitForProfileUsage(mounted.host), 'Used in 0 books')
  const copyWarning = mounted.host.querySelector('.profile-linked-warning')
  assert.ok(copyWarning, 'Shared effects warning remains visible for an unused copy')
  assert.match(copyWarning.textContent, /No books currently use this profile/)
  const notice = mounted.host.querySelector('.profile-copy-notice[role="status"]')
  assert.ok(notice, 'Duplicate reports the saved copy without implying book reassignment')
  assert.match(notice.textContent, /select|choose/i)
  assert.match(notice.textContent, /Profiles/)
  assert.match(notice.textContent, /book/i)
  assertNoManagementFields(mounted.host)
  await click(button(mounted.host, `Back to Profiles · ${created.book.title}`))
  assertBreadcrumbs(mounted.host, ['Book settings', created.book.title, 'Profiles'])
  assert.equal(field(mounted.host, profileLabels.text).value, original.id)
})

for (const choice of ['Save and continue', 'Discard and continue']) {
  test(`Duplicate respects ${choice} and copies saved configuration, never unsaved edits`, async (t) => {
    const source = profiles.createSettingsProfile('text', `Duplicate guard ${choice}`)
    profiles.saveSettingsProfile({ ...source, settings: { ...source.settings, mainModel: 'duplicate-saved-model' } })
    const beforeDefaults = JSON.stringify(library().defaults)
    const beforeSelections = JSON.stringify(await persistence.getBookProfileSelections(fixture.book.id))
    const beforeCount = library().profiles.length
    let editor
    const mounted = await mount(t, Panel, panelProps({ initialProfileId: source.id, renderEditor: props => { editor = props; return null } }))
    const picker = mounted.host.querySelector('.profile-header-main .profile-selection select')
    assert.ok(picker)
    await openRename(mounted.host)
    await change(field(mounted.host, 'Profile name'), 'Duplicate edited source')
    await act(async () => editor.onChange({ ...editor.settings, mainModel: 'duplicate-edited-model' }))
    await click(button(mounted.host, 'Duplicate'))
    assert.ok(mounted.host.querySelector('[role="alertdialog"]'))
    assert.equal(library().profiles.length, beforeCount)
    assert.equal(field(mounted.host, 'Profile / preset').value, source.id)
    await click(button(mounted.host, 'Keep editing'))
    assert.equal(field(mounted.host, 'Profile name').value, 'Duplicate edited source')
    assert.equal(profile(source.id).settings.mainModel, 'duplicate-saved-model')
    assert.equal(library().profiles.length, beforeCount)
    await click(button(mounted.host, 'Duplicate'))
    await click(button(mounted.host, choice))
    assert.equal(mounted.host.querySelectorAll('[role="alertdialog"]').length, 0)
    assert.equal(picker.disabled, false)
    assert.ok(document.activeElement === picker, 'Successful guarded duplication focuses the persistent profile picker after busy and pending clear')
    const copyId = field(mounted.host, 'Profile / preset').value
    const saved = choice === 'Save and continue'
    assert.notEqual(copyId, source.id)
    assert.equal(library().profiles.length, beforeCount + 1)
    assert.equal(profile(source.id).name, saved ? 'Duplicate edited source' : source.name)
    assert.equal(profile(source.id).settings.mainModel, saved ? 'duplicate-edited-model' : 'duplicate-saved-model')
    assert.equal(profile(copyId).name, `${profile(source.id).name} copy`)
    assert.equal(JSON.stringify(profiles.profileConfiguration(profile(copyId))), JSON.stringify(profiles.profileConfiguration(profile(source.id))))
    assert.equal(JSON.stringify(library().defaults), beforeDefaults)
    assert.equal(JSON.stringify(await persistence.getBookProfileSelections(fixture.book.id)), beforeSelections)
    assertNoManagementFields(mounted.host)
    assert.equal(button(mounted.host, 'Save profile').disabled, true)
    assert.ok(mounted.host.querySelector('.profile-copy-notice[role="status"]'))
  })
}

test('chat prompt copies direct book-origin guidance to their Text models role without reassigning it', async (t) => {
  const prompts = Object.fromEntries(['chat', 'character'].map(kind => [kind, profiles.createSettingsProfile(kind, `${kind} role guidance`)]))
  const text = profiles.createSettingsProfile('text', 'Prompt guidance Text models')
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, chatPromptPresetId: prompts.chat.id, characterPromptPresetId: prompts.character.id } })
  const created = await persistence.createBook(ai.initialAiSettings, 'Prompt guidance book')
  await persistence.saveBookProfileSelections(created.book.id, { ...defaults(), text: text.id })
  const beforeSelections = JSON.stringify(await persistence.getBookProfileSelections(created.book.id))
  const beforeDefaults = JSON.stringify(library().defaults)
  const beforeText = JSON.stringify(profiles.profileConfiguration(profile(text.id)))
  for (const kind of ['chat', 'character']) {
    const source = prompts[kind]
    const role = kind === 'chat' ? 'Chat' : 'Character chat'
    const mounted = await mount(t, Panel, panelProps({ initialProfileId: source.id, bookOriginTitle: created.book.title }))
    assertNoManagementFields(mounted.host)
    await click(button(mounted.host.querySelector('.profile-header-main'), 'Duplicate'))
    const copyId = field(mounted.host, 'Profile / preset').value
    assert.notEqual(copyId, source.id)
    assert.equal(profile(copyId).kind, kind)
    assert.equal(JSON.stringify(profiles.profileConfiguration(profile(copyId))), JSON.stringify(profiles.profileConfiguration(profile(source.id))))
    const notice = mounted.host.querySelector('.profile-copy-notice[role="status"]')
    const about = mounted.host.querySelector('details.profile-about')
    assert.ok(notice)
    assert.ok(about)
    for (const guidance of [notice, about]) {
      assert.match(guidance.textContent, /Text models profile/)
      assert.equal(guidance.textContent.includes(role), true)
      assert.doesNotMatch(guidance.textContent, /Return to Profiles[^.]*select this copy|select (?:this |the )?copy (?:directly )?in (?:a |the )?book[’']s Profiles/i)
      assert.doesNotMatch(guidance.textContent, /(?:select|choose) (?:this |the )?(?:prompt|preset)(?: copy)? (?:directly )?in (?:the )?(?:book(?:[’']s)? )?Profiles/i)
    }
    assert.equal(JSON.stringify(await persistence.getBookProfileSelections(created.book.id)), beforeSelections)
    assert.equal(JSON.stringify(library().defaults), beforeDefaults)
    assert.equal(JSON.stringify(profiles.profileConfiguration(profile(text.id))), beforeText)
    await mounted.close()
  }
})


test('provider-only Save stays available while linked-book usage is checking or failed and never writes a profile', async (t) => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  ai.saveAiSettings({ ...ai.loadAiSettings(), provider: 'fake', apiKey: '', baseUrl: '' })
  const custom = profiles.createSettingsProfile('text', 'Provider save without usage')
  const profilesBefore = JSON.stringify(library())
  const db = await persistence.database()
  const entities = db.table('entities')
  const originalWhere = entities.where
  let release, reject
  const pendingBooks = new Promise((resolve, fail) => { release = resolve; reject = fail })
  t.after(() => { entities.where = originalWhere; release([]) })
  entities.where = function(...args) {
    const clause = originalWhere.apply(this, args)
    if (args[0] === 'type') {
      const originalEquals = clause.equals
      clause.equals = function(value) {
        const collection = originalEquals.call(this, value)
        if (value === 'book') collection.toArray = () => pendingBooks
        return collection
      }
    }
    return clause
  }
  mounted = await mount(t, App, { initialProfileId: custom.id })
  assert.match(mounted.host.querySelector('.profile-header-meta').textContent, /Checking linked books/)
  await change(field(mounted.host, 'Active text provider'), 'openai')
  assert.equal(button(mounted.host, 'Save text provider').disabled, false, 'Provider-only Save does not await profile usage')
  const originalSet = window.Storage.prototype.setItem
  let profileWrites = 0
  window.Storage.prototype.setItem = function(key, value) {
    if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) profileWrites++
    return originalSet.call(this, key, value)
  }
  try {
    await click(button(mounted.host, 'Save text provider'))
    assert.equal(ai.loadAiSettings().provider, 'openai')
    assert.equal(JSON.stringify(library()), profilesBefore)
    await act(async () => { reject(new Error('Provider save usage unavailable')); await delay() })
    await settle()
    assert.match(mounted.host.querySelector('.profile-header-meta [role="alert"]').textContent, /Linked books could not be checked/)
    await change(field(mounted.host, 'Active text provider'), 'fake')
    assert.equal(button(mounted.host, 'Save text provider').disabled, false, 'A failed usage lookup only blocks profile changes, not the global provider')
    await click(button(mounted.host, 'Save text provider'))
    assert.equal(ai.loadAiSettings().provider, 'fake')
    assert.equal(profileWrites, 0)
    assert.equal(JSON.stringify(library()), profilesBefore)
    assert.equal(button(mounted.host, 'Discard').disabled, true)
  } finally { window.Storage.prototype.setItem = originalSet }
})

test('checking or failed linked-book usage never invents a count and keeps Delete disabled', async (t) => {
  const custom = profiles.createSettingsProfile('text', 'Usage unavailable')
  const db = await persistence.database()
  const entities = db.table('entities')
  const originalWhere = entities.where
  let release, reject
  const pendingBooks = new Promise((resolve, fail) => { release = resolve; reject = fail })
  t.after(() => { entities.where = originalWhere; release([]) })
  // Hold only the public book-list query, without blocking unrelated persistence reads.
  entities.where = function(...args) {
    const clause = originalWhere.apply(this, args)
    if (args[0] === 'type') {
      const originalEquals = clause.equals
      clause.equals = function(value) {
        const collection = originalEquals.call(this, value)
        if (value === 'book') collection.toArray = () => pendingBooks
        return collection
      }
    }
    return clause
  }
  const mounted = await mount(t, Panel, panelProps({ initialProfileId: custom.id }))
  const checking = [...mounted.host.querySelectorAll('.profile-header-meta [role="status"]')].find(item => item.textContent.includes('Checking linked books'))
  assert.ok(checking, 'Checking linked books is an accessible metadata status')
  assert.equal(mounted.host.querySelectorAll('details.profile-usage').length, 0)
  assert.doesNotMatch(mounted.host.textContent, /Used in \d+ books?/)
  assert.equal(mounted.host.querySelectorAll('.profile-linked-warning').length, 0)
  let menu = await openProfileMenu(mounted.host)
  assert.equal(button(menu, 'Delete').disabled, true)
  await key(menu, 'Escape')
  await act(async () => { reject(new Error('Usage query unavailable')); await delay() })
  await settle()
  const usageError = [...mounted.host.querySelectorAll('.profile-header-meta [role="alert"]')].find(item => item.textContent.includes('Linked books could not be checked'))
  assert.ok(usageError, 'Failed usage lookup is an accessible metadata alert')
  assert.equal(mounted.host.querySelectorAll('details.profile-usage').length, 0)
  assert.doesNotMatch(mounted.host.textContent, /Used in \d+ books?/)
  menu = await openProfileMenu(mounted.host)
  assert.equal(button(menu, 'Delete').disabled, true)
  await key(menu, 'Escape')
  entities.where = originalWhere
  await click(button(mounted.host, 'Retry linked books'))
  assert.equal(await waitForProfileUsage(mounted.host), 'Used in 0 books')
  const warning = mounted.host.querySelector('.profile-linked-warning')
  assert.ok(warning, 'Unused profiles still explain shared effects after usage is ready')
  assert.match(warning.textContent, /No books currently use this profile/)
  assert.equal(button(await openProfileMenu(mounted.host), 'Delete').disabled, false)
})

test('Visual Novel model profiles and both prompt editors are accessible during play', async t => {
  const { book } = await persistence.createBook(ai.initialAiSettings, 'Profile controls')
  const pictures = profiles.createSettingsProfile('image', 'Novel art')
  const favorite = { ...media.imageFavorite(media.documentedImageModels.find(model => model.id === 'gpt-image-1'), []),
    alias: 'Station scenes', enabledSizes: ['1024x1024', '1024x1536'] }
  profiles.saveSettingsProfile({ ...pictures, media: { favorites: [favorite], defaultAlias: favorite.alias } })
  const models = profiles.createSettingsProfile('visualNovel', 'Novel models')
  const turn = profiles.createSettingsProfile('vnPrompt', 'Adventure')
  const image = profiles.createSettingsProfile('vnImagePrompt', 'Wide angles')
  const editor = await mount(t, Panel, panelProps({ initialProfileId: models.id }))
  await waitForProfileUsage(editor.host)
  assert.equal(field(editor.host, 'Edit settings').value, 'visualNovel')
  await change(field(editor.host, 'Exact model ID'), 'custom/novel')
  assert.equal(field(editor.host, 'Thinking effort').value, '')
  await change(field(editor.host, 'Thinking effort'), 'low')
  const more = editor.host.querySelector('.vn-generation-options').closest('details')
  assert.equal(more.open, false)
  await click(more.querySelector('summary'))
  await click(field(editor.host, 'Inherit the Main context cap'))
  await change(field(editor.host, 'Visual Novel context cap'), '32k')
  await change(field(editor.host, 'Summary model ID'), 'recap')
  await change(field(editor.host, 'Summary thinking effort'), 'medium')
  await click(field(editor.host, 'Show turn details'))
  await change(field(editor.host, 'Turn length'), 'short')
  const suggestions = editor.host.querySelector('.vn-profile-fields input[type="checkbox"]')
  assert.equal(suggestions.checked, false)
  await click(suggestions)
  await change(field(editor.host, 'Suggested reply thinking effort'), 'default')
  await change(field(editor.host, 'Illustration model'), favorite.alias)
  const ratio = field(editor.host, 'Illustration aspect ratio')
  assert.equal(ratio.value, '')
  assert.match(ratio.textContent, /Portrait · 2:3 · 1024 × 1536/)
  assert.doesNotMatch(ratio.textContent, /Landscape/)
  await change(ratio, '2:3')
  // Match exactly so the adjacent Illustration model selector cannot win a prefix match.
  const mode = [...editor.host.querySelectorAll('label')]
    .find(label => label.querySelector('.arc-field__label')?.textContent === 'Illustration mode').querySelector('select')
  assert.equal(mode.value, 'cinematic')
  assert.deepEqual([...mode.options].map(option => option.value), ['cinematic', 'turn', 'speaker', 'line'])
  await change(mode, 'speaker')
  await change(field(editor.host, 'Illustration frequency'), 'first')
  assert.match(editor.host.textContent, /Only the first shot is generated/)
  const sheet = field(editor.host, 'Prefer character sheets')
  assert.equal(sheet.checked, false)
  assert.equal(field(editor.host, 'Include previous illustration').checked, true)
  await click(sheet)
  await click(button(editor.host, 'Save profile'))
  await waitForProfileSave(editor.host)
  assert.equal(profile(models.id).visualNovel.illustrationReferences.characterSheet, true)
  assert.equal(profile(models.id).visualNovel.textModel, 'custom/novel')
  assert.equal(profile(models.id).visualNovel.turnLength, 'short')
  assert.equal(profile(models.id).visualNovel.thinkingEffort, 'low')
  assert.equal(profile(models.id).visualNovel.contextLimit, '32k')
  assert.equal(profile(models.id).visualNovel.showTurnDetails, true)
  assert.deepEqual(profile(models.id).visualNovel.summary, { textModel: 'recap', thinkingEffort: 'medium' })
  assert.deepEqual(profile(models.id).visualNovel.suggestions, { thinkingEffort: 'default' })
  assert.equal(profile(models.id).visualNovel.aiSuggestedResponses, true)
  assert.equal(profile(models.id).visualNovel.illustrationRatio, '2:3')
  assert.equal(profile(pictures.id).media.favorites[0].defaultSize, '1024x1024')
  assert.equal(profile(models.id).visualNovel.illustrationMode, 'speaker')
  assert.equal(profile(models.id).visualNovel.illustrationFrequency, 'first')
  await editor.close()

  let changes = 0
  const mounted = await mount(t, VisualNovelProfileControls, { bookId: book.id, onChange() { changes++ } })
  const { host } = mounted
  await click(host.querySelector('summary'))
  await change(field(host, 'Visual Novel profile'), models.id)
  await settle()
  assert.equal((await persistence.getBookProfileSelections(book.id)).visualNovel, models.id)
  for (const [label, selected, template] of [['Turn prompt', turn, 'Follow {{player}}'], ['Image prompt', image, 'Show {{setting}}']]) {
    await change(field(host, label), selected.id)
    await settle()
    await click(host.querySelector(`button[aria-label="Edit ${label.toLowerCase()}"]`))
    await change(host.querySelector('textarea'), '{{unknown}}')
    assert.equal(button(host, 'Save Book prompt').disabled, true)
    await change(host.querySelector('textarea'), template)
    await click(button(host, 'Save Book prompt'))
    assert.equal(profile(selected.id).template, template)
    assert.equal(field(host, label).value, selected.id)
  }
  assert.equal(changes, 5)
})

test('in-play edits default to a Book copy, support explicit shared saves and preserve stale drafts', async t => {
  const { book } = await persistence.createBook(ai.initialAiSettings, 'Platform')
  const { book: linked } = await persistence.createBook(ai.initialAiSettings, 'Concourse')
  const turn = profiles.createSettingsProfile('vnPrompt', 'Shared turn')
  const image = profiles.createSettingsProfile('vnImagePrompt', 'Shared art')
  const model = profiles.createSettingsProfile('visualNovel', 'Shared generation')
  const initial = { ...defaults(), vnPrompt: turn.id, vnImagePrompt: image.id, visualNovel: model.id }
  await persistence.saveBookProfileSelections(book.id, initial)
  await persistence.saveBookProfileSelections(linked.id, initial)
  const { host } = await mount(t, VisualNovelProfileControls, { bookId: book.id, onChange() {} })
  await click(host.querySelector('summary'))
  const edit = kind => click(host.querySelector('button[aria-label="Edit ' + kind + ' prompt"]'))
  await edit('turn')
  assert.equal(field(host, 'Save prompt for').value, 'book')
  assert.match(host.textContent, /used by 2 Books/)
  const before = library().profiles.length
  await change(host.querySelector('textarea'), 'Cancelled')
  await click(button(host, 'Cancel'))
  assert.equal(library().profiles.length, before)
  await edit('turn')
  await change(host.querySelector('textarea'), 'Platform only')
  await click(button(host, 'Save Book prompt'))
  const privateId = (await persistence.getBookProfileSelections(book.id)).vnPrompt
  assert.notEqual(privateId, turn.id)
  assert.equal(profile(privateId).template, 'Platform only')
  assert.equal(profile(turn.id).template, turn.template)
  await edit('image')
  assert.equal(field(host, 'Save prompt for').value, 'book')
  await change(field(host, 'Save prompt for'), 'shared')
  assert.match(host.textContent, /illustration can cost credits/)
  await change(host.querySelector('textarea'), 'Sketch {{direction}}')
  await click(button(host, 'Save shared prompt'))
  assert.equal(profile(image.id).template, 'Sketch {{direction}}')
  assert.equal(library().profiles.length, before + 1)

  await edit('turn')
  await change(host.querySelector('textarea'), 'Keep these words')
  const original = window.Storage.prototype.setItem
  window.Storage.prototype.setItem = function (key, value) {
    if (key === profiles.SETTINGS_PROFILES_STORAGE_KEY) throw new Error('Storage full')
    return original.call(this, key, value)
  }
  try {
    await click(button(host, 'Save Book prompt'))
    assert.equal(host.querySelector('textarea').value, 'Keep these words')
    assert.match(host.textContent, /Storage full/)
  } finally { window.Storage.prototype.setItem = original }
  await act(async () => persistence.saveBookProfileSelections(book.id, initial))
  await click(button(host, 'Save Book prompt'))
  assert.match(host.textContent, /changed in another editor/)
  assert.equal(host.querySelector('textarea').value, 'Keep these words')
  assert.equal(profile(privateId).template, 'Platform only')
  assert.equal(profile(turn.id).template, turn.template)

  const toggles = []
  const options = { model: 'Local model', profile: model, enabled: false, saving: false, error: '',
    toggle: (enabled, scope) => { toggles.push([enabled, scope?.books.length]) } }
  const art = await mount(t, module.exports.IllustrationOptions, { options, busy: false })
  const scope = field(art.host, 'Illustration setting applies to')
  assert.equal(scope.value, 'book')
  assert.match(art.host.textContent, /used by 2 Books/)
  assert.match(art.host.textContent, /cost credits/)
  await click(art.host.querySelector('input'))
  await change(scope, 'shared')
  await click(art.host.querySelector('input'))
  assert.deepEqual(toggles, [[true, undefined], [true, 2]])
  assert.equal(scope.value, 'book', 'shared changes require a fresh choice')
  await click(field(art.host, 'Prefer location environment'))
  assert.equal(toggles[2][0].environment, true)
  assert.equal(toggles[2][1], undefined)
  await change(field(art.host, 'Illustration mode'), 'speaker')
  assert.deepEqual(toggles[3], [{ illustrationMode: 'speaker', illustrationFrequency: 'all' }, undefined])
})

test.beforeEach(t => {
  const originalSet = window.Storage.prototype.setItem
  const originalConfirm = window.confirm
  const originalFetch = globalThis.fetch
  t.after(() => {
    window.Storage.prototype.setItem = originalSet
    window.confirm = originalConfirm
    globalThis.fetch = originalFetch
  })
})

test('Chat opens the book text profile, follows its assigned prompt and guards task changes', async t => {
  const chat = profiles.createSettingsProfile('chat', 'Station assistant')
  const text = profiles.createSettingsProfile('text', 'Station roles')
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, mainModel: 'station/main', chatModel: '', chatPromptPresetId: chat.id } })
  const selections = { ...defaults(), text: text.id }
  const { book } = await persistence.createBook(ai.initialAiSettings, 'Station book')
  await persistence.saveBookProfileSelections(book.id, selections)
  const { host } = await mount(t, App, { book: { id: book.id, title: book.title } })
  assert.deepEqual([...host.querySelectorAll('.book-profile-group h2')].map(item => item.textContent), ['Writing', 'Chat', 'Media', 'Speech', 'Visual Novel', 'Appearance'])
  assert.match(host.textContent, /Assistant · station\/main · Station assistant/)
  await click(host.querySelector('[aria-label="Edit chat roles"]'))
  assert.equal(host.querySelector('#ai-tab-chat').getAttribute('aria-selected'), 'true')
  assert.match(host.querySelector('.profile-header-meta').textContent, /Selected for “Station book”/)
  assert.equal(field(host, 'Profile / preset').value, text.id)
  await change(field(host, 'Edit settings'), 'chat')
  assert.equal(field(host, 'Profile / preset').value, chat.id)
  await openRename(host)
  await change(field(host, 'Profile name'), 'New station name')
  await click(button(host, 'Media'))
  await click(button(host, 'Keep editing'))
  assert.equal(field(host, 'Profile name').value, 'New station name')
  await click(button(host, 'Writing'))
  await click(button(host, 'Discard and continue'))
  assert.equal(field(host, 'Profile / preset').value, text.id)
  assert.equal(profile(chat.id).name, 'Station assistant')
  await click(button(host, 'Back to Profiles · Station book'))
  assert.equal(field(host, 'Text models').value, text.id)
  assert.equal((await persistence.getBookProfileSelections(book.id)).text, text.id)
})

test('image favorites share editable enhancement presets and reset independently after saving', async t => {
  const image = profiles.createSettingsProfile('image', 'Station illustrations')
  const favorites = media.documentedImageModels.filter(item => item.provider === 'novelai').map(item => media.imageFavorite(item, []))
  profiles.saveSettingsProfile({ ...image, media: { favorites, defaultAlias: favorites[0].alias } })
  const { host, close } = await mount(t, Panel, panelProps({ initialProfileId: image.id }))
  await waitForProfileUsage(host)
  const favorite = index => host.querySelectorAll('.image-favorite')[index]
  const picker = index => field(favorite(index), 'Enhancement preset')
  assert.match(picker(0).selectedOptions[0].textContent, /Automatic · NovelAI V4.5/)
  const v5 = favorites.findIndex(item => item.id === 'nai-diffusion-5-curated')
  assert.equal(picker(v5).selectedOptions[0].textContent, 'Automatic · NovelAI V5')
  await change(picker(v5), 'standard')
  assert.equal(picker(v5).selectedOptions[0].textContent, 'Standard')
  await click(button(favorite(v5), 'Reset to automatic'))
  await click(button(favorite(v5), 'Make editable copy'))
  const copy = favorite(v5).querySelector('textarea[aria-label="Enhancement instructions"]')
  assert.match(copy.value, /NovelAI Diffusion V5/)
  assert.match(copy.value, /{{rain}}/)
  await change(copy, 'Temporary directions.')
  await click(button(favorite(v5), 'Reset to automatic'))
  assert.match(favorite(v5).textContent, /NovelAI Diffusion V5/)
  assert.doesNotMatch(favorite(v5).textContent, /Temporary directions/)
  await click(button(favorite(0), 'Make editable copy'))
  const id = picker(0).value
  assert.ok(id)
  await change(field(favorite(0), 'Preset name'), 'Engraving')
  await change(favorite(0).querySelector('textarea[aria-label="Enhancement instructions"]'), 'Use fine ink lines.')
  await change(picker(1), id)
  assert.match(favorite(0).textContent, /affects 2 favorites/)
  assert.equal(profile(image.id).media.enhancementPresets, undefined)
  await click(button(host, 'Save profile'))
  await waitForProfileSave(host)
  await waitForProfileUsage(host)
  const selected = () => profiles.resolveProfileMediaSettings({ ...defaults(), image: image.id })
  assert.equal(selected().enhancementPresets[0].instructions, 'Temporary directions.')
  assert.equal(selected().enhancementPresets[1].instructions, 'Use fine ink lines.')
  assert.equal(selected().enhancementPresets[1].name, 'Engraving')
  const book = await mount(t, BookProfilesPanel, { library: library(), selections: { ...defaults(), image: image.id }, busy: false, error: '', onChange() {}, onEdit() {}, onRetry() {} })
  assert.match(book.host.textContent, /Enhance with Engraving/)
  await book.close()
  assert.equal(selected().favorites.filter(item => item.enhancementPresetId === id).length, 2)
  await click(button(favorite(0), 'Reset to automatic'))
  await click(button(host, 'Save profile'))
  await waitForProfileSave(host)
  assert.equal(selected().favorites.filter(item => item.enhancementPresetId === id).length, 1)
  assert.equal(selected().favorites[0].enhancementPresetId, undefined)
  await close()
  const selections = { ...defaults(), image: image.id }
  const definitions = profiles.settingsProfilesForSelections(selections)
  const exported = definitions.find(item => item.id === image.id)
  assert.equal(exported.media.enhancementPresets[1].id, id)
  assert.equal(exported.media.keys, undefined)
  assert.equal(profiles.importSettingsProfiles(definitions, selections).image, image.id)
  assert.throws(() => profiles.saveSettingsProfile({ ...exported, media: { ...exported.media, enhancementPresets: [] } }), /available enhancement preset/)
  assert.equal(selected().enhancementPresets[1].id, id)
})

test.after(async () => {
  try { (await persistence.database()).close() } finally { dom.window.close() }
})

test('a shared Text profile can route Writing and Chat to independent catalogs without changing Connections', async t => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  const global = { ...ai.loadAiSettings(), provider: 'fake', apiKey: '', baseUrl: '',
    providerProfiles: { novelai: { apiKey: 'writing-private' }, openrouter: { apiKey: 'chat-private' } } }
  ai.saveAiSettings(global)
  const text = profiles.createSettingsProfile('text', 'Mixed connections')
  mounted = await mount(t, App, { initialProfileId: text.id })
  const { host } = mounted
  await waitForProfileUsage(host)
  const role = id => host.querySelector('#' + id + '-model-heading').closest('section')
  await change(field(role('main'), 'Main provider'), 'novelai')
  await change(field(role('main'), 'Exact model ID'), 'glm-4-6')
  assert.ok(field(host, 'NovelAI output limit'))
  assert.equal(field(role('support'), 'Support provider').value, '')
  await click(button(host, 'Save profile'))
  await waitForProfileSave(host)
  await click(button(host, 'Chat'))
  await waitForProfileUsage(host)
  await change(field(role('chat'), 'Chat provider'), 'openrouter')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([String(url), options.headers.Authorization])
    return Response.json({ data: [{ id: 'router/helper', context_length: 72000 }] })
  })
  await click(button(role('chat'), 'Reload OpenRouter models'))
  assert.deepEqual(calls, [['https://openrouter.ai/api/v1/models', 'Bearer chat-private']])
  await change(field(role('chat'), 'Exact model ID'), 'router/helper')
  await click(button(host, 'Save profile'))
  await waitForProfileSave(host)
  const saved = profile(text.id).settings
  assert.deepEqual(saved.roleProviders, { main: 'novelai', chat: 'openrouter' })
  assert.equal(saved.mainModel, 'glm-4-6')
  assert.equal(saved.chatModel, 'router/helper')
  assert.equal(saved.chatModelContextLength, 72000)
  assert.doesNotMatch(JSON.stringify(saved), /writing-private|chat-private/)
  assert.equal(ai.loadAiSettings().provider, 'fake')
})

test('Visual Novel loads its own catalog, clears old model IDs and saves only its provider choice', async t => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  const global = ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'fake', providerProfiles: {
    novelai: { apiKey: 'writing-private' }, openrouter: { apiKey: 'play-private' },
  } })
  const text = profiles.createSettingsProfile('text', 'Prose')
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, mainModel: 'glm-4-6', roleProviders: { main: 'novelai' } } })
  const visual = profiles.createSettingsProfile('visualNovel', 'Separate VN')
  profiles.saveSettingsProfile({ ...visual, visualNovel: {
    ...visual.visualNovel, textModel: 'old-turn', textModelContextLength: 8000,
    summary: { textModel: 'old-summary', textModelContextLength: 7000, thinkingEffort: 'low' },
    suggestions: { textModel: 'hidden-reply', textModelContextLength: 6000 }, imageAlias: 'My art',
  } })
  const props = panelProps({ initialProfileId: visual.id, bookSelections: { ...defaults(), text: text.id, visualNovel: visual.id } })
  const calls = []
  let complete, pending
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([String(url), options.headers.Authorization])
    if (calls.length === 1) {
      pending = options.signal
      return new Promise(resolve => { complete = resolve })
    }
    return Response.json({ data: [{ id: 'play/flash', name: 'Flash', context_length: 64000 }] })
  })
  mounted = await mount(t, Panel, props)
  const { host } = mounted
  await waitForProfileUsage(host)
  const provider = () => field(host, 'Visual Novel provider')
  assert.equal(provider().value, '')
  await click(button(host, 'Reload NovelAI models'))
  await change(provider(), 'openrouter')
  assert.equal(pending.aborted, true)
  await act(async () => { complete(Response.json({ data: [{ id: 'obsolete' }] })); await delay() })
  assert.equal(calls.length, 1)
  assert.equal(field(host, 'Exact model ID').value, '')
  assert.equal(field(host, 'Summary model ID').value, '')
  assert.equal(field(host, 'Summary thinking effort').value, 'low')
  await click(button(host, 'Reload OpenRouter models'))
  assert.deepEqual(calls, [
    ['https://text.novelai.net/oa/v1/models', 'Bearer writing-private'],
    ['https://openrouter.ai/api/v1/models', 'Bearer play-private'],
  ])
  await click(host.querySelector('.vn-profile-fields button[aria-haspopup="listbox"]'))
  const options = [...host.querySelectorAll('[role="option"]')]
  assert.doesNotMatch(options.map(item => item.textContent).join('|'), /obsolete|old-turn/)
  const choice = options.find(item => item.textContent.includes('Flash'))
  assert.ok(choice)
  await click(choice)
  await click(button(host, 'Save profile'))
  await waitForProfileSave(host)
  const saved = profile(visual.id).visualNovel
  assert.equal(saved.textProvider, 'openrouter')
  assert.equal(saved.textModel, 'play/flash')
  assert.equal(saved.textModelContextLength, 64000)
  assert.deepEqual(saved.summary, { thinkingEffort: 'low' })
  assert.equal(saved.suggestions, undefined)
  assert.equal(saved.imageAlias, 'My art')
  assert.doesNotMatch(JSON.stringify(profile(visual.id)), /writing-private|play-private/)
  assert.equal(profile(text.id).settings.roleProviders.main, 'novelai')
  assert.equal(ai.loadAiSettings().provider, global.provider)
  assert.equal(provider().value, 'openrouter')
  await change(provider(), '')
  assert.equal(field(host, 'Exact model ID').placeholder, 'Use the Book’s Main model')
  // The first save refreshes the linked-book list and temporarily disables Save.
  await waitForProfileUsage(host)
  assert.equal(button(host, 'Save profile').disabled, false)
  await click(button(host, 'Save profile'))
  await waitForProfileSave(host)
  assert.equal(profile(visual.id).visualNovel.textProvider, undefined)
  assert.equal(profile(visual.id).visualNovel.textModel, '')
  assert.equal(calls.length, 2)
})

test('Visual Novel checks the draft against each linked Book and preserves unavailable choices across Save and reopen', async t => {
  let mounted
  preserveLocalStorage(t, () => mounted)
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Compatibility must stay local'))
  const settings = media.loadImageSettings()
  media.saveImageSettings({ ...settings, keys: { ...settings.keys, openai: 'local-example' } })
  const favorite = (id, alias) => ({ ...media.imageFavorite(media.documentedImageModels.find(model => model.id === id), []), alias })
  const create = (kind, name, ...favorites) => profiles.saveSettingsProfile({
    ...profiles.createSettingsProfile(kind, name), media: { favorites, defaultAlias: favorites[0].alias },
  })
  const scene = favorite('gpt-image-1', 'Scene')
  const still = favorite('gpt-image-1-mini', 'Still')
  const first = create('image', 'Landscape', scene, still, favorite('gpt-image-1', 'Trailer'), favorite('gpt-image-1', 'Solo'))
  const second = create('image', 'Ink', favorite('nai-diffusion-5-full', 'Scene'), { ...still, enabledSizes: ['1024x1024'] })
  const video = create('video', 'Clips', favorite('p-video', 'Trailer'))
  create('image', 'Unrelated', favorite('gpt-image-1', 'Unused'))
  const visual = profiles.createSettingsProfile('visualNovel', 'Shared illustrations')
  profiles.saveSettingsProfile({ ...visual, visualNovel: { ...visual.visualNovel, imageAlias: 'Retired', illustrationRatio: '9:16', automaticIllustrations: true } })
  for (const [title, image] of [['Crossing', first], ['Station', second]]) {
    const { book } = await persistence.createBook(ai.initialAiSettings, title)
    t.after(() => persistence.deleteEntityTree(book.id))
    await persistence.saveBookProfileSelections(book.id, { ...defaults(), visualNovel: visual.id, image: image.id,
      ...(image === second && { video: video.id }) })
  }

  async function open() {
    mounted = await mount(t, Panel, panelProps({ initialProfileId: visual.id }))
    assert.equal(await waitForProfileUsage(mounted.host), 'Used in 2 books')
    const model = field(mounted.host, 'Illustration model')
    const ratio = field(mounted.host, 'Illustration aspect ratio')
    assert.equal(model.value, 'Retired')
    assert.equal(ratio.value, '9:16')
    assert.equal(field(mounted.host, 'Illustrate new turns automatically').checked, true)
    assert.doesNotMatch(model.textContent, /Unused/)
    assert.match(mounted.host.querySelector('.vn-illustration-check').textContent, /Retired.*missing/)
    return { model, ratio }
  }
  await open()
  await change(field(mounted.host, 'Turn length'), 'short')
  await click(button(mounted.host, 'Save profile'))
  await waitForProfileSave(mounted.host)
  await mounted.close()
  const { model, ratio } = await open()
  const result = title => [...mounted.host.querySelectorAll('.vn-illustration-result')]
    .find(row => row.textContent.includes(title))?.textContent ?? ''
  await change(model, 'Scene')
  assert.equal(ratio.value, '9:16', 'Changing an alias never resets the ratio')
  assert.match(result('Crossing'), /Landscape.*No enabled 9:16 size/)
  assert.match(result('Station'), /Ink.*NovelAI.*manual-only/)
  await change(ratio, '2:3')
  assert.match(result('Crossing'), /OpenAI.*gpt-image-1.*1024x1536.*Ready/)
  await change(model, 'Still')
  assert.match(result('Station'), /No enabled 2:3 size.*enable a matching size/)
  await change(model, 'Trailer')
  assert.match(result('Station'), /video-only/)
  await change(model, 'Solo')
  assert.match(result('Station'), /Solo.*missing/)
  await change(model, '')
  assert.match(result('Station'), /Scene.*NovelAI.*manual-only/)
  await change(model, 'Still')
  await change(ratio, '1:1')
  assert.match(result('Station'), /OpenAI.*1024x1024.*Ready/)
  assert.equal(profile(visual.id).visualNovel.imageAlias, 'Retired')
  await mounted.close()
  mounted = await mount(t, BookProfilesPanel, { library: library(), selections: { ...defaults(), visualNovel: visual.id, image: first.id },
    busy: false, error: '', onChange() {}, onEdit() {}, onRetry() {} })
  assert.match(mounted.host.textContent, /Retired.*missing/)
  assert.equal(network.mock.callCount(), 0)
})
