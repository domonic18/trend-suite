/**
 * 定义已下沉 lib/errors（http 层映射 503 时要识别它，lib 不能反向依赖 pipeline）。
 * 此处 re-export 保既有导入（store/cos.ts、local.test.ts）不变。
 */
export { CosNotReadyError } from '@/server/lib/errors'
