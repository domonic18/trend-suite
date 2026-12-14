import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkArtifactScriptSyntax } from './artifact-syntax'

/**
 * 互动实验脚本语法校验（arch/06 §11.1）：只编译不执行——有副作用的代码
 * （throw / 无限循环 / 读 DOM）只要语法合法就通过；语法错按原文行号定位。
 */

test('语法合法即过：不执行（throw / 死循环 / 读 DOM 都不触发）', () => {
  const html = [
    '<div>x</div>',
    '<script>throw new Error("never runs")</script>',
    '<script>while(true){}</script>',
    '<script>document.getElementById("nope").focus()</script>',
  ].join('\n')
  assert.deepEqual(checkArtifactScriptSyntax(html), [])
})

test('语法错带原文行号：多个脚本段各自定位', () => {
  const html = [
    '<style>.a{}</style>',
    '<script>var a = ;</script>',
    '<div>ok</div>',
    '<script>',
    '  function f(){ return (',
    '</script>',
  ].join('\n')
  const issues = checkArtifactScriptSyntax(html)
  assert.equal(issues.length, 2)
  assert.match(issues[0]!, /^第 2 行：脚本语法错误——/)
  // 「Unexpected end of input」落在输入末行（V8 的定位口径）。
  assert.match(issues[1]!, /^第 6 行：脚本语法错误——Unexpected end of input/)
})

test('外链 / 模块 / 空脚本段跳过（外链由静态安检拦，不重复报）', () => {
  const html = [
    '<script src="https://example.invalid/x.js"></script>',
    '<script type="module">import x from "y"; var a = ;</script>',
    '<script>   </script>',
  ].join('\n')
  assert.deepEqual(checkArtifactScriptSyntax(html), [])
})

test('on* 属性里的表达式不编译（浏览器静默容错，安检已按 JS 扫过）', () => {
  assert.deepEqual(checkArtifactScriptSyntax('<button onclick="var a = ;">x</button>'), [])
})
