import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { globSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { build, stop } from 'esbuild'
import assert from 'node:assert/strict'

// Branch-only visual check in the same cgroup. Render the issue's bounded example.
test('phone relationship-map rendering in Chrome', async t => {
  const dir = mkdtempSync(new URL('../node_modules/.relationship-preview-', import.meta.url))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client'
      import './src/app/styles.css'
      import './src/shared/ui/density.css'
      import './src/shared/ui/button-interactions.css'
      import './src/features/settings/ui-settings.css'
      import './src/shared/ui/mobile-control-hardening.css'
      import './src/features/chat/composer.css'
      import RelationshipMap from './src/features/relationship-map/RelationshipMap'
      const entries = ['John','Michael','Sarah','The Company','Robert'].map((title,i) =>
        ({ id: String(i), type: 'codexEntry', bookId: 'demo', title, category: i === 3 ? 'Group' : 'Character' }))
      const dependencies = [[0,1,'Brother of'],[0,2,'In love with','#b26b7a'],[0,3,'Works for','#659585'],[2,4,'Daughter of'],[4,3,'Owns'],[1,4,'Enemy of']]
        .map(([source,target,relationLabel,color],i) => ({id: String(i), sourceId: String(source), targetId: String(target), relationLabel, color, bookId:'demo'}))
      createRoot(document.getElementById('root')).render(<RelationshipMap owner={{ type:'book', id:'demo' }} bookId="demo" activeId="0"
        entries={entries} dependencies={dependencies} onClose={()=>{}} />)
      const mark = () => {
        if (document.querySelectorAll('[data-map-node]').length !== 4) return
        const rect = document.querySelector('.map-surface').getBoundingClientRect()
        const fits = Array.from(document.querySelectorAll('.map-portrait')).every(p => {
          const b = p.getBoundingClientRect()
          return b.left >= rect.left && b.right <= rect.right && b.top >= rect.top && b.bottom <= rect.bottom
        })
        document.title = fits ? 'Graph ready' : 'Clipped portrait'
      }
      setInterval(mark, 100)
    ` }, jsx: 'automatic', bundle: true, minify: true, format: 'iife', outfile: dir + '/fixture.js',
  })
  // Release the bundler worker tree before starting the renderer.
  await stop()
  writeFileSync(dir+'/index.html', '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script>')
  const [shell] = globSync('node_modules/browser/**/chrome-headless-shell-linux64/chrome-headless-shell')
  assert.ok(shell, 'Chrome rendering shell installed')
  const output = execFileSync(shell, ['--headless', '--disable-gpu', '--disable-background-networking',
    '--window-size=390,844', '--user-data-dir=' + dir + '/profile','--virtual-time-budget=3000', '--dump-dom', '--screenshot=' + dir + '/map.png',
    pathToFileURL(dir+'/index.html').href], { encoding:'utf8', timeout:15000, maxBuffer:256*1024 })
  const image = readFileSync(dir+'/map.png')
  if (image.length < 90000) for (const chunk of image.toString('base64').match(/.{1,3000}/g)) console.log('PREVIEW_PNG ' + chunk)
  assert.ok(output.includes('<title>Graph ready</title>'), 'Phone graph loaded with portraits in bounds')
})
