import { z } from 'zod/v4'
import { SVG_THEME_VARS } from './figures'
import type { KlineBar } from './market'

/**
 * 生成式互动课件 interactive-artifact（arch/06 §7.1 轨道 B / §11.1 沙箱安全护栏）。
 *
 * 双轨架构：声明式核心组件由 spec 驱动、数值由生成器复算；互动实验则由创意
 * 槽位写单文件 HTML/CSS/SVG/JS，在零信任 iframe（sandbox="allow-scripts" +
 * 严格 CSP）里运行。arch/03 方案的三条硬红线在此落成结构：
 *   事实接地——真实行情只经宿主注入的只读桥 window.__COURSEWARE__；合成 K 线与
 *             widget-data.ts 是同一份实现（ARTIFACT_GENERATOR_SRC，平价测试锁死）；
 *   安全隔离——CSP 落在重建的外壳里（模型文档改不到），screenArtifactHtml 在落库前
 *             把外联 / 存储 / 宿主触碰 / 自导航全部拦下，浏览器侧 CSP 再兜一层；
 *   隐私——桥没有任何学员数据上报通道（只有高度与主题两个宿主协议）。
 *
 * 模型永远不直接交 HTML 作工具入参：节 Agent 交实验脚本（brief），创意槽位按
 * 脚本生成 HTML（服务端 artifact-service），安检 + 语法校验通过才进 spec。
 */

// ---------------------------------------------------------------- 配额与沙箱常量

/** 单文件 HTML 字节上限（UTF-8；断言 artifactWithinSize 的判据）。 */
export const ARTIFACT_MAX_BYTES = 96_000
/** 每节互动实验上限（覆盖写按 key 幂等，arch/06 §12）。 */
export const ARTIFACTS_PER_SECTION_MAX = 4
/**
 * 实验脚本（design）字数上限：脚本越大，创意实现越容易超预算——强制思考的
 * 创意模型会在思考里起草代码，脚本与指令矛盾时必然烧光输出预算（arch/06 §12）。
 * 富内容块迭代放宽了篇幅纪律（控件数 / 主图数 / 行数不再硬限），但脚本与
 * `artifact.system` 两侧仍须同口径：这一侧放大，提示词那侧就不能再写「控件 ≤2」。
 */
export const ARTIFACT_DESIGN_MAX_CHARS = 1000

/** 沙箱 iframe 高度限幅（px）：桥上报经宿主 clamp 后生效。 */
export const ARTIFACT_HEIGHT_MIN = 180
export const ARTIFACT_HEIGHT_MAX = 1280
export const ARTIFACT_HEIGHT_INITIAL = 320

/**
 * 严格 CSP：脚本与样式只许内联、图片只许 data:、禁一切外联与表单提交。
 * 由 assembleArtifactDoc 写进外壳 <head> 第一位——模型文档里不可能出现 <meta>。
 */
export const ARTIFACT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"

/** 沙箱内可用的主题变量：双主题族（SVG_THEME_VARS）+ 字体/圆角/阴影 + 课程级 --c-*。 */
export const ARTIFACT_THEME_VARS = [
  ...SVG_THEME_VARS,
  '--k-grid',
  '--k-label',
  '--p-font-sans',
  '--p-font-mono',
  '--p-sh-sm',
  '--r-panel',
  '--r-ctrl',
  '--c-bg',
  '--c-bg-soft',
  '--c-tint',
  '--c-line-acc',
  '--c-ink',
  '--c-pri',
  '--c-pri-deep',
  '--c-pri-soft',
] as const

// ---------------------------------------------------------------- 实验脚本（brief）

/**
 * 节 Agent 交给 write_interactive_artifact 的实验脚本：只描述「学员做什么、看到什么、
 * 引用哪些真实数据」，不含任何 HTML——HTML 由创意槽位按脚本生成。
 * key 允许大小写与下划线输入，服务端 normalizeArtifactKey 归一后落库。
 */
export const interactiveArtifactBrief = z.object({
  key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/),
  title: z.string().min(1).max(40),
  citations: z.array(z.string().regex(/^su_[0-9a-f]{16}$/)).min(1),
  goal: z.string().min(1).max(300),
  design: z.string().min(1).max(ARTIFACT_DESIGN_MAX_CHARS),
  stockCodes: z.array(z.string().regex(/^\d{6}$/)).max(3).optional(),
  sizeHint: z.enum(['compact', 'medium', 'tall']).optional(),
})
export type InteractiveArtifactBrief = z.infer<typeof interactiveArtifactBrief>

export const artifactBriefList = z.object({
  artifacts: z.array(interactiveArtifactBrief).min(1).max(ARTIFACTS_PER_SECTION_MAX),
})
export type ArtifactBriefList = z.infer<typeof artifactBriefList>

/** 覆盖键归一化：小写、下划线转连字符；与 widget_specs.code_check 的正则同口径。 */
export function normalizeArtifactKey(key: string): string {
  return key.trim().toLowerCase().replace(/_/g, '-')
}

// ---------------------------------------------------------------- 静态安检（落库前）

const SCRIPT_FORBIDDEN: [RegExp, string][] = [
  [/\bfetch\s*\(/g, 'fetch()——沙箱禁网，数据只能读 window.__COURSEWARE__'],
  [/\bXMLHttpRequest\b/g, 'XMLHttpRequest——沙箱禁网'],
  [/\bWebSocket\b/g, 'WebSocket——沙箱禁网'],
  [/\bEventSource\b/g, 'EventSource——沙箱禁网'],
  [/\bsendBeacon\s*\(/g, 'sendBeacon——沙箱禁网'],
  [/\beval\s*\(/g, 'eval()——不允许动态执行代码'],
  [/\bFunction\s*\(/g, 'Function()——不允许动态执行代码'],
  [/\bimport\s*\(/g, 'import()——不允许动态加载模块（代码全部内联）'],
  [/\bsetTimeout\s*\(\s*["'`]/g, 'setTimeout 不允许字符串脚本——请传函数'],
  [/\bsetInterval\s*\(\s*["'`]/g, 'setInterval 不允许字符串脚本——请传函数'],
  [/\bdocument\s*\.\s*cookie\b/g, 'document.cookie——沙箱无 Cookie'],
  [/\blocalStorage\b/g, 'localStorage——沙箱无持久化存储'],
  [/\bsessionStorage\b/g, 'sessionStorage——沙箱无持久化存储'],
  [/\bindexedDB\b/g, 'indexedDB——沙箱无持久化存储'],
  [/\bwindow\s*\.\s*(parent|top)\b/g, 'window.parent/top——禁止触碰宿主页面'],
  [/\b(parent|top)\s*\.\s*(document|location|postMessage|frames|frameElement)\b/g, 'parent/top——禁止触碰宿主页面'],
  [/\bframeElement\b/g, 'frameElement——禁止触碰宿主页面'],
  [/\bpostMessage\b/g, 'postMessage 由宿主桥接管（高度/主题）——模型代码不要直接调用'],
  [/\bwindow\s*\.\s*open\s*\(/g, 'window.open——不允许弹窗'],
  [/\blocation\s*\.\s*(href|pathname|search|hash)\s*=[^=]/g, 'location 写入——实验不得跳转页面（交互用按钮事件驱动）'],
  [/\blocation\s*\.\s*(assign|replace)\s*\(/g, 'location.assign/replace——实验不得跳转页面'],
  [/\blocation\s*=[^=]/g, 'location 写入——实验不得跳转页面'],
]

const CSS_FORBIDDEN: [RegExp, string][] = [
  [/@import\b/gi, '@import——样式必须内联'],
  [/expression\s*\(/gi, 'CSS expression() 不允许'],
  [/\bbehavior\s*:/gi, 'CSS behavior 不允许'],
  [/\bbinding\s*:/gi, 'CSS binding 不允许'],
  [/url\s*\(\s*(['"]?)(?!#|data:)/gi, 'url() 只允许本图 #id 或 data: 内联资源——不允许外链'],
  [/https?:\/\//gi, '样式里不允许外链——资源必须内联（data:）'],
]

const FORBIDDEN_TAGS = /<\s*(link|iframe|object|embed|base|meta|form|frame|applet)\b/gi
const ON_ATTR = /\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
const STYLE_ATTR = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
const XMLNS_ATTR = /\sxmlns(?::[a-z]+)?\s*=\s*(?:"[^"]*"|'[^']*')/gi
const EXTERNAL_URL = /https?:\/\/[^\s"'<>)]+/gi
const PROTOCOL_RELATIVE = /["'`(=]\s*\/\/[^\s"'`)<>=]+/g
const HREF_ATTR = /\bhref\s*=\s*(["'])(.*?)\1/gis
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1
  return line
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;|&newline;/gi, '')
}

function blankOut(text: string, re: RegExp): string {
  return text.replace(re, (match) => ' '.repeat(match.length))
}

/**
 * 静态安检（arch/06 §11.1）：按段落分段扫——<script> 正文与 on* 属性按 JS 原文扫
 * （保守：注释里出现也拦，反馈会告诉模型删哪一行）；标签/属性/散文先剥 HTML 注释再扫
 * （散文里提到 fetch( 不算违规，但「注释开头伪装后接活代码」会被剥注释逻辑识破）；
 * <style> 与 style="" 按 CSS 规则扫。返回带「第 N 行：」定位的问题清单，空数组 = 通过。
 */
export function screenArtifactHtml(html: string): string[] {
  const issues: { line: number; text: string }[] = []
  const push = (line: number, text: string) => issues.push({ line, text })

  const bytes = byteLength(html)
  if (bytes > ARTIFACT_MAX_BYTES) {
    push(1, `全文 ${bytes} 字节超过上限 ${ARTIFACT_MAX_BYTES} 字节——请精简样式与脚本`)
  }

  const scanScript = (code: string, base: number) => {
    for (const [re, why] of SCRIPT_FORBIDDEN) {
      for (const match of code.matchAll(re)) push(lineOf(html, base + match.index), `${why}（发现 ${match[0].trim()}）`)
    }
  }
  const scanCss = (css: string, base: number) => {
    for (const [re, why] of CSS_FORBIDDEN) {
      for (const match of css.matchAll(re)) push(lineOf(html, base + match.index), `${why}（发现 ${match[0].trim()}）`)
    }
  }
  const scanMarkup = (segment: string, base: number) => {
    const stripped = blankOut(segment, HTML_COMMENT)
    for (const match of stripped.matchAll(FORBIDDEN_TAGS)) {
      push(lineOf(html, base + match.index), `<${match[1]}> 标签不允许（外壳由宿主重建：CSP/编码/视口一律不归实验管）`)
    }
    for (const match of stripped.matchAll(ON_ATTR)) {
      const body = match[1] ?? match[2] ?? ''
      scanScript(body, base + match.index + match[0].indexOf(body))
    }
    for (const match of stripped.matchAll(STYLE_ATTR)) {
      const body = match[1] ?? match[2] ?? ''
      scanCss(body, base + match.index + match[0].indexOf(body))
    }
    for (const match of stripped.matchAll(HREF_ATTR)) {
      const value = (match[2] ?? '').trim()
      if (!value.startsWith('#') && !value.startsWith('data:')) {
        push(lineOf(html, base + match.index), `链接只能用 # 锚点或 data: 内联资源，不允许跳转页面（发现 href="${value}"）`)
      }
    }
    const noXmlns = blankOut(stripped, XMLNS_ATTR)
    for (const match of noXmlns.matchAll(EXTERNAL_URL)) {
      push(lineOf(html, base + match.index), `外链 ${match[0]} 不允许——资源必须内联（data: 或内联 SVG）`)
    }
    for (const match of noXmlns.matchAll(PROTOCOL_RELATIVE)) {
      push(lineOf(html, base + match.index), `协议相对外链 ${match[0].trim()} 不允许——资源必须内联`)
    }
    const jsScheme = /\bj\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/gi
    for (const match of decodeEntities(stripped).matchAll(jsScheme)) {
      push(lineOf(html, base + match.index), 'javascript: 伪协议不允许')
    }
  }

  const blockRe = /<\s*(script|style)\b([^>]*)>([\s\S]*?)(?:<\s*\/\s*\1\s*>|$)/gi
  let cursor = 0
  for (const match of html.matchAll(blockRe)) {
    const open = match.index
    scanMarkup(html.slice(cursor, open), cursor)
    const [full, tag, attrs, body] = match as unknown as [string, string, string, string, number?]
    const bodyBase = open + full.indexOf('>') + 1
    if (tag.toLowerCase() === 'script') {
      if (/\b(src|href)\s*=/i.test(attrs)) push(lineOf(html, open), '外部脚本不允许——所有代码必须内联在本文件的 <script> 里')
      if (/\btype\s*=\s*["']?module/i.test(attrs)) push(lineOf(html, open), '<script type="module"> 不允许——请用普通 <script>，不要 import/export')
      scanScript(body, bodyBase)
    } else {
      scanCss(body, bodyBase)
    }
    cursor = open + full.length
  }
  scanMarkup(html.slice(cursor), cursor)

  issues.sort((a, b) => a.line - b.line)
  const MAX_ISSUES = 12
  const listed = issues.slice(0, MAX_ISSUES).map((issue) => `第 ${issue.line} 行：${issue.text}`)
  if (issues.length > MAX_ISSUES) listed.push(`（另有 ${issues.length - MAX_ISSUES} 处同类问题，请一并修正）`)
  return listed
}

// ---------------------------------------------------------------- 产出提取

/**
 * 从创意模型的纯文本产出里提取 HTML：优先 Markdown 围栏块；否则从第一个结构性
 * 标签起到 </html>（或最后一个 >）。取不到返回 null（调用方据此带反馈重试）。
 */
export function extractArtifactHtml(text: string): string | null {
  const fenced = /```(?:[a-z]+)?[ \t]*\r?\n([\s\S]*?)```/i.exec(text)
  const candidate = (fenced ? fenced[1]! : text).trim()
  const start = candidate.search(
    /<!doctype\s+html|<html\b|<(div|section|main|article|aside|header|footer|nav|span|p|pre|canvas|table|ul|ol|li|button|input|label|select|h[1-6]|svg|style|script|template)\b/i,
  )
  if (start < 0) return null
  const closeHtml = /<\/html\s*>/i.exec(candidate.slice(start))
  const end = closeHtml ? start + closeHtml.index + closeHtml[0].length : candidate.lastIndexOf('>') + 1
  const html = candidate.slice(start, end).trim()
  return /<[a-z][^>]*>/i.test(html) ? html : null
}

// ---------------------------------------------------------------- 同源生成器与沙箱桥

/**
 * generateBars 及其依赖的**逐字 JS 源码**（widget-data.ts 的同名实现闭包成串，
 * .toString() 拿不到）——注入沙箱桥，让实验里的示意 K 线与服务端复算逐字节一致。
 * test/artifact.test.ts 用 node:vm 跑这段源码与 import 的实现对比，漂移即红。
 */
export const ARTIFACT_GENERATOR_SRC = `var GENERATORS = ['uptrend', 'downtrend', 'range', 'uptrend-platform', 'downtrend-platform'];
var PLATFORM_SEGMENT_RATIO = 0.6;
var START_PRICE = 100;
var DRIFT = 0.01;
var RANGE_AMPLITUDE = 0.03;
var NOISE_TREND = 0.004;
var NOISE_RANGE = 0.001;
var WICK = 0.0025;
var VOLUME_BASE = 100000;
function mulberry32(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    var t = Math.imul(a ^ (a >>> 15), a | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function barDates(count) {
  var out = [];
  var day = Date.UTC(2020, 0, 2);
  while (out.length < count) {
    var date = new Date(day);
    var weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6) out.push(date.toISOString().slice(0, 10));
    day += 86400000;
  }
  return out;
}
function targetPrice(generator, i, count, phase) {
  var platformAt = Math.floor(count * PLATFORM_SEGMENT_RATIO);
  switch (generator) {
    case 'uptrend':
      return START_PRICE * Math.pow(1 + DRIFT, i);
    case 'downtrend':
      return START_PRICE * Math.pow(1 - DRIFT, i);
    case 'range':
      return START_PRICE * (1 + RANGE_AMPLITUDE * Math.sin((2 * Math.PI * i) / (count / 2) + phase));
    case 'uptrend-platform':
      return i < platformAt
        ? START_PRICE * Math.pow(1 + DRIFT, i)
        : START_PRICE * Math.pow(1 + DRIFT, platformAt - 1);
    case 'downtrend-platform':
      return i < platformAt
        ? START_PRICE * Math.pow(1 - DRIFT, i)
        : START_PRICE * Math.pow(1 - DRIFT, platformAt - 1);
  }
}
function round2(value) {
  return Math.round(value * 100) / 100;
}
function generateBars(generator, seed, count) {
  var rnd = mulberry32(seed);
  var phase = rnd() * Math.PI * 2;
  var dates = barDates(count);
  var noiseAmp = generator === 'range' ? NOISE_RANGE : NOISE_TREND;
  var bars = [];
  var prevClose = START_PRICE;
  for (var i = 0; i < count; i += 1) {
    var target = targetPrice(generator, i, count, phase);
    var close = target * (1 + (rnd() * 2 - 1) * noiseAmp);
    var open = i === 0 ? close * (1 - WICK) : prevClose;
    var high = Math.max(open, close) * (1 + WICK);
    var low = Math.min(open, close) * (1 - WICK);
    var volume = Math.round(VOLUME_BASE * (0.6 + 0.8 * rnd()));
    bars.push({ d: dates[i], o: round2(open), h: round2(high), l: round2(low), c: round2(close), v: volume });
    prevClose = close;
  }
  return bars;
}`

/** 沙箱里可读的真实案例股行情（宿主按 spec.stockCodes 取数注入；bars 不入 spec）。 */
export type CoursewareStock = { code: string; name?: string | undefined; bars: readonly KlineBar[] }

/**
 * 沙箱桥（arch/06 §11.1）的**逐字 JS 源码**：与 ARTIFACT_GENERATOR_SRC 同处一个
 * IIFE 作用域（generateBars / GENERATORS 是自由名），由 assembleArtifactDoc 拼进
 * 外壳、在正文之前执行。只做三件事：挂只读 window.__COURSEWARE__、ResizeObserver
 * 上报高度（≥1px 变化经 rAF 节流）、监听 artifact:theme 同步主题。
 *
 * 不写成真函数再 .toString()：编译器会改写函数体——import 引用被改名成
 * `import_x.GENERATORS`、keepNames 给内部函数注入 `__name(...)` 辅助调用，嵌入
 * 沙箱即 ReferenceError。逐字源码串对 tsx / Next 的编译零依赖；
 * test/artifact.test.ts 在 node:vm 空上下文里跑它验证「只用 data 与浏览器全局」。
 */
export const ARTIFACT_BRIDGE_SRC = `function installCoursewareBridge(data) {
  var g = globalThis;
  var root = g.document.documentElement;
  var currentTheme = data.theme;
  function applyTheme(theme, vars) {
    currentTheme = theme;
    root.setAttribute('data-theme', theme);
    for (var name in vars) {
      var value = vars[name];
      if (value !== undefined) root.style.setProperty(name, value);
    }
  }
  function sandboxGenerateBars(generator, seed, count) {
    if (GENERATORS.indexOf(generator) < 0) throw new Error('未知生成器 ' + generator + '，可用：' + GENERATORS.join(' / '));
    return generateBars(generator, seed, count);
  }
  applyTheme(data.theme, data.vars);
  var api = {
    version: 1,
    stocks: data.stocks,
    vars: data.vars,
    GENERATORS: GENERATORS.slice(),
    generateBars: sandboxGenerateBars
  };
  Object.defineProperty(api, 'theme', {
    get: function () { return currentTheme; },
    enumerable: true
  });
  g.__COURSEWARE__ = Object.freeze(api);
  var lastHeight = -1;
  var frame = 0;
  function report() {
    frame = 0;
    var height = Math.ceil(root.getBoundingClientRect().height);
    if (!Number.isFinite(height) || height < 1 || height === lastHeight) return;
    lastHeight = height;
    g.parent.postMessage({ type: 'artifact:resize', height: height }, '*');
  }
  function schedule() {
    if (!frame) frame = g.requestAnimationFrame(report);
  }
  var observer = new g.ResizeObserver(schedule);
  observer.observe(g.document.body);
  g.addEventListener('load', schedule);
  g.addEventListener('message', function (event) {
    var msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.type !== 'artifact:theme') return;
    if (typeof msg.theme !== 'string' || !msg.vars || typeof msg.vars !== 'object') return;
    applyTheme(msg.theme, msg.vars);
  });
  schedule();
}`

// ---------------------------------------------------------------- 外壳组装

/** 重置宿主继承链上的高度/滚动设定，让 html 盒高随内容自适应（桥据此上报）。 */
const ARTIFACT_RESET_CSS =
  'html,body{height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important;}'

const MODEL_STYLE_BLOCK = /<\s*style\b[^>]*>([\s\S]*?)(?:<\s*\/\s*style\s*>|$)/gi
const MODEL_SCRIPT_BLOCK = /<\s*script\b[^>]*>([\s\S]*?)(?:<\s*\/\s*script\s*>|$)/gi

function splitModelHtml(html: string): { styles: string[]; scripts: string[]; bodyAttrs: string; markup: string } {
  const styles: string[] = []
  const scripts: string[] = []
  let markup = html
    .replace(MODEL_SCRIPT_BLOCK, (_, body: string) => {
      scripts.push(body)
      return ''
    })
    .replace(MODEL_STYLE_BLOCK, (_, body: string) => {
      styles.push(body)
      return ''
    })
  const bodyAttrMatch = /<body\b([^>]*)>/i.exec(markup)
  const bodyAttrs = bodyAttrMatch ? bodyAttrMatch[1]!.trim() : ''
  markup = markup
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<\/?\s*html\b[^>]*>/gi, '')
    .replace(/<\/?\s*head\b[^>]*>/gi, '')
    .replace(/<\/?\s*body\b[^>]*>/gi, '')
    .replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .trim()
  return { styles, scripts, bodyAttrs, markup }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;')
}

/** 桥数据的 JSON 只会落在 <script> 里：转义 < 与行分隔符，杜绝 </script> 逃逸。 */
export function serializeBridgeData(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * 组装沙箱文档：**外壳由宿主重建**——CSP 永远第一位、编码与视口紧随、重置样式与
 * 主题变量、只读桥脚本在正文之前、模型的 <style> 与正文、模型全部 <script> 挪到
 * 正文之后（保序，顶层 DOM 查询即刻可用）。模型的 <html>/<head>/<meta>/<title> 一律丢弃。
 */
export function assembleArtifactDoc(input: {
  html: string
  title: string
  theme: string
  vars: Record<string, string>
  stocks: CoursewareStock[]
}): string {
  const parts = splitModelHtml(input.html)
  const data = serializeBridgeData({ theme: input.theme, vars: input.vars, stocks: input.stocks })
  const varsCss = Object.entries(input.vars)
    .map(([name, value]) => `${name}:${value};`)
    .join('')
  const bridge = `(function (data) {\n${ARTIFACT_GENERATOR_SRC}\n${ARTIFACT_BRIDGE_SRC}\ninstallCoursewareBridge(data)\n})(${data})`
  return [
    '<!DOCTYPE html>',
    `<html lang="zh-CN" data-theme="${escapeAttr(input.theme)}">`,
    '<head>',
    `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(input.title)}</title>`,
    `<style>${ARTIFACT_RESET_CSS}</style>`,
    `<style>:root{${varsCss}}</style>`,
    '</head>',
    '<body>',
    `<script>${bridge}</script>`,
    ...parts.styles.map((css) => `<style>${css}</style>`),
    parts.bodyAttrs ? `<div ${parts.bodyAttrs}>` : '',
    parts.markup,
    parts.bodyAttrs ? '</div>' : '',
    ...parts.scripts.map((js) => `<script>${js}</script>`),
    '</body>',
    '</html>',
    '',
  ]
    .filter((line) => line.length > 0)
    .join('\n')
}
