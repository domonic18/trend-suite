import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeSvg } from './svg-sanitizer'
import { SVG_ASPECT_MAX, SVG_ASPECT_MIN, SVG_MAX_BYTES, SVG_MAX_DEPTH, SVG_MAX_ELEMENTS, SVG_THEME_VARS } from '@trend-suite/contracts'

/**
 * 自由教学矢量图的清洗器（arch/06 §3.1）：模型自绘 SVG 必经本关才落库。
 * 红线一：任何 XSS 向量 100% 拦截——且不是「正则没匹配到就放过」，而是输出由
 *         白名单 AST 重新序列化，原文片段不可能活着进浏览器；
 * 红线二：颜色只认主题变量，保证深色主题下同样可读。
 */

const wrap = (inner: string, attrs = 'viewBox="0 0 720 320"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`

const ok = (raw: string) => {
  const result = sanitizeSvg(raw)
  assert.equal(result.ok, true, `应放行：${result.ok ? '' : result.reason}`)
  return result as Extract<typeof result, { ok: true }>
}

const rejected = (raw: string, pattern: RegExp) => {
  const result = sanitizeSvg(raw)
  assert.equal(result.ok, false, '应拒绝却放行了')
  assert.match((result as Extract<typeof result, { ok: false }>).reason, pattern)
}

// ---------------------------------------------------------------- XSS 向量

test('XSS：script 元素被剥离，输出里不留任何原文片段', () => {
  const result = ok(wrap('<script>alert(1)</script><rect x="0" y="0" width="10" height="10" fill="var(--p-pri)"/>'))
  assert.equal(result.svg.includes('script'), false)
  assert.equal(result.svg.includes('alert'), false)
  assert.ok(result.notes.some((note) => note.includes('script')))
})

test('XSS：on* 事件属性一律剥离（onload/onclick/onmouseover/onbegin）', () => {
  for (const attr of ['onload', 'onclick', 'onmouseover', 'onbegin', 'onfocus']) {
    const result = ok(wrap(`<rect ${attr}="alert(1)" x="0" y="0" width="10" height="10" fill="var(--p-pri)"/>`))
    assert.equal(result.svg.includes(attr), false, `${attr} 必须剥离`)
    assert.equal(result.svg.includes('alert'), false)
  }
})

test('XSS：foreignObject / iframe / embed / use / image / style 元素不在白名单', () => {
  for (const tag of ['foreignObject', 'iframe', 'embed', 'object', 'use', 'image', 'style', 'animate', 'set', 'a']) {
    const result = ok(wrap(`<${tag} href="https://evil.example/x"><text x="1" y="2">甲</text></${tag}>`))
    assert.equal(result.svg.includes(`<${tag}`), false, `<${tag}> 必须剥离`)
    assert.equal(result.svg.includes('evil.example'), false)
  }
})

test('XSS：style 属性与 <style> 里的 CSS 表达式进不来', () => {
  const styled = ok(wrap('<rect style="background:url(https://evil.example/x)" x="0" y="0" width="10" height="10" fill="var(--p-pri)"/>'))
  assert.equal(styled.svg.includes('style='), false)
  assert.equal(styled.svg.includes('evil.example'), false)
})

test('XSS：javascript: / data: / 外链属性值一律剥离', () => {
  const vectors = [
    '<a href="javascript:alert(1)">甲</a>',
    '<text x="1" y="2" fill="var(--p-ink)" font-family="url(https://evil.example)">甲</text>',
    '<rect x="0" y="0" width="10" height="10" fill="var(--p-pri)" transform="url(https://evil.example)"/>',
    '<text x="1" y="2" fill="var(--p-ink)" role="data:text/html,<script>">甲</text>',
  ]
  for (const inner of vectors) {
    const result = ok(wrap(inner))
    assert.equal(result.svg.includes('javascript:'), false)
    assert.equal(result.svg.includes('data:'), false)
    assert.equal(result.svg.includes('https://'), false)
    assert.equal(result.svg.includes('<script'), false)
  }
})

test('XSS：属性值里的引号与尖括号被转义，无法闭合属性再起标签', () => {
  const result = ok(wrap('<text x="1" y="2" aria-label="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" fill="var(--p-ink)">甲</text>'))
  assert.equal(result.svg.includes('<script'), false)
  assert.match(result.svg, /aria-label="&quot;&gt;&lt;script&gt;/)
})

test('XSS：实体编码的 javascript: 也被归一后拦下', () => {
  const result = ok(wrap('<a href="&#106;avascript&#58;alert(1)">甲</a>'))
  assert.equal(result.svg.includes('alert'), false)
  assert.equal(result.svg.includes('javascript'), false)
})

test('XSS：DOCTYPE / 外部实体声明直接拒（不解析 XXE）', () => {
  rejected('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + wrap('<text x="1" y="2">甲</text>'), /DOCTYPE/)
})

test('XSS：畸形标签（未闭合 / 闭合不匹配 / 多根元素）直接拒', () => {
  rejected('<svg viewBox="0 0 720 320"><g><text x="1" y="2">甲</text></svg>', /未闭合|不匹配/)
  rejected('<svg viewBox="0 0 720 320"><g><text x="1" y="2">甲</text>', /容器未闭合：<g>/)
  rejected('<svg viewBox="0 0 720 320"><text x="1" y="2">甲</g></svg>', /不匹配/)
  rejected('<svg viewBox="0 0 720 320"><text x="1" y="2">甲</text></svg><svg viewBox="0 0 1 1"/>', /一个根元素/)
  rejected('<svg viewBox="0 0 720 320"><rect x="0" y="0" width="10" height="10" fill="var(--p-pri)"/>截断尾字', /容器未闭合：<svg>/)
  rejected('<svg viewBox="0 0 720 320">', /容器未闭合：<svg>/)
  rejected('<div viewBox="0 0 720 320"><p>甲</p>', /容器未闭合：<div>/)
})

test('上游网关吞尾兜底：仅根 </svg> 缺失且全部子节点闭合时自动补齐并记 note，安全红线不放松', () => {
  const missingClose =
    '<svg viewBox="0 0 760 380" xmlns="http://www.w3.org/2000/svg"><defs><marker id="arr" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L8,3 L0,6 z" fill="var(--p-line)"/></marker></defs><g><rect x="20" y="24" width="720" height="60" fill="none" stroke="var(--p-line)"/><text x="380" y="62" font-size="20" fill="var(--p-ink)">盈亏归因</text></g>'
  const result = ok(missingClose)
  assert.equal(result.svg.endsWith('</svg>'), true)
  assert.ok(result.notes.some((note) => note.includes('</svg>')))

  // 自动闭合仍走完整清洗：硬编码颜色拒收、script 剥离。
  rejected('<svg viewBox="0 0 720 320"><rect x="0" y="0" width="10" height="10" fill="#ff0000"/>', /硬编码/)
  const xss = ok('<svg viewBox="0 0 720 320"><script>alert(1)</script><rect x="0" y="0" width="10" height="10" fill="var(--p-pri)"/>')
  assert.equal(xss.svg.includes('script'), false)
  assert.equal(xss.svg.endsWith('</svg>'), true)
})

// ---------------------------------------------------------------- 结构红线

test('结构：根元素必须是 svg，且必须带合法 viewBox', () => {
  rejected('<div viewBox="0 0 720 320"><text x="1" y="2">甲</text></div>', /根元素必须是 <svg>/)
  rejected('<svg xmlns="http://www.w3.org/2000/svg"><text x="1" y="2">甲</text></svg>', /viewBox/)
  rejected('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720"><text x="1" y="2">甲</text></svg>', /viewBox/)
  rejected('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 0"><text x="1" y="2">甲</text></svg>', /viewBox/)
})

test('结构：宽高比超出 0.4~4 的图在正文里不可读，直接拒', () => {
  rejected(wrap('<text x="1" y="2">甲</text>', `viewBox="0 0 720 ${Math.round(720 / (SVG_ASPECT_MIN - 0.05))}"`), /宽高比/)
  rejected(wrap('<text x="1" y="2">甲</text>', `viewBox="0 0 720 ${Math.round(720 / (SVG_ASPECT_MAX + 0.5))}"`), /宽高比/)
  ok(wrap('<text x="1" y="2">甲</text>', 'viewBox="0 0 720 180"'))
})

test('结构：体积、元素数、嵌套深度三道上限', () => {
  rejected(wrap(`<text x="1" y="2">${'甲'.repeat(SVG_MAX_BYTES)}</text>`), /体积/)
  rejected(wrap(Array.from({ length: SVG_MAX_ELEMENTS + 1 }, () => '<rect x="0" y="0" width="1" height="1" fill="var(--p-pri)"/>').join('')), /元素数/)
  const deep = Array.from({ length: SVG_MAX_DEPTH + 1 }, () => '<g>').join('') + '<text x="1" y="2">甲</text>' + '</g>'.repeat(SVG_MAX_DEPTH + 1)
  rejected(wrap(deep), /嵌套深度/)
})

test('结构：文字总量与单节点上限（示意图只标关键节点，不搬正文）', () => {
  rejected(wrap(`<text x="1" y="2">${'甲'.repeat(401)}</text>`), /单个文字节点/)
  const many = Array.from({ length: 11 }, () => `<text x="1" y="2">${'甲'.repeat(400)}</text>`).join('')
  rejected(wrap(many), /全图文字/)
})

test('结构：游离文本（不在 text/tspan/title/desc 下）被丢弃并记 note', () => {
  const result = ok(wrap('<g>这段字没有容器<text x="1" y="2">甲</text></g>'))
  assert.equal(result.svg.includes('这段字没有容器'), false)
  assert.ok(result.notes.some((note) => note.includes('游离文本')))
})

// ---------------------------------------------------------------- 双主题可读

test('颜色：硬编码颜色一律拒，并回可用主题变量清单', () => {
  for (const color of ['#ff0000', 'red', 'rgb(255,0,0)', 'hsl(0 100% 50%)']) {
    const result = sanitizeSvg(wrap(`<rect x="0" y="0" width="10" height="10" fill="${color}"/>`))
    assert.equal(result.ok, false, `${color} 必须拒`)
    const reason = (result as Extract<typeof result, { ok: false }>).reason
    assert.match(reason, /硬编码/)
    assert.match(reason, /var\(--p-ink\)/)
  }
})

test('颜色：none / transparent / currentColor / inherit 与本图 url(#id) 放行', () => {
  const result = ok(
    wrap(
      '<defs><linearGradient id="g1"><stop offset="0" stop-color="var(--p-pri)"/><stop offset="1" stop-color="var(--p-acc)"/></linearGradient></defs>' +
        '<rect x="0" y="0" width="10" height="10" fill="url(#g1)" stroke="currentColor"/>' +
        '<rect x="20" y="0" width="10" height="10" fill="none" stroke="inherit"/><rect x="40" y="0" width="10" height="10" fill="transparent"/>',
    ),
  )
  assert.match(result.svg, /fill="url\(#g1\)"/)
})

test('颜色：主题变量必须落在白名单内，否则拒', () => {
  for (const token of SVG_THEME_VARS) {
    ok(wrap(`<rect x="0" y="0" width="10" height="10" fill="var(${token})"/>`))
  }
  rejected(wrap('<rect x="0" y="0" width="10" height="10" fill="var(--p-not-a-token)"/>'), /不在白名单/)
})

test('颜色：url(#id) 指向本图不存在的 id 直接拒', () => {
  rejected(wrap('<rect x="0" y="0" width="10" height="10" fill="url(#missing)"/>'), /不存在/)
  rejected(wrap('<rect x="0" y="0" width="10" height="10" marker-end="url(#nope)"/>'), /不存在/)
})

test('双主题：text/tspan 缺 fill 时补主题墨色，根元素补默认字体族', () => {
  const result = ok(wrap('<text x="10" y="20">通道上沿</text>'))
  assert.match(result.svg, /<text[^>]*fill="var\(--p-ink\)"/)
  assert.match(result.svg, /font-family="system-ui/)
  assert.match(result.svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 720 320"/)
})

test('贴边文字：估宽越出 viewBox 的 <text> 改锚点收进画布；居中 / 在界内 / 坐标系带 transform 的不碰，并记 note', () => {
  const result = ok(
    wrap(
      '<text x="60" y="40" text-anchor="middle" font-size="14">多头趋势（高低点依次抬升）</text>' +
        '<text x="660" y="40" text-anchor="middle" font-size="14">空头趋势（高低点依次降低）</text>' +
        '<text x="360" y="300" text-anchor="middle" font-size="16">趋势示意图</text>' +
        '<text x="700" y="60" font-size="12">高位</text>' +
        '<text x="20" y="80" font-size="12">低位</text>' +
        '<g transform="translate(10 0)"><text x="60" y="100" text-anchor="middle" font-size="14">坐标变换下的标签</text></g>' +
        '<text x="60" y="120" text-anchor="middle" font-size="14" transform="rotate(10 60 120)">自带变换的标签</text>',
    ),
  )
  assert.ok(result.svg.includes('<text x="4" y="40" text-anchor="start" font-size="14" fill="var(--p-ink)">多头趋势（高低点依次抬升）</text>'), '左缘 middle → start 贴 x=4')
  assert.ok(result.svg.includes('<text x="716" y="40" text-anchor="end" font-size="14" fill="var(--p-ink)">空头趋势（高低点依次降低）</text>'), '右缘 middle → end 贴 x=716')
  assert.ok(result.svg.includes('<text x="360" y="300" text-anchor="middle" font-size="16" fill="var(--p-ink)">趋势示意图</text>'), '居中的不动')
  assert.ok(result.svg.includes('<text x="716" y="60" font-size="12" fill="var(--p-ink)" text-anchor="end">高位</text>'), 'start 越右界 → end，锚点补在末尾')
  assert.ok(result.svg.includes('<text x="20" y="80" font-size="12" fill="var(--p-ink)">低位</text>'), '界内 start 不动')
  assert.ok(result.svg.includes('<g transform="translate(10 0)"><text x="60" y="100" text-anchor="middle" font-size="14" fill="var(--p-ink)">'), '祖先带 transform 不碰')
  assert.ok(result.svg.includes('<text x="60" y="120" text-anchor="middle" font-size="14" transform="rotate(10 60 120)" fill="var(--p-ink)">'), '自身带 transform 不碰')
  assert.deepEqual(result.notes, ['已把 3 处贴边文字收进画布（估宽越出 viewBox 会被裁）'])
})

// ---------------------------------------------------------------- 属性白名单

test('属性：几何与路径类属性按形状校验，非法写法直接拒', () => {
  rejected(wrap('<rect x="abc" y="0" width="10" height="10" fill="var(--p-pri)"/>'), /必须是数字/)
  rejected(wrap('<path d="M0 0 L10 10; drop" fill="var(--p-pri)"/>'), /只能由路径命令与数字组成/)
  rejected(wrap('<polygon points="0,0 10,10 x" fill="var(--p-pri)"/>'), /只能由数字与逗号/)
  rejected(wrap('<g transform="rotate(10) translateX(5)"><text x="1" y="2">甲</text></g>'), /transform 只允许/)
  rejected(wrap('<text x="1" y="2" font-size="6" fill="var(--p-ink)">甲</text>'), /字号不小于 10/)
  rejected(wrap('<text x="1" y="2" opacity="2" fill="var(--p-ink)">甲</text>'), /0~1/)
})

test('属性：不在白名单的属性被剥离并记 note，输出里不留', () => {
  const result = ok(wrap('<rect id="r1" x="0" y="0" width="10" height="10" fill="var(--p-pri)" data-secret="x" class="c" tabindex="0"/>'))
  assert.equal(result.svg.includes('data-secret'), false)
  assert.equal(result.svg.includes('class='), false)
  assert.equal(result.svg.includes('tabindex'), false)
  assert.ok(result.notes.some((note) => note.includes('属性')))
  assert.match(result.svg, /id="r1"/)
})

test('属性：非根元素的 xmlns 被剥离（只归一根元素）', () => {
  const result = ok(wrap('<g xmlns="http://www.w3.org/2000/svg"><text x="1" y="2">甲</text></g>'))
  assert.equal(result.svg.match(/xmlns=/g)?.length, 1)
})

test('输出：原文中的注释与处理指令不进结果；CDATA 当文本走转义', () => {
  const result = ok(wrap('<!-- 注释 --><?xml-stylesheet href="https://evil.example/x"?><text x="1" y="2"><![CDATA[a < b & c]]></text>'))
  assert.equal(result.svg.includes('注释'), false)
  assert.equal(result.svg.includes('xml-stylesheet'), false)
  assert.match(result.svg, /a &lt; b &amp; c/)
})
