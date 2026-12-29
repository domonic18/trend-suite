import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const patchText = readFileSync(new URL('../profile/student-shell.patch.yml', import.meta.url), 'utf8')

interface PatchRow {
  id: string
  fields: Array<[string, string]>
}

function parsePatch(text: string): PatchRow[] {
  const rows: PatchRow[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (line.trim() === '' || line.startsWith('#')) continue
    const start = /^- ([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line)
    if (start !== null) {
      assert.equal(start[1], 'id', `每条只能以 - id: 开头：${line}`)
      rows.push({ id: start[2]!, fields: [] })
      continue
    }
    const field = /^ {2}([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line)
    assert.ok(field !== null, `patch 行不可解析：${line}`)
    const row = rows.at(-1)
    assert.ok(row !== undefined, `字段不属于任何条目：${line}`)
    row.fields.push([field[1]!, field[2]!])
  }
  return rows
}

/** 与 DSH 0.3.0-rc.4 下实测定稿的摘壳清单一致；升 dsh 改清单时同步改这里。 */
const EXPECTED_IDS = [
  'ui-sidebar',
  'ui-sidebar-documentpreview',
  'ui-sidebar-browser',
  'ui-sidebar-terminal',
  'ui-sidebar-files',
  'ui-settings-general',
  'ui-device-info',
  'ui-settings-models',
  'ui-plugin-manager',
  'ui-connector-account',
  'ui-brand-official',
  'ui-deliverables',
  'workspace-changes',
  'action-cards',
  'client-ui-action-cards',
  'creation-recommendations',
  'client-ui-creation-recommendations',
  'plugin-recommendations',
  'client-ui-plugin-recommendations',
  'entry-customization',
  'ui-workflow-run',
  'ui-skill',
  'ui-agent-team',
  'ui-subagent',
  'ui-reference',
  'ui-jobs',
  'ui-schedule',
  'ui-session-panel',
  'ui-message-feedback',
  'ui-agent-preset',
  'ui-settings-session-log',
  'deepseek-chat-import',
  'ui-settings-shell',
  'ui-settings-agent-loop',
  'ui-settings-subagent',
  'ui-settings-web-search',
  'ui-plan',
  'ui-goal',
  'ui-trajectory',
  'ui-commands',
  'ui-permission',
  'ui-model-selection',
  'ui-input-trigger',
  'mcp-account',
  'mcp-manager',
  'schedule',
  'session-stats',
  'session-turn-outline',
  'session-reference',
  'file-reference-local',
  'ui-cordis',
  'ui-file-actions',
  'ui-open-in-app',
  'open-in-app',
  'session-log-download',
  'device-hub',
  'remote-connection',
  'terminal-controller',
  'workspace-files',
  'job-controller',
  'office-kit',
  'skill-office',
  'subagent-model-selection-settings',
  'ui-account-notifications',
  'ui-settings-account',
]

test('学员壳 patch：每条只有 id + disabled: true，id 唯一且与定稿清单一致', () => {
  const rows = parsePatch(patchText)
  assert.deepEqual(rows.map((row) => row.id), EXPECTED_IDS)
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, 'id 不得重复')
  for (const row of rows) {
    assert.deepEqual(row.fields, [['disabled', 'true']], `${row.id} 只能写 disabled: true（禁 config、禁 name）`)
  }
  assert.ok(!/^ {2}(config|name):/m.test(patchText), 'patch 不写 config / name')
})

test('学员壳 patch：不包含硬 inject 闭包里不能关的宿主行（P14）', () => {
  const ids = new Set(parsePatch(patchText).map((row) => row.id))
  for (const protectedId of [
    'ui-settings',
    'ui-context-menu',
    'ui-file-drag',
    'ui-sidebar-right',
    'workspace',
    'workspace-controller',
    'directory-picker',
    'settings-controller',
    'ui-approval',
    'ui-user-questions',
    'ui-workspace',
    'ui-layout',
    'ui-conversation',
    'ui-chat',
    'ui-theme',
  ]) {
    assert.ok(!ids.has(protectedId), `不能关闭硬 inject 依赖行：${protectedId}`)
  }
})

test('测试环境部署脚本：启动带 --patch、部署前跑摘壳校验、旧 plist 缺 --patch 会重建并重装 launchd 作业', () => {
  const deploy = readFileSync(new URL('../scripts/deploy-staging.sh', import.meta.url), 'utf8')
  assert.match(deploy, /student-shell\.patch\.yml/)
  assert.match(deploy, /check-shell-patch\.sh/)
  assert.match(deploy, /<string>--patch<\/string>/)
  assert.match(deploy, /grep -q -- '--patch' "\$PLIST"/)
  assert.match(deploy, /launchctl bootout/)
  assert.match(deploy, /launchctl bootstrap "gui\/\$UID_" "\$2"/)
})
