import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { saveRequiredSettingsForLeave } from '../src/features/settings/settings-leave-policy.ts'

test('mixed Settings leave saves succeed only when every required save succeeds', async () => {
  assert.equal(await saveRequiredSettingsForLeave([
    async () => true,
    async () => false,
  ]), false)
  assert.equal(await saveRequiredSettingsForLeave([
    async () => true,
    async () => true,
  ]), true)
})

test('required Settings save errors become an enforceable failure result', async () => {
  assert.equal(await saveRequiredSettingsForLeave([
    async () => { throw new Error('storage failed') },
  ]), false)
})
