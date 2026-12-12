import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const mainUrl = new URL('../src/app/main.tsx', import.meta.url)
const main = readFileSync(mainUrl, 'utf8')
// Preserve production stylesheet order, including legacy and theme overrides.
const styles = [...main.matchAll(/import '([^']+\.css)'/g)]
  .map(([, path]) => readFileSync(new URL(path, mainUrl), 'utf8'))

function styledDocument(t) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
  t.after(() => dom.window.close())
  const { document } = dom.window
  const componentStyles = ['../shared/ui/primitives.css', '../features/writing/arc-drawer.css', '../shared/ui/generation-controls.css']
    .map(path => readFileSync(new URL(path, mainUrl), 'utf8'))
  for (const css of [...componentStyles, ...styles]) {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
  }
  return document
}

test('scene drawer uses the same compact buttons as the rest of the app in both states', t => {
  const document = styledDocument(t)
  document.body.innerHTML = `
    <button class="arc-button arc-button--ghost arc-icon-button">Reference</button>
    <section class="composer-shell chat-composer functional-chat-composer workspace-composer scene-arc">
      <div class="scene-arc-grid">
        <div class="scene-arc-tools">
          <button class="arc-button arc-button--ghost arc-icon-button scene-arc-toggle" aria-label="Hide Arc instructions"></button>
          <button class="arc-button arc-button--ghost arc-icon-button scene-arc-presets" aria-label="Arc presets"></button>
        </div>
      </div>
    </section>
  `
  const size = selector => {
    const css = document.defaultView.getComputedStyle(document.querySelector(selector))
    return [css.display, css.width, css.height, css.minHeight, css.borderRadius, css.marginBottom]
  }
  const reference = size('body > button')
  assert.deepEqual(size('.scene-arc-toggle'), reference)
  assert.deepEqual(size('.scene-arc-presets'), reference)
  document.querySelector('.scene-arc').classList.add('is-collapsed')
  document.querySelector('.scene-arc-presets').remove()
  assert.deepEqual(size('.scene-arc-toggle'), reference)
})

test('Chat and Story share the compact drawer layout and controls at phone width', async t => {
  const directory = mkdtempSync(new URL('../node_modules/.drawer-comparison-', import.meta.url))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const outfile = directory + '/drawers.mjs'
  buildSync({
    stdin: {
      resolveDir: new URL('../src/', import.meta.url).pathname,
      contents: `
        export { default as Story, ChatDrawer as Chat } from './features/writing/ArcDrawer'
        export { default as Field } from './shared/ui/ExpandableTextInput'
        export { IconButton } from './shared/ui/Button'
        export { default as Actions } from './shared/ui/GenerationActions'
      `,
    },
    jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
  })
  const { Story, Chat, Field, Actions, IconButton } = await import(pathToFileURL(outfile))
  const document = styledDocument(t)
  const win = document.defaultView
  Object.defineProperty(win, 'innerWidth', { configurable: true, value: 360 })
  const value = 'A long line of instructions that should fit on a single row when collapsed.'
  function render(Drawer, collapsed) {
    const label = Drawer === Story ? 'Generate' : 'Send'
    return renderToStaticMarkup(h('main', { className: 'workspace-screen', style: { width: win.innerWidth } },
      h(Drawer, {
        collapsed, value, focused: false, busy: false, inputRef: { current: null },
        input: h(Field, { value, onChange() {} }),
      }, h('div', { className: 'generate-control-shell collapsed-generate-control' },
        h(IconButton, { className: 'collapsed-dictation-button', 'aria-label': 'Dictate' }),
        h(Actions, { label, actions: [], onGenerate() {} })))))
  }
  const properties = ['display', 'gridTemplateColumns', 'alignItems', 'gap', 'padding', 'width', 'height',
    'minHeight', 'maxHeight', 'borderRadius', 'borderWidth', 'borderColor', 'backgroundColor', 'opacity', 'boxShadow']
  const iconSize = win.getComputedStyle(document.documentElement).getPropertyValue('--icon-button-size').trim()
  assert.equal(iconSize, '30px')
  for (const collapsed of [false, true]) {
    document.body.innerHTML = render(Story, collapsed) + render(Chat, collapsed)
    const story = document.querySelector('.scene-arc:not(.chat-message-composer)')
    const chat = document.querySelector('.chat-message-composer.scene-arc')
    assert.ok(story && chat)
    for (const selector of ['.scene-arc-grid', '.scene-arc-tools', '.scene-arc-toggle',
      '.generate-control-shell', '.collapsed-dictation-button', '.generation-actions', '.generation-more',
      '.generation-primary', ...(collapsed ? ['.scene-arc-preview'] : ['textarea', '.scene-arc-settings'])]) {
      const expected = win.getComputedStyle(story.querySelector(selector === '.scene-arc-settings' ? '.scene-arc-presets' : selector))
      const actual = win.getComputedStyle(chat.querySelector(selector))
      assert.deepEqual(properties.map(name => actual[name]), properties.map(name => expected[name]), selector)
      if (selector === '.generation-primary') assert.deepEqual([actual.width, actual.height], ['40px', '40px'])
      if (chat.querySelector(selector).classList.contains('arc-icon-button')) {
        for (const size of [actual.width, actual.height]) assert.equal(size.replace('var(--icon-button-size)', iconSize), '30px', selector)
      }
    }
    assert.equal(chat.querySelector('.arc-prompt-field').hidden, collapsed)
    if (collapsed) assert.equal(win.getComputedStyle(chat.querySelector('.scene-arc-preview')).textOverflow, 'ellipsis')
    chat.querySelector('.generation-primary').outerHTML = '<button class="arc-button arc-icon-button generation-stop-circle"></button>'
    const stop = win.getComputedStyle(chat.querySelector('.generation-stop-circle'))
    assert.deepEqual([stop.width, stop.height, stop.minWidth], ['40px', '40px', '40px'])
  }
})

test('scene Generate and Stop stay 40px square without shrinking the Codex controls', t => {
  const document = styledDocument(t)
  const composer = document.createElement('section')
  document.body.append(composer)
  const style = selector => document.defaultView.getComputedStyle(composer.querySelector(selector))
  for (const scene of [true, false]) {
    composer.className = 'composer-shell chat-composer functional-chat-composer workspace-composer'
    composer.classList.toggle('scene-arc', scene)
    const size = scene ? '40px' : '56px'
    for (const collapsed of [false, true]) {
      composer.classList.toggle('is-collapsed', collapsed)
      composer.innerHTML = `
        <div class="generate-control-shell">
          <div class="generation-actions generation-actions--square"><button class="play generation-primary">Generate</button></div>
        </div>
        <div class="generate-control-shell generation-running">
          <button class="generation-activity-strip">Writing</button>
          <button class="arc-button arc-icon-button generation-stop-circle">Stop</button>
        </div>
      `
      for (const selector of ['.generation-primary', '.generation-stop-circle']) {
        const button = style(selector)
        assert.equal(button.width, size, selector)
        assert.equal(button.height, size, selector)
        assert.equal(button.minWidth, size, selector)
      }
      if (scene) assert.equal(style('.generation-activity-strip').height, size)
    }
  }
})

test('expanded editor Stop keeps the same vertical footprint as Generate', t => {
  const document = styledDocument(t)
  const composer = document.createElement('section')
  composer.className = 'composer-shell chat-composer functional-chat-composer workspace-composer'
  composer.innerHTML = `
    <div class="chat-compose-row">
      <div class="arc-prompt-field"><div class="expandable-text-input"><textarea></textarea></div></div>
      <div class="generate-control-shell"><div class="generation-actions"><button class="generation-primary">Generate</button></div></div>
    </div>
  `
  document.body.append(composer)
  const shell = composer.querySelector('.generate-control-shell')
  const footprint = button => {
    const css = document.defaultView.getComputedStyle(button)
    return { height: css.height, marginTop: css.marginTop, marginBottom: css.marginBottom }
  }
  const idle = footprint(shell.querySelector('button'))
  shell.className = 'generate-control-shell drawer-generation-stop'
  shell.innerHTML = '<button class="generation-stop-circle" aria-label="Stop generation">Stop</button>'
  assert.deepEqual(footprint(shell.querySelector('button')), idle,
    'Switching to Stop must not inherit the legacy composer bottom margin')
})
