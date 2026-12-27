import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
} })
after(() => hooks.deregister())
const { generateProviderImage } = await import('../src/features/images/image-providers.ts')
const { invertSelection, restoreOutside } = await import('../src/features/images/area-pixels.ts')

// Real RGBA PNGs. The source is opaque blue and the editable mask is transparent.
const blue = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQLF/1HwAEAQIyfQmk0AAAAABJRU5ErkJggg=='
const transparent = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII='
const twoByOne = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAC0lEQVR4nGNggAIAAAkAAftSuKkAAAAASUVORK5CYII='
const png = data => new Blob([Buffer.from(data, 'base64')], { type: 'image/png' })
const source = { id: 'original', mime: 'image/png', data: png(blue), width: 1, height: 1 }
const job = {
  id: 'edit', status: 'running', createdAt: 1, provider: 'openai', model: 'gpt-image-1.5',
  task: 'image-to-image', prompt: 'Repaint in red', sources: [source], editMask: png(transparent),
  size: { value: '1024x1024', width: 1024, height: 1024 },
}
const generate = (patch, fetcher) => generateProviderImage({ ...job, ...patch }, 'fixture', new AbortController().signal, async () => {}, fetcher)

test('OpenAI area edits send the PNG source and mask separately without changing ordinary edits', async () => {
  for (const editMask of [job.editMask, undefined]) {
    let calls = 0
    await generate({ editMask }, async (url, { body }) => {
      calls++
      assert.equal(url, 'https://api.openai.com/v1/images/edits')
      assert.equal(body.get('prompt'), job.prompt)
      assert.equal(body.getAll('image[]').length, 1)
      assert.equal(Buffer.from(await body.get('image[]').arrayBuffer()).toString('base64'), blue)
      assert.equal(body.getAll('mask').length, editMask ? 1 : 0)
      if (editMask) {
        assert.equal(body.get('mask').type, 'image/png')
        assert.equal(Buffer.from(await body.get('mask').arrayBuffer()).toString('base64'), transparent)
      }
      return Response.json({ data: [{ b64_json: blue }] })
    })
    assert.equal(calls, 1)
  }
})

test('unsupported and invalid masks never reach a provider or fall back to whole-image edits', async () => {
  let calls = 0
  for (const patch of [
    { provider: 'nanogpt' },
    { provider: 'novelai', model: 'nai-diffusion-4-5-full' },
    { novelaiInpaint: {} },
    { model: 'unsupported' },
    { sources: [source, source] },
    { editMask: png(twoByOne) },
    { editMask: new Blob([], { type: 'image/png' }) },
  ]) {
    await assert.rejects(generate(patch, async () => {
      calls++
      return Response.json({ data: [{ b64_json: blue }] })
    }))
    assert.equal(calls, 0)
  }
})

test('brush coverage becomes transparent at 128 alpha and an empty selection is rejected', () => {
  const selection = new Uint8ClampedArray([1, 2, 3, 0, 1, 2, 3, 127, 1, 2, 3, 128, 1, 2, 3, 255])
  assert.equal(invertSelection(selection), true)
  assert.deepEqual([selection[3], selection[7], selection[11], selection[15]], [255, 255, 0, 0])
  assert.equal(invertSelection(new Uint8ClampedArray([1, 2, 3, 127])), false)
})

test('compositing restores original RGBA outside the brush and keeps edits inside', () => {
  const original = new Uint8ClampedArray([11, 12, 13, 14, 21, 22, 23, 24])
  const generated = new Uint8ClampedArray([31, 32, 33, 34, 41, 42, 43, 44])
  const mask = new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0])
  restoreOutside(original, generated, mask)
  assert.deepEqual([...generated], [11, 12, 13, 14, 41, 42, 43, 44])
  assert.deepEqual([...original], [11, 12, 13, 14, 21, 22, 23, 24])
})
