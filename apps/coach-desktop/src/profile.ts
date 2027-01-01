import { cp, mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

export const PROFILE_CODE_ENTRIES = ['package.json', 'pnpm-lock.yaml', 'cordis.yml', 'node_modules', 'vendor']

/** 同步应用携带的插件代码，但不覆盖 profile 中由 DSH 写入的学员偏好。 */
export async function syncProfileTemplate(template: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true })
  await rm(resolve(destination, 'node_modules'), { recursive: true, force: true })
  for (const entry of PROFILE_CODE_ENTRIES) {
    await cp(resolve(template, entry), resolve(destination, entry), {
      recursive: true,
      force: true,
      dereference: true,
      errorOnExist: false,
    })
  }
}
