import { resolve } from 'node:path'

export const DEFAULT_PROFILE = 'coach-desktop'

export interface PackagedRuntimePaths {
  resourcesPath: string
  userData: string
}

export interface DesktopRuntimeOptions {
  appRoot: string
  env?: NodeJS.ProcessEnv
  packaged?: PackagedRuntimePaths
}

export interface DesktopRuntime {
  command: string
  commandArgs: string[]
  profile: string
  home: string
  patchFile: string
  pidFile: string
  profileTemplate?: string
  cloudBaseUrl?: string
}

/**
 * 开发态使用隔离的 workspace；正式发行时使用 resources/runtime 中的 Node / DSH，
 * profile 代码从只读资源同步到应用数据目录，运行时不依赖全局 Node、pnpm 或 dsh。
 */
export function desktopRuntime({ appRoot, env = {}, packaged }: DesktopRuntimeOptions): DesktopRuntime {
  const cloudBaseUrl = env.COACH_DESKTOP_CLOUD_URL ?? env.TREND_COACH_CLOUD_URL
  const profile = env.COACH_DESKTOP_PROFILE ?? DEFAULT_PROFILE
  const home =
    env.COACH_DESKTOP_DSH_HOME ??
    (packaged === undefined
      ? resolve(appRoot, 'workspace/dsh-home')
      : resolve(packaged.userData, 'dsh-home'))
  const command = env.COACH_DESKTOP_DSH_COMMAND ?? (packaged === undefined ? resolve(appRoot, 'workspace/runtime/node_modules/node/bin/node') : resolve(
    packaged.resourcesPath,
    'runtime/node_modules/node/bin/node',
  ))
  const commandArgs =
    env.COACH_DESKTOP_DSH_COMMAND !== undefined
      ? []
      : [
          packaged === undefined
            ? resolve(appRoot, 'workspace/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js')
            : resolve(
                packaged.resourcesPath,
                'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js',
              ),
        ]
  return {
    command,
    commandArgs,
    profile,
    home,
    patchFile:
      env.COACH_DESKTOP_SHELL_PATCH ??
      (packaged === undefined
        ? resolve(appRoot, '../coach/profile/student-shell.patch.yml')
        : resolve(packaged.resourcesPath, 'coach-profile/student-shell.patch.yml')),
    pidFile: env.COACH_DESKTOP_PID_FILE ?? resolve(home, 'desktop-child.pid'),
    ...(packaged === undefined
      ? {}
      : { profileTemplate: resolve(packaged.resourcesPath, 'coach-profile') }),
    ...(cloudBaseUrl === undefined || cloudBaseUrl === '' ? {} : { cloudBaseUrl }),
  }
}
