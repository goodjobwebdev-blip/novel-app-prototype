import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

for (const type of ['scene', 'reference']) {
  test(`${type} keeps breadcrumbs and title compact`, t => {
    const reference = type !== 'scene'
    const dom = new JSDOM(`<header class="floating-controls"><button>Workspace</button></header><article class="story-editor ${reference ? 'story-editor--reference' : ''}"><p class="document-path">Document path</p>${reference ? '<div class="document-titlebar"><div><h1>Title</h1></div></div>' : '<h1 class="scene-title">Title</h1>'}</article>`)
    t.after(() => dom.window.close())
    // Match application import order, including component CSS and later app overrides.
    for (const path of ['src/features/images/illustrations.css', 'src/app/styles.css', 'src/shared/ui/density.css', 'src/features/settings/ui-settings.css', 'src/shared/ui/mobile-control-hardening.css', 'src/features/chat/composer.css']) {
      const style = dom.window.document.createElement('style')
      style.textContent = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
      dom.window.document.head.append(style)
    }
    const { document, getComputedStyle } = dom.window
    // Actual toolbar/menu geometry is verified in a browser: JSDOM cannot resolve
    // the shared safe-area and size tokens. Do not retain the superseded 44px policy.
    const path = getComputedStyle(document.querySelector('.document-path'))
    assert.equal(path.marginTop, '0px')
    assert.equal(path.marginBottom, '12px')
    const title = getComputedStyle(document.querySelector(reference ? '.document-titlebar' : '.scene-title'))
    assert.equal(title.marginTop, '0px')
    assert.equal(title.marginBottom, reference ? '16px' : '12px')
  })
}
