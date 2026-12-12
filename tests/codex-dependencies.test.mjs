import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const persistence = readFileSync(new URL('../src/data/persistence.ts', import.meta.url), 'utf8')
const workspace = readFileSync(new URL('../src/app/Workspace.tsx', import.meta.url), 'utf8')
const chatTools = readFileSync(new URL('../src/features/chat/chat-tools.ts', import.meta.url), 'utf8')


test('Codex dependency edges are normalized, directional and indexed for outgoing/incoming queries', () => {
  assert.match(persistence, /export type CodexDependencyEdge = \{[\s\S]*sourceId: string[\s\S]*targetId: string[\s\S]*includeWithSource: boolean/)
  assert.match(persistence, /codexDependencies: 'id,bookId,sourceId,targetId,\[bookId\+sourceId\],\[bookId\+targetId\],\[sourceId\+targetId\],updatedAt'/)
  assert.match(persistence, /if \(sourceId === targetId\) throw new Error/)
  assert.match(persistence, /where\('\[sourceId\+targetId\]'\)\.equals\(\[sourceId, targetId\]\)/)
  assert.match(persistence, /includeWithSource: true/)
})

test('permanent deletion cleans both outgoing and incoming dependency edges', () => {
  const start = persistence.indexOf('export async function deleteEntityTree')
  const end = persistence.indexOf('export async function saveDocumentContent', start)
  const block = persistence.slice(start, end)
  // Check both deletion paths and both directions independently. The
  // companion IndexedDB regression also verifies that sibling edges survive.
  const single = block.indexOf('export async function deleteEntity(')
  assert.ok(single > 0)
  for (const endpoint of ['sourceId', 'targetId']) {
    const query = "db.table('codexDependencies').where('" + endpoint + "')"
    assert.ok(block.slice(0, single).includes(query + '.anyOf(ids).delete()'), 'subtree cleanup via ' + endpoint)
    assert.ok(block.slice(single).includes(query + '.equals(id).delete()'), 'single cleanup via ' + endpoint)
  }
  assert.ok(!block.includes("db.table('codexDependencies').toArray()"), 'cleanup must not scan unrelated edges')
})

test('opened Codex metadata exposes editable Dependencies and read-only Needed by through shared controls', () => {
  assert.match(workspace, /<CodexDependenciesMetadata[\s\S]*readOnly=\{activeCodexArchived\}/)
  assert.match(workspace, /<Disclosure className="codex-dependency-section" title=\{`Dependencies · \$\{outgoing\.length\}`\}/)
  assert.match(workspace, /<Disclosure className="codex-dependency-section needed-by" title=\{`Needed by · \$\{incoming\.length\}`\}/)
  assert.match(workspace, /<Checkbox className="codex-dependency-include" label="Include with this entry"[\s\S]*disabled=\{readOnly \|\| archived \|\| !target\}/)
  assert.match(workspace, /!readOnly && <Button[\s\S]*>Add dependency<\/Button>/)
  assert.match(workspace, /\.filter\(\(entry\) => entry\.id !== source\.id && !linkedIds\.has\(entry\.id\) && !isCodexEntryArchived\(entry\)\)/)
  assert.doesNotMatch(workspace, /codex-needed-by-row[\s\S]*onUpdate|codex-needed-by-row[\s\S]*onRemove/)
})

test('Chat explicit Codex reads expose both dependency directions', () => {
  assert.match(chatTools, /dependencies: edges\.filter\(\(edge\) => edge\.sourceId === entity\.id\)/)
  assert.match(chatTools, /neededBy: edges\.filter\(\(edge\) => edge\.targetId === entity\.id\)/)
})

