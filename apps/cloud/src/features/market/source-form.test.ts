import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EMPTY_SOURCE_FORM, validateSourceForm, type SourceForm } from './source-form'

function form(overrides: Partial<SourceForm> = {}): SourceForm {
  return { ...EMPTY_SOURCE_FORM, name: '腾讯 fqkline', baseUrl: 'https://web.ifzq.gtimg.cn', ...overrides }
}

test('合法表单通过校验', () => {
  assert.equal(validateSourceForm(form()), null)
  assert.equal(validateSourceForm(form({ baseUrl: 'http://127.0.0.1:8080' })), null)
})

test('必填项与地址格式给出人话提示', () => {
  assert.equal(validateSourceForm(form({ name: ' ' })), '请填写名称')
  assert.equal(validateSourceForm(form({ name: 'x'.repeat(65) })), '名称最长 64 个字符')
  assert.equal(validateSourceForm(form({ baseUrl: '' })), '请填写 Base URL')
  assert.equal(
    validateSourceForm(form({ baseUrl: 'web.ifzq.gtimg.cn' })),
    'Base URL 不合法（示例：https://web.ifzq.gtimg.cn）',
  )
  assert.equal(validateSourceForm(form({ baseUrl: 'ftp://example.com' })), 'Base URL 须以 http:// 或 https:// 开头')
})
