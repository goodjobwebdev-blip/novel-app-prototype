import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { assertTestResourceLimits } from './test-resource-policy.mjs'

const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url))

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

export function transpileSourceTree(outputDirectory) {
  assertTestResourceLimits()
  const runDirectory = process.env.ARC_TEST_RUN_DIRECTORY
  if (!runDirectory) throw new Error('Missing test run directory. Use npm test.')
  const compiled = resolve(runDirectory, 'compiled')
  if (!existsSync(compiled)) {
    // Exclusive creation prevents a second compiler starting even if the runner regresses.
    // A failed build stays unpublished and the parent removes it at the end of the run.
    const staging = resolve(runDirectory, 'building')
    mkdirSync(staging)
    compileSourceTree(staging)
    renameSync(staging, compiled)
  }

  // Some tests replace individual modules with stubs. Never share writable files.
  cpSync(compiled, outputDirectory, { recursive: true })
}

function compileSourceTree(outputDirectory) {
  const ts = createRequire(import.meta.url)('typescript')
  for (const sourcePath of sourceFiles(sourceRoot)) {
    const relativePath = relative(sourceRoot, sourcePath)
    const outputPath = resolve(outputDirectory, relativePath.replace(/\.tsx?$/, '.mjs'))
    const source = readFileSync(sourcePath, 'utf8')
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText
      .replace(/import ['"][^'"]+\.css['"];?/g, '')
      .replace(/(['"])(\.\.?\/[^'"]+)\1/g, (_, quote, path) => {
        // Keep JSON import attributes and resolve data relative to the
        // original source even when compiled modules run in a temp tree.
        if (path.endsWith('.json')) return quote + pathToFileURL(resolve(dirname(sourcePath), path)).href + quote
        const match = path.match(/^(.*?)(\?[^?]*)?$/)
        const modulePath = match[1].replace(/\.tsx?$/, '')
        return `${quote}${modulePath}.mjs${match[2] ?? ''}${quote}`
      })
    mkdirSync(dirname(outputPath), { recursive: true })
    writeFileSync(outputPath, compiled)
  }
}
