import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const mainUrl = new URL('../src/app/main.tsx', import.meta.url)
const main = readFileSync(mainUrl, 'utf8')
// Preserve production stylesheet order, including legacy and theme overrides.
const styles = [...main.matchAll(/import '([^']+\.css)'/g)]
  .map(([, path]) => readFileSync(new URL(path, mainUrl), 'utf8'))

function styledDocument(t) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
  t.after(() => dom.window.close())
  const { document } = dom.window
  const componentStyles = ['../shared/ui/primitives.css', '../features/writing/arc-drawer.css']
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
