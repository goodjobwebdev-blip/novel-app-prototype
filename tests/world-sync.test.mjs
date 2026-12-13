import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
class TestCustomEvent extends Event { constructor(type, options = {}) { super(type); this.detail = options.detail } }
globalThis.CustomEvent = TestCustomEvent
globalThis.window = new EventTarget()
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context)
  }
  return nextResolve(specifier, context)
} })
const p = await import('../src/data/persistence.ts')
const a = await import('../src/data/world-archive.ts')
const s = await import('../src/features/sync/world-sync-service.ts')
const worlds = await import('../src/features/worlds/world-service.ts')
after(async () => (await p.database()).close())

// Model the provider routes, including fetch's implicit GET and revision readback.
function worldTransport(worldId, remoteId, options = {}) {
  let stored = options.archive, revision = options.revision ?? 0
  const calls = [], writes = []
  const ownerUrl = `https://sync.example.test/api/v1/books/${encodeURIComponent(remoteId)}`
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, headers: init.headers })
    await options.onRequest?.({ url, method })
    const metadata = () => new Response(JSON.stringify({ id: remoteId, clientBookId: `arc-world:${worldId}`, title: 'World', currentRevision: revision, currentEtag: `rev-${revision}`, currentSize: stored?.size ?? 0 }), { headers: { ETag: `"rev-${revision}"` } })
    if (url === 'https://sync.example.test/api/v1/books' && method === 'POST') {
      assert.equal(JSON.parse(init.body).clientBookId, `arc-world:${worldId}`)
      assert.equal(revision, 0, 'creation starts with an empty remote owner')
      return metadata()
    }
    assert.ok(url === ownerUrl || url === `${ownerUrl}/state`, `Unexpected World sync URL: ${url}`)
    if (url === ownerUrl) {
      assert.equal(method, 'GET', 'owner route is metadata-only')
      await options.onMetadata?.()
      return metadata()
    }
    if (method === 'PUT') {
      assert.equal(init.headers.get('If-Match'), `"rev-${revision}"`)
      assert.ok(init.body instanceof Blob)
      stored = init.body; writes.push(stored); revision++
      return metadata()
    }
    assert.equal(method, 'GET', 'state route supports only GET or conditional PUT')
    assert.ok(stored instanceof Blob, 'archive download requires stored binary state')
    return new Response(stored, { headers: { ETag: `"rev-${revision}"` } })
  }
  return { fetch, calls, writes, get stored() { return stored }, get revision() { return revision } }
}

test('archive replacement detaches against old type registry and prunes only unavailable retained Book edges', async () => {
  const data = fixture('world-detach-regression'), db = await p.database()
  const custom = { id: 'lore-world-detach-custom', name: 'Inherited definition', ownerId: data.worldId, builtin: false, order: 20 }
  data.entities[0].loreTypes = [custom]
  data.bookReferences = ['detach-book', 'retain-book']
  await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  for (const id of data.bookReferences) {
    await db.table('entities').add({ id, type: 'book', title: id, createdAt: 1, updatedAt: 1 })
    await worlds.setBookWorld(id, data.worldId)
  }
  await db.table('entities').add({ id: 'detach-template', type: 'note', bookId: 'detach-book', parentId: 'detach-book', title: 'Template', content: 'BOOK TEMPLATE', compatibleLoreTypeIds: [custom.id], createdAt: 1, updatedAt: 1 })
  await db.table('entities').bulkAdd([
    { id: 'retain-entry-one', type: 'codexEntry', bookId: 'retain-book', parentId: 'retain-book', title: 'One', category: 'Location', content: 'PRIVATE LORE', createdAt: 1, updatedAt: 1 },
    { id: 'retain-entry-two', type: 'codexEntry', bookId: 'retain-book', parentId: 'retain-book', title: 'Two', category: 'Location', content: 'PRIVATE TWO', createdAt: 1, updatedAt: 1 },
    { id: 'retain-scene', type: 'scene', bookId: 'retain-book', parentId: 'retain-book', title: 'Scene', content: 'MANUSCRIPT', createdAt: 1, updatedAt: 1 },
  ])
  await db.table('codexDependencies').bulkAdd([
    { id: 'retained-valid-edge', bookId: 'retain-book', sourceId: 'retain-entry-one', targetId: 'retain-entry-two', relationLabel: '', includeWithSource: true, createdAt: 1, updatedAt: 1 },
    { id: 'retained-removed-edge', bookId: 'retain-book', sourceId: 'retain-entry-one', targetId: data.entities[1].id, relationLabel: '', includeWithSource: true, createdAt: 1, updatedAt: 1 },
  ])
  const incoming = await a.readWorldArchive(data.worldId)
  incoming.bookReferences = ['retain-book']; incoming.entities[0].loreTypes = []
  incoming.entities = incoming.entities.filter(row => row.type !== 'codexEntry'); incoming.snapshots = []
  const conflict = await a.importWorldArchiveBlob(a.encodeWorldArchive(incoming))
  await a.resolveWorldArchiveConflict(conflict.conflictId, 'incoming')
  const detached = await p.getEntity('detach-book')
  assert.equal(detached.worldId, undefined)
  assert.equal(detached.loreTypes.find(row => row.id === custom.id)?.name, custom.name)
  assert.equal((await p.getEntity('detach-template')).content, 'BOOK TEMPLATE')
  assert.deepEqual((await p.getEntity('detach-template')).compatibleLoreTypeIds, [custom.id])
  assert.equal((await p.getEntity('retain-book')).worldId, data.worldId)
  assert.equal((await p.getEntity('retain-scene')).content, 'MANUSCRIPT')
  assert.equal(await db.table('codexDependencies').get('retained-removed-edge'), undefined)
  assert.equal((await db.table('codexDependencies').get('retained-valid-edge')).targetId, 'retain-entry-two')
})

test('a World update preserves the private relationship to a temporarily hidden entry', async () => {
  const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')
  const data = fixture('world-hidden-edge'), bookId = 'book-hidden-edge', sharedId = data.entities[1].id
  const db = await p.database()
  await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  await db.table('entities').add({ id: bookId, type: 'book', title: 'Book', createdAt: 1, updatedAt: 1 })
  await worlds.setBookWorld(bookId, data.worldId)
  const local = await p.createCodexEntry(bookId, 'Local')
  const edge = await p.createCodexDependency(bookId, local.id, sharedId, 'Grew up here', { includeWithSource: false, color: '#667799' })
  await worlds.setWorldEntryHidden(bookId, sharedId, true)
  assert.equal((await p.listCodexDependencies(bookId)).length, 0)

  const incoming = await a.readWorldArchive(data.worldId)
  assert.equal(incoming.dependencies.length, 0)
  const expectedLocalHash = await archiveContentHash(a.encodeWorldArchive(incoming))
  incoming.entities.find(row => row.type === 'world').title = 'New World title'
  assert.equal((await a.importWorldArchiveBlob(a.encodeWorldArchive(incoming), { expectedLocalHash })).kind, 'imported')
  assert.equal((await p.listCodexDependencies(bookId)).length, 0)
  await worlds.setWorldEntryHidden(bookId, sharedId, false)
  assert.deepEqual(await p.listCodexDependencies(bookId), [edge])
})

test('remote World checks and disconnect notify status without emitting content edits', async () => {
  const settings = await import('../src/features/sync/sync-settings.ts')
  settings.saveSyncSettings({ endpoint: 'https://sync.example.test', basicUsername: 'writer', basicPassword: 'secret', token: 'x'.repeat(32), automaticUpload: false })
  const data = fixture('world-status-regression'); await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const hash = await (await import('../src/features/sync/sync-hash.ts')).archiveContentHash(await a.exportWorldArchiveBlob(data.worldId))
  await (await p.database()).table('meta').put({ key: `world-sync:state:${data.worldId}`, value: { worldId: data.worldId, ownerType: 'world', status: 'idle', endpoint: 'https://sync.example.test', remoteWorldId: 'status-remote', remoteETag: '"rev-1"', localContentHash: hash, updatedAt: 1 } })
  const original = globalThis.fetch, events = []
  const transport = worldTransport(data.worldId, 'status-remote', { revision: 2, archive: await a.exportWorldArchiveBlob(data.worldId) }), calls = transport.calls
  const record = event => events.push(event.type)
  for (const name of ['arc-entity-changed', 'arc-worlds-changed', s.WORLD_SYNC_CHANGED]) window.addEventListener(name, record)
  globalThis.fetch = transport.fetch
  try {
    await s.checkRemoteWorld(data.worldId)
    assert.equal((await s.getWorldSyncState(data.worldId)).status, 'remote-changed')
    assert.equal(calls.length, 1); assert.equal(calls[0].method, 'GET'); assert.equal(calls[0].url.endsWith('/state'), false)
    assert.equal((await p.getEntity(data.entities[1].id)).content, 'Original')
    await s.disconnectWorldSync(data.worldId)
    assert.equal(await s.getWorldSyncState(data.worldId), undefined)
    assert.deepEqual(events, [s.WORLD_SYNC_CHANGED, s.WORLD_SYNC_CHANGED])
  } finally { globalThis.fetch = original; for (const name of ['arc-entity-changed', 'arc-worlds-changed', s.WORLD_SYNC_CHANGED]) window.removeEventListener(name, record) }
})
function fixture(id) {
  return { format: 'arc-world', version: 1, worldId: id, entities: [
    { id, type: 'world', title: 'Canonical world', createdAt: 1, updatedAt: 1 },
    { id: `${id}-entry`, type: 'codexEntry', bookId: id, worldId: id, parentId: id, title: 'Lore', category: 'Location', content: 'Original', autoIncludeTriggers: ['Lore'], createdAt: 1, updatedAt: 1 },
    { id: `${id}-note`, type: 'note', bookId: id, worldId: id, parentId: id, title: 'Note', content: 'Private world note', createdAt: 1, updatedAt: 1 },
    { id: `${id}-chat`, type: 'chat', bookId: id, worldId: id, parentId: id, title: 'Conversation', createdAt: 1, updatedAt: 1 },
    { id: `${id}-message`, type: 'chatMessage', bookId: id, worldId: id, parentId: `${id}-chat`, content: 'History', createdAt: 1, updatedAt: 1 },
  ], snapshots: [{ id: `${id}-snapshot`, entityId: `${id}-entry`, entityType: 'codexEntry', content: 'Previous', createdAt: 1, reason: 'manual' }], dependencies: [], illustrations: [], galleryImages: [], imageJobs: [], bookReferences: ['absent-book'] }
}
test('World archive carries sanitized profiles and prompt dependencies, remaps collisions and reuses import receipts', async () => {
  const profiles = await import('../src/features/settings/settings-profiles.ts')
  const library = profiles.loadSettingsProfiles(), data = fixture('world-portable-profiles')
  const selections = profiles.defaultBookProfileSelections()
  const definitions = profiles.settingsProfilesForSelections(selections)
  const text = definitions.find(row => row.kind === 'text'), chat = definitions.find(row => row.kind === 'chat')
  text.settings.mainModel = 'remote-custom-model'
  chat.settings.promptCompositions.assistant.systemPrompt = 'Remote custom chat preset'
  text.settings.apiKey = 'DO-NOT-EXPORT'; text.settings.baseUrl = 'https://private-provider.test'
  data.entities.push({ id: `settings-profiles-book-${data.worldId}`, type: 'settings', settingsType: 'profiles-world', bookId: data.worldId, worldId: data.worldId, parentId: data.worldId, value: selections, definitions, createdAt: 1, updatedAt: 1 })
  const blob = a.encodeWorldArchive(data), decoded = await a.decodeWorldArchive(blob)
  assert.equal(decoded.settingsProfiles.find(row => row.kind === 'text').settings.mainModel, 'remote-custom-model')
  assert.doesNotMatch(await blob.text(), /DO-NOT-EXPORT|private-provider/)
  assert.equal((await a.importWorldArchiveBlob(blob)).kind, 'imported')
  const entity = (await a.readWorldArchive(data.worldId)).entities.find(row => row.settingsType === 'profiles-world')
  assert.notEqual(entity.value.text, selections.text)
  const installed = profiles.loadSettingsProfiles()
  const installedText = installed.profiles.find(row => row.id === entity.value.text)
  assert.equal(installedText.settings.mainModel, 'remote-custom-model')
  assert.equal(installed.profiles.find(row => row.id === installedText.settings.chatPromptPresetId).settings.promptCompositions.assistant.systemPrompt, 'Remote custom chat preset')
  assert.deepEqual(installed.profiles.find(row => row.id === selections.text), library.profiles.find(row => row.id === selections.text))
  const count = installed.profiles.length
  assert.equal((await a.importWorldArchiveBlob(blob)).kind, 'unchanged')
  assert.equal(profiles.loadSettingsProfiles().profiles.length, count)
  const captured = await a.readWorldArchive(data.worldId)
  const hash = await (await import('../src/features/sync/sync-hash.ts')).archiveContentHash(a.encodeWorldArchive(captured))
  assert.equal(hash, await (await import('../src/features/sync/sync-hash.ts')).archiveContentHash(a.encodeWorldArchive({ ...captured, settingsProfiles: [...captured.settingsProfiles].reverse(), entities: [...captured.entities].reverse() })))
  for (let capture = 0; capture < 5; capture++) {
    await p.getEntity(data.entities[1].id)
    assert.equal(await (await import('../src/features/sync/sync-hash.ts')).archiveContentHash(await a.exportWorldArchiveBlob(data.worldId)), hash, 'profile-backed captures remain stable across entity reads')
  }
})

test('World archive capture resolves local-only profile selections into portable definitions', async () => {
  const world = await worlds.createWorld('Profile capture')
  const selections = await p.getBookProfileSelections(world.id)
  const captured = await a.readWorldArchive(world.id)
  assert.ok(captured.settingsProfiles.some(row => row.id === selections.text))
  assert.ok(captured.settingsProfiles.some(row => row.kind === 'chat'))
})

test('canonical World import is idempotent, includes Notes/Chat/history and never creates a missing Book', async () => {
  const data = fixture('world-archive-test')
  const blob = a.encodeWorldArchive(data)
  assert.equal((await a.importWorldArchiveBlob(blob)).kind, 'imported')
  assert.equal((await a.importWorldArchiveBlob(blob)).kind, 'unchanged')
  const captured = await a.readWorldArchive(data.worldId)
  assert.equal(captured.entities.find(e => e.type === 'chatMessage').content, 'History')
  assert.equal(captured.snapshots.length, 1)
  assert.deepEqual(captured.bookReferences, ['absent-book'])
  assert.equal(await p.getEntity('absent-book'), undefined)
})
test('different canonical version preserves both copies and requires explicit resolution', async () => {
  const data = fixture('world-conflict-test')
  await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const incoming = structuredClone(data)
  incoming.entities[1].content = 'Remote edit'
  const result = await a.importWorldArchiveBlob(a.encodeWorldArchive(incoming))
  assert.equal(result.kind, 'conflict')
  const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')
  const capturedHash = (await a.getWorldArchiveConflict(result.conflictId)).localHash
  for (let capture = 0; capture < 5; capture++) {
    assert.equal(await archiveContentHash(await a.exportWorldArchiveBlob(data.worldId)), capturedHash)
    await p.getEntity(data.entities[1].id)
    const preserved = await a.getWorldArchiveConflict(result.conflictId)
    await a.decodeWorldArchive(preserved.local)
    await a.decodeWorldArchive(preserved.incoming)
    assert.equal(await archiveContentHash(await a.exportWorldArchiveBlob(data.worldId)), capturedHash, 'ordinary reads must not invalidate conflict capture')
    await a.assertWorldArchiveConflict(result.conflictId)
  }
  assert.equal((await p.getEntity(data.entities[1].id)).content, 'Original')
  const conflict = await a.getWorldArchiveConflict(result.conflictId)
  assert.equal((await a.decodeWorldArchive(conflict.incoming)).entities.find(row => row.id === data.entities[1].id).content, 'Remote edit')
  assert.equal((await a.decodeWorldArchive(conflict.local)).entities.find(row => row.id === data.entities[1].id).content, 'Original')
  await a.resolveWorldArchiveConflict(result.conflictId, 'incoming')
  assert.equal((await p.getEntity(data.entities[1].id)).content, 'Remote edit')
  assert.equal((await a.getWorldArchiveConflict(result.conflictId)).resolution, 'incoming')
  const preserved = await a.getWorldArchiveConflict(result.conflictId)
  assert.equal((await a.decodeWorldArchive(preserved.local)).entities.find(row => row.id === data.entities[1].id).content, 'Original')
  assert.equal((await a.decodeWorldArchive(preserved.incoming)).entities.find(row => row.id === data.entities[1].id).content, 'Remote edit')
  const applied = await a.readWorldArchive(data.worldId)
  assert.equal(applied.entities.find(row => row.id === data.entities[1].id).content, 'Remote edit')
  assert.equal(applied.entities.find(row => row.type === 'note').content, 'Private world note')
  assert.equal(applied.entities.find(row => row.type === 'chatMessage').content, 'History')
  assert.equal(applied.snapshots[0].content, 'Previous')
})
test('stale resolution is rejected without overwriting a subsequent local edit', async () => {
  const data = fixture('world-stale-test')
  await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const incoming = structuredClone(data); incoming.entities[1].content = 'Remote'
  const result = await a.importWorldArchiveBlob(a.encodeWorldArchive(incoming))
  await p.saveDocumentContent(data.entities[1].id, 'Later local edit')
  await assert.rejects(a.assertWorldArchiveConflict(result.conflictId), /changed/)
  await assert.rejects(a.resolveWorldArchiveConflict(result.conflictId, 'incoming'), /changed/)
  assert.equal((await p.getEntity(data.entities[1].id)).content, 'Later local edit')
})
test('empty World deletion records a durable tombstone and old archives cannot resurrect it', async () => {
  const world = await worlds.createWorld('Deleted world')
  const archive = a.encodeWorldArchive(await a.readWorldArchive(world.id))
  await a.deleteWorldWithTombstone(world.id)
  const tombstone = await a.readWorldArchive(world.id)
  assert.equal(tombstone.tombstone.worldId, world.id)
  const result = await a.importWorldArchiveBlob(archive)
  assert.equal(result.kind, 'conflict')
  assert.equal(await p.getEntity(world.id), undefined)
  await assert.rejects(a.resolveWorldArchiveConflict(result.conflictId, 'incoming'), /deleted/)
})
test('connected deletion attempts sync without an owner UI, retains failure and retries its tombstone', async () => {
  const settings = await import('../src/features/sync/sync-settings.ts')
  settings.saveSyncSettings({ endpoint: 'https://sync.example.test', basicUsername: 'writer', basicPassword: 'secret', token: 'x'.repeat(32), automaticUpload: false })
  const world = await worlds.createWorld('Delete offline'), original = globalThis.fetch
  let unavailable = false, attempts = 0
  const transport = worldTransport(world.id, 'remote-deleted-owner', { onRequest() {
    attempts++
    if (unavailable) throw new Error('Delete upload network unavailable')
  } })
  globalThis.fetch = transport.fetch
  try {
    await s.enableWorldSync(world.id)
    const before = attempts; unavailable = true
    await a.deleteWorldWithTombstone(world.id)
    assert.ok(attempts > before, 'delete must attempt networking even with no mounted owner')
    assert.equal(await p.getEntity(world.id), undefined)
    const failed = await s.getWorldSyncState(world.id)
    assert.equal(failed.status, 'error'); assert.match(failed.message, /network unavailable/)
    assert.ok((await s.listDeletedWorldSyncStates()).some(row => row.worldId === world.id && row.status === 'error'))
    unavailable = false
    assert.equal((await s.syncWorldNow(world.id)).kind, 'uploaded')
    assert.equal((await a.decodeWorldArchive(transport.stored)).tombstone.worldId, world.id)
    assert.equal((await s.getWorldSyncState(world.id)).status, 'synced')
    assert.equal(await p.getEntity(world.id), undefined)
    await s.disconnectWorldSync(world.id)
    assert.equal((await s.listDeletedWorldSyncStates()).some(row => row.worldId === world.id), false)
    assert.equal((await a.readWorldArchive(world.id)).tombstone.worldId, world.id)
  } finally { globalThis.fetch = original }
})

test('nonempty Notes/Chat World cannot be deleted through the sync deletion API', async () => {
  const data = fixture('world-delete-content-test'); data.entities = data.entities.filter(e => e.type !== 'codexEntry'); data.snapshots = []
  await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  await assert.rejects(a.deleteWorldWithTombstone(data.worldId), /empty/)
  assert.equal((await p.getEntity(data.worldId)).type, 'world')
})
test('archive rejects Book content and foreign-owner dependencies before writing', async () => {
  const data = fixture('world-invalid-test')
  data.entities.push({ id: 'foreign-scene', type: 'scene', bookId: 'foreign-book', parentId: 'foreign-book', content: 'MANUSCRIPT', createdAt: 1, updatedAt: 1 })
  assert.throws(() => a.encodeWorldArchive(data), /invalid/)
  assert.equal(await p.getEntity(data.worldId), undefined)
})
test('World sync uses existing provider auth, namespaced owner identity and conditional writes', async () => {
  const settings = await import('../src/features/sync/sync-settings.ts')
  settings.saveSyncSettings({ endpoint: 'https://sync.example.test', basicUsername: 'writer', basicPassword: 'secret', token: 'x'.repeat(32), automaticUpload: false })
  const data = fixture('world-network-test'); await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const original = globalThis.fetch
  const transport = worldTransport(data.worldId, 'remote-world'), calls = transport.calls
  globalThis.fetch = transport.fetch
  try {
    assert.equal((await s.enableWorldSync(data.worldId, async () => {})).kind, 'uploaded')
    assert.equal((await s.syncWorldNow(data.worldId, async () => {})).kind, 'unchanged')
    assert.equal((await a.decodeWorldArchive(transport.stored)).worldId, data.worldId)
    assert.equal(transport.revision, 1)
    assert.deepEqual(calls.map(call => call.method), ['POST', 'GET', 'PUT', 'GET', 'GET'])
    assert.match(calls[0].headers.get('Authorization'), /^Basic /)
    assert.equal(calls[0].headers.get('X-Sync-Token'), 'x'.repeat(32))
    assert.equal((await s.getWorldSyncState(data.worldId)).status, 'synced')
  } finally { globalThis.fetch = original }
})

for (const reconnect of [true, false]) {
  test(`retry after interrupted World ${reconnect ? 'reconnection' : 'import'} downloads the unacknowledged version before writing`, async t => {
    const settings = await import('../src/features/sync/sync-settings.ts')
    settings.saveSyncSettings({ endpoint: 'https://sync.example.test', basicUsername: 'writer', basicPassword: 'test', token: 'x'.repeat(32), automaticUpload: false })
    const data = fixture(reconnect ? 'world-retry-connect' : 'world-retry-import')
    if (reconnect) await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
    data.entities[1].content = 'Only cloud copy'
    const remote = { id: 'existing-world', clientBookId: `arc-world:${data.worldId}` }
    let interrupt = true
    const transport = worldTransport(data.worldId, remote.id, {
      revision: 3, archive: a.encodeWorldArchive(data),
      onRequest({ url, method }) {
        if (interrupt && method === 'GET' && url.endsWith('/state')) throw new Error('Interrupted first download')
      },
    })
    const original = globalThis.fetch
    t.after(() => { globalThis.fetch = original })
    globalThis.fetch = async (url, init = {}) => {
      if (url === 'https://sync.example.test/api/v1/books') {
        if (init.method === 'POST') return new Response('{}', { status: 409 })
        return Response.json({ books: [remote] })
      }
      return transport.fetch(url, init)
    }
    await assert.rejects(reconnect ? s.enableWorldSync(data.worldId) : s.importCloudWorld(remote), /Interrupted first download/)
    assert.equal((await s.getWorldSyncState(data.worldId)).localContentHash, '')
    interrupt = false
    const retry = await s.syncWorldNow(data.worldId)
    assert.equal(transport.writes.length, 0)
    assert.equal(retry.kind, reconnect ? 'conflict' : 'pulled')
    const entryId = data.entities[1].id
    if (reconnect) {
      const conflict = await a.getWorldArchiveConflict(retry.conflictId)
      assert.equal((await a.decodeWorldArchive(conflict.incoming)).entities.find(row => row.id === entryId).content, 'Only cloud copy')
      assert.equal((await a.decodeWorldArchive(conflict.local)).entities.find(row => row.id === entryId).content, 'Original')
      assert.equal((await p.getEntity(entryId)).content, 'Original')
      assert.equal((await s.resolveWorldSyncConflict(data.worldId, retry.conflictId, 'incoming')).kind, 'pulled')
    }
    assert.equal((await p.getEntity(entryId)).content, 'Only cloud copy')
    assert.equal((await s.syncWorldNow(data.worldId)).kind, 'unchanged')
    assert.equal(transport.writes.length, 0)
  })
}

test('superseded cloud conflict cannot authorize a conditional upload', async () => {
  const settings = await import('../src/features/sync/sync-settings.ts')
  settings.saveSyncSettings({ endpoint: 'https://sync.example.test', basicUsername: 'writer', basicPassword: 'secret', token: 'x'.repeat(32), automaticUpload: false })
  const data = fixture('world-superseded-cloud-test'); await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const first = structuredClone(data); first.entities[1].content = 'Remote first'
  const stale = await a.importWorldArchiveBlob(a.encodeWorldArchive(first), { remoteETag: '"rev-1"' })
  const second = structuredClone(data); second.entities[1].content = 'Remote second'
  const fresh = await a.importWorldArchiveBlob(a.encodeWorldArchive(second), { remoteETag: '"rev-1"' })
  const db = await p.database()
  await db.table('meta').put({ key: `world-sync:state:${data.worldId}`, value: { worldId: data.worldId, ownerType: 'world', status: 'conflict', endpoint: 'https://sync.example.test', remoteWorldId: 'remote-superseded', remoteETag: '"rev-0"', localContentHash: '', updatedAt: 1, conflictId: fresh.conflictId } })
  const original = globalThis.fetch
  const transport = worldTransport(data.worldId, 'remote-superseded', { archive: a.encodeWorldArchive(second), revision: 1 }), writes = transport.writes
  globalThis.fetch = transport.fetch
  try {
    await assert.rejects(s.resolveWorldSyncConflict(data.worldId, stale.conflictId, 'local'), /superseded|unresolved/)
    assert.equal(writes.length, 0, 'stale choices must be rejected BEFORE any cloud write')
    assert.equal((await p.getEntity(data.entities[1].id)).content, 'Original')
    assert.equal((await a.getWorldArchiveConflict(fresh.conflictId)).resolution, undefined)
  } finally { globalThis.fetch = original }
})

test('conflict superseded while remote metadata is in flight cannot authorize upload', async () => {
  const settings = await import('../src/features/sync/sync-settings.ts')
  settings.saveSyncSettings({ endpoint: 'https://sync.example.test', basicUsername: 'writer', basicPassword: 'secret', token: 'x'.repeat(32), automaticUpload: false })
  const data = fixture('world-inflight-conflict'); await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const incoming = structuredClone(data); incoming.entities[1].content = 'Remote first'
  const conflict = await a.importWorldArchiveBlob(a.encodeWorldArchive(incoming), { remoteETag: '"rev-1"' })
  await (await p.database()).table('meta').put({ key: `world-sync:state:${data.worldId}`, value: { worldId: data.worldId, ownerType: 'world', status: 'conflict', endpoint: 'https://sync.example.test', remoteWorldId: 'inflight-remote', remoteETag: '"rev-0"', localContentHash: '', updatedAt: 1, conflictId: conflict.conflictId } })
  const original = globalThis.fetch
  const transport = worldTransport(data.worldId, 'inflight-remote', { archive: a.encodeWorldArchive(incoming), revision: 1, async onMetadata() {
    const later = structuredClone(data); later.entities[1].content = 'Remote newer'
    await a.importWorldArchiveBlob(a.encodeWorldArchive(later), { remoteETag: '"rev-1"' })
  } }), writes = transport.writes
  globalThis.fetch = transport.fetch
  try {
    await assert.rejects(s.resolveWorldSyncConflict(data.worldId, conflict.conflictId, 'local'), /superseded/)
    assert.equal(writes.length, 0)
    assert.deepEqual(transport.calls.map(({ method, url }) => ({ method, url })), [{ method: 'GET', url: 'https://sync.example.test/api/v1/books/inflight-remote' }])
    assert.equal((await p.getEntity(data.entities[1].id)).content, 'Original')
    assert.ok((await a.getWorldArchiveConflict(conflict.conflictId)).supersededAt)
  } finally { globalThis.fetch = original }
})

test('media bytes, summaries and canonical dependency identities survive a round trip', async () => {
  const data = fixture('world-resources-test'), id = data.worldId
  data.entities.push({ ...data.entities[1], id: `${id}-second`, title: 'Second', autoIncludeTriggers: ['Second'] })
  data.entities.push({ id: `${id}-summary`, type: 'summary', bookId: id, worldId: id, parentId: `${id}-entry`, sourceEntityId: `${id}-entry`, sourceType: 'codexEntry', title: 'Summary', content: 'Summary content', createdAt: 1, updatedAt: 1 })
  data.dependencies.push({ id: `${id}-edge`, bookId: id, sourceId: `${id}-entry`, targetId: `${id}-second`, relationLabel: 'near', includeWithSource: true, createdAt: 1, updatedAt: 1 })
  const pixels = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])], { type: 'image/png' })
  data.illustrations.push({ id: `${id}-image`, entryId: `${id}-entry`, bookId: id, image: pixels, thumbnail: pixels, width: 1, height: 1, caption: '', alt: '', cropX: 50, cropY: 50, createdAt: 1, updatedAt: 1 })
  data.entities[1].primaryImageId = `${id}-image`
  await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const captured = await a.readWorldArchive(id), decoded = await a.decodeWorldArchive(a.encodeWorldArchive(captured))
  assert.equal(decoded.dependencies[0].id, `${id}-edge`)
  assert.equal(decoded.entities.find(e => e.type === 'summary').content, 'Summary content')
  assert.deepEqual(new Uint8Array(await decoded.illustrations[0].image.arrayBuffer()), new Uint8Array(await pixels.arrayBuffer()))
  assert.equal((await a.importWorldArchiveBlob(a.encodeWorldArchive(captured))).kind, 'unchanged')
})
test('pending Book references resolve when a real Book becomes available, preserving manuscript', async () => {
  const data = fixture('world-pending-test'); data.bookReferences = ['book-later']
  await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const db = await p.database()
  await db.table('entities').add({ id: 'book-later', type: 'book', title: 'Existing Book', createdAt: 1, updatedAt: 1 })
  await db.table('entities').add({ id: 'scene-later', type: 'scene', bookId: 'book-later', parentId: 'book-later', title: 'Scene', content: 'LOCAL MANUSCRIPT', createdAt: 1, updatedAt: 1 })
  assert.deepEqual(await a.resolvePendingWorldBookReferences(data.worldId), [])
  assert.equal((await p.getEntity('book-later')).worldId, data.worldId)
  const exported = await a.readWorldArchive(data.worldId)
  assert.equal(exported.entities.some(e => e.id === 'scene-later'), false)
  assert.equal((await p.getEntity('scene-later')).content, 'LOCAL MANUSCRIPT')
})
test('colliding owner IDs roll back a canonical import without modifying the other owner', async () => {
  const data = fixture('world-collision-test'), db = await p.database()
  await db.table('entities').add({ id: data.entities[1].id, type: 'book', title: 'Unrelated Book', createdAt: 1, updatedAt: 1 })
  await assert.rejects(a.importWorldArchiveBlob(a.encodeWorldArchive(data)), /collides/)
  assert.equal(await p.getEntity(data.worldId), undefined)
  assert.equal((await p.getEntity(data.entities[1].id)).title, 'Unrelated Book')
})
test('incoming deletion preserves a populated local World as a conflict', async () => {
  const data = fixture('world-remote-delete-test'); await a.importWorldArchiveBlob(a.encodeWorldArchive(data))
  const localHash = await (await import('../src/features/sync/sync-hash.ts')).archiveContentHash(await a.exportWorldArchiveBlob(data.worldId))
  const tombstone = { ...data, entities: [], snapshots: [], dependencies: [], illustrations: [], galleryImages: [], imageJobs: [], bookReferences: [], tombstone: { worldId: data.worldId, deletedAt: 10 } }
  const result = await a.importWorldArchiveBlob(a.encodeWorldArchive(tombstone), { expectedLocalHash: localHash })
  assert.equal(result.kind, 'conflict')
  await assert.rejects(a.resolveWorldArchiveConflict(result.conflictId, 'incoming'), /empty/)
  assert.equal((await p.getEntity(data.entities[1].id)).content, 'Original')
})
