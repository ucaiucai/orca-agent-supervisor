// Builds an installable copy of the plugin in dist/agent-supervisor: only what Orca loads
// (manifest, sources, vendored libraries, assets, license, readme), without tests, node_modules
// or other symlinks, which `orca plugin install <folder>` refuses. Orca runs the TypeScript
// sources directly, so there is no compile step: `npm run build` = typecheck + tests + this copy.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist', 'agent-supervisor')
const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))

const INCLUDE = ['orca-plugin.json', 'LICENSE', 'README.md', 'assets', 'vendor', 'src']
const skip = (path) => {
  const rel = relative(root, path)
  return rel.endsWith('.test.ts') || lstatSync(path).isSymbolicLink()
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
for (const entry of INCLUDE) {
  const from = join(root, entry)
  if (!existsSync(from)) continue
  cpSync(from, join(out, entry), { recursive: true, filter: (p) => !skip(p) })
}
console.log(`Packaged ${manifest.name} ${manifest.version} into ${relative(root, out)}`)
