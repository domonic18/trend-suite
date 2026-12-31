import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { McpServerView } from '@trend-suite/contracts'
import {
  connectionChanged,
  emptyServerForm,
  serverFormFrom,
  toggleLane,
  validateServerForm,
} from './server-form'

const server: McpServerView = {
  id: 'mcp_1',
  revision: 3,
  name: '研报检索',
  transport: 'streamable_http',
  url: 'https://mcp.example.com/mcp',
  authKind: 'bearer',
  hasSecret: true,
  authHint: 'sk-…9f',
  lanes: ['chat'],
  enabled: true,
  tools: [],
  toolsRefreshedAt: null,
  lastTest: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as McpServerView

test('新建表单：默认 Streamable HTTP、两条车道都挂、启用', () => {
  const form = emptyServerForm()
  assert.equal(form.id, null)
  assert.equal(form.transport, 'streamable_http')
  assert.deepEqual(form.lanes, ['chat', 'section'])
  assert.equal(form.enabled, true)
})

test('编辑回填：密钥不回显、记录原连接指纹', () => {
  const form = serverFormFrom(server)
  assert.equal(form.authSecret, '')
  assert.equal(form.hasSecret, true)
  assert.equal(form.revision, 3)
  assert.equal(form.originalConnectionKey, 'streamable_http|https://mcp.example.com/mcp|bearer')
})

test('校验：名称 / 地址 / 车道', () => {
  assert.equal(validateServerForm(emptyServerForm()), '请填写服务名称')
  assert.equal(validateServerForm({ ...emptyServerForm(), name: 'x' }), '请填写服务地址')
  assert.equal(
    validateServerForm({ ...emptyServerForm(), name: 'x', url: 'https://a', lanes: [] }),
    '请至少勾选一个挂载车道',
  )
  assert.equal(validateServerForm({ ...emptyServerForm(), name: 'x', url: 'https://a' }), null)
})

test('连接是否变更：新建恒变更；改地址 / 认证 / 令牌算变更；只改名称不算', () => {
  assert.equal(connectionChanged(emptyServerForm()), true)
  const base = serverFormFrom(server)
  assert.equal(connectionChanged(base), false)
  assert.equal(connectionChanged({ ...base, name: '新名字' }), false)
  assert.equal(connectionChanged({ ...base, url: ' https://mcp.example.com/mcp ' }), false)
  assert.equal(connectionChanged({ ...base, url: 'https://other.example.com/mcp' }), true)
  assert.equal(connectionChanged({ ...base, authKind: 'none' }), true)
  assert.equal(connectionChanged({ ...base, authSecret: '  ' }), false)
  assert.equal(connectionChanged({ ...base, authSecret: 'sk-new' }), true)
})

test('车道勾选：去重保序，取消不误伤其他车道', () => {
  assert.deepEqual(toggleLane(['chat'], 'section', true), ['chat', 'section'])
  assert.deepEqual(toggleLane(['chat', 'section'], 'chat', true), ['chat', 'section'])
  assert.deepEqual(toggleLane(['chat', 'section'], 'chat', false), ['section'])
})
