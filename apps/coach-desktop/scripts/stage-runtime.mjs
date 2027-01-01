import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const runtimeVersions = JSON.parse(readFileSync(resolve(appRoot, 'runtime.json'), 'utf8'))
const runtimeDir = resolve(appRoot, 'workspace/runtime')
mkdirSync(runtimeDir, { recursive: true })
writeFileSync(
  resolve(runtimeDir, 'package.json'),
  `${JSON.stringify(
    {
      name: '@trend-suite/coach-desktop-runtime',
      private: true,
      dependencies: {
        '@deepseek-ai/dsh': runtimeVersions.dsh,
        node: runtimeVersions.node,
      },
    },
    null,
    2,
  )}\n`,
)
execFileSync('pnpm', ['install', '--prod', '--ignore-workspace', '--no-frozen-lockfile'], {
  cwd: runtimeDir,
  stdio: 'inherit',
})
console.log('桌面生产运行时已生成（独立 lockfile，不参与 Electron 主应用依赖收集）')
