import type { IncomingMessage, ServerResponse } from 'node:http'
import { CoachError } from './errors.js'
import type { CoachErrorBody } from '../shared/model.js'

export function requireValid(valid: boolean): asserts valid {
  if (!valid) throw new CoachError('invalid_request', 400, '请求参数不合法')
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new CoachError('invalid_request', 400, '无效的标识')
  }
}

export function errorBody(code: string, message: string): CoachErrorBody {
  return { error: { code, message } }
}

export async function readJsonBody(req: IncomingMessage, maxBodyBytes: number): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.byteLength
    if (size > maxBodyBytes) {
      throw new CoachError('payload_too_large', 413, '请求体过大')
    }
    chunks.push(buffer)
  }
  if (size === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new CoachError('invalid_request', 400, '请求体不是有效的 JSON')
  }
}

export function writeJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}
