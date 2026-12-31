import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { AGENT_TOOLS } from '@trend-suite/contracts'
import {
  SKILL_DOCUMENT_LIMIT,
  SKILL_HEADER_LIMIT,
  getSkillRegistry,
  skillMenuText,
  skillRegistry,
} from './registry'

/**
 * 技能包注册表（arch/05 §6）：严格校验启动即 fail-fast、错误带包 id、拒软链、
 * 只允许平铺 references/*.md；真实三包随仓库构建，frontmatter tools 必须是真工具。
 */

function makeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'skills-'))
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  return root
}

const ALPHA = `---
name: alpha
description: 示例技能——说明一行
metadata:
  version: 2
  when: 写某产物前
  tools:
    - write_section_draft
---
# 示例正文
第一条规矩。
`

test('skillRegistry：合法包加载——list 不带正文、read 剥 frontmatter、reference 读已声明文件', () => {
  const root = makeRoot({
    'alpha/SKILL.md': ALPHA,
    'alpha/references/notes.md': '# 备注\n细节。',
    '.DS_Store': 'junk',
  })
  const registry = skillRegistry(root)
  const listed = registry.list()
  assert.equal(listed.length, 1, '点开头的条目忽略')
  assert.deepEqual(listed[0], {
    id: 'alpha',
    title: 'alpha',
    description: '示例技能——说明一行',
    when: '写某产物前',
    tools: ['write_section_draft'],
    version: 2,
    source: 'builtin',
    references: ['notes.md'],
  })
  const doc = registry.read('alpha')
  assert.equal(doc.body, '# 示例正文\n第一条规矩。\n', '正文剥掉 frontmatter')
  assert.ok(!doc.body.includes('name: alpha'), '回执不含 frontmatter')
  assert.equal(registry.reference('alpha', 'notes.md'), '# 备注\n细节。')
  assert.equal(registry.root, root)
})

test('真实技能包随仓库构建：id 固定、菜单行成形、正文非空、frontmatter tools 都是真工具', () => {
  const registry = getSkillRegistry()
  assert.deepEqual(
    registry.list().map((skill) => skill.id),
    [
      // 页版车道的作者技能（arch/05 §6.2）
      'chart-storytelling',
      'grounding',
      'interaction-design',
      'lesson-design',
      'lesson-kit',
      'page-craft',
      // 文章版车道的工艺技能
      'section-figures',
      'section-interactives',
      'section-style',
      'visual-review',
      'writing-style',
    ],
  )
  for (const skill of registry.list()) {
    const doc = registry.read(skill.id)
    assert.ok(doc.body.length > 200, `${skill.id} 正文非空`)
    assert.ok(!doc.body.startsWith('---'), `${skill.id} 回执不含 frontmatter`)
    for (const tool of skill.tools) {
      assert.ok(tool in AGENT_TOOLS, `${skill.id} 的 metadata.tools 引用了未知工具 ${tool}`)
    }
  }
  const menu = skillMenuText()
  const lines = menu.split('\n')
  assert.equal(lines.length, registry.list().length)
  for (const skill of registry.list()) {
    assert.equal(lines.find((line) => line.startsWith(`- ${skill.id} — `)), `- ${skill.id} — ${skill.description}（何时读：${skill.when}）`)
  }
})

test('frontmatter 严格：缺头 / 未闭合 / 空正文 / 未知字段 / 缺字段 / name 不符 / tools 重复，错误带包 id', () => {
  const cases: [string, string, RegExp][] = [
    ['missing-header', '# 没有.frontmatter\n正文。', /技能包 missing-header：SKILL.md 必须以 frontmatter/],
    ['unclosed', '---\nname: unclosed\n正文。', /技能包 unclosed：frontmatter 没有闭合/],
    ['empty-body', '---\nname: empty-body\ndescription: d\nmetadata:\n  version: 1\n  when: w\n---\n\n', /技能包 empty-body：技能正文为空/],
    [
      'unknown-field',
      '---\nname: unknown-field\ndescription: d\nmetadata:\n  version: 1\n  when: w\nextra: x\n---\n正文。',
      /技能包 unknown-field：frontmatter 不合法（extra/,
    ],
    [
      'missing-when',
      '---\nname: missing-when\ndescription: d\nmetadata:\n  version: 1\n---\n正文。',
      /技能包 missing-when：frontmatter 不合法（metadata\.when/,
    ],
    [
      'name-mismatch',
      '---\nname: other-name\ndescription: d\nmetadata:\n  version: 1\n  when: w\n---\n正文。',
      /技能包 name-mismatch：frontmatter name（other-name）必须等于目录名/,
    ],
    [
      'dup-tools',
      '---\nname: dup-tools\ndescription: d\nmetadata:\n  version: 1\n  when: w\n  tools:\n    - write_widgets\n    - write_widgets\n---\n正文。',
      /技能包 dup-tools：frontmatter 不合法（.*不得重复/,
    ],
    [
      'bad-yaml',
      '---\nname: bad-yaml\ndescription: [unclosed\nmetadata: {\n---\n正文。',
      /技能包 bad-yaml：frontmatter 不是合法 YAML/,
    ],
  ]
  for (const [id, content, pattern] of cases) {
    const root = makeRoot({ [`${id}/SKILL.md`]: content })
    assert.throws(() => skillRegistry(root), (err: unknown) => err instanceof Error && pattern.test(err.message), `${id} 应被拒`)
  }
})

test('目录与文件形态：大写目录名、软链目录、软链 SKILL.md、缺 SKILL.md、超大文件，全部拒绝', () => {
  const upper = makeRoot({ 'Bad-Name/SKILL.md': ALPHA })
  assert.throws(() => skillRegistry(upper), /技能包目录名不合法.*Bad-Name/)

  const base = makeRoot({ 'real/SKILL.md': ALPHA.replace('name: alpha', 'name: real') })
  const linked = makeRoot({})
  symlinkSync(base, join(linked, 'real'), 'dir')
  assert.throws(() => skillRegistry(linked), /技能包 real：目录不得是软链/)

  const fileLink = makeRoot({ 'real/SKILL.md': ALPHA.replace('name: alpha', 'name: real') })
  mkdirSync(join(fileLink, 'mirror'))
  symlinkSync(join(fileLink, 'real', 'SKILL.md'), join(fileLink, 'mirror', 'SKILL.md'))
  assert.throws(
    () => skillRegistry(fileLink),
    (err: unknown) => err instanceof Error && /技能包 mirror：SKILL.md 不得是软链/.test(err.message),
  )

  const missing = makeRoot({ 'ghost/notes.md': 'x' })
  assert.throws(() => skillRegistry(missing), /技能包 ghost：缺 SKILL.md/)

  const oversize = makeRoot({
    'huge/SKILL.md': `---\nname: huge\ndescription: d\nmetadata:\n  version: 1\n  when: w\n---\n${'正'.repeat(SKILL_DOCUMENT_LIMIT)}`,
  })
  assert.throws(() => skillRegistry(oversize), /技能包 huge：SKILL.md 超过 .* 字节上限/)

  const bigHeader = makeRoot({
    'fathead/SKILL.md': `---\nname: fathead\ndescription: d\nmetadata:\n  version: 1\n  when: w\n  note: "${'x'.repeat(SKILL_HEADER_LIMIT)}"\n---\n正文。`,
  })
  assert.throws(
    () => skillRegistry(bigHeader),
    (err: unknown) => err instanceof Error && /技能包 fathead：frontmatter 超过 \d+ 字节上限/.test(err.message),
  )
})

test('references 只允许平铺 .md：非 md 文件、子目录、软链、超大引用、软链目录，全部拒绝', () => {
  const withRef = (refFiles: Record<string, string>, make = makeRoot) =>
    make({ 'pkg/SKILL.md': ALPHA.replace('name: alpha', 'name: pkg'), ...refFiles })
  assert.throws(() => skillRegistry(withRef({ 'pkg/references/plot.json': '{}' })), /技能包 pkg：references 只允许平铺 .md 文件，发现「plot.json」/)
  assert.throws(() => skillRegistry(withRef({ 'pkg/references/sub/notes.md': 'x' })), /技能包 pkg：references 只允许平铺 .md 文件，发现「sub」/)

  const root = withRef({ 'pkg/references/notes.md': '正文', 'outside.md': '外部文件' })
  symlinkSync(join(root, 'outside.md'), join(root, 'pkg', 'references', 'linked.md'))
  assert.throws(() => skillRegistry(root), /技能包 pkg：references\/linked\.md 必须是普通文件/)

  const bigRef = withRef({ 'pkg/references/big.md': 'x'.repeat(SKILL_DOCUMENT_LIMIT + 1) })
  assert.throws(() => skillRegistry(bigRef), /技能包 pkg：references\/big\.md 超过 .* 字节上限/)

  const refDirLink = makeRoot({ 'pkg/SKILL.md': ALPHA.replace('name: alpha', 'name: pkg') })
  const elsewhere = makeRoot({ 'a.md': 'a' })
  symlinkSync(elsewhere, join(refDirLink, 'pkg', 'references'), 'dir')
  assert.throws(() => skillRegistry(refDirLink), /技能包 pkg：references 目录不得是软链/)

  const notDir = makeRoot({ 'pkg/SKILL.md': ALPHA.replace('name: alpha', 'name: pkg'), 'pkg/references': 'file' })
  assert.throws(() => skillRegistry(notDir), /技能包 pkg：references 必须是目录/)
})

test('reference 越界与未声明：../、绝对路径、非 md、未声明的 md 都拒绝；未知 id 列出可用技能', () => {
  const root = makeRoot({
    'alpha/SKILL.md': ALPHA,
    'alpha/references/notes.md': '内容',
    'secret.md': '根目录下的秘密',
  })
  const registry = skillRegistry(root)
  for (const bad of ['../secret.md', '/etc/hosts', 'notes.txt', 'sub/notes.md', '']) {
    assert.throws(() => registry.reference('alpha', bad), /技能包 alpha：引用路径不合法/, `越界路径 ${bad}`)
  }
  assert.throws(() => registry.reference('alpha', 'undeclared.md'), /技能包 alpha：未声明的引用文件「undeclared.md」——可用：notes\.md/)
  assert.throws(() => registry.read('nope'), /未知技能「nope」——可用技能：alpha/)
  assert.throws(() => registry.reference('nope', 'notes.md'), /未知技能「nope」/)
})

test('根目录：不存在、为空（只有点文件）、是文件——都 fail-fast', () => {
  assert.throws(() => skillRegistry(join(tmpdir(), 'skills-nope-' + Date.now())), /技能包根目录不存在/)
  const empty = makeRoot({ '.DS_Store': 'x' })
  assert.throws(() => skillRegistry(empty), /技能包根目录为空/)
  const asFile = makeRoot({ 'skills': 'not a dir' })
  assert.throws(() => skillRegistry(join(asFile, 'skills')), /技能包根目录必须是真实目录/)
})
