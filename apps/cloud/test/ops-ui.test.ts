import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { join } from 'node:path'

/**
 * 运营后台界面纪律守卫（docs/standard/02运营后台界面规范.md）：
 * 已迁移到复合件层的页面与复合件自身——
 *  1. 不写死 hex 色的 utility（暗色主题下必错色）；
 *  2. 不再使用历史页面级全局 CSS 类（settings-* / acc-* / mcp-* / tag / mfoot）；
 *  3. 不直接使用弹窗原语（必须走 FormDialog / ConfirmDialog）。
 * 新增运营后台页面时把文件加进 MIGRATED。
 */

const root = process.cwd() // node --test 从 apps/cloud 起

const OPS_KIT = readdirSync(join(root, 'src/components/ops'))
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => `src/components/ops/${name}`)

const MIGRATED = [
  'src/app/(console)/ops/page.tsx',
  'src/app/(console)/ops/mcp/page.tsx',
  'src/app/(console)/ops/accounts/page.tsx',
  'src/features/models/ui/OpsModelsPanel.tsx',
  'src/features/models/ui/ModelEntryForm.tsx',
  'src/features/market/ui/MarketSourcesPanel.tsx',
  'src/features/mcp/ui/McpServersPanel.tsx',
  'src/features/mcp/ui/OutboundMcpPanel.tsx',
  'src/features/accounts/ui/OpsAccountsPanel.tsx',
  'src/features/accounts/ui/AccountCreateDialog.tsx',
  'src/features/accounts/ui/AccountEditDialog.tsx',
  'src/features/accounts/ui/AccountPasswordDialog.tsx',
  'src/features/accounts/ui/AccountQuotaDialog.tsx',
  'src/features/accounts/ui/AccountConfirmDialog.tsx',
]

const HEX_COLOR = /#[0-9a-fA-F]{3,8}\b/
const LEGACY_CLASS = /className=[^\n]*\b(settings-(row|empty|heading|note|section|head)|acc-[a-z-]+|mcp-[a-z-]+|mfoot)\b/
const RAW_DIALOG = /from '@\/components\/ui\/(dialog|alert-dialog)'/

test('复合件层与已迁移页面：没有写死的 hex 色', () => {
  const offenders: string[] = []
  for (const file of [...OPS_KIT, ...MIGRATED]) {
    const source = readFileSync(join(root, file), 'utf8')
    if (HEX_COLOR.test(source)) offenders.push(file)
  }
  assert.deepEqual(offenders, [], `以下文件写死了 hex 色（改用语义 token）：${offenders.join(', ')}`)
})

test('已迁移页面：不再使用历史页面级全局 CSS 类', () => {
  const offenders: string[] = []
  for (const file of MIGRATED) {
    const source = readFileSync(join(root, file), 'utf8')
    if (LEGACY_CLASS.test(source)) offenders.push(file)
  }
  assert.deepEqual(offenders, [], `以下页面仍在用历史全局类（改用 components/ops 复合件）：${offenders.join(', ')}`)
})

test('已迁移页面：弹窗一律走 FormDialog / ConfirmDialog', () => {
  const offenders: string[] = []
  for (const file of MIGRATED) {
    const source = readFileSync(join(root, file), 'utf8')
    if (RAW_DIALOG.test(source)) offenders.push(file)
  }
  assert.deepEqual(offenders, [], `以下页面直接引用了弹窗原语：${offenders.join(', ')}`)
})

test('模型配置不再有独立的 ASR 页签（语音转写 = 用途为语音转写的条目）', () => {
  const source = readFileSync(join(root, 'src/features/models/ui/OpsModelsPanel.tsx'), 'utf8')
  assert.equal(/TabsTrigger value="asr"/.test(source), false)
  assert.equal(/getAsrChannel/.test(source), false)
})
