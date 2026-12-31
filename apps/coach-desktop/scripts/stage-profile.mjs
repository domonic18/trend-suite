import { copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROFILE_CODE_ENTRIES } from '../dist/profile.js'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = process.env.COACH_DESKTOP_DSH_HOME ?? resolve(appRoot, 'workspace/dsh-home')
const profile = process.env.COACH_DESKTOP_PROFILE ?? 'coach-desktop'
const source = resolve(home, 'profiles', profile)
const destination = resolve(appRoot, 'workspace/package-profile')

/** pnpm 的链接在打包时必须变成真实文件，不能把开发机路径带进安装包。 */
function copyDereferenced(from, to) {
  const stat = lstatSync(from)
  if (stat.isSymbolicLink()) {
    copyDereferenced(realpathSync(from), to)
    return
  }
  if (stat.isDirectory()) {
    mkdirSync(to, { recursive: true })
    for (const entry of readdirSync(from)) copyDereferenced(resolve(from, entry), resolve(to, entry))
    return
  }
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
}

rmSync(destination, { recursive: true, force: true })
mkdirSync(destination, { recursive: true })
for (const entry of PROFILE_CODE_ENTRIES) {
  copyDereferenced(resolve(source, entry), resolve(destination, entry))
}
rmSync(resolve(destination, 'node_modules/.modules.yaml'), { force: true })
rmSync(resolve(destination, 'node_modules/.pnpm/lock.yaml'), { force: true })
console.log('已生成不含本机日志与学员偏好的可搬移 profile')
