import { test } from 'node:test'
import assert from 'node:assert/strict'
import { amzDateOf, presignUrl, signedHeaders, UNSIGNED_PAYLOAD } from './sigv4'

/**
 * SigV4 签名（arch/05 §3.2）：审批向量对官方示例（预签名 GET Object）钉死，
 * 服务端请求头结构与签仅 host 的预签名形态各一条。
 */

test('presignUrl：匹配 AWS S3 SigV4 官方示例（GET Object 预签名）', () => {
  const url = presignUrl({
    method: 'GET',
    baseUrl: 'https://examplebucket.s3.amazonaws.com',
    host: 'examplebucket.s3.amazonaws.com',
    path: '/test.txt',
    expiresSeconds: 86400,
    credentials: {
      secretId: 'AKIAIOSFODNN7EXAMPLE',
      secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
    },
    now: new Date('2013-05-24T00:00:00Z'),
  })
  assert.equal(
    url,
    'https://examplebucket.s3.amazonaws.com/test.txt' +
      '?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
      '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
      '&X-Amz-Date=20130524T000000Z' +
      '&X-Amz-Expires=86400' +
      '&X-Amz-SignedHeaders=host' +
      '&X-Amz-Signature=3ed0be64024db54d5574a27da223529635c383f911f80e636f0ccc13890053d2',
  )
})

test('presignUrl：对象路径、有效期与签名确定性；payload 未签（UNSIGNED-PAYLOAD）', () => {
  const input = {
    method: 'PUT',
    baseUrl: 'https://bucket-1250000000.cos.ap-guangzhou.myqcloud.com',
    host: 'bucket-1250000000.cos.ap-guangzhou.myqcloud.com',
    path: '/sources/ast_1/frames/1500.jpg',
    expiresSeconds: 900,
    credentials: { secretId: 'AKIDTEST', secretKey: 'secret-test', region: 'ap-guangzhou' },
    now: new Date('2026-12-19T00:00:00Z'),
  }
  const url = presignUrl(input)
  const parsed = new URL(url)
  assert.equal(parsed.pathname, '/sources/ast_1/frames/1500.jpg')
  assert.equal(parsed.searchParams.get('X-Amz-Expires'), '900')
  assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'host')
  assert.equal(
    parsed.searchParams.get('X-Amz-Credential'),
    'AKIDTEST/20261219/ap-guangzhou/s3/aws4_request',
  )
  assert.match(parsed.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/)
  assert.equal(presignUrl(input), url, '同一输入签名确定')
  assert.equal(UNSIGNED_PAYLOAD, 'UNSIGNED-PAYLOAD')
})

test('amzDateOf：ISO 时间 → 基本格式', () => {
  assert.equal(amzDateOf(new Date('2026-12-19T08:09:10.999Z')), '20261219T080910Z')
})

test('signedHeaders：Authorization 形制与内容摘要头回声', () => {
  const payloadHash =
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  const headers = signedHeaders({
    method: 'GET',
    host: 'bucket.cos-internal.example.com',
    path: '/sources/ast_1/source',
    payloadHash,
    credentials: { secretId: 'AKIDTEST', secretKey: 'secret-test', region: 'ap-guangzhou' },
    now: new Date('2026-01-02T03:04:05.678Z'),
  })
  const {
    authorization = '',
    'x-amz-date': amzDate = '',
    'x-amz-content-sha256': echoed = '',
  } = headers
  assert.equal(amzDate, '20260102T030405Z')
  assert.equal(echoed, payloadHash)
  assert.match(
    authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/20260102\/ap-guangzhou\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
  )
})
