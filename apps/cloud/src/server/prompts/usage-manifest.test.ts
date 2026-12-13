import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { scanPromptUsage } from '../../../scripts/ops/prompt-usage-scan'

test('prompts/usage.json 与源码中的 promptText 调用方完全一致（无漂移）', () => {
  const cloudRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
  const manifestPath = join(cloudRoot, 'src', 'server', 'prompts', 'usage.json')
  const committed = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
  const scanned = scanPromptUsage(cloudRoot)
  assert.deepEqual(
    committed,
    scanned,
    'usage.json 与源码调用方不一致，请执行 pnpm --filter @trend-suite/cloud prompts:usage 更新',
  )
})
