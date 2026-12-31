import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSkillRegistry } from '@/server/skills/registry'
import { DECK_SKILL_IDS, deckPrompt } from './agent'
import type { SectionRow } from '../repo'

/** 页版提示词：只有角色、四条红线与技能菜单；技能菜单不含文章版的工艺技能。 */

const SECTION: SectionRow = {
  id: 'sec_1',
  course_id: 'crs_1',
  section_id: '1-1',
  title: '趋势的定义',
  sort_order: 0,
  status: 'pending',
  run_status: 'pending',
  run_attempts: 0,
  run_last_error: null,
  run_heartbeat_at: null,
  placeholder: {},
  body_status: 'none',
  body_format: 'deck',
  design: null,
  quality: null,
  created_at: new Date(0),
  updated_at: new Date(0),
}

test('四条红线与走法都在；节上下文插值正确', () => {
  const prompt = deckPrompt(SECTION)
  assert.match(prompt, /趋势的定义/)
  assert.match(prompt, /crs_1/)
  assert.match(prompt, /事实只来自素材/)
  assert.match(prompt, /行情数字不手写/)
  assert.match(prompt, /不写可执行代码/)
  assert.match(prompt, /亲眼看过画面/)
  assert.match(prompt, /save_page/)
  assert.match(prompt, /submit_review/)
  assert.match(prompt, /思考纪律/)
})

test('技能菜单只列页版作者技能，且每个 id 在注册表里真实存在', () => {
  const prompt = deckPrompt(SECTION)
  const available = getSkillRegistry().list().map((skill) => skill.id)
  for (const id of DECK_SKILL_IDS) {
    assert.ok(available.includes(id), `技能 ${id} 未随仓库构建`)
    assert.match(prompt, new RegExp(`- ${id} — `))
  }
  assert.doesNotMatch(prompt, /- section-style — /)
  assert.doesNotMatch(prompt, /- section-figures — /)
  assert.doesNotMatch(prompt, /- section-interactives — /)
})

test('失败原因块与简报按条件拼入', () => {
  const prompt = deckPrompt(SECTION, { lastError: '上一轮超时', brief: '本节简报：……' })
  assert.match(prompt, /上一轮超时/)
  assert.match(prompt, /本节简报：……/)
  assert.doesNotMatch(deckPrompt(SECTION), /上一轮运行未完成/)
})
