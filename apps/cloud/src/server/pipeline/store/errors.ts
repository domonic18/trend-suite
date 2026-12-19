import 'server-only'

/** COS 模式走预签名直传时误入服务端字节接收路径抛出的错误：errorResponse 映射 503（arch/05 §3.8）。 */
export class CosNotReadyError extends Error {
  constructor() {
    super('COS 直传尚未接入')
    this.name = 'CosNotReadyError'
  }
}
