import assert from 'node:assert/strict'
import { test } from 'node:test'
import { promptCatalogResponse } from '@trend-suite/contracts'
import { listPromptCatalog } from './reader'

test('listPromptCatalog 完整读取全部 YAML 分组并标注合法行号与调用方', () => {
  const catalog = promptCatalogResponse.parse(listPromptCatalog())
  assert.deepEqual(
    catalog.groups.map((g) => g.group),
    ['agent-chat', 'content-plans', 'production', 'processing', 'student'],
  )
  assert.ok(catalog.totalTemplates >= 30, '应包含全部内置提示词模板')

  for (const group of catalog.groups) {
    const lines = group.source.split('\n')
    assert.ok(group.templates.length > 0, `${group.group} 不应为空`)
    for (const tpl of group.templates) {
      assert.ok(tpl.lineStart >= 1 && tpl.lineEnd >= tpl.lineStart, `${tpl.id} 行号非法`)
      assert.ok(tpl.lineEnd <= lines.length, `${tpl.id} 结束行号越界`)
      assert.ok(
        lines[tpl.lineStart - 1]!.includes(tpl.key),
        `${tpl.id} 起始行 ${tpl.lineStart} 应包含键名 ${tpl.key}`,
      )
      assert.ok(tpl.callers.length > 0, `${tpl.id} 应有静态调用方记录`)
    }
  }
})
