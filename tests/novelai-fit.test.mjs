import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'

const { referencePng } = await import('./novelai-png.mjs')
const { isReferenceSize, prepareReferenceImage, referenceLayout, verifyReferenceImage } =
  await import('../src/features/images/novelai-fit.ts')
const v45 = 'nai-diffusion-4-5-curated'
const v5 = 'nai-diffusion-5-full'

test('V4.5 fits the whole image on the canvas with the least padding', () => {
  assert.deepEqual(referenceLayout(v45, 400, 800), {
    width: 1024, height: 1536, x: 128, y: 0, drawWidth: 768, drawHeight: 1536, pad: true,
  })
  assert.deepEqual(referenceLayout(v45, 1600, 1000), {
    width: 1536, height: 1024, x: 0, y: 32, drawWidth: 1536, drawHeight: 960, pad: true,
  })
  assert.deepEqual(referenceLayout(v45, 900, 901), {
    width: 1472, height: 1472, x: 1, y: 0, drawWidth: 1470, drawHeight: 1472, pad: true,
  })
  assert.equal(isReferenceSize(v45, 1024, 1024), false)
})

test('V5 fills the nearest aspect ratio and crops evenly instead of adding borders', () => {
  assert.deepEqual(referenceLayout(v5, 400, 600), {
    width: 832, height: 1216, x: 0, y: -16, drawWidth: 832, drawHeight: 1248, pad: false,
  })
  assert.deepEqual(referenceLayout(v5, 600, 400), {
    width: 1216, height: 832, x: -16, y: 0, drawWidth: 1248, drawHeight: 832, pad: false,
  })
  for (const [w, h] of [[1024, 1024], [1344, 768], [2752, 320], [256, 4096]]) {
    assert.equal(isReferenceSize(v5, w, h), true)
    assert.deepEqual(referenceLayout(v5, w, h), { width: w, height: h, x: 0, y: 0, drawWidth: w, drawHeight: h, pad: false })
  }
  assert.equal(referenceLayout(v5, 5000, 100).width, 4096)
  assert.equal(isReferenceSize(v5, 1024, 1536), false)
  assert.equal(isReferenceSize('unknown', 1024, 1024), false)
  assert.throws(() => referenceLayout('unknown', 400, 300), /supported NovelAI/)
  for (const [w, h] of [[0, 1], [NaN, 20], [30, -30], [40_000_001, 1], [1, 4096]]) {
    assert.throws(() => referenceLayout(v5, w, h), /megapixels/)
  }
})

test('orientation precedes fitting and only V4.5 composites transparency onto black', async t => {
  const calls = []
  const original = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap }
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  globalThis.createImageBitmap = async (_, options) => {
    assert.equal(options.imageOrientation, 'from-image')
    return { width: 400, height: 600, close() { calls.push('close') } }
  }
  globalThis.document = { createElement: () => ({
    getContext: () => ({
      fillRect(...args) { calls.push([this.fillStyle, ...args]) },
      drawImage(_, ...args) { calls.push(args) },
    }),
    toBlob(callback, type) {
      assert.equal(type, 'image/png')
      callback(referencePng(this.width, this.height))
    },
  }) }
  // Stub the browser decoder's rotated output for a 600 × 400 JPEG header.
  const source = new Blob([Buffer.from('ffd8ffe10008457869660000ffc0000b080190025801011100ffd9', 'hex')], { type: 'image/jpeg' })
  const padded = await prepareReferenceImage(v45, source)
  assert.deepEqual(calls.splice(0), [['#000', 0, 0, 1024, 1536], [0, 0, 1024, 1536], 'close'])
  const cropped = await prepareReferenceImage(v5, source)
  assert.deepEqual(calls, [[0, -16, 832, 1248], 'close'])
  await verifyReferenceImage(v45, padded)
  await verifyReferenceImage(v5, cropped)
  await assert.rejects(verifyReferenceImage(v5, padded), /still PNG/)
  await assert.rejects(verifyReferenceImage(v5, { ...cropped, digest: '0'.repeat(64) }), /changed/)
  await assert.rejects(verifyReferenceImage(v5, { ...cropped, width: 1024, height: 1024 }), /changed/)
})

test('invalid, mislabeled, animated or oversized inputs fail before the browser decodes them', async () => {
  const png = referencePng(3, 2)
  const animation = Buffer.from('000000086163544c000000020000000000000000', 'hex')
  const huge = Buffer.alloc(4)
  huge.writeUInt32BE(40_000_001)
  const options = { type: 'image/png' }
  for (const input of [
    new Blob(['not a PNG'], options), png.slice(0, 26, 'image/png'), png.slice(0, png.size, 'image/webp'),
    new Blob([png.slice(0, 33), animation, png.slice(33)], options),
    new Blob([Buffer.from('524946461600000057454250565038580a00000002000000000000000000', 'hex')], { type: 'image/webp' }),
  ]) await assert.rejects(prepareReferenceImage(v5, input), /PNG/)
  await assert.rejects(prepareReferenceImage(v45, new Blob([png.slice(0, 16), huge, png.slice(20)], options)), /megapixels/)
})
