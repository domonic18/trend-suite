import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(appRoot, '../..')
const coachRoot = resolve(repoRoot, 'apps/coach')
const workspace = resolve(appRoot, 'workspace')
const packDir = resolve(workspace, 'pack')
const home = process.env.COACH_DESKTOP_DSH_HOME ?? resolve(workspace, 'dsh-home')
const profile = process.env.COACH_DESKTOP_PROFILE ?? 'coach-desktop'
const runtimeVersions = JSON.parse(readFileSync(resolve(appRoot, 'runtime.json'), 'utf8'))
const expectedDshVersion = runtimeVersions.dsh
const env = { ...process.env, DSH_HOME: home }
const dshBin = resolve(appRoot, 'workspace/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js')
const embeddedNode = resolve(appRoot, 'workspace/runtime/node_modules/node/bin/node')
const command = process.env.COACH_DESKTOP_DSH_COMMAND ?? embeddedNode
const commandArgs = process.env.COACH_DESKTOP_DSH_COMMAND === undefined ? [dshBin] : []

function run(file, args, options = {}) {
  execFileSync(file, args, { stdio: 'inherit', ...options })
}
function runDsh(args, options = {}) {
  run(command, [...commandArgs, ...args], { env, ...options })
}

const actualVersion = execFileSync(command, [...commandArgs, '--version'], {
  env,
  encoding: 'utf8',
}).trim()
if (actualVersion !== expectedDshVersion) {
  throw new Error(`DSH 版本不兼容：需要 ${expectedDshVersion}，当前 ${actualVersion}`)
}

mkdirSync(workspace, { recursive: true })
rmSync(packDir, { recursive: true, force: true })
mkdirSync(packDir, { recursive: true })
run('pnpm', ['--filter', '@trend-suite/coach', 'build'], { cwd: repoRoot })
run('pnpm', ['pack', '--pack-destination', packDir], { cwd: coachRoot })
const version = JSON.parse(readFileSync(resolve(coachRoot, 'package.json'), 'utf8')).version
const tarball = resolve(packDir, `trend-suite-coach-${version}.tgz`)
if (!existsSync(tarball)) throw new Error('插件 tarball 未生成')

const profileDir = resolve(home, 'profiles', profile)
if (!existsSync(resolve(profileDir, 'cordis.yml'))) {
  runDsh(['--profile', profile, '--from-default-profile', 'web', '--dump-config'], {
    stdio: 'pipe',
  })
}
const vendorDir = resolve(profileDir, 'vendor')
mkdirSync(vendorDir, { recursive: true })
copyFileSync(tarball, resolve(vendorDir, 'coach.tgz'))
try {
  runDsh(['plugin', '--profile', profile, 'remove', '@trend-suite/coach'], {
    cwd: profileDir,
    stdio: 'pipe',
  })
} catch {
  // 首次安装时尚无旧插件。
}
runDsh(['plugin', '--profile', profile, 'add', '-w', 'file:vendor/coach.tgz'], { cwd: profileDir })
run('bash', [resolve(coachRoot, 'scripts/check-shell-patch.sh'), profile], { env })
console.log('学员桌面开发环境已就绪（插件、profile 与 shell patch 均隔离在 workspace）')
