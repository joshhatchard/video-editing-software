// Electron 45 no longer downloads its app binary during `npm install`; it downloads on first use, and some
// launchers (or an offline first run) then fail with "Electron failed to install correctly". This runs after
// every install and fetches the binary up front, so `npm run dev` works straight after a fresh clone.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') process.exit(0)

const dir = join(import.meta.dirname, '..', 'node_modules', 'electron')
if (!existsSync(join(dir, 'install.js'))) process.exit(0) // production install without devDependencies

const pathFile = join(dir, 'path.txt')
const installed = existsSync(pathFile) && existsSync(join(dir, 'dist', readFileSync(pathFile, 'utf8').trim()))
if (installed) process.exit(0)

console.log('Downloading the Electron app binary (one time)...')
const result = spawnSync(process.execPath, [join(dir, 'install.js')], { stdio: 'inherit' })
if (result.status !== 0) {
  console.error(
    '\nCould not download Electron. Check your internet connection, then run: npm run setup:electron\n',
  )
  process.exit(result.status ?? 1)
}
