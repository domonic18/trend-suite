import { redactDshOutput } from './dsh.js'

export interface StartupErrorView {
  diagnostic: string
}

/** 给支持人员的诊断保留错误类型与尾部输出，但不暴露授权令牌或用户目录。 */
export function startupErrorView(error: unknown, homeDirectory?: string): StartupErrorView {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  const redacted = redactDshOutput(raw)
  return {
    diagnostic:
      homeDirectory === undefined || homeDirectory === ''
        ? redacted
        : redacted.split(homeDirectory).join('~'),
  }
}
