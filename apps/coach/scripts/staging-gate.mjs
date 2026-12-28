#!/usr/bin/env node
// 伴学测试环境跳转门：固定入口 http://127.0.0.1:<GATE_PORT>/ → 302 到当前 DSH web 的 token URL。
// DSH 每次启动都轮换 token 且没有固定 token 的配置项，门按请求读启动日志取最新一条——
// 部署重启后书签不变。零依赖；由 deploy-staging.sh 装配成 launchd 常驻服务。
// 环境变量：GATE_PORT（默认 8890）、DSH_PORT（默认 8891）、TOKEN_LOG（DSH 标准输出日志，必填）。
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

const GATE_PORT = Number(process.env.GATE_PORT ?? 8890)
const DSH_PORT = Number(process.env.DSH_PORT ?? 8891)
const TOKEN_LOG = process.env.TOKEN_LOG
if (TOKEN_LOG === undefined || TOKEN_LOG === '') {
  console.error('staging-gate: 缺少环境变量 TOKEN_LOG')
  process.exit(1)
}

const TOKEN_URL = new RegExp(`http://127\\.0\\.0\\.1:${DSH_PORT}/\\?token=[A-Za-z0-9_-]+`, 'g')

function currentTokenUrl() {
  let text
  try {
    text = readFileSync(TOKEN_LOG, 'utf8')
  } catch {
    return null
  }
  const matches = text.match(TOKEN_URL)
  return matches === null ? null : matches[matches.length - 1]
}

createServer((req, res) => {
  const target = currentTokenUrl()
  if (target !== null) {
    res.writeHead(302, { location: target, 'cache-control': 'no-store' })
    res.end()
    return
  }
  res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  res.end('伴学测试环境尚未就绪（DSH 未启动或启动日志里没有 token 行）\n')
}).listen(GATE_PORT, '127.0.0.1', () => {
  console.log(`staging-gate: http://127.0.0.1:${GATE_PORT}/ → 127.0.0.1:${DSH_PORT}（token 按请求从日志取）`)
})
