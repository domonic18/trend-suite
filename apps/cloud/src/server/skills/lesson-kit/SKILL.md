---
name: lesson-kit
description: 课件套件参考。页版课件的写法：五种页的骨架、行情图与标注、回放判断点、测验、示意图、术语气泡、行情数值占位符、关键帧与证据锚、主题变量与自定义样式。动笔写或改页版片段（save_page / edit_page）之前先读。
metadata:
  version: 1
  when: 动笔写页版课件片段之前；改页面结构或组件用法之前
  tools:
    - save_page
    - edit_page
---

# 课件套件：页面怎么写

你写的是一节课件的正文片段（HTML，可以带一段 `<style>`）：**一叠「页」**。每页是一个 `<section class="k-slide">`，套件把它排成一张张卡片——像 PPT 的页，页与页之间是底色；窄屏时每页自动变成单栏。套件替你做四件事：带行为的组件、真实行情的注入与取数、每页的编号与类型标签、浅色 / 深色 / 窄屏的版式。教什么、每页放什么，由你决定。

## 你交什么

- 正文：从开场页到小结页的全部页。页头（章名 + 这一节的标题 + 页数统计）系统已经写好，**不要再写 `<h1>`**。
- 每一块内容都必须放在某个 `<section class="k-slide">` 里，页外面不要放任何东西。
- 可以带 `<style>`，写你自己的版式。自定义类名一律用 `x-` 开头，免得和套件撞名。底子里的样式选择器都带 `.k-lesson`，想改它（比如某个标题的字号）就写同级或更高的选择器（`.k-lesson .k-slide h2`），不然会被底子压住。
- 不能有的东西，安检会原样退回：
  - 可执行脚本。`<script>` 只用来放数据，必须写 `type="application/json"`；事件属性（`onclick=` 之类）也不行——行为全在套件组件里。
  - 外部资源：图片地址、字体、`url()`、`@import`、`<iframe>`、`<link>`。图片只能用 `<img data-frame="…">` 引关键帧，由系统内嵌。
  - 表单控件（复选框除外）、`<html> <head> <body> <meta> <form>` 这类外壳标签。

## 一页长什么样

页有五种。类型由套件识别，你只要写对标记；套件会在每页左上角补上页码和类型标签，并把练习页、实战页换成强调色的浅底，把小结页换成反白。

| 页 | 怎么标记 | 里面放什么 |
|---|---|---|
| 开场 | `class="k-slide k-cover"` | 这一节要回答的问题（`<h2>`）+ 一两句为什么值得看（`p.k-lead`）+ 学完能做到的 2~4 件事（`ul.k-goals`） |
| 讲解 | `class="k-slide"` | 结论式标题（`<h2>`）+ 重点说明（`p.k-note`）+ 3~5 条要点（`ul.k-points`）+ 一个主视觉 |
| 练习 | 页里有 `div.k-quiz` | 题干（可以就是 `<h2>`）+ 选项 + 反馈，每页 1~3 题；页里只放题目 |
| 实战 | 页里有 `div.k-replay` | 一句任务说明（`p.k-note`）+ 回放 |
| 小结 | `class="k-slide k-summary"` | 带得走的话（`ol.k-takeaways`，2~4 条）+ 自检清单（`ul.k-checklist`） |

讲解页照着这个写，`{…}` 里换成你的内容：

```html
<section class="k-slide">
  <h2>{结论式标题：一句话说完这页要让人记住的}</h2>
  <p class="k-note">{重点说明：2~4 句，讲清这个判断为什么成立、怎么用。}</p>
  <ul class="k-points">
    <li><b>{要点一}</b>：{一句完整的判断，不是一个词}</li>
    <li><b>{要点二}</b>：{……}</li>
    <li><b>{要点三}</b>：{……}</li>
  </ul>
  <figure class="k-chart" data-stock="600900" data-from="2024-05-21" data-to="2024-08-30" data-ma="20,60" data-height="330">
    ……
  </figure>
</section>
```

- 讲解页里有 `<figure>` 时，套件自动排成**左文右图**：说明和要点在左，图在右；窄屏自动变成图在上、文在下。
- 想让图通栏（先看大图，再读文字），给页加 `is-stack`：`<section class="k-slide is-stack">`。
- 每页恰好一个 `<h2>`，写在最前面。页内的分点用 `<h3>`。没有 `<figure>` 的讲解页就是通栏文字页，可以放 `k-split`（两栏对照）、`k-grid`（卡片组）、`k-stats`（大数字）当主视觉。
- 一页里除了标题、说明、要点、主视觉，其他块（提示框、引语、步骤、揭示）最多再加一个。

## 每页的文字预算

课件是「图 + 重点文字」，不是文章。文字只留必要的：解释判断为什么成立的说明，和学员要带走的要点。

| 项 | 预算 |
|---|---|
| 标题 | ≤ 26 字，一行 |
| 重点说明 `p.k-note` | ≤ 140 字，2~4 句 |
| 其他段落 | ≤ 90 字 |
| 要点 `ul.k-points` | 3~5 条，每条 ≤ 34 字，写判断句，不写词 |
| 一页文字合计（不含图注、题目和选项） | ≤ 340 字 |
| 一页练习 | ≤ 3 题 |
| 整节 | 8~12 页：开场 1 + 讲解 5~7 + 练习 1~3 + 实战 0~2 + 小结 1；讲解页不少于一半；连续讲解不超过 3 页；练习页 1~3 页 |

保存和 `look` 会量出每一页的字数，超出预算的会列出是哪一页、哪一项。预算不是法律：某一页确实需要多说，可以超，但要自己清楚超在哪、为什么。放不下时按这个顺序处理：**先删字，再把一段拆到下一页，最后才调版式**——字缩到 12px 才放得下的一页，是内容太多的一页。

## 页的顺序

开场 → 讲解弧 → 练习 → 讲解弧 → …… → 实战 → 小结。

- **一个讲解弧 3~4 页，讲透一个意思**：先给判断，再讲机理，然后拿真实行情或课堂画面验证。弧与弧之间放一页练习，考的是刚讲完的判断怎么用，不是考名词。
- **实战（回放）整节最多 2 页**，放在最需要学员自己动手判断的地方。
- **小结不是重复标题**：先让学员自己对照自检清单，再给带得走的话。标题里说「三句话」，下面就正好三条。
- 相邻的讲解页不要同一个骨架连着三页：图换着样（真实 K 线、关键帧、示意图、两栏对照），或者换版式（左右并排 / 通栏）。

## 组件

下面每个组件的代码都可以照抄着改。

### 文字块（页内用）

```html
<p class="k-note">这页的重点说明。</p>

<ul class="k-points">
  <li><b>要点</b>：一句判断。</li>
</ul>

<div class="k-callout is-warn">
  <span class="k-callout-title">容易错在这</span>
  <p>……</p>
</div>

<blockquote class="k-quote">讲师的原话，挑说得完整的那一句。<cite>讲师原话 · 17:05</cite></blockquote>

<ol class="k-steps">
  <li>第一步……</li>
</ol>

<details class="k-reveal"><summary>先自己想一下：为什么这里没有破？</summary><p>想好了再看这段。</p></details>

<dfn class="k-term" data-def="一句话解释，以素材为准。">假突破</dfn>
```

`k-callout` 有 `is-key`（要点）和 `is-warn`（容易错）两种。`k-term` 看着能点，点了真的有解释。**除了它，不要给任何文字加下划线或做成链接的样子**——学员会以为能点。

### 结构块（页内用，当主视觉或补充）

```html
<div class="k-split">
  <div><h3>左边是文字</h3><p>……</p></div>
  <figure class="k-figure">……右边是图……</figure>
</div>

<div class="k-grid">
  <div class="k-card"><h3>小标题</h3><p>……</p></div>
  <div class="k-card"><h3>小标题</h3><p>……</p></div>
</div>

<div class="k-stats">
  <div class="k-stat"><data class="k-val" data-stock="600900" data-date="2024-09-30" data-field="volx"></data><small>9 月 30 日的量能</small></div>
</div>

<div class="k-scroll">
  <table><thead><tr><th>情形</th><th>怎么看</th></tr></thead><tbody><tr><td>……</td><td>……</td></tr></tbody></table>
</div>
```

`k-split` 是宽屏并排、窄屏上下的两栏，`k-grid` 是等宽卡片组，`k-stats` 是大数字条，`k-scroll` 让宽表格在手机上横向滚动。

### 图：讲师录制现场的关键帧

```html
<figure class="k-figure">
  <img data-frame="#5" alt="讲师在白板上画出一组上升曲线，圈出三个低点">
  <figcaption><b>结论句：这段走势里低点在逐个抬高。</b>看白板上三个圈的位置。</figcaption>
</figure>
```

- `data-frame` 填任务里缩略图下的编号（`#5`）或帧 id。`alt` 写画面上有什么，不能省。
- 图注写成「结论 + 看哪里」。只放替你讲了话的画面，不放纯装饰的图。

### 标注 K 线图（真实行情，静态）

```html
<figure class="k-chart" data-stock="600900" data-from="2024-05-21" data-to="2024-08-30" data-ma="20,60" data-height="330">
  <script type="application/json" class="k-anno">
  {
    "markers": [
      {"date": "2024-06-03", "n": "1", "pos": "below", "label": "放量上攻"},
      {"date": "2024-06-14", "n": "2", "pos": "above", "kind": "warn", "label": "一根大阴线"},
      {"date": "2024-08-30", "n": "3", "pos": "above", "side": "left", "label": "再创新高"}
    ],
    "zones":  [{"from": "2024-06-17", "to": "2024-07-30", "tone": "key", "label": "横盘不破"}],
    "levels": [{"from": "2024-05-21", "to": "2024-06-28", "atDate": "2024-05-21", "at": "low", "label": "起点"}],
    "lines":  [{"a": {"date": "2024-05-21", "at": "low"}, "b": {"date": "2024-06-14", "at": "low"}, "label": "趋势线"}]
  }
  </script>
  <figcaption><b>结论句。</b>看这三处标注。</figcaption>
</figure>
```

- 属性：`data-stock` 必填；`data-from` `data-to` 是起止交易日（不写就是全部行情）；`data-ma` 是要画的均线（`5` `10` `20` `60` 任选几个，图例色依次是青、黄、紫）；`data-height` 默认 300，左右并排时建议 330；`data-volume="off"` 不画成交量。
- `k-anno` 四种标注都可以不写或只写一部分：
  - `markers`：钉在某一天上的圈。`n` 是圈里的字，`pos` 在 K 线上方还是下方（默认上方），`side` 文字放左还是右（默认自动），`kind` 是 `key`（默认）`warn` `bad` `up` `down`，`label` 是旁边的短标注。
  - `zones`：一段底色。`tone` 是 `key` `up` `down` `warn`。
  - `levels`：水平参考线，价钱自动取 `atDate` 那天的 `at`（`open` `high` `low` `close`，默认取 `from` 那天的最低价），图上会自动标出价位。`side` 让文字放左端。
  - `lines`：两个点连成的线，每个点写 `{date, at}`，价钱同样自动取。
- **所有日期都必须是 `inspect_bars` 里出现过的交易日**，写错了图上会报错（报错里会告诉你前后是哪两天）。
- 一张图只讲一句话：标注一两处到三四处，多了就拆图。

### 示意图（讲概念用，不是真实行情）

```html
<figure class="k-sketch" data-height="280">
  <script type="application/json" class="k-sketch-data">
  {
    "path": [[0,18],[14,34],[22,26],[38,52],[46,42],[60,64],[70,50],[80,58],[100,90]],
    "guides": [{"a": [0,10], "b": [100,66], "label": "趋势线"}],
    "zones": [{"from": 5, "to": 7, "tone": "key", "label": "回踩"}],
    "marks": [{"at": 2, "label": "低点一"}, {"at": 6, "label": "影线扎破、收盘收回", "kind": "warn", "pos": "below"}],
    "labels": [{"x": 50, "y": 4, "text": "时间 →"}]
  }
  </script>
  <figcaption><b>示意图：影线扎到线下，收盘又收回来。</b>这是没有破；实体收在线下才算破。</figcaption>
</figure>
```

- 坐标：x 0~100 从左到右，y 0~100 从下到上（y 越大价格越高）。`path` 是一条走势折线，至少两个点 `[x, y]`，必填。
- `guides`：参考线（趋势线、支撑、压力），写 `a` `b` 两个点；`dash: false` 画实线；`kind` 取 `key`（默认）`warn` `bad` `up` `down`。
- `marks`：钉在走势上的圈。`at` 是 `path` 里第几个点（从 0 数）；`label` 是短标注；`pos: "below"` 把标注放到下方（默认在上方）。
- `zones`：一段底色，`from` `to` 是 `path` 的点序号，`tone` 取 `key` `up` `down` `warn` `bad`。
- `labels`：任意位置的文字（坐标轴名之类），`anchor` 可选 `start` `middle` `end`。
- 图上会自动写「示意 · 非真实行情」。**真实案例不要用示意图**——用 `k-chart` 读真实日线。示意图只用来讲「什么是 X」这种概念。

### 练习

```html
<section class="k-slide">
  <h2>{题干本身就是标题，把前提说全}</h2>
  <div class="k-quiz">
    <script type="application/json" class="k-quiz-data">
    {"hint": "可选的一句提示",
     "options": [
       {"label": "……", "ok": true, "feedback": "对的依据"},
       {"label": "……", "ok": false, "feedback": "错在哪、他多半是怎么想的"},
       {"label": "……", "ok": false, "feedback": "……"}
     ]}
    </script>
  </div>
</section>
```

- 一页一道题时，题干就写在页标题里（类型标签由套件加，标题里不用再写「练习」），数据里不用再写 `question`。一页两道以上时，每道题的数据里都要有 `question`（写清是哪一题），可以用 `title` 给每题起个小标题。
- 三个选项，恰好一个 `ok: true`，每个选项的 `feedback` 讲为什么。错项要是学员真会那样想的错路。答错时反馈说清他多半把什么当成了什么，不只报对错。
- 练习页里只放题目，不放讲解。

### 实战：回放

```html
<section class="k-slide">
  <h2>{一句话说清要学员做什么}</h2>
  <p class="k-note">拖动条控制看到第几根 K 线；到判断点会停下来出题，选完才能往后走。</p>
  <div class="k-replay" data-stock="600900" data-from="2024-08-01" data-to="2024-12-31" data-ma="20,60" data-start="2024-09-30">
    <script type="application/json" class="k-stops">
    [
      {"at": "2024-09-30", "question": "放量大涨，要不要追？", "hint": "先看它在 M60 的哪一边。",
       "options": [
         {"label": "追，放量突破", "ok": false, "feedback": "……他多半把什么当成了什么"},
         {"label": "先等回踩确认", "ok": true, "feedback": "……依据是什么"}
       ],
       "reveal": "后来的走势：10 月 8 日冲高回落。"}
    ]
    </script>
  </div>
</section>
```

- 一进来就画到第一个判断点（`data-start` 可改起点），右边留着空白，学员拖着看后面。拖到判断点会停下来出题，答完才能往后走；不想答可以「直接看结果」，走完显示各判断点的 `reveal`。
- `k-stops` 是判断点数组，按日期排：`at` 是停在哪一天，`question` 是题干，`hint` 可选，`options` 里**恰好一个** `ok: true`，每个选项的 `feedback` 讲为什么。`title` 可选（默认「走到这里，先停一下」）。
- 回放里也可以再放一个 `class="k-anno"` 的数据块（写法和 K 线图一样）。标注只在该显示到的那天才出现，不会剧透；纵轴也只按已显示的部分定。
- 判断点前要留够上下文（至少一个完整波段），判断点之后要留够「后来」。

### 开场页与小结页

```html
<section class="k-slide k-cover">
  <h2>{这一节要回答的问题}</h2>
  <p class="k-lead">{一两句：为什么值得花时间看这个问题。}</p>
  <ul class="k-goals">
    <li>{学完能做到的事，写成旁人看得到的动作}</li>
    <li>……</li>
  </ul>
</section>

<section class="k-slide k-summary">
  <h2>带走三句话</h2>
  <ol class="k-takeaways">
    <li>{带得走的判断}</li>
    <li>……</li>
    <li>……</li>
  </ol>
  <ul class="k-checklist">
    <li><label><input type="checkbox"> 我能说出……</label></li>
    <li><label><input type="checkbox"> 我能在图上找出……</label></li>
  </ul>
</section>
```

### 正文里的行情数字

价格、涨跌幅、量能这类数字不手写，让套件从真实日线里取：

```html
<data class="k-val" data-stock="600900" data-date="2024-06-14" data-field="close"></data>
```

`data-field` 可选：`close` `open` `high` `low`（某天，要 `data-date`）｜`chg` 当日涨跌幅｜`volx` 当日量是之前 20 日均量的几倍｜`vol` 成交量（万手）｜`maoff` 收盘在均线（`data-ma`，默认 60）上方 / 下方百分之几｜`range` 区间涨跌幅、`days` 区间交易日数、`hi` `lo` 区间最高 / 最低价（这三类要 `data-from` `data-to`）。

数会自动标红标绿（涨红跌绿）。保存和 `look` 时会列出每个数在句子里的样子，读不通就改句子。

**题干、选项、反馈和图上的标注文字**里需要行情数字时，写占位符，套件同样从真实日线取：

```
{{600900|2024-06-14|close}}              某天的收盘价
{{600900|2024-05-21..2024-08-30|range}}  区间涨跌幅
```

字段和 `data-field` 一样（区间用 `range`），占位符可以嵌在句子里。保存和 `look` 会把它们列在「行情数值」里，读一遍看句子通不通。

**手写的数字要有出处。** 除了套件填的数，正文里出现的年份、跨度、次数、金额，要么逐字稿或教学要点里原样有，要么就不要带具体数字——素材只说「前面那几年」，就不能写成「三年」。保存时的粗查会把它们列出来，逐个对一下；凭印象补出来的细节（时间、地点、场景）同理，拿不准就不写。

## 版式底子（已带，不用写）

- 颜色**只从主题变量取**，不写死色值，否则换主题就对不上：

| 变量 | 用途 |
|---|---|
| `--c-bg` `--c-deck` `--c-panel` | 页的底色、页与页之间的底色、卡片底色 |
| `--c-ink` `--c-ink2` `--c-ink3` | 正文、次要文字、注释 |
| `--c-line` | 分隔线、边框 |
| `--c-brand` `--c-brand-soft` `--c-on-brand` | 强调色、强调色的浅底、强调色上的字 |
| `--c-up` `--c-down`（及 `--c-up-soft` `--c-down-soft`） | 涨（红）、跌（绿）——A 股口径，和套件 K 线一致 |
| `--c-warn` `--c-ok` `--c-danger`（及 `-soft`） | 提醒、答对、答错 |
| `--r-s` `--r-m` `--r-l` | 小、中、大圆角 |

- 字号阶梯（宽屏）：页标题 36 / 开场页标题 34 / 讲解页标题 28 / 练习页标题 26 / 要点 18.5 / 说明 17 / 图注 14.5 / 图里的标注 12.5。字号不要小于 12px。
- 浅色、深色两套主题自动切换，窄屏（640px 以下）自动单栏。

## 行情怎么用

- 能用哪些标的，见任务说明。组件和数值用 `data-stock` 引用，日线由系统注入，你只写「哪只、哪天、哪个字段」。
- 动笔前先 `inspect_bars` 看行情，挑哪只、哪一段，由这一节要讲的判断决定。日期以它返回的为准。
- 行情的口径声明（周期、复权、来源）系统统一写在页面最底下，不用在图注里重复。

## 写完怎么看

`save_page` 存稿时就会给你第一屏的截图和一份粗查（每页字数、哪页超出预算、版面问题）。之后用 `look`：

- 整页：`look`（默认宽屏浅色），`{"theme":"dark"}`，`{"size":"narrow"}`；`{"screens":[3,4]}` 只看第 3、4 段。
- 只看某一页：`{"selector":".k-slide","nth":2}`（第 3 页，从 0 数）。
- 只看一个组件：`{"selector":".k-replay"}`。
- 看操作后的样子：`{"selector":".k-replay","action":{"type":"scrub","to":"next"}}`（走到下一个判断点）、`"to":"end"`（拉到结尾）；`{"selector":".k-quiz","action":{"type":"answer","option":0}}`；`{"selector":".k-term","action":{"type":"open"}}`；`{"action":{"type":"reveal-all"}}` 整页全部展开。

截图和粗查给的是事实（哪里溢出、哪里字太小、哪页超预算、哪里像链接但点不动），好不好看由你看了判断。怎么找问题、怎么改、什么时候停，见 `visual-review`。
