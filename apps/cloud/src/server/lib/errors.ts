/**
 * 服务端通用错误（lib 层）：被 http 层映射或跨域抛出的错误类落这里，
 * 领域专属错误留在各域——只有需要被「更低层」识别的错误才下沉。
 */

/**
 * COS 模式走预签名直传时误入服务端字节接收路径抛出的错误：
 * errorResponse 映射 503（arch/05 §3.8）。抛出方在 pipeline/store/cos.ts。
 */
export class CosNotReadyError extends Error {
  constructor() {
    super('COS 直传尚未接入')
    this.name = 'CosNotReadyError'
  }
}
