import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { test } from 'node:test'
import { join, relative } from 'node:path'

/**
 * 控制台前端纪律守卫（docs/standard/02控制台前端界面规范.md）。
 *
 * 每条都是棘轮：基线只许缩、不许涨。清掉一项就把那一项从基线里删掉，
 * 删掉之后它就再也不能回来。
 */

const root = process.cwd() // node --test 从 apps/cloud 起

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const rel = (file: string) => relative(root, file)
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const lineCount = (text: string) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0)

/** src 下全部 ts / tsx（含测试；判断「类是否还有引用」时要宁松勿紧）。 */
const ALL_SOURCES = walk(join(root, 'src')).filter((file) => /\.tsx?$/.test(file))
const SOURCE_CORPUS = ALL_SOURCES.map((file) => readFileSync(file, 'utf8')).join('\n')
/** 业务源码（不含测试）。 */
const CODE = ALL_SOURCES.filter((file) => !/\.test\.tsx?$/.test(file)).map(rel)
const BROWSER_CODE = CODE.filter((file) => file.startsWith('src/features/') || file.startsWith('src/components/'))

const HEX_COLOR = /#[0-9a-fA-F]{3,8}\b/

/** 允许写死 hex 的文件与各自允许的值（canvas 兜底色，没有 CSS 变量可读）。 */
const HEX_BASELINE: Record<string, readonly string[]> = {
  'src/features/courseware/ui/KlineChart.tsx': ['#8b94a9', '#fff'],
}

/** 允许直接 fetch 的文件（统一请求层 + SSE 流式对话）。 */
const FETCH_ALLOWED = ['src/features/lib/http.ts', 'src/features/agent-chat/api.ts']

/** 仍在手写原生表单 / 表格元素的文件（逐步迁到 ui 原语与 kit 复合件）。 */
const RAW_ELEMENT_BASELINE = [
  'src/features/agent-chat/AgentChat.tsx',
  'src/features/pipeline/ui/MaterialUploader.tsx',
  'src/features/production/ui/editor/Inspector.tsx',
]
const RAW_ELEMENT = /<(table|thead|tbody|tr|th|td|input(?![\s/>][^>]*type="file")|select|textarea|dialog)[\s/>]/

/** 超过 450 行的文件及其当前行数（只许变短）。 */
const MAX_FILE_LINES = 450
const LONG_FILE_BASELINE: Record<string, number> = {
  'src/features/production/ui/AppendMaterialDialog.tsx': 465,
  'src/features/production/ui/ProductionWorkspace.tsx': 319,
  'src/features/production/ui/editor/Inspector.tsx': 567,
}

/** src/app/styles/*.css 总行数预算（全局样式只许缩）。 */
const STYLES_LINE_BUDGET = 680

const STYLE_FILES = walk(join(root, 'src/app/styles')).filter((file) => file.endsWith('.css'))

type StyleClass = { files: Set<string>; standalone: boolean }
const STYLE_CLASSES = new Map<string, StyleClass>()
for (const file of STYLE_FILES) {
  const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1]!.trim()
    const classes = [...selector.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)].map((item) => item[1]!)
    if (classes.length === 0) continue
    // 单类选择器：去掉伪元素 / 伪类后只剩一个类名，没有组合符、属性与括号
    const standalone = classes.length === 1 && !/[\s>+~,[\]()]/.test(selector.replace(/::?[A-Za-z-]+(\([^)]*\))?/g, ''))
    for (const name of classes) {
      const entry = STYLE_CLASSES.get(name) ?? { files: new Set<string>(), standalone: true }
      entry.files.add(rel(file))
      if (!standalone) entry.standalone = false
      STYLE_CLASSES.set(name, entry)
    }
  }
}
const STANDALONE_CLASSES = [...STYLE_CLASSES].filter(([, entry]) => entry.standalone).map(([name]) => name)

const classRef = (name: string) => new RegExp(`(^|[^A-Za-z0-9_-])${name.replace(/-/g, '\\-')}([^A-Za-z0-9_-]|$)`)

/** 文件里 className 出现的类名（字符串字面量与模板字面量）。 */
function classNamesIn(source: string): Set<string> {
  const names = new Set<string>()
  const patterns = [/className="([^"]*)"/g, /className=\{'([^']*)'\}/g, /className=\{`([^`]*)`\}/g]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      for (const token of match[1]!.split(/\s+/)) if (token) names.add(token)
    }
  }
  return names
}

function globalClassesUsed(source: string): string[] {
  return [...classNamesIn(source)].filter((name) => STANDALONE_CLASSES.includes(name)).sort()
}

/** 已迁到 kit 复合件层的页面：运营台路由页 + 八个运营域切片。 */
const OPS_PAGE = /^src\/app\/\(console\)\/ops\/|^src\/features\/(accounts|agent-tools|market|mcp|models|observability|prompts|publish)\//
const OPS_FILES = CODE.filter((file) => OPS_PAGE.test(file))
/** 已迁到 kit 复合件层的工作台分区（每迁完一块就往这里加一块）。 */
const WORKBENCH_MIGRATED = [
  /^src\/features\/pipeline\/ui\//,
  /^src\/features\/content\/ui\/(CourseList|CourseSwitcher|AssetPickerDialog|NewCoursePanel|CoursesProvider|OutlineStage|OutlineTree|OutlineSkeleton|PlanFacts|PlanWorkspace|PlanPanel)\.tsx$/,
  /^src\/features\/content\/ui\/useOutlineDraft\.ts$/,
  /^src\/features\/production\/ui\/(ProductionWorkspace|ProductionStudio|AppendMaterialDialog)\.tsx$/,
  /^src\/features\/production\/ui\/(quality|readiness)\//,
  /^src\/features\/courseware\/ui\/WorkspaceShell\.tsx$/,
  /^src\/features\/agent-chat\/[^/]+\.tsx$/,
  /^src\/features\/shell\/[^/]+\.tsx$/,
  /^src\/features\/courseware\/ui\/(DslRenderer|DocProse|DocBlocks|EditableSeg|SectionPreview|UnitAnchorCard|AnnotationCard|FigureCard|ClipCard|StockAnchor|KlineChart|ThemePicker|CoverDialog)\.tsx$/,
]
const WORKBENCH_FILES = CODE.filter((file) => WORKBENCH_MIGRATED.some((pattern) => pattern.test(file)))
const KIT_FILES = CODE.filter((file) => file.startsWith('src/components/kit/'))

test('浏览器代码不写死 hex 色（基线文件只许留 canvas 兜底值）', () => {
  const offenders: string[] = []
  for (const file of BROWSER_CODE) {
    const source = read(file)
    const hexes = [...source.matchAll(new RegExp(HEX_COLOR, 'g'))].map((match) => match[0])
    if (hexes.length === 0) continue
    const allowed = HEX_BASELINE[file]
    if (!allowed) {
      offenders.push(file)
      continue
    }
    const extra = [...new Set(hexes)].filter((hex) => !allowed.includes(hex))
    if (extra.length > 0) offenders.push(`${file}（多出 ${extra.join(' ')}）`)
  }
  assert.deepEqual(offenders, [], `以下文件写死了 hex 色（改用语义 token）：${offenders.join(', ')}`)
  const stale = Object.keys(HEX_BASELINE).filter((file) => !HEX_COLOR.test(read(file)))
  assert.deepEqual(stale, [], 'hex 基线已失效（文件已无线索），从 HEX_BASELINE 删除')
})

test('请求只走统一 http 层（fetch 只许出现在白名单文件）', () => {
  const offenders = BROWSER_CODE.filter((file) => /\bfetch\(/.test(read(file)) && !FETCH_ALLOWED.includes(file))
  assert.deepEqual(offenders, [], `以下文件直接调用了 fetch（改用 features/lib/http.ts）：${offenders.join(', ')}`)
})

test('features 不再新增手写原生表单 / 表格元素', () => {
  const offenders = CODE.filter(
    (file) => file.startsWith('src/features/') && file.endsWith('.tsx') && RAW_ELEMENT.test(read(file)),
  ).filter((file) => !RAW_ELEMENT_BASELINE.includes(file))
  assert.deepEqual(offenders, [], `以下文件手写了原生元素（改用 ui 原语 / kit 复合件）：${offenders.join(', ')}`)
})

test('页面文件不超过 450 行（基线文件只许变短）', () => {
  const grown: string[] = []
  for (const [file, budget] of Object.entries(LONG_FILE_BASELINE)) {
    const lines = lineCount(read(file))
    if (lines > budget) grown.push(`${file}（${lines} > ${budget}）`)
  }
  assert.deepEqual(grown, [], `以下文件变长了（拆成子组件 / 纯函数）：${grown.join(', ')}`)
  const offenders = BROWSER_CODE.filter((file) => {
    const lines = lineCount(read(file))
    return lines > MAX_FILE_LINES && !(file in LONG_FILE_BASELINE)
  })
  assert.deepEqual(offenders, [], `以下文件超过 ${MAX_FILE_LINES} 行：${offenders.join(', ')}`)
  const stale = Object.entries(LONG_FILE_BASELINE)
    .filter(([file, budget]) => lineCount(read(file)) < budget)
    .map(([file]) => file)
  assert.deepEqual(stale, [], '行数基线已收紧（文件变短），把基线同步调小')
})

test('全局样式总行数只许缩', () => {
  const total = STYLE_FILES.reduce((sum, file) => sum + lineCount(readFileSync(file, 'utf8')), 0)
  assert.ok(total <= STYLES_LINE_BUDGET, `src/app/styles/*.css 共 ${total} 行，超过预算 ${STYLES_LINE_BUDGET} 行`)
})

test('全局样式里没有没人引用的独立类', () => {
  const dead = STANDALONE_CLASSES.filter((name) => !classRef(name).test(SOURCE_CORPUS)).sort()
  assert.deepEqual(dead, [], `以下全局类已无人引用，从样式文件里删掉：${dead.join(', ')}`)
})

test('kit 复合件：不写死 hex、不用全局类、不超过 450 行', () => {
  const hex = KIT_FILES.filter((file) => HEX_COLOR.test(read(file)))
  assert.deepEqual(hex, [], `kit 复合件写死了 hex 色：${hex.join(', ')}`)
  const globalClass = KIT_FILES.filter((file) => globalClassesUsed(read(file)).length > 0)
  assert.deepEqual(globalClass, [], `kit 复合件用到了全局样式类（改用 Tailwind + token）：${globalClass.join(', ')}`)
  const long = KIT_FILES.filter((file) => lineCount(read(file)) > MAX_FILE_LINES)
  assert.deepEqual(long, [], `kit 复合件超过 ${MAX_FILE_LINES} 行：${long.join(', ')}`)
})

test('已迁移的运营页：不用全局样式类，弹窗一律走 FormDialog / ConfirmDialog', () => {
  const globalClass = OPS_FILES.filter((file) => globalClassesUsed(read(file)).length > 0)
  assert.deepEqual(globalClass, [], `以下运营页仍在用全局样式类（改用 components/kit）：${globalClass.join(', ')}`)
  const rawDialog = OPS_FILES.filter((file) => /from '@\/components\/ui\/(dialog|alert-dialog)'/.test(read(file)))
  assert.deepEqual(rawDialog, [], `以下运营页直接引用了弹窗原语：${rawDialog.join(', ')}`)
})

test('已迁移的工作台分区：不用全局样式类，弹窗一律走 FormDialog / ConfirmDialog', () => {
  const globalClass = WORKBENCH_FILES.filter((file) => globalClassesUsed(read(file)).length > 0)
  assert.deepEqual(
    globalClass,
    [],
    `以下工作台文件仍在用全局样式类（改用 components/kit + Tailwind）：${globalClass.join(', ')}`,
  )
  const rawDialog = WORKBENCH_FILES.filter((file) => /from '@\/components\/ui\/(dialog|alert-dialog)'/.test(read(file)))
  assert.deepEqual(rawDialog, [], `以下工作台文件直接引用了弹窗原语：${rawDialog.join(', ')}`)
})

test('没有代码再引用旧路径 components/ops', () => {
  const offenders = CODE.filter((file) => /components\/ops\b/.test(read(file)))
  assert.deepEqual(offenders, [], `以下文件仍在引用旧路径 components/ops：${offenders.join(', ')}`)
})

test('模型配置不再有独立的 ASR 页签（语音转写 = 用途为语音转写的条目）', () => {
  const source = read('src/features/models/ui/OpsModelsPanel.tsx')
  assert.equal(/TabsTrigger value="asr"/.test(source), false)
  assert.equal(/getAsrChannel/.test(source), false)
})
