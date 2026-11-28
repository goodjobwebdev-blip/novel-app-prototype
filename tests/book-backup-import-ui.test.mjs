import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const directory = mkdtempSync(new URL('../node_modules/.book-backup-import-test-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
// Gate archive I/O only; the control and shared Button remain real.
writeFileSync(`${directory}/data/book-import.mjs`, `
export let calls = [];
export let complete;
export let fail;
export function importBookArchiveBlob(file) {
  calls.push(file);
  return new Promise((resolve, reject) => { complete = resolve; fail = reject });
}
`)
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const { BookBackupImport, default: BookStorage } = await import(pathToFileURL(`${directory}/data/BookStorage.mjs`))
const archive = await import(pathToFileURL(`${directory}/data/book-import.mjs`))

test('book storage actions match the import button height and leave space below the export fields', async t => {
  t.mock.getter(globalThis, 'navigator', () => ({ storage: { persist: async () => true } }))
  const { renderToStaticMarkup } = await import('react-dom/server')
  const markup = renderToStaticMarkup(React.createElement(BookStorage, {
    bookId: 'book', title: 'Book', outline: [], beforeExport: async () => {}, onImported: async () => {},
  }))
  const preview = new JSDOM(markup)
  t.after(() => preview.window.close())
  const { document, getComputedStyle } = preview.window
  for (const path of ['shared/ui/density.css', 'shared/ui/primitives.css', 'features/images/illustrations.css']) {
    const style = document.createElement('style')
    style.textContent = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
    document.head.append(style)
  }
  const buttons = [...document.querySelectorAll('button')]
  const button = label => buttons.find(item => item.textContent === label)
  const importHeight = getComputedStyle(button('Import book backup')).minHeight
  for (const label of ['Export book backup', 'Refresh usage', 'Protect local storage']) {
    assert.equal(getComputedStyle(button(label)).minHeight, importHeight, label)
  }
  assert.ok(button('Export book backup').querySelector('[aria-hidden="true"] svg'), 'Export has a decorative file icon')
  const fields = document.querySelector('.book-field-pair')
  assert.match(getComputedStyle(fields).marginBlockEnd, /var\(--control-gap\)|^[1-9]\d*px$/)
})

test('backup picker exposes busy state, rejects duplicate imports and supports retry after errors', async t => {
  const imported = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(React.createElement(BookBackupImport, { onImported: async id => { imported.push(id) } })))
  const button = document.querySelector('button')
  const input = document.querySelector('input')
  assert.equal(button.textContent, 'Import book backup')
  assert.equal(button.type, 'button')
  assert.equal(input.accept, '.arcbook')
  assert.equal(input.getAttribute('aria-label'), 'Import book backup file')
  let pickerClicks = 0
  input.addEventListener('click', () => { pickerClicks++ })
  await act(async () => button.click())
  assert.equal(pickerClicks, 1)
  const file = new dom.window.File(['archive'], 'book.arcbook')
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  assert.equal(archive.calls.length, 1)
  assert.ok(archive.calls[0] === file, 'Selected file is passed to the archive importer')
  assert.equal(button.disabled, true)
  assert.equal(button.textContent, 'Importing…')
  assert.equal(button.getAttribute('aria-busy'), 'true')
  await act(async () => {
    button.click()
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  assert.equal(pickerClicks, 1)
  assert.equal(archive.calls.length, 1)
  await act(async () => archive.fail(new Error('Invalid backup archive')))
  assert.equal(document.querySelector('[role="alert"]').textContent, 'Invalid backup archive')
  assert.equal(button.disabled, false)
  assert.notEqual(button.getAttribute('aria-busy'), 'true')
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  assert.equal(archive.calls.length, 2)
  assert.equal(document.querySelector('[role="alert"]'), null)
  await act(async () => archive.complete('restored-book'))
  assert.deepEqual(imported, ['restored-book'])
  assert.equal(button.disabled, false)
  assert.equal(button.textContent, 'Import book backup')
  assert.notEqual(button.getAttribute('aria-busy'), 'true')
  assert.equal(input.value, '', 'The same archive can be selected again')
})

test('manuscript downloads use saved prose in outline order and export an individual chapter as standalone HTML', async t => {
  const persistence = await import(pathToFileURL(`${directory}/data/persistence.mjs`))
  const database = await persistence.database()
  t.after(() => database.close())
  const entities = database.table('entities')
  const book = { id: 'book-export', type: 'book', title: 'A Book' }
  const row = (id, type, parentId, order, title, content = '') => ({ id, type, bookId: book.id, parentId, order, title, content })
  const outline = [
    row('closing', 'chapter', book.id, 0, 'Closing'),
    row('closing-scene', 'scene', 'closing', 0, 'Closing scene', 'After the storm.'),
    row('second', 'scene', 'opening', 2, 'Second scene', 'Rain on the roof.'),
    row('opening', 'chapter', 'act', 1, 'Opening <door>'),
    row('first', 'scene', 'opening', 1, 'First scene', 'Old draft.'),
    row('act', 'act', book.id, 1, 'Part one'),
  ]
  await entities.bulkPut([book, ...outline, row('note', 'note', book.id, 0, 'Private note', 'AUTHOR_ONLY')])
  const downloads = []
  t.mock.method(dom.window.HTMLAnchorElement.prototype, 'click', function () {
    downloads.push({ filename: this.download, url: this.href })
  })
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  let canSave = false
  await act(async () => root.render(React.createElement(BookStorage, {
    bookId: book.id, title: book.title, outline, onImported: async () => {},
    beforeExport: async () => {
      if (!canSave) throw new Error('Could not save latest scene')
      await entities.update('first', { content: '**New draft**.\n\n<!--arc:block {"id":"b","type":"beat","text":"AUTHOR_ONLY"}-->\n\n<script>throw 42</script>' })
    },
  })))
  const exportButton = [...document.querySelectorAll('button')].find(button => button.textContent === 'Export manuscript')
  assert.ok(exportButton, 'The book offers manuscript export')
  await act(async () => exportButton.click())
  assert.equal(downloads.length, 0, 'Failed saves must block the download')
  assert.match(document.body.textContent, /Could not save latest scene/)
  canSave = true
  async function download() {
    const count = downloads.length
    await act(async () => {
      exportButton.click()
      for (let i = 0; i < 100 && downloads.length === count; i++) await new Promise(resolve => setTimeout(resolve, 10))
    })
    assert.equal(downloads.length, count + 1)
    const { filename, url } = downloads.at(-1)
    t.after(() => URL.revokeObjectURL(url))
    return { filename, text: await (await fetch(url)).text() }
  }
  const markdown = await download()
  assert.match(markdown.filename, /\.md$/)
  assert.match(markdown.text, /^# A Book\n/)
  assert.match(markdown.text, /Opening[\s\S]*\*\*New draft\*\*[\s\S]*\n(?:\* \* \*|---)\n[\s\S]*Rain on the roof\.[\s\S]*Closing[\s\S]*After the storm\./)
  assert.doesNotMatch(markdown.text, /AUTHOR_ONLY|Old draft/)
  const selectOption = async text => {
    const option = [...document.querySelectorAll('select option')].find(option => option.textContent.includes(text))
    assert.ok(option, `The export form offers ${text}`)
    await act(async () => {
      option.parentElement.value = option.value
      option.parentElement.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  await selectOption('Opening')
  await selectOption('HTML')
  const html = await download()
  assert.match(html.filename, /\.html$/)
  const preview = new JSDOM(html.text)
  t.after(() => preview.window.close())
  const doc = preview.window.document
  assert.equal(doc.doctype?.name, 'html')
  assert.match(doc.title, /Opening <door>/)
  assert.equal(doc.querySelector('strong')?.textContent, 'New draft')
  assert.ok(doc.querySelector('hr'), 'The two scenes are separated')
  assert.doesNotMatch(doc.body.textContent, /After the storm|AUTHOR_ONLY|Old draft/)
  assert.equal(doc.querySelectorAll('script, door').length, 0)
})
