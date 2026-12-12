import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { build, stop } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile, mkdir } from 'node:fs/promises'

// Disposable local fixture for the hosted browser. All external connections are blocked by CSP.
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
  const server = createServer((request, response) => {
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; img-src 'self' blob: data:; connect-src 'self'")
    if (request.url === '/') {
      response.setHeader('Content-Type','text/html; charset=utf-8')
      response.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/ui.css"><div id="root"></div><script src="/ui.js"></script>')
    } else if (request.url === '/ui.js' || request.url === '/ui.css') {
      const script = request.url === '/ui.js'
      response.setHeader('Content-Type',script ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8')
      response.end(script ? js : css)
    } else { response.writeHead(404); response.end() }
  })
  t.after(() => { server.closeAllConnections(); server.close() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const pending = setTimeout(() => stage('waiting for Firefox'), 3500)
  t.after(() => clearTimeout(pending))
  const browser = await puppeteer.launch({ browser:'firefox', executablePath:'/usr/bin/firefox',
    dumpio:true, headless:true, timeout:9000, defaultViewport:null })
  clearTimeout(pending)
  t.after(() => browser.close())
  await stage('page')
  const [page] = await browser.pages()
  assert.ok(page, 'Initial tab')
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await mkdir('release-images', {recursive:true})
  await stage('navigate')
  await page.goto('http://127.0.0.1:' + server.address().port + '/')
  assert.deepEqual(errors, [])
  const button = async label => {
    const handle = await page.waitForFunction(name => Array.from(document.querySelectorAll('dialog[open] button'))
      .find(el => el.textContent.trim() === name && !el.disabled && el.getClientRects().length), {}, label)
    return handle.asElement()
  }
  try {
    await stage('storage')
    await page.evaluate(() => window.prepareFixture())
    for (const [view, selector] of [['timeline','.plan-scene-toggle'],['voice','.voice-sheet select'],['map','.map-node'],['list','.map-relation-link']]) {
      await stage(view)
      if (view === 'list') await (await button('List')).click()
      else await page.evaluate(name => window.showView(name), view)
      await page.waitForSelector(selector, { visible: true })
      if (view === 'timeline') {
        await page.click(selector)
        await page.waitForSelector('.plan-scene-toggle[aria-expanded="true"]')
      }
      if (view === 'voice') {
        const speaker = await page.$eval(selector, el => el.options[1].value)
        await page.select(selector, speaker)
        await (await button('Check dialogue')).click()
        await button('Replace')
      }
      for (const [width,height] of [[320,568],[360,720],[390,844],[430,932],[768,1024],[1280,800]]) {
        await page.setViewport({width,height})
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
        if (width === 320 || width === 390 || width === 768) await page.screenshot({type:'png',path:'release-images/'+view+'-'+width+'.png'})
        if (check.overflow > 1 || check.width !== width || check.clipped.length || !check.controls) errors.push([view,check])
      }
    }
    assert.deepEqual(errors, [])
  } finally { await page.evaluate(() => window.disposeFixture?.()) }
})
