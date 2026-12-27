import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'

test('NovelAI costs refresh, restore protection on account change and stay offline in unopened proposals', async t => {
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://arc.test/' })
  const { window } = dom
  Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true })
  const { createRoot } = await import('react-dom/client')
  const host = document.getElementById('app')
  const root = createRoot(host)
  t.after(async () => {
    try { await act(async () => root.unmount()) } finally { window.close() }
  })
  const compiled = await build({
    stdin: { contents: `
      export { default as Billing, useNovelAiBilling } from './src/features/images/NovelAiBilling.tsx'
      export { novelAiImageModels } from './src/features/images/novelai-image.ts'
      export { saveAiSettings, initialAiSettings } from './src/shared/ai/ai-settings.ts'
    `, resolveDir: process.cwd() },
    bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react-dom'],
    jsx: 'automatic', loader: { '.css': 'empty' },
  })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports)
  const { Billing, useNovelAiBilling, novelAiImageModels, saveAiSettings, initialAiSettings } = module.exports
  const connect = key => saveAiSettings({ ...initialAiSettings, provider: 'novelai', apiKey: key })
  connect('test-first')
  const model = novelAiImageModels.find(item => item.id === 'nai-diffusion-5-full')
  let percent = 0
  let extra = 0
  let switched = false
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method])
    return Response.json({ active: true, tier: 3, usage: percent === undefined ? undefined : { percent, purchasedPercent: extra, isNegative: false, timeUntilNextPercent: 6000 },
      trainingStepsLeft: { fixedTrainingStepsLeft: 875, purchasedTrainingSteps: 35 } })
  })
  function View({ manual, selection = model, size = '1024x1024' }) {
    const [sampling, setSampling] = React.useState()
    const billing = useNovelAiBilling(selection, size, manual, sampling)
    return React.createElement('div', { 'data-blocked': String(billing.blocked) },
      React.createElement(Billing, { billing, onSamplingChange: setSampling, switchModel: () => { switched = true } }))
  }
  const find = text => [...host.querySelectorAll('button')].find(button => button.textContent === text)
  const toggle = () => host.querySelector('input[type=checkbox]')
  const blocked = () => host.firstChild.dataset.blocked
  async function settle() {
    for (let n = 0; n < 100 && find('Checking…'); n++) await act(async () => { await delay(10) })
    assert.ok(!find('Checking…'), 'subscription check finished')
  }
  await act(async () => root.render(React.createElement(View, { manual: true })))
  await settle()
  assert.equal(calls.length, 0)
  assert.equal(toggle().checked, true)
  await act(async () => find('Check allowance').click())
  await settle()
  assert.equal(blocked(), 'true')
  assert.match(host.textContent, /Est. 26 Anlas/)
  assert.match(host.textContent, /Subscription Anlas · 875/)
  assert.match(host.textContent, /Purchased Anlas · 35/)
  assert.match(host.textContent, /Opus · Active/)
  assert.match(host.textContent, /Available Anlas910/)
  assert.match(host.textContent, /Blocked · V5 allowance exhausted/)
  assert.equal(switched, false)
  const [samplingDetails, billingDetails] = host.querySelectorAll('details')
  assert.equal(samplingDetails.open, false)
  assert.equal(billingDetails.open, false)
  await act(async () => billingDetails.querySelector('summary').click())
  assert.equal(billingDetails.open, true)
  await act(async () => find('Switch to V4.5').click())
  assert.equal(switched, true)
  await act(async () => toggle().click())
  assert.equal(blocked(), 'false')
  assert.match(host.textContent, /Spending enabled/)
  await act(async () => connect('test-second'))
  await settle()
  assert.equal(toggle().checked, true)
  assert.equal(blocked(), 'true')
  percent = undefined
  await act(async () => find('Refresh').click())
  await settle()
  assert.match(host.textContent, /Cost unknown/)
  assert.equal(blocked(), 'true')
  percent = 0
  extra = 65
  await act(async () => find('Refresh').click())
  await settle()
  assert.match(host.textContent, /Using V5 boost65%/)
  assert.equal(blocked(), 'false')
  percent = 75
  extra = 0
  await act(async () => find('Refresh').click())
  await settle()
  assert.equal(host.querySelector('meter').value, 75)
  assert.match(host.textContent, /Est. 0 Anlas/)
  assert.equal(blocked(), 'false')
  await act(async () => samplingDetails.querySelector('summary').click())
  assert.equal(samplingDetails.open, true)
  const checks = calls.length
  const [steps, guidance] = host.querySelectorAll('input[type=number]')
  const [stepSlider, guidanceSlider] = host.querySelectorAll('input[type=range]')
  const edit = (input, value) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, String(value))
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(steps.value, '23')
  assert.equal(guidance.value, '7')
  await edit(guidance, 6.5)
  assert.equal(guidanceSlider.value, '6.5')
  await edit(stepSlider, 28)
  assert.equal(steps.value, '28')
  assert.equal(blocked(), 'false')
  assert.match(host.textContent, /Est. 0 Anlas/)
  await edit(steps, 29)
  assert.equal(blocked(), 'true')
  assert.match(host.textContent, /Est. 32 Anlas/)
  assert.match(host.textContent, /Above 28 steps/)
  assert.ok(!find('Switch to V4.5'))
  await act(async () => toggle().click())
  assert.equal(blocked(), 'false')
  await edit(guidance, '')
  assert.equal(blocked(), 'true')
  assert.match(host.textContent, /Prompt guidance must be/)
  assert.doesNotMatch(host.textContent, /undefined Anlas|NaN Anlas/)
  await act(async () => find('Reset to defaults').click())
  assert.equal(steps.value, '23')
  assert.equal(guidance.value, '7')
  assert.equal(blocked(), 'false')
  await act(async () => root.render(React.createElement(View, { manual: true, size: 'invalid' })))
  assert.equal(blocked(), 'true')
  assert.match(host.textContent, /supported NovelAI image size/)
  await act(async () => root.render(React.createElement(View, { manual: true, selection: { ...model, id: 'unknown' } })))
  assert.equal(blocked(), 'true')
  assert.match(host.textContent, /supported NovelAI model/)
  assert.ok(!find('Switch to V4.5'))
  assert.equal(calls.length, checks)
  assert.doesNotMatch(host.textContent, /test-first|test-second/)
  assert.ok(calls.length >= 2 && calls.every(([url, method]) => url === 'https://image.novelai.net/user/subscription' && method === 'GET'))
})
