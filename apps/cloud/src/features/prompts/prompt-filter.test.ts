import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PromptCatalogResponse } from '@trend-suite/contracts'
import { filterPromptGroups, firstPreviewLine, promptLayers } from './prompt-filter'

const tpl = (id: string, body: string, params: string[] = []) => ({
  id,
  key: id,
  body,
  params,
  chars: body.length,
  lineStart: 1,
  lineEnd: 2,
  callers: [{ file: 'src/server/x.ts', line: 10 }],
})

const catalog: PromptCatalogResponse = {
  groups: [
    {
      group: 'section',
      title: '节生产',
      layer: 'production',
      file: 'prompts/section.yaml',
      source: 'section:\n  draft: |\n    正文',
      templates: [tpl('draft', '# 标题\n\n  第一行正文  \n第二行', ['course']), tpl('review', '评审正文')],
    },
    {
      group: 'chat',
      title: '对话',
      layer: 'chat',
      file: 'prompts/chat.yaml',
      source: 'chat: {}',
      templates: [tpl('reply', '回复正文')],
    },
  ],
  totalTemplates: 3,
}

test('预览行：跳过空行与标题行，截断到 96 字', () => {
  assert.equal(firstPreviewLine('# 标题\n\n  第一行正文  \n第二行'), '第一行正文')
  assert.equal(firstPreviewLine('   '), '')
  assert.equal(firstPreviewLine('x'.repeat(200)).length, 96)
})

test('无目录 / 全量：返回全部组', () => {
  assert.deepEqual(filterPromptGroups(null, { layer: 'all', query: '' }), [])
  assert.equal(filterPromptGroups(catalog, { layer: 'all', query: '' }).length, 2)
})

test('按层级筛选', () => {
  const result = filterPromptGroups(catalog, { layer: 'chat', query: '' })
  assert.deepEqual(
    result.map((item) => item.group.group),
    ['chat'],
  )
})

test('关键词命中文件：整组保留；只命中模板：只留该模板', () => {
  const byFile = filterPromptGroups(catalog, { layer: 'all', query: 'SECTION.YAML' })
  assert.equal(byFile.length, 1)
  assert.equal(byFile[0]?.templates.length, 2)

  const byTemplate = filterPromptGroups(catalog, { layer: 'all', query: '评审' })
  assert.equal(byTemplate.length, 1)
  assert.deepEqual(
    byTemplate[0]?.templates.map((item) => item.id),
    ['review'],
  )
})

test('关键词命中占位符或调用方', () => {
  assert.equal(filterPromptGroups(catalog, { layer: 'all', query: '{{course}}' }).length, 0)
  assert.equal(filterPromptGroups(catalog, { layer: 'all', query: 'course' }).length, 1)
  assert.equal(filterPromptGroups(catalog, { layer: 'all', query: 'src/server/x.ts:10' }).length, 2)
})

test('没有命中：空结果', () => {
  assert.deepEqual(filterPromptGroups(catalog, { layer: 'all', query: '不存在的词' }), [])
})

test('层级列表：去重且保序', () => {
  assert.deepEqual(promptLayers(catalog), ['production', 'chat'])
  assert.deepEqual(promptLayers(null), [])
})
