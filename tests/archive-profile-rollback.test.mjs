import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { copyBookArchive } = await import('../src/data/book-archive.ts')
const { createSettingsProfile, loadSettingsProfiles, SETTINGS_PROFILES_STORAGE_KEY } = await import('../src/features/settings/settings-profiles.ts')

const stored = () => localStorage.getItem(SETTINGS_PROFILES_STORAGE_KEY)
const profileIds = () => loadSettingsProfiles().profiles.map(profile => profile.id)
const stores = ['entities', 'snapshots', 'codexDependencies', 'illustrations', 'galleryImages', 'imageJobs']

test('a failed history import leaves no new profiles and can retry from the same backup', async t => {
  const { book: original, scene } = await book(t)
  const source = await p.createSnapshot(scene.id, 'manual', 'Source prose')
  const copy = copyBookArchive(await p.readBookArchive(original.id))
  t.after(() => p.deleteEntityTree(copy.bookId))
  const before = stored()
  await assert.rejects(p.writeBookArchive({ ...copy.data, snapshots: [source] }))
  assert.equal(await p.getBook(copy.bookId), undefined)
  assert.ok(stored() === before, 'a duplicate snapshot must not leave new profiles')
  assert.equal((await p.readSnapshot(source.id)).content, 'Source prose')
  await p.writeBookArchive(copy.data)
  assert.notEqual((await p.getBookProfileSelections(copy.bookId)).text, (await p.getBookProfileSelections(original.id)).text)
})

for (const concurrent of [false, true]) {
  test(`aborting after profile installation ${concurrent ? 'preserves intervening library edits' : 'undoes the import'}`, async t => {
    const { book: original } = await book(t)
    const copy = copyBookArchive(await p.readBookArchive(original.id))
    const { text } = copy.data.entities.find(row => row.settingsType === 'profiles-book').value
    const before = stored()
    let editedId
    await assert.rejects(db.transaction('rw', stores, async () => {
      await p.writeBookArchive(copy.data)
      assert.ok(profileIds().includes(text), 'the new profile was installed before the outer abort')
      if (concurrent) editedId = createSettingsProfile('text', 'New writer profile').id
      throw new Error('Abort the outer transaction')
    }), /Abort the outer transaction/)
    assert.equal(await p.getBook(copy.bookId), undefined)
    if (concurrent) assert.ok(profileIds().includes(editedId), 'an unrelated change survives rollback')
    else assert.ok(stored() === before, 'only the exact unedited library can roll back')
  })
}

test('profile storage quota failure rolls back history staged by the importer', async t => {
  const { book: original, scene } = await book(t)
  await p.createSnapshot(scene.id, 'manual', 'History')
  const copy = copyBookArchive(await p.readBookArchive(original.id))
  const before = stored()
  const write = localStorage.setItem
  const mock = t.mock.method(localStorage, 'setItem', (key, value) => {
    if (key === SETTINGS_PROFILES_STORAGE_KEY) throw new DOMException('No space', 'QuotaExceededError')
    return write(key, value)
  })
  try {
    await assert.rejects(p.writeBookArchive(copy.data), /No space/)
  } finally {
    mock.mock.restore()
  }
  assert.equal(await p.getBook(copy.bookId), undefined)
  assert.equal(await p.readSnapshot(copy.data.snapshots[0].id), undefined)
  assert.ok(stored() === before, 'failed storage writes leave the original definitions intact')
})
