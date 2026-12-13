import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const { createSettingsProfile } = await import('../src/features/settings/settings-profiles.ts')
const { createWorld } = await import('../src/features/worlds/world-service.ts')

for (const kind of ['Book', 'World']) {
  test(kind + ' dropdowns preserve other roles and reject conflicting assignments from a second panel', async t => {
    const owner = kind === 'Book' ? (await book(t)).book : await createWorld(t.name)
    const original = await p.getBookProfileSelections(owner.id)
    const text = createSettingsProfile('text', 'First text').id
    const newer = createSettingsProfile('text', 'Other text').id
    const ui = createSettingsProfile('ui', 'Second appearance').id
    const select = (role, id) => p.saveBookProfileSelections(owner.id, { ...original, [role]: id }, {
      kind: role, previous: original[role],
    })
    await select('text', text)
    const merged = await select('ui', ui)
    assert.equal(merged.text, text)
    assert.equal(merged.ui, ui)
    await assert.rejects(select('text', newer), /selection changed in another editor/)
    assert.equal((await select('text', text)).ui, ui, 'retrying an accepted choice remains safe')
    assert.deepEqual(await p.getBookProfileSelections(owner.id), { ...original, text, ui })
    await p.saveBookProfileSelections(owner.id, original)
    assert.deepEqual(await p.getBookProfileSelections(owner.id), original, 'explicit full resets still work')
  })
}
