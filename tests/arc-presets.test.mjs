import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, book } = await persistenceTestEnvironment()
const { visiblePresets, appendInstruction, arcPresets } = await import('../src/features/writing/arc-presets.ts')
const { listArcPresets, updateArcPreset } = await import('../src/features/writing/arc-preset-store.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')

const suspense = { id: 'a', title: 'Build suspense', instruction: 'Keep Mara outside.', favorite: false }
const pace = { id: 'b', title: 'Slow down', instruction: 'One sound at a time.', favorite: true }

test('search finds titles and instructions, favorites sort first and appending preserves the original text', () => {
  const items = [suspense, pace]
  assert.deepEqual(visiblePresets(items, ''), [pace, suspense])
  assert.deepEqual(visiblePresets(items, '  MARA '), [suspense])
  assert.deepEqual(visiblePresets(items, 'slow'), [pace])
  assert.deepEqual(items, [suspense, pace])
  assert.equal(appendInstruction(' \n', 'First'), 'First')
  assert.equal(appendInstruction('First\n', 'Second'), 'First\nSecond')
  assert.equal(appendInstruction('First', 'Second'), 'First\nSecond')
  assert.throws(() => arcPresets([pace, pace]), /Invalid/)
  assert.throws(() => arcPresets([{ ...pace, instruction: '  ' }]), /Invalid/)
})

test('book presets survive backup and copy, global presets stay device-local, stale writes do not overwrite edits', async t => {
  const first = (await book(t)).book.id
  const other = (await book(t)).book.id
  await updateArcPreset(first, 'book', null, suspense)
  await updateArcPreset(first, 'global', null, pace)
  t.after(() => updateArcPreset(first, 'global', pace, null))
  assert.deepEqual(await listArcPresets(other, 'book'), [])
  assert.deepEqual(await listArcPresets(other, 'global'), [pace])
  const edited = { ...suspense, title: 'At the door', favorite: true }
  await updateArcPreset(first, 'book', suspense, edited)
  await assert.rejects(updateArcPreset(first, 'book', suspense, null), /changed elsewhere/)
  assert.deepEqual(await listArcPresets(first, 'book'), [edited])
  const backup = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(first)))
  const { data, bookId } = copyBookArchive(backup)
  assert.deepEqual(data.entities.find(item => item.id === bookId).arcPresets, [edited])
  assert.ok(!JSON.stringify(data).includes(pace.instruction))
  await updateArcPreset(first, 'book', edited, null)
  assert.deepEqual(await listArcPresets(first, 'book'), [])
})
