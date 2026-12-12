import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { build, stop } from 'esbuild'
import { chromium } from 'playwright-core'
import { readFile, mkdir, glob } from 'node:fs/promises'
import { resolve } from 'node:path'

// The standalone headless shell shares the matching installed Chrome sandbox.
test('character views fit narrow through desktop layouts with both theme tones', async t => {
  const stage = async name => {
    const group = (await readFile('/proc/self/cgroup', 'utf8')).trim().split('::').at(-1)
    const current = await readFile('/sys/fs/cgroup' + group + '/pids.current', 'utf8').catch(() => '?')
    const events = await readFile('/sys/fs/cgroup' + group + '/pids.events', 'utf8').catch(() => '?')
    console.log('LAYOUT', name, current.trim(), events.trim())
  }
  await stage('bundle')
  const bundle = await build({
    stdin: { contents: await readFile('.github/release-view.jsx', 'utf8'), resolveDir: process.cwd(), loader: 'jsx' },
    write: false, bundle: true, outfile: 'ui.js', jsx: 'automatic', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.woff2': 'dataurl', '.woff': 'dataurl' },
  }).finally(() => stop())
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).contents
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).contents
  await stage('browser')
  const timer = setTimeout(() => stage('launch pending'), 4000)
  t.after(() => clearTimeout(timer))
  const [shell] = await Array.fromAsync(glob('.browser/**/chrome-headless-shell-linux64/chrome-headless-shell'))
  assert.ok(shell, 'Chrome headless shell installation')
  const browser = await chromium.launch({executablePath: resolve(shell), chromiumSandbox: true, headless: true, timeout: 8000})
  t.after(() => browser.close())
  clearTimeout(timer)
  await stage('page')
  const page = await browser.newPage({ hasTouch: true, serviceWorkers: 'block' })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const resource = route.request().url()
    if (resource === 'https://fixture.invalid/') return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/ui.css"><div id="root"></div><script src="/ui.js"></script>' })
    if (resource === 'https://fixture.invalid/ui.js') return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(js) })
    if (resource === 'https://fixture.invalid/ui.css') return route.fulfill({ contentType: 'text/css', body: Buffer.from(css) })
    return route.abort()
  })
  await mkdir('release-images', {recursive:true})
  await stage('navigate')
  await page.goto('https://fixture.invalid/')
  assert.deepEqual(errors, [])
  t.after(async () => { if (!page.isClosed()) await page.evaluate(() => window.disposeFixture?.()) })
  try {
    await stage('storage')
    await page.evaluate(() => window.prepareFixture())
    for (const [view, selector] of [['timeline','.plan-scene-toggle'],['voice','.voice-sheet select'],['map','.map-node'],['list','.map-relation-link']]) {
      await stage(view)
      if (view === 'list') await page.getByText('List', {exact:true}).click()
      else await page.evaluate(name => window.showView(name), view)
      await page.locator(selector).first().waitFor()
      if (view === 'timeline') await page.locator(selector).first().click()
      if (view === 'voice') {
        await page.locator(selector).selectOption({index:1})
        await page.getByRole('button',{name:'Check dialogue',exact:true}).click()
        await page.getByRole('button',{name:'Replace',exact:true}).waitFor()
      }
      for (const [width,height] of [[320,568],[360,720],[390,844],[430,932],[768,1024],[1280,800]]) {
        await page.setViewportSize({width,height})
        const check = await page.evaluate(async w => {
          window.setPalette(w)
          await document.fonts.ready
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const screen = document.querySelector('dialog[open]')
          const controls = [...screen.querySelectorAll('button, select, input')].filter(el => !el.closest('.map-layer'))
          const clipped = controls.filter(el => {
            const box = el.getBoundingClientRect()
            return box.width && (box.left < -1 || box.right > innerWidth + 1)
          }).map(el => el.getAttribute('aria-label') || el.innerText.slice(0,40))
          return { width: innerWidth, height: innerHeight, theme: document.documentElement.dataset.uiThemeTone,
            overflow: Math.max(0,screen.scrollWidth - screen.clientWidth), clipped, controls: controls.length }
        }, width)
        console.log('VIEW',view,JSON.stringify(check))
        if (width === 320 || width === 390 || width === 768) await page.screenshot({path:'release-images/'+view+'-'+width+'.png'})
        if (check.overflow > 1 || check.width !== width || check.clipped.length || !check.controls) errors.push([view,check])
      }
    }
    assert.deepEqual(errors, [])
  } finally { await page.evaluate(() => window.disposeFixture?.()) }
})
