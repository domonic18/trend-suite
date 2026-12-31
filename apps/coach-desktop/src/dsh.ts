import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const TOKEN_URL = /http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+(?![A-Za-z0-9_.-])/
const SECRET_QUERY = /([?&](?:token|accessToken|refreshToken)=)[^&\s]+/gi

export function dshArguments(profile: string, patchFile: string): string[] {
  return [
    '--profile',
    profile,
    '--patch',
    patchFile,
    '--no-open',
    '--host',
    '127.0.0.1',
    '--port',
    '0',
  ]
}

/** 只接受 DSH 的回环 token URL，避免把其他输出误当成可加载页面。 */
export function tokenUrlFromOutput(text: string): string | null {
  return TOKEN_URL.exec(text)?.[0] ?? null
}

export function redactDshOutput(text: string): string {
  return text.replace(SECRET_QUERY, '$1<redacted>')
}

export interface DshProcessOptions {
  command: string
  commandArgs?: string[]
  profile: string
  home: string
  patchFile: string
  pidFile: string
  cloudBaseUrl?: string
  startupTimeoutMs?: number
  stopTimeoutMs?: number
  env?: NodeJS.ProcessEnv
}

/** DSH 作为隔离子进程运行；URL 只返回给主进程，日志与持久化文件均不记录 token。 */
export class DshProcess {
  private child: ChildProcess | undefined
  private exiting: Promise<void> | undefined

  constructor(private readonly options: DshProcessOptions) {}

  async start(): Promise<string> {
    if (this.child !== undefined) throw new Error('DSH 已经启动')
    await mkdir(this.options.home, { recursive: true })
    const env = {
      ...this.options.env,
      ...process.env,
      DSH_HOME: this.options.home,
      ...(this.options.cloudBaseUrl === undefined
        ? {}
        : { TREND_COACH_CLOUD_URL: this.options.cloudBaseUrl }),
    }
    const args = [...(this.options.commandArgs ?? []), ...dshArguments(this.options.profile, this.options.patchFile)]
    const child = spawn(this.options.command, args, {
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.child = child
    this.exiting = new Promise((resolve) => child.once('exit', resolve))
    void this.exiting.finally(() => {
      void rm(this.options.pidFile, { force: true }).catch(() => undefined)
    })
    if (child.pid !== undefined) {
      await mkdir(dirname(this.options.pidFile), { recursive: true })
      await writeFile(this.options.pidFile, String(child.pid), { mode: 0o600 })
    }

    return new Promise<string>((resolve, reject) => {
      let output = ''
      let settled = false
      const finish = (callback: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        callback()
      }
      const timer = setTimeout(() => {
        finish(() => {
          void this.stop()
          reject(
            new Error(
              `学员端运行环境启动超时：${redactDshOutput(output).split('\n').slice(-5).join(' ')}`,
            ),
          )
        })
      }, this.options.startupTimeoutMs ?? 60_000)
      const onData = (chunk: Buffer | string): void => {
        output = `${output}${chunk}`.slice(-65_536)
        const url = tokenUrlFromOutput(output)
        if (url !== null) finish(() => resolve(url))
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.once('error', () => {
        finish(() => reject(new Error('找不到或无法启动 DSH，请检查学员端运行环境')))
      })
      child.once('exit', (code) => {
        finish(() =>
          reject(
            new Error(
              code === 0
                ? '学员端运行环境提前退出'
                : `学员端运行环境启动失败：${redactDshOutput(output).split('\n').slice(-3).join(' ')}`,
            ),
          ),
        )
      })
    })
  }

  async stop(): Promise<void> {
    const child = this.child
    if (child === undefined) return
    this.child = undefined
    if (child.exitCode !== null || child.signalCode !== null) {
      await rm(this.options.pidFile, { force: true }).catch(() => undefined)
      return
    }
    const exited = this.exiting ?? new Promise<void>((resolve) => child.once('exit', resolve))
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), this.options.stopTimeoutMs ?? 5_000)
    try {
      await exited
    } finally {
      clearTimeout(timer)
      await rm(this.options.pidFile, { force: true }).catch(() => undefined)
    }
  }

  pidFileExists(): boolean {
    return existsSync(this.options.pidFile)
  }
}
