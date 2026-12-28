import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {
  ARTIFACT_BRIDGE_SRC,
  ARTIFACT_CSP,
  ARTIFACT_DESIGN_MAX_CHARS,
  ARTIFACT_GENERATOR_SRC,
  ARTIFACT_MAX_BYTES,
  ARTIFACT_THEME_VARS,
  artifactBriefList,
  assembleArtifactDoc,
  batchWidgetDraftList,
  extractArtifactHtml,
  generateBars,
  GENERATORS,
  interactiveArtifactBrief,
  normalizeArtifactKey,
  screenArtifactHtml,
  serializeBridgeData,
  widgetSpec,
  widgetView,
} from '../src/index'

/**
 * 生成式互动课件（arch/06 §7.1 / §11.1）的契约级红线：
 *   同源生成器——沙箱里的 generateBars 必须与 widget-data.ts 逐字节一致（模型不编行情，
 *   示意 K 线也只能来自同一份实现）；
 *   静态安检——外联 / 动态执行 / 存储 / 宿主触碰 / 自导航一律带行号拦下，散文提及不算；
 *   外壳重建——CSP 永远第一位、桥在模型脚本之前、桥数据不可能闭合 </script>；
 *   桥的隔离——在空上下文里只靠 data 与浏览器全局跑起来，无任何模块级引用。
 */

// ---------------------------------------------------------------- 同源生成器

function vmGenerateBars(): (generator: string, seed: number, count: number) => unknown[] {
  const context = vm.createContext({})
  vm.runInContext(`${ARTIFACT_GENERATOR_SRC}\nthis.__generateBars = generateBars;`, context)
  return (context as { __generateBars: (generator: string, seed: number, count: number) => unknown[] }).__generateBars
}

test('ARTIFACT_GENERATOR_SRC 与 widget-data.generateBars 逐字节一致：5 生成器 × 种子 × 根数', () => {
  const sandboxBars = vmGenerateBars()
  for (const generator of GENERATORS) {
    for (const seed of [0, 1, 42, 2 ** 31 - 1]) {
      for (const count of [20, 60, 120]) {
        assert.equal(
          JSON.stringify(sandboxBars(generator, seed, count)),
          JSON.stringify(generateBars(generator, seed, count)),
          `${generator}/${seed}/${count} 漂移`,
        )
      }
    }
  }
})

// ---------------------------------------------------------------- 静态安检

const wrap = (body: string) => `<!DOCTYPE html>\n<html>\n<head>\n<style>body{color:var(--p-ink)}</style>\n</head>\n<body>\n${body}\n</body>\n</html>`

test('安检放行：内联脚本用 addEventListener 与 __COURSEWARE__、主题变量、xmlns、# 锚点、data: 与本图 url(#id)、散文提到 fetch(', () => {
  const html = wrap(`
<p>本实验不会发起 fetch( 请求——数据来自只读桥。</p>
<a href="#top">回到顶部</a>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g1"><stop offset="0" stop-color="var(--p-pri)"/></linearGradient></defs><rect width="10" height="10" fill="url(#g1)"/></svg>
<img alt="" src="data:image/png;base64,iVBORw0KGgo=">
<div style="background:url(data:image/svg+xml;utf8,<svg/>);color:var(--c-ink)">甲</div>
<button onclick="reset()">重置</button>
<script>
  var bridge = window.__COURSEWARE__;
  var bars = bridge.generateBars('uptrend', 7, 60);
  document.getElementById('out').addEventListener('click', function () { draw(bars); });
  function reset() { draw([]); }
</script>`)
  assert.deepEqual(screenArtifactHtml(html), [])
})

test('安检拦截：外链脚本/禁用标签/外链资源/协议相对，且带行号', () => {
  const html = wrap(`
<script src="https://cdn.example/x.js"></script>
<link rel="stylesheet" href="//cdn.example/x.css">
<iframe src="https://evil.example"></iframe>
<meta http-equiv="refresh" content="0;url=https://evil.example">
<img src="https://evil.example/x.png">
<form action="/x"></form>`)
  const issues = screenArtifactHtml(html).join('\n')
  assert.match(issues, /第 8 行：外部脚本不允许/)
  assert.match(issues, /<link> 标签不允许/)
  assert.match(issues, /<iframe> 标签不允许/)
  assert.match(issues, /<meta> 标签不允许/)
  assert.match(issues, /外链 https:\/\/evil\.example\/x\.png 不允许/)
  assert.match(issues, /<form> 标签不允许/)
  assert.match(issues, /协议相对外链/)
  assert.equal(screenArtifactHtml(wrap('<img src="//cdn.example/x.png">')).length, 1)
})

test('安检拦截：javascript: 实体编码与外链 href 跳转', () => {
  const issues = screenArtifactHtml(
    wrap(`<a href="&#106;avascript&#58;alert(1)">甲</a>
<a href="https://evil.example">乙</a>`),
  ).join('\n')
  assert.match(issues, /javascript: 伪协议不允许/)
  assert.match(issues, /不允许跳转页面（发现 href="https:\/\/evil\.example"）/)
})

test('安检拦截：JS 禁网/动态执行/字符串定时/存储', () => {
  const html = wrap(`
<script>
  fetch('/api');
  var ws = new WebSocket('wss://x');
  eval('1');
  var f = new Function('return 1');
  import('./x.js');
  setTimeout("run()", 10);
  localStorage.setItem('k', 'v');
</script>`)
  const issues = screenArtifactHtml(html).join('\n')
  for (const expected of [
    'fetch()——沙箱禁网',
    'WebSocket——沙箱禁网',
    'eval()——不允许动态执行代码',
    'Function()——不允许动态执行代码',
    'import()——不允许动态加载模块',
    'setTimeout 不允许字符串脚本',
    'localStorage——沙箱无持久化存储',
  ]) {
    assert.match(issues, new RegExp(expected.replace(/[()]/g, '\\$&')), `缺：${expected}`)
  }
  assert.match(issues, /第 9 行：fetch\(\)——沙箱禁网/)
  assert.match(issues, /第 15 行：localStorage/)
})

test('安检拦截：宿主触碰/postMessage/自导航，on* 属性同样按 JS 扫', () => {
  const html = wrap(`
<script>
  window.parent.postMessage({}, '*');
  top.document.title = 'x';
  postMessage({ a: 1 }, '*');
  window.open('https://x');
  location.href = 'https://x';
</script>
<button onclick="fetch('/x')">甲</button>
<div onload="navigator.sendBeacon('/x')">乙</div>`)
  const issues = screenArtifactHtml(html).join('\n')
  for (const expected of [
    'window.parent/top——禁止触碰宿主页面',
    'parent/top——禁止触碰宿主页面',
    'postMessage 由宿主桥接管',
    'window.open——不允许弹窗',
    'location 写入',
    'fetch()——沙箱禁网',
    'sendBeacon——沙箱禁网',
  ]) {
    assert.match(issues, new RegExp(expected.replace(/[()]/g, '\\$&')), `缺：${expected}`)
  }
  assert.match(issues, /第 15 行：fetch\(\)——沙箱禁网/)
  assert.match(issues, /第 16 行：sendBeacon/)
})

test('安检：模块脚本与外部 href 脚本当场拦；注释里的提及放过，注释闭合后的活代码照拦', () => {
  assert.match(screenArtifactHtml(wrap('<script type="module">export default 1</script>')).join(''), /<script type="module"> 不允许/)
  assert.deepEqual(screenArtifactHtml(wrap('<!-- 旧版用了 fetch( 与 <iframe>，已移除 -->\n<p>甲</p>')), [])
  const sneaky = wrap('<!-- 看似注释 -->\n<script>fetch("/x")</script>')
  assert.equal(screenArtifactHtml(sneaky).length, 1)
  const unterminated = wrap('<!-- 注释没闭合\n<script>fetch("/x")</script>')
  assert.equal(
    screenArtifactHtml(unterminated).length,
    1,
    '<script> 正文一律原文扫（保守）：注释解析与浏览器存在分歧空间，靠注释掩护的脚本宁可错拦',
  )
})

test('安检：CSS 禁 @import/expression/behavior/外链 url()，style 属性同样按 CSS 扫', () => {
  const issues = screenArtifactHtml(
    wrap(`<style>@import url(https://x/a.css); .a{behavior:url(#x)} .b{width:expression(1)}</style>\n<div style="background:url(https://x/a.png)">甲</div>\n<div style="background:url(https://x/b.png)">乙</div>`),
  ).join('\n')
  assert.match(issues, /@import——样式必须内联/)
  assert.match(issues, /CSS behavior 不允许/)
  assert.match(issues, /CSS expression\(\) 不允许/)
  assert.equal(issues.match(/url\(\) 只允许本图 #id 或 data:/g)?.length, 3)
})

test('安检：字节上限按 UTF-8 计——3.4 万汉字超 96KB 当场拦', () => {
  const html = wrap(`<p>${'甲'.repeat(34_000)}</p>`)
  assert.ok(html.length < ARTIFACT_MAX_BYTES, '字符数不超上限，字节数超——必须按字节判')
  assert.match(screenArtifactHtml(html).join(''), /字节超过上限/)
  assert.deepEqual(screenArtifactHtml(wrap(`<p>${'甲'.repeat(1000)}</p>`)), [])
})

// ---------------------------------------------------------------- 产出提取

test('extractArtifactHtml：围栏块优先、前后说明文字剥掉、无 HTML 返回 null', () => {
  const doc = '<!DOCTYPE html><html><body><p>甲</p></body></html>'
  assert.equal(extractArtifactHtml(`好的，以下是实验：\n\`\`\`html\n${doc}\n\`\`\`\n如需调整请告诉我。`), doc)
  assert.equal(extractArtifactHtml(`说明\n${doc}\n补充说明：无`), doc)
  assert.equal(extractArtifactHtml('说明\n<div>片段</div>\n完'), '<div>片段</div>')
  assert.equal(extractArtifactHtml('这次没能生成，抱歉。'), null)
})

// ---------------------------------------------------------------- 外壳组装

const STOCKS = [{ code: '600519', name: '贵州茅台', bars: generateBars('uptrend', 3, 20) }]
const VARS = { '--p-ink': '#111', '--k-up': '#c00' } as Record<string, string>

test('assembleArtifactDoc：CSP 第一位、桥在模型脚本之前、head 脚本挪到正文后保序、外壳标签丢弃', () => {
  const doc = assembleArtifactDoc({
    html: '<!DOCTYPE html><html lang="en"><head><meta charset="x"><title>模型标题</title><script>var a = 1;</script><style>.x{color:var(--p-ink)}</style></head><body class="lab" style="padding:8px"><div id="app"></div><script>var b = 2;</script></body></html>',
    title: '仓位实验室',
    theme: 'dark',
    vars: VARS,
    stocks: STOCKS,
  })
  const head = doc.slice(0, doc.indexOf('</head>'))
  assert.match(doc, /^<!DOCTYPE html>\n<html lang="zh-CN" data-theme="dark">\n<head>\n<meta http-equiv="Content-Security-Policy" content="[^"]*">/)
  assert.ok(head.includes(ARTIFACT_CSP), 'CSP 必须原样落在外壳 head 第一位')
  assert.ok(!head.includes('<script'), 'head 里不放脚本（模型脚本挪到正文后）')
  assert.ok(!doc.includes('<meta charset="x"'), '模型的 meta 丢弃')
  assert.ok(doc.includes('<title>仓位实验室</title>'), '标题取 spec.title')
  assert.ok(doc.includes('--p-ink:#111;'), '主题变量以 :root 内联样式给首帧')
  assert.match(doc, /<body>\n<script>\(function \(data\) \{/)
  const bridgeAt = doc.indexOf('__COURSEWARE__')
  const modelScriptAt = doc.indexOf('var a = 1;')
  const markupAt = doc.indexOf('<div id="app"></div>')
  assert.ok(bridgeAt > 0 && bridgeAt < modelScriptAt, '桥在模型脚本之前')
  assert.ok(markupAt < modelScriptAt, '模型脚本在正文之后（顶层 DOM 查询即刻可用）')
  assert.ok(doc.indexOf('var a = 1;') < doc.indexOf('var b = 2;'), '模型脚本保序')
  assert.ok(doc.includes('<div class="lab" style="padding:8px">\n<div id="app"></div>\n</div>'), 'body 的 class/style 挪到包裹 div')
  assert.ok(doc.includes('<style>.x{color:var(--p-ink)}</style>'), '模型样式保留')
  assert.ok(!doc.includes('<title>模型标题</title>'))
})

test('assembleArtifactDoc：桥数据里的 < 与行分隔符转义，不可能闭合 </script>', () => {
  const doc = assembleArtifactDoc({
    html: '<p>甲</p>',
    title: 't',
    theme: 'light',
    vars: {},
    stocks: [{ code: '000001', name: '</script><script>alert(1)</script>', bars: [] }],
  })
  assert.equal(doc.includes('</script><script>alert(1)'), false)
  assert.ok(doc.includes('\\u003c/script>'))
  assert.equal(serializeBridgeData({ a: '  ' }), '{"a":"\\u2028\\u2029"}')
})

// ---------------------------------------------------------------- 桥的隔离

function runBridge(data: { theme: string; vars: Record<string, string>; stocks: unknown[] }) {
  const posted: { message: unknown; origin: string }[] = []
  const setProps: [string, string][] = []
  const attrs: [string, string][] = []
  const rafQueue: (() => void)[] = []
  const listeners = new Map<string, (event: { data: unknown }) => void>()
  let height = 421.2
  let resizeCallback: (() => void) | null = null
  const sandbox = {
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => attrs.push([name, value]),
        style: { setProperty: (name: string, value: string) => setProps.push([name, value]) },
        getBoundingClientRect: () => ({ height }),
      },
      body: {},
    },
    ResizeObserver: class {
      constructor(callback: () => void) {
        resizeCallback = callback
      }
      observe() {}
    },
    requestAnimationFrame: (callback: () => void) => {
      rafQueue.push(callback)
      return rafQueue.length
    },
    addEventListener: (type: string, listener: (event: { data: unknown }) => void) => listeners.set(type, listener),
    parent: { postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) },
  }
  const context = vm.createContext(sandbox)
  vm.runInContext(
    `(function (data) {\n${ARTIFACT_GENERATOR_SRC}\n${ARTIFACT_BRIDGE_SRC}\ninstallCoursewareBridge(data)\n})(${serializeBridgeData(data)})`,
    context,
  )
  const flush = () => {
    while (rafQueue.length > 0) rafQueue.shift()!()
  }
  return { sandbox, posted, setProps, attrs, listeners, flush, resize: () => resizeCallback?.(), setHeight: (h: number) => (height = h) }
}

test('桥在空上下文里跑起来：只读 API、同源 generateBars、主题初值、高度上报与去抖', () => {
  const run = runBridge({ theme: 'light', vars: VARS, stocks: STOCKS })
  const bridge = (run.sandbox as Record<string, unknown>)['__COURSEWARE__'] as {
    version: number
    theme: string
    stocks: unknown[]
    GENERATORS: readonly string[]
    generateBars: (generator: string, seed: number, count: number) => unknown[]
  }
  assert.equal(Object.isFrozen(bridge), true)
  assert.equal(bridge.version, 1)
  assert.equal(bridge.theme, 'light')
  assert.equal(JSON.stringify(bridge.GENERATORS), JSON.stringify([...GENERATORS]))
  assert.equal(JSON.stringify(bridge.stocks), JSON.stringify(STOCKS))
  assert.equal(JSON.stringify(bridge.generateBars('range', 5, 20)), JSON.stringify(generateBars('range', 5, 20)))
  assert.throws(() => bridge.generateBars('pie', 1, 20), /未知生成器/)
  assert.deepEqual(run.attrs, [['data-theme', 'light']])
  assert.deepEqual(run.setProps, [
    ['--p-ink', '#111'],
    ['--k-up', '#c00'],
  ])
  assert.equal(run.posted.length, 0, 'rAF 节流：首帧还没画不报')
  run.flush()
  assert.equal(run.posted.length, 1)
  assert.equal(run.posted[0]!.origin, '*')
  assert.equal(JSON.stringify(run.posted[0]!.message), '{"type":"artifact:resize","height":422}')
  run.setHeight(421.9)
  run.resize()
  run.flush()
  assert.equal(run.posted.length, 1, '高度变化不足 1px 不重复上报')
  run.setHeight(600)
  run.resize()
  run.resize()
  run.flush()
  assert.equal(run.posted.length, 2)
  assert.equal((run.posted[1]!.message as { height: number }).height, 600)
})

test('桥监听 artifact:theme：换主题只改变量与 data-theme，不重载文档；非法消息忽略', () => {
  const run = runBridge({ theme: 'light', vars: VARS, stocks: [] })
  const onMessage = run.listeners.get('message')!
  onMessage({ data: { type: 'artifact:resize', height: 999 } })
  onMessage({ data: null })
  onMessage({ data: 'artifact:theme' })
  onMessage({ data: { type: 'artifact:theme', theme: 'dark' } })
  assert.deepEqual(run.attrs, [['data-theme', 'light']])
  onMessage({ data: { type: 'artifact:theme', theme: 'dark', vars: { '--p-ink': '#eee' } } })
  assert.deepEqual(run.attrs, [
    ['data-theme', 'light'],
    ['data-theme', 'dark'],
  ])
  assert.equal(run.setProps.at(-1)?.[0], '--p-ink')
  assert.equal(run.setProps.at(-1)?.[1], '#eee')
  assert.equal(((run.sandbox as Record<string, unknown>)['__COURSEWARE__'] as { theme: string }).theme, 'dark')
})

// ---------------------------------------------------------------- 脚本与契约形状

test('brief 契约：1~4 份、key 允许大小写下划线、html 不是脚本字段（混进来被剥掉）', () => {
  const brief = {
    key: 'Position_Lab',
    title: '仓位与回撤实验室',
    citations: ['su_0123456789abcdef'],
    goal: '体会逆势重仓为何快速爆仓',
    design: '滑块调仓位 20%~100%，点击模拟 20 笔交易绘制资金曲线',
    stockCodes: ['600519'],
    sizeHint: 'tall',
  }
  assert.equal(interactiveArtifactBrief.safeParse(brief).success, true)
  assert.equal(artifactBriefList.safeParse({ artifacts: [brief, brief] }).success, true)
  assert.equal(artifactBriefList.safeParse({ artifacts: [brief, brief, brief, brief] }).success, true)
  assert.equal(artifactBriefList.safeParse({ artifacts: [brief, brief, brief, brief, brief] }).success, false)
  assert.equal(artifactBriefList.safeParse({ artifacts: [] }).success, false)
  assert.equal(interactiveArtifactBrief.safeParse({ ...brief, html: '<p>x</p>' }).success, true)
  assert.equal('html' in (interactiveArtifactBrief.parse({ ...brief, html: '<p>x</p>' }) as object), false)
  assert.equal(interactiveArtifactBrief.safeParse({ ...brief, stockCodes: ['60051'] }).success, false)
  assert.equal(interactiveArtifactBrief.safeParse({ ...brief, sizeHint: 'huge' }).success, false)
  assert.equal(interactiveArtifactBrief.safeParse({ ...brief, citations: [] }).success, false)
})

test('brief design 限额：一个实验 = 一个判断，超 ARTIFACT_DESIGN_MAX_CHARS 的 app 级脚本第一层就拒', () => {
  const base = {
    key: 'position-lab',
    title: '仓位与回撤实验',
    citations: ['su_0123456789abcdef'],
    goal: '体会仓位轻重对回撤的影响',
  }
  assert.equal(interactiveArtifactBrief.safeParse({ ...base, design: '字'.repeat(ARTIFACT_DESIGN_MAX_CHARS) }).success, true)
  assert.equal(interactiveArtifactBrief.safeParse({ ...base, design: '字'.repeat(ARTIFACT_DESIGN_MAX_CHARS + 1) }).success, false)
})

test('normalizeArtifactKey：小写 + 下划线转连字符，归一结果落在 code_check 正则内', () => {
  assert.equal(normalizeArtifactKey(' Position_Lab '), 'position-lab')
  assert.equal(normalizeArtifactKey('MA20_lab'), 'ma20-lab')
  assert.match(normalizeArtifactKey('A1_b2-C3'), /^[a-z0-9][a-z0-9-]{0,39}$/)
})

test('spec/draft 形状：artifact spec 进 widgetSpec，key 归一后才能过；write_widgets 批量清单拒收 artifact', () => {
  const spec = {
    type: 'interactive-artifact',
    specVersion: 1,
    citations: ['su_0123456789abcdef'],
    assertions: { artifactWithinSize: true, artifactNoExternalRefs: true, artifactScriptSyntax: true },
    key: 'position-lab',
    title: '仓位实验室',
    html: '<p>甲</p>',
    stockCodes: ['600519'],
  }
  assert.equal(widgetSpec.safeParse(spec).success, true)
  assert.equal(widgetSpec.safeParse({ ...spec, key: 'Position_Lab' }).success, false, 'spec 里的 key 必须是归一后的')
  assert.equal(widgetSpec.safeParse({ ...spec, stockCodes: ['60051'] }).success, false)
  const mcqDraft = {
    type: 'mcq-quiz',
    citations: ['su_0123456789abcdef'],
    question: '甲',
    options: [
      { id: 'a', label: '甲', explain: '高点低点依次抬升，方向向上' },
      { id: 'b', label: '乙', explain: '单根 K 线不构成方向证据' },
    ],
    answerId: 'a',
    conceptRefs: ['止损'],
  }
  assert.equal(batchWidgetDraftList.safeParse({ widgets: [mcqDraft] }).success, true, '基线：其余类型照常')
  assert.equal(
    batchWidgetDraftList
      .safeParse({
        widgets: [
          {
            ...mcqDraft,
            options: [
              { id: 'a', label: '甲' },
              { id: 'b', label: '乙', explain: '…' },
            ],
          },
        ],
      })
      .success,
    false,
    '草稿里选择题每个选项必带 explain（只报对错不讲原因的题等于没练）',
  )
  const mcqSpecBase = { type: 'mcq-quiz', specVersion: 1, citations: ['su_0123456789abcdef'], assertions: {}, question: '甲', answerId: 'a', conceptRefs: ['止损'] }
  assert.equal(
    widgetSpec.safeParse({ ...mcqSpecBase, options: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }] }).success,
    true,
    'spec 里 explain 可缺省：旧库里的 spec 没有这个字段也要能解析',
  )
  assert.equal(
    widgetSpec.safeParse({
      ...mcqSpecBase,
      options: [
        { id: 'a', label: '甲', explain: '依据在这里' },
        { id: 'b', label: '乙', explain: '' },
      ],
    }).success,
    false,
    'explain 给了就不能是空串',
  )
  const artifactDraft = { ...spec, assertions: undefined }
  assert.equal(
    batchWidgetDraftList.safeParse({ widgets: [artifactDraft] }).success,
    false,
    'interactive-artifact 绝不进 write_widgets 的清单——HTML 不作为模型工具入参',
  )
  assert.equal(
    widgetView.safeParse({
      id: 'wid_0123456789abcdef',
      sectionId: '1-1',
      type: 'interactive-artifact',
      code: 'position-lab',
      specVersion: 1,
      version: 1,
      spec,
      assertions: [],
      citations: spec.citations,
      stockBars: [{ code: '600519', name: '贵州茅台', bars: generateBars('uptrend', 1, 20) }],
    }).success,
    true,
  )
  assert.equal(ARTIFACT_THEME_VARS.includes('--p-ink'), true)
  assert.equal(ARTIFACT_THEME_VARS.includes('--c-pri-soft'), true)
})
