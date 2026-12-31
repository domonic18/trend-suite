import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkillRegistry } from '@/server/skills/registry'
import { evidenceTools } from './evidence'
import { SectionRunContext } from './tools'

/**
 * read_skill 证据工具（arch/05 §6）：按 id 读工艺技能正文——回执不含 frontmatter、
 * 未知 id 给明确错误并列出可用技能；查证类失败不是 REJECTED，不计熔断。
 * 本文件不连库：取消检查直接判「未取消」。
 */

function dbFreeContext(): SectionRunContext {
  const ctx = new SectionRunContext({
    section: { course_id: 'c1', section_id: 'n1' } as never,
    jobId: 'j1',
  })
  ctx.cancelled = async () => false
  return ctx
}

function readSkillTool(ctx: SectionRunContext) {
  const tool = evidenceTools('c1', 'n1', ctx).find((item) => item.name === 'read_skill')
  assert.ok(tool, '缺 read_skill 工具')
  return tool
}

test('read_skill：回执以技能 id 开头、正文完整且不含 frontmatter', async () => {
  const tool = readSkillTool(dbFreeContext())
  const doc = getSkillRegistry().read('section-interactives')
  const result = String(await tool.invoke({ id: 'section-interactives' }))
  assert.ok(result.startsWith('〔技能 section-interactives〕\n'), '回执带技能 id 头')
  assert.ok(result.includes(doc.body), '技能正文完整')
  assert.ok(!result.includes('name: section-interactives'), '不含 frontmatter')
  assert.ok(!result.includes('〔引用文件'), '包没有引用文件就不列')
})

test('read_skill：未知 id 返回明确错误并列出可用技能——不计熔断', async () => {
  const ctx = dbFreeContext()
  const tool = readSkillTool(ctx)
  const result = String(await tool.invoke({ id: 'no-such-skill' }))
  // 可用清单随技能包扩张（页版车道的作者技能也在其中）——按注册表实际内容断言，不写死清单。
  const expected = getSkillRegistry()
    .list()
    .map((skill) => skill.id)
    .join('、')
  assert.ok(result.includes(`未知技能「no-such-skill」——可用技能：${expected}`), result)
  assert.ok(!result.startsWith('REJECTED'), '查证失败不是 REJECTED')
  assert.equal(ctx.fatalReason, null)
})

test('read_skill：reference 只读包内已声明的引用文件，越界与未声明都给明确错误', async () => {
  const tool = readSkillTool(dbFreeContext())
  const undeclared = String(await tool.invoke({ id: 'section-style', reference: 'quiz.md' }))
  assert.match(undeclared, /技能包 section-style：未声明的引用文件「quiz\.md」/)
  const traversal = String(await tool.invoke({ id: 'section-style', reference: '../SKILL.md' }))
  assert.match(traversal, /技能包 section-style：引用路径不合法/)
})

test('read_skill：参数不过 schema 走统一拒绝诊断', async () => {
  const tool = readSkillTool(dbFreeContext())
  const result = String(await tool.invoke({ id: '' }))
  assert.match(result, /^REJECTED: /)
})
