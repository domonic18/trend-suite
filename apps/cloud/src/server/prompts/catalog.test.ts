import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { parse } from 'yaml'
import { promptText, renderPrompt } from './catalog'

/**
 * 提示词目录守卫（仿 SasanImmersive prompt-catalog.test）：AST 扫源码钉死
 * ① 每个 promptText 调用：字面量模板 ID、模板存在、实参键集 == 模板占位符集；
 * ② 无孤儿模板（每条模板至少一个调用方——改模板必有人受影响）；
 * ③ LLM 调用边界禁硬编码：systemPrompt 属性、runLlmJson / runLlmText / runLlmTextStream 的
 *    system/user 实参、提示词变量的初始值出现中文字面量即报「use a YAML template」；
 * ④ 渲染器单遍替换与显式报错。
 */

const promptsDir = dirname(fileURLToPath(import.meta.url))
const scanRoots = [join(promptsDir, '..'), join(promptsDir, '..', '..', 'app')]

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (path !== promptsDir) yield* sourceFiles(path)
    } else if (/\.ts$/.test(entry.name) && !/\.test\.ts$|\.d\.ts$/.test(entry.name)) {
      yield path
    }
  }
}

function parametersOf(template: string): string[] {
  return [...new Set(Array.from(template.matchAll(/\{\{([a-zA-Z_][a-zA-Z_0-9]*)\}\}/g), (m) => m[1]!))].sort()
}

test('每个 promptText 调用引用现存模板且实参键集与占位符集精确相等，无孤儿模板', () => {
  const templates = new Map<string, string>()
  for (const file of readdirSync(promptsDir).filter((name) => name.endsWith('.yaml'))) {
    const group = file.slice(0, -5)
    assert.match(group, /^[a-z][a-z0-9-]*$/, `非法的提示词组名：${file}`)
    const catalog: unknown = parse(readFileSync(join(promptsDir, file), 'utf8'))
    assert.ok(typeof catalog === 'object' && catalog !== null, `${file} 顶层不是 map`)
    for (const [key, value] of Object.entries(catalog as Record<string, unknown>)) {
      assert.equal(typeof value, 'string', `${group}.${key} 的值必须是字符串`)
      templates.set(`${group}.${key}`, value as string)
    }
  }

  const used = new Set<string>()
  const issues: string[] = []
  for (const root of scanRoots) {
    for (const file of sourceFiles(root)) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
      const where = (node: ts.Node): string =>
        relative(scanRoots[0]!, file) + ':' + (source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
      const inspect = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'promptText') {
          const idNode = node.arguments[0]
          if (!idNode || !ts.isStringLiteral(idNode)) {
            issues.push(`${where(node)} promptText 缺少字面量模板 ID`)
          } else {
            const id = idNode.text
            used.add(id)
            const template = templates.get(id)
            if (template === undefined) issues.push(`${where(node)} 模板不存在：${id}`)
            const expected = template ? parametersOf(template) : []
            const values = node.arguments[1]
            if (values !== undefined && !ts.isObjectLiteralExpression(values)) {
              issues.push(`${where(node)} ${id} 的实参必须是对象字面量（守卫测试静态比对占位符）`)
            } else {
              const supplied = values
                ? values.properties.map((property) => property.name?.getText(source) ?? '').sort()
                : []
              if (template !== undefined && expected.join() !== supplied.join()) {
                issues.push(`${where(node)} ${id} 期望参数 [${expected.join()}]，实传 [${supplied.join()}]`)
              }
            }
          }
        }
        ts.forEachChild(node, inspect)
      }
      inspect(source)
    }
  }
  assert.deepEqual(issues, [])
  assert.deepEqual(
    [...templates.keys()].filter((id) => !used.has(id)),
    [],
    '孤儿模板（没有任何调用方）',
  )
})

test('LLM 调用边界禁硬编码：提示词文本只许来自 YAML 模板', () => {
  const issues: string[] = []
  const han = /\p{Script=Han}/u
  for (const root of scanRoots) {
    for (const file of sourceFiles(root)) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
      const where = (node: ts.Node): string =>
        relative(scanRoots[0]!, file) + ':' + (source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
      const isPromptText = (node: ts.Node): boolean =>
        ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'promptText'
      const hanLiteralIn = (node: ts.Node): boolean => {
        if (isPromptText(node)) return false
        if (ts.isStringLiteralLike(node)) return han.test(node.text)
        if (ts.isTemplateExpression(node)) {
          return (
            han.test(node.head.text) ||
            node.templateSpans.some((span) => han.test(span.literal.text) || hanLiteralIn(span.expression))
          )
        }
        return node.getChildren().some(hanLiteralIn)
      }
      const inspect = (node: ts.Node): void => {
        if (
          ts.isPropertyAssignment(node) &&
          node.name.getText(source) === 'systemPrompt' &&
          hanLiteralIn(node.initializer)
        ) {
          issues.push(`${where(node)} systemPrompt 内联了中文提示词——use a YAML template（promptText）`)
        }
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          (node.expression.text === 'runLlmJson' ||
            node.expression.text === 'runLlmText' ||
            node.expression.text === 'runLlmTextStream')
        ) {
          const arg = node.arguments[0]
          if (arg && ts.isObjectLiteralExpression(arg)) {
            for (const property of arg.properties) {
              if (!ts.isPropertyAssignment(property)) continue
              const name = property.name.getText(source)
              if ((name === 'system' || name === 'user') && hanLiteralIn(property.initializer)) {
                issues.push(`${where(property)} ${node.expression.text} 的 ${name} 内联了中文提示词——use a YAML template（promptText）`)
              }
            }
          }
        }
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
          const name = node.name.text
          if (
            (/^(system|user)$/i.test(name) || /prompt/i.test(name)) &&
            node.initializer !== undefined &&
            hanLiteralIn(node.initializer)
          ) {
            issues.push(`${where(node)} 提示词变量 ${name} 内联了中文——use a YAML template（promptText）`)
          }
        }
        ts.forEachChild(node, inspect)
      }
      inspect(source)
    }
  }
  assert.deepEqual(issues, [])
})

test('渲染器单遍替换：插入值里的 {{}} 保持原样，未知模板与缺参显式报错', () => {
  assert.equal(renderPrompt({ scene: '{{setting}}' }, 'scene', { setting: '{{untouched}}' }), '{{untouched}}')
  assert.throws(() => renderPrompt({ scene: 'x' }, 'missing'), /未知的提示词/)
  assert.throws(() => promptText('agent-chat.system.plan'), /缺少提示词参数/)
  assert.throws(() => promptText('agent-chat.doesNotExist'), /未知的提示词/)
  assert.throws(() => promptText('Bad Group.key'), /无效的提示词 ID/)
})
