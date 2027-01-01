import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DECK_FRAGMENT_MAX_BYTES } from '@trend-suite/contracts'
import { deckProfileOf, deckTextOf } from './projection'
import { formatDeckProblems, sanitizeDeckFragment } from './sanitizer'

/**
 * 页版片段白名单（arch/06 §14.2）：合规的一叠页原样过，不合规的逐条退回。
 * 只钉「能不能落库」这一层——版式好不好看是套件与技能包的事，不在这里判。
 */

const VALID = `<section class="k-slide k-cover">
  <h2>趋势是高低点同向抬高</h2>
  <p data-unit="su_0123456789abcdef">这一节只讲一件事：<b>趋势</b>是持续的过程。</p>
  <ul><li>高点抬高</li><li>低点抬高</li></ul>
</section>
<section class="k-slide">
  <h2>回撤力度逐次衰减</h2>
  <figure class="k-chart" data-stock="600900" data-from="2024-05-21" data-to="2024-08-30" data-ma="20,60">
    <script type="application/json" class="k-anno">{"markers":[{"date":"2024-06-14","text":"前高"}],"lines":[{"a":{"date":"2024-05-21","price":10},"b":{"date":"2024-06-14","price":12}}]}</script>
    <figcaption>日线级别的高低点</figcaption>
  </figure>
  <p>收盘价 <data class="k-val" data-stock="600900" data-date="2024-06-14" data-field="close"></data> 元。</p>
  <p>区间涨幅 {{600900|2024-05-21..2024-08-30|range}}。</p>
  <p><dfn class="k-term" data-def="高低点依次抬高">趋势</dfn>不预测，只跟随。</p>
  <figure><img data-frame="#2" alt="讲师板书"><figcaption>板书</figcaption></figure>
</section>
<section class="k-slide">
  <h2>先判断</h2>
  <div class="k-quiz">
    <script type="application/json" class="k-quiz-data">{"question":"回撤力度逐次放大说明什么？","hint":"看前两次","options":[{"label":"趋势延续","ok":true,"feedback":"力度衰减才是延续"},{"label":"趋势结束","ok":false,"feedback":"再看一次"}]}</script>
  </div>
</section>
<section class="k-slide">
  <h2>实战</h2>
  <div class="k-replay" data-stock="600900">
    <script type="application/json" class="k-stops">[{"at":"2024-06-14","question":"这里该怎么做？","options":[{"label":"持有","ok":true,"feedback":"对"},{"label":"清仓","ok":false,"feedback":"不对"}],"reveal":"随后继续走高"}]</script>
  </div>
</section>
<section class="k-slide k-summary">
  <h2>带得走的判断</h2>
  <label><input type="checkbox"> 只在高低点同向抬高时做多</label>
  <figure class="k-sketch"><script type="application/json" class="k-sketch-data">{"path":[[10,80],[50,40],[90,20]]}</script><figcaption>示意</figcaption></figure>
</section>`

function page(inner: string, cls = ''): string {
  return `<section class="k-slide${cls ? ` ${cls}` : ''}"><h2>标题</h2>${inner}</section>`
}

function rulesOf(raw: string): string[] {
  return sanitizeDeckFragment(raw).problems.map((problem) => problem.rule)
}

test('合规的一叠页原样过：五种页型、组件、数据块与行情占位符都认', () => {
  const result = sanitizeDeckFragment(VALID)
  assert.deepEqual(result.problems, [])
  assert.equal(result.ok, true)
  assert.deepEqual(
    result.info.slides.map((slide) => slide.kind),
    ['cover', 'lecture', 'quiz', 'replay', 'summary'],
  )
  assert.deepEqual(result.info.unitIds, ['su_0123456789abcdef'])
  assert.deepEqual(result.info.stockCodes, ['600900'])
  assert.deepEqual(result.info.frameRefs, ['#2'])
  assert.equal(result.info.slides[1]?.title, '回撤力度逐次衰减')
  assert.equal(result.info.slides[1]?.visuals[0]?.kind, 'chart')
  assert.equal(result.info.slides[1]?.visuals[1]?.kind, 'frame')
  assert.equal(result.info.slides[2]?.quizzes[0]?.options.filter((option) => option.ok).length, 1)
  assert.equal(result.info.slides[3]?.replays[0]?.at, '2024-06-14')
})

test('清洗是幂等的：重建后的片段再过一遍逐字不变', () => {
  const once = sanitizeDeckFragment(VALID)
  const twice = sanitizeDeckFragment(once.html)
  assert.equal(twice.ok, true)
  assert.equal(twice.html, once.html)
})

test('文本与属性按 HTML 转义重建；数据块里的尖括号写成 JSON 转义', () => {
  const result = sanitizeDeckFragment(
    page('<p title="a &quot;b&quot;">a &lt; b &amp; c &gt; d</p>') +
      page('<div class="k-quiz"><script type="application/json" class="k-quiz-data">{"question":"x < y ?","options":[{"label":"<b>","ok":true,"feedback":"f"},{"label":"z","ok":false,"feedback":"g"}]}</script></div>'),
  )
  assert.equal(result.ok, true)
  assert.match(result.html, /a &lt; b &amp; c &gt; d/)
  assert.match(result.html, /title="a &quot;b&quot;"/)
  assert.match(result.html, /x \\u003c y/)
  assert.doesNotMatch(result.html, /<b>/)
})

test('可执行脚本、外链与内联样式一律拒', () => {
  assert.ok(rulesOf(page('<script>alert(1)</script>')).includes('tag'))
  assert.ok(rulesOf(page('<p onclick="x()">x</p>')).includes('attr'))
  assert.ok(rulesOf(page('<a href="https://example.com">x</a>')).includes('tag'), '<a> 不在白名单里')
  assert.ok(rulesOf(page('<img src="https://example.com/a.png" alt="a">')).includes('attr'))
  assert.ok(rulesOf(page('<p style="color:red">x</p>')).includes('attr'))
  assert.ok(rulesOf(page('<div id="x">y</div>')).includes('attr'))
  assert.ok(rulesOf(page('<h1>大标题</h1>')).includes('tag'))
  assert.ok(rulesOf(page('<iframe src="x"></iframe>')).includes('tag'))
})

test('结构：页外不放内容、页不嵌套、每页一个 h2 且在最前', () => {
  assert.ok(rulesOf('<p>页外的文字</p>').includes('structure'))
  assert.ok(rulesOf(`${page('')}<p>页外的文字</p>`).includes('structure'))
  assert.ok(rulesOf(page('<section class="k-slide"><h2>里</h2></section>')).includes('structure'))
  assert.ok(rulesOf('<section class="k-slide"><p>没有标题</p></section>').includes('structure'))
  assert.ok(rulesOf('<section class="k-slide"><p>标题不在最前</p><h2>标题</h2></section>').includes('structure'))
  assert.ok(rulesOf('<section class="k-slide"><h2>一</h2><h2>二</h2></section>').includes('structure'))
  assert.ok(rulesOf('<section class="k-slide"><h2>一</h2></section>').includes('structure') === false)
  assert.ok(rulesOf('<div class="k-slide"><h2>一</h2></div>').includes('structure'))
  assert.ok(rulesOf('').includes('structure'))
})

test('类名只认 k- / x- / is- 前缀', () => {
  assert.ok(rulesOf(page('<div class="card">x</div>')).includes('class'))
  assert.ok(rulesOf(page('<div class="k-card x-tight is-open">x</div>')).length === 0)
})

test('组件的必需件缺一不可', () => {
  assert.ok(rulesOf(page('<div class="k-quiz"><p>题面</p></div>')).includes('structure'))
  assert.ok(rulesOf(page('<div class="k-replay" data-stock="600900"></div>')).includes('structure'))
  assert.ok(rulesOf(page('<div class="k-replay"><script type="application/json" class="k-stops">[]</script></div>')).includes('structure'))
  assert.ok(rulesOf(page('<figure class="k-chart"><figcaption>x</figcaption></figure>')).includes('structure'))
  assert.ok(rulesOf(page('<figure class="k-sketch"><figcaption>x</figcaption></figure>')).includes('structure'))
  assert.ok(rulesOf(page('<dfn class="k-term">趋势</dfn>')).includes('structure'))
  assert.ok(rulesOf(page('<data class="k-val" data-date="2024-06-14">10</data>')).includes('structure'))
  assert.ok(rulesOf(page('<img data-frame="#1">')).includes('structure'))
  assert.ok(rulesOf(page('<img alt="有说明">')).includes('structure'))
})

test('数据块：形状、选项唯一正确、判断点日期、标注日期', () => {
  const quiz = (options: string): string =>
    page(`<div class="k-quiz"><script type="application/json" class="k-quiz-data">{"question":"q","options":${options}}</script></div>`)
  assert.ok(rulesOf(quiz('[{"label":"a","ok":true,"feedback":"f"},{"label":"b","ok":true,"feedback":"g"}]')).includes('json'))
  assert.ok(rulesOf(quiz('[{"label":"a","ok":false,"feedback":"f"},{"label":"b","ok":false,"feedback":"g"}]')).includes('json'))
  assert.ok(rulesOf(quiz('[{"label":"a","ok":true,"feedback":"f"}]')).includes('json'))
  assert.ok(rulesOf(quiz('[{"label":"a","ok":true,"feedback":"f"},{"label":"b","ok":false,"feedback":"g"}]')).length === 0)
  assert.ok(rulesOf(page('<div class="k-quiz"><script type="application/json" class="k-quiz-data">{不是 JSON}</script></div>')).includes('json'))
  assert.ok(
    rulesOf(
      page('<div class="k-replay" data-stock="600900"><script type="application/json" class="k-stops">[{"at":"2024/06/14","question":"q","options":[{"label":"a","ok":true,"feedback":"f"},{"label":"b","ok":false,"feedback":"g"}]}]</script></div>'),
    ).includes('json'),
  )
  assert.ok(
    rulesOf(
      page('<figure class="k-chart" data-stock="600900"><script type="application/json" class="k-anno">{"markers":[{"date":"6月14日"}]}</script><figcaption>x</figcaption></figure>'),
    ).includes('json'),
  )
  // 数据块必须落在对应组件里
  assert.ok(rulesOf(page('<script type="application/json" class="k-stops">[]</script>')).includes('structure'))
  assert.ok(rulesOf(page('<script type="application/json" class="k-quiz-data">{"options":[]}</script>')).includes('structure'))
})

test('行情占位符：HTML 文本与 JSON 字符串里都认，形状不对就退回', () => {
  assert.ok(rulesOf(page('<p>{{600900|2024-06-14|close}}</p>')).length === 0)
  assert.ok(rulesOf(page('<p>{{ 600900 | 2024-05-21 .. 2024-08-30 | range }}</p>')).length === 0)
  assert.ok(rulesOf(page('<p>{{600900|2024/06/14|close}}</p>')).includes('placeholder'))
  assert.ok(rulesOf(page('<p>{{60090|2024-06-14|close}}</p>')).includes('placeholder'))
  assert.ok(rulesOf(page('<p>{{600900|2024-06-14}}</p>')).includes('placeholder'))
  assert.ok(
    rulesOf(
      page('<div class="k-quiz"><script type="application/json" class="k-quiz-data">{"question":"收盘 {{600900|2024-06-14|close}} 元","options":[{"label":"a","ok":true,"feedback":"f"},{"label":"b","ok":false,"feedback":"g"}]}</script></div>'),
    ).length === 0,
  )
  assert.ok(
    rulesOf(
      page('<div class="k-quiz"><script type="application/json" class="k-quiz-data">{"question":"收盘 {{600900|6月14日|close}} 元","options":[{"label":"a","ok":true,"feedback":"f"},{"label":"b","ok":false,"feedback":"g"}]}</script></div>'),
    ).includes('placeholder'),
  )
})

test('data-* 只放行情、证据锚、关键帧与组件参数', () => {
  assert.ok(rulesOf(page('<p data-unit="su_0123456789abc">x</p>')).includes('data'))
  assert.ok(rulesOf(page('<p data-stock="60090">x</p>')).includes('data'))
  assert.ok(rulesOf(page('<p data-frame="#0">x</p>')).length === 0)
  assert.ok(rulesOf(page('<p data-onclick="x">y</p>')).includes('attr'))
  assert.ok(rulesOf(page('<p data-unit="su_0123456789abcdef">x</p>')).length === 0)
})

test('样式：只写在页与页之间，禁外链与老式表达式', () => {
  assert.ok(rulesOf(`${page('')}<style>.x-tight { color: #333; }</style>${page('')}`).length === 0)
  assert.ok(rulesOf(page('<style>.x-tight { color: #333; }</style>')).includes('structure'))
  assert.ok(rulesOf(`${page('')}<style>@import url("x.css");</style>`).includes('css'))
  assert.ok(rulesOf(`${page('')}<style>.x-tight { background: url(x.png); }</style>`).includes('css'))
  assert.ok(rulesOf(`${page('')}<style>.x-tight { width: expression(1); }</style>`).includes('css'))
  assert.ok(rulesOf(`${page('')}<style>@font-face { font-family: x; }</style>`).includes('css'))
  assert.ok(rulesOf(`${page('')}<style>@media (max-width: 600px) { .x-tight { color: #333; } }</style>`).length === 0)
})

test('体量：页数与片段字节有上限', () => {
  assert.ok(rulesOf(Array.from({ length: 20 }, () => page('')).join('')).length === 0)
  assert.ok(rulesOf(Array.from({ length: 21 }, () => page('')).join('')).includes('size'))
  const fat = page(`<p>${'字'.repeat(DECK_FRAGMENT_MAX_BYTES)}</p>`)
  assert.ok(rulesOf(fat).includes('size'))
})

test('退回清单逐条带规则、行号与改法', () => {
  const result = sanitizeDeckFragment('<p>页外的文字</p>')
  const text = formatDeckProblems(result.problems)
  assert.match(text, /^- \[structure\] 第 1 行/)
  assert.match(text, /→ /)
})

test('页版纯文本：一页一段，页首标页序与页型', () => {
  const text = deckTextOf(sanitizeDeckFragment(VALID).info)
  assert.match(text, /〔第 1 页 · 开场〕\n趋势是高低点同向抬高/)
  assert.match(text, /〔第 5 页 · 小结〕/)
  // 题目与选项不在正文摘录里（它们在课件清单里）
  assert.doesNotMatch(text, /回撤力度逐次放大说明什么/)
})

test('结构画像：措辞、标题、释义与换图不改；数字、锚、标的与数据块改了就变', () => {
  const profile = (raw: string): unknown => deckProfileOf(sanitizeDeckFragment(raw).info)
  const base = profile(VALID)
  const reworded = profile(VALID.replace('这一节只讲一件事', '这节课只说一件事').replace('<h2>先判断</h2>', '<h2>先想清楚</h2>').replace('data-def="高低点依次抬高"', 'data-def="高点与低点依次抬高"'))
  assert.deepEqual(reworded, base)
  const renumbered = profile(VALID.replace('这一节只讲一件事', '这一节只讲 3 件事'))
  assert.notDeepEqual(renumbered, base)
  const swapped = profile(VALID.replace('data-frame="#2"', 'data-frame="#1"'))
  assert.deepEqual(swapped, base, '换图不改结构')
  const reanchored = profile(VALID.replace('data-unit="su_0123456789abcdef"', 'data-unit="su_fedcba9876543210"'))
  assert.notDeepEqual(reanchored, base)
  const restocked = profile(VALID.replace('data-stock="600900" data-from', 'data-stock="000001" data-from'))
  assert.notDeepEqual(restocked, base)
  const requizzed = profile(VALID.replace('"ok":true,"feedback":"力度衰减才是延续"', '"ok":false,"feedback":"力度衰减才是延续"').replace('"ok":false,"feedback":"再看一次"', '"ok":true,"feedback":"再看一次"'))
  assert.notDeepEqual(requizzed, base)
})
