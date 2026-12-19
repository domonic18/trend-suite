import { createHash, createHmac } from 'node:crypto'

/**
 * S3 兼容 SigV4 签名（COS 对象存储）：纯函数、无网络、无依赖。
 * 服务端请求签 Authorization 头；直传与读地址签预签名查询串。
 * 签名算法与 AWS S3 V4 一致（COS 兼容），service 固定 `s3`。
 */

export type SigV4Credentials = {
  secretId: string
  secretKey: string
  region: string
}

type RequestShape = {
  method: string
  host: string
  /** 未编码的对象路径（以 / 开头，如 /sources/ast_1/source）。 */
  path: string
  query?: Record<string, string> | undefined
  credentials: SigV4Credentials
  now?: Date | undefined
}

export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD'

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest()
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

function canonicalUri(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
    .join('/')
}

function canonicalQuery(query: Record<string, string>): string {
  return Object.keys(query)
    .sort()
    .map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name] ?? '')}`)
    .join('&')
}

export function amzDateOf(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function credentialScope(dateStamp: string, region: string): string {
  return `${dateStamp}/${region}/s3/aws4_request`
}

function signingKey(credentials: SigV4Credentials, dateStamp: string): Buffer {
  const kDate = hmac(`AWS4${credentials.secretKey}`, dateStamp)
  const kRegion = hmac(kDate, credentials.region)
  const kService = hmac(kRegion, 's3')
  return hmac(kService, 'aws4_request')
}

function signatureOf(input: {
  canonicalRequest: string
  amzDate: string
  dateStamp: string
  credentials: SigV4Credentials
}): string {
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    input.amzDate,
    credentialScope(input.dateStamp, input.credentials.region),
    sha256Hex(input.canonicalRequest),
  ].join('\n')
  return hmac(signingKey(input.credentials, input.dateStamp), stringToSign).toString('hex')
}

/**
 * 服务端请求的签名头（不含 host：fetch 禁止/忽略手工 Host 头，按 URL 自动带）。
 * 返回 Authorization + x-amz-date + x-amz-content-sha256 三个头。
 */
export function signedHeaders(
  input: RequestShape & { payloadHash: string },
): Record<string, string> {
  const now = input.now ?? new Date()
  const amzDate = amzDateOf(now)
  const dateStamp = amzDate.slice(0, 8)
  const query = input.query ?? {}
  const signedHeaderNames = 'host;x-amz-content-sha256;x-amz-date'
  const canonicalHeaders = [
    `host:${input.host}`,
    `x-amz-content-sha256:${input.payloadHash}`,
    `x-amz-date:${amzDate}`,
    '',
  ].join('\n')
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri(input.path),
    canonicalQuery(query),
    canonicalHeaders,
    signedHeaderNames,
    input.payloadHash,
  ].join('\n')
  const signature = signatureOf({
    canonicalRequest,
    amzDate,
    dateStamp,
    credentials: input.credentials,
  })
  return {
    authorization: [
      `AWS4-HMAC-SHA256 Credential=${input.credentials.secretId}/${credentialScope(dateStamp, input.credentials.region)}`,
      `SignedHeaders=${signedHeaderNames}`,
      `Signature=${signature}`,
    ].join(', '),
    'x-amz-content-sha256': input.payloadHash,
    'x-amz-date': amzDate,
  }
}

/**
 * 预签名地址（GET/PUT）：签名查询串 + 浏览器直连。
 * `baseUrl` 是浏览器可达的对象端点（含协议、不含 bucket 前缀的已完成拼装由调用方给全）。
 */
export function presignUrl(
  input: RequestShape & {
    baseUrl: string
    expiresSeconds: number
  },
): string {
  const now = input.now ?? new Date()
  const amzDate = amzDateOf(now)
  const dateStamp = amzDate.slice(0, 8)
  const host = new URL(input.baseUrl).host
  const query: Record<string, string> = {
    ...(input.query ?? {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${input.credentials.secretId}/${credentialScope(dateStamp, input.credentials.region)}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.round(input.expiresSeconds)),
    'X-Amz-SignedHeaders': 'host',
  }
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri(input.path),
    canonicalQuery(query),
    `host:${host}\n`,
    'host',
    UNSIGNED_PAYLOAD,
  ].join('\n')
  const signature = signatureOf({
    canonicalRequest,
    amzDate,
    dateStamp,
    credentials: input.credentials,
  })
  const url = new URL(canonicalUri(input.path), input.baseUrl)
  url.search = `${canonicalQuery(query)}&X-Amz-Signature=${signature}`
  return url.toString()
}
