import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const clientId = '@trend-suite/coach'

await rm(dist, { recursive: true, force: true })
await mkdir(dist, { recursive: true })

await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile: resolve(dist, 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  legalComments: 'none',
  logLevel: 'info',
})

const client = await build({
  entryPoints: [resolve(root, 'src/client/index.tsx')],
  outdir: resolve(dist, 'client-build'),
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2022',
  write: false,
  external: ['react'],
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
  logLevel: 'info',
})

const code = client.outputFiles.find((file) => file.path.endsWith('.js'))?.text
if (code === undefined) throw new Error('client bundle missing')

const wrapped = [
  'window.__ModuleLoader__.load({',
  `  id: \`${clientId}\`,`,
  '  factory(require) {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  code,
  '    return module.exports;',
  '  },',
  '});',
  '',
].join('\n')

await writeFile(resolve(dist, 'client.js'), wrapped, 'utf8')
await rm(resolve(dist, 'client-build'), { recursive: true, force: true })

const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
for (const required of ['index.js', 'client.js']) {
  await readFile(resolve(dist, required))
}
console.log(`Built ${manifest.name}: host + client`)
