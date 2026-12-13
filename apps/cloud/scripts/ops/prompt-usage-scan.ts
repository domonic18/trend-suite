import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import type { PromptCallerRef } from '@trend-suite/contracts'

/** 静态 AST 扫描 src/server 与 src/app 内全部 promptText 调用方，生成确定性清单。 */

function* sourceFiles(dir: string, excludeDir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (full !== excludeDir) yield* sourceFiles(full, excludeDir)
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$|\.d\.ts$/.test(entry.name)) {
      yield full
    }
  }
}

export function scanPromptUsage(cloudRoot: string): Record<string, PromptCallerRef[]> {
  const promptsDir = join(cloudRoot, 'src', 'server', 'prompts')
  const scanRoots = [join(cloudRoot, 'src', 'server'), join(cloudRoot, 'src', 'app')]
  const byId = new Map<string, PromptCallerRef[]>()

  for (const root of scanRoots) {
    for (const file of sourceFiles(root, promptsDir)) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
      const rel = relative(cloudRoot, file).replaceAll('\\', '/')
      const inspect = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'promptText') {
          const idNode = node.arguments[0]
          if (idNode && ts.isStringLiteral(idNode)) {
            const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
            const list = byId.get(idNode.text) ?? []
            list.push({ file: rel, line })
            byId.set(idNode.text, list)
          }
        }
        ts.forEachChild(node, inspect)
      }
      inspect(source)
    }
  }

  const result: Record<string, PromptCallerRef[]> = {}
  for (const id of [...byId.keys()].sort()) {
    const list = byId.get(id)!
    list.sort((a, b) => (a.file !== b.file ? a.file.localeCompare(b.file) : a.line - b.line))
    const deduped: PromptCallerRef[] = []
    for (const item of list) {
      const prev = deduped[deduped.length - 1]
      if (!prev || prev.file !== item.file || prev.line !== item.line) deduped.push(item)
    }
    result[id] = deduped
  }
  return result
}
