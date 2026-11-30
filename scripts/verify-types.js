import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const rootDir = path.resolve(import.meta.dirname, '..')
const expectedDir = path.join(rootDir, 'types')
await using temp = await fs.mkdtempDisposable(path.join(os.tmpdir(), 'express-hbs-types-'))
const generatedDir = temp.path

async function listFiles(root) {
  const entries = await fs.readdir(root, { withFileTypes: true, recursive: true })
  return new Set(entries.filter(entry => entry.isFile()).map(entry =>
    path.relative(root, path.join(entry.parentPath, entry.name))
  ))
}

const tscPath = path.join(rootDir, 'node_modules/typescript/bin/tsc')
await execFileAsync(process.execPath, [
  tscPath,
  '-p',
  path.join(rootDir, 'tsconfig.types.json'),
  '--outDir',
  generatedDir
])

await fs.mkdir(path.join(generatedDir, 'lib'), { recursive: true })
await fs.copyFile(
  path.join(rootDir, 'lib/handlebars.d.ts'),
  path.join(generatedDir, 'lib/handlebars.d.ts')
)

const [expectedFiles, generatedFiles] = await Promise.all([listFiles(expectedDir), listFiles(generatedDir)])
const changedFiles = expectedFiles.symmetricDifference(generatedFiles)
for (const filename of expectedFiles.intersection(generatedFiles)) {
  const [expected, generated] = await Promise.all([
    fs.readFile(path.join(expectedDir, filename)),
    fs.readFile(path.join(generatedDir, filename))
  ])
  if (!expected.equals(generated)) {
    changedFiles.add(filename)
  }
}

if (changedFiles.size > 0) {
  throw new Error(`Generated declarations are stale:\n${[...changedFiles].sort().join('\n')}`)
}
