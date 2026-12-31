/* eslint-disable @typescript-eslint/no-unused-vars -- 字符串资产：render.ts 读文件注入 page.evaluate，不在本文件内调用 */
/**
 * 页版面粗查（arch/05 §6.2 的「眼睛」）：在页面里跑，只量不判——溢出、出屏、被裁、
 * 重叠、小字、对比度、像链接点不动、标题主线、每页骨架与字数、互动节奏、行情数值、
 * 手写数字。阈值偏保守，宁可漏报也不制造噪音（误报会让作者追不存在的问题）。
 *
 * 这是**纯 JS 字符串资产**：由 render.ts 读文件后注入 page.evaluate，不进 TS 编译。
 * 改动后跑 `deck/diag.test.ts`（真实 Chromium 的用例在本机有 DECK_BROWSER_PATH 时生效）。
 */
function deckDiag({ height, width }) {
  var root = document.querySelector('.k-lesson')
  if (!root) return { missing: true, width: width, docH: 0 }
  var body = document.querySelector('.k-body') || root
  var docH = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)
  var desc = function (el) {
    var cn = typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || ''
    var cls = cn.trim().split(/\s+/).filter(Boolean).slice(0, 2)
    return el.tagName.toLowerCase() + (cls.length ? '.' + cls.join('.') : '')
  }
  var short = function (el) { return desc(el).split('.').slice(0, 2).join('.') }
  var text = function (el, n) { return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, n || 30) }
  var topOf = function (el) { return el.getBoundingClientRect().top + scrollY }
  var screen = function (y) { return Math.floor(y / height) + 1 }
  var where = function (el) { return '第 ' + screen(topOf(el)) + ' 屏' }
  // 收起的 <details> 里的内容不画，但量得出尺寸——不算可见，否则会报假重叠
  var folded = function (el) {
    var d = el.closest('details:not([open])')
    return Boolean(d && !(d.querySelector(':scope > summary') && d.querySelector(':scope > summary').contains(el)))
  }
  var visible = function (el) {
    if (folded(el)) return false
    var r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return false
    for (var n = el; n && n !== root; n = n.parentElement) {
      var s = getComputedStyle(n)
      if (s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0' || s.contentVisibility === 'hidden') return false
    }
    return true
  }
  var all = [...body.querySelectorAll('*')].filter(function (n) {
    return !(n.parentElement && n.parentElement.closest('svg')) && !['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(n.tagName) && visible(n)
  })
  var hasDirectText = function (n) {
    return [...n.childNodes].some(function (c) { return c.nodeType === 3 && c.textContent.trim() })
  }
  var leaves = all.filter(hasDirectText).slice(0, 500)
  var count = function (map, key) { map.set(key, (map.get(key) || 0) + 1) }
  var out = {
    width: width, docH: docH, kitErrors: [], consoleErrors: [], overflowX: 0, outOfBounds: [], clipped: [],
    overlaps: [], tiny: [], lowContrast: [], linkLike: [], leaked: [], brokenImgs: [], noAlt: 0,
    headings: [], gaps: [], emptyBlocks: [], sequence: [], interactive: [], longRuns: [], repeats: [],
    values: [], handtyped: [], counts: {},
  }

  for (var el of root.querySelectorAll('[data-kit-error]')) {
    out.kitErrors.push(where(el) + ' ' + desc(el) + '「' + text(el, 14) + '」：' + el.getAttribute('data-kit-error'))
  }
  out.overflowX = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  var rr = root.getBoundingClientRect()
  for (var el of all) {
    var r = el.getBoundingClientRect()
    if (r.right > rr.right + 1 || r.left < rr.left - 1) {
      out.outOfBounds.push(where(el) + ' ' + desc(el) + '「' + text(el, 14) + '」超出' + (r.right > rr.right + 1 ? '右边界 ' + Math.round(r.right - rr.right) + 'px' : '左边界'))
      if (out.outOfBounds.length >= 8) break
    }
  }
  for (var el of all) {
    var s = getComputedStyle(el)
    if ((s.overflowX === 'hidden' || s.overflowX === 'clip' || s.overflowY === 'hidden' || s.overflowY === 'clip') && text(el) && (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2)) {
      out.clipped.push(where(el) + ' ' + desc(el) + ' 文字被裁掉（内容 ' + el.scrollWidth + '×' + el.scrollHeight + '，框只有 ' + el.clientWidth + '×' + el.clientHeight + '）「' + text(el, 18) + '」')
      if (out.clipped.length >= 8) break
    }
  }
  var media = all.filter(function (n) { return ['IMG', 'SVG', 'CANVAS', 'VIDEO'].includes(n.tagName) && !n.closest('button') })
  var inter = function (a, b) {
    return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  }
  var area = function (r) { return r.width * r.height }
  // 行内元素换行后外接矩形会虚胖，按逐行矩形比才准
  var linesOf = function (el) {
    var out = []
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (var n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim() || !el.contains(n)) continue
      var range = document.createRange()
      range.selectNodeContents(n)
      for (var r of range.getClientRects()) if (r.width > 2 && r.height > 2) out.push(r)
    }
    return out.slice(0, 40)
  }
  var rects = leaves.map(linesOf)
  for (var i = 0; i < leaves.length; i++) {
    var a = leaves[i], ra = a.getBoundingClientRect(), la = rects[i]
    for (var j = i + 1; j < leaves.length; j++) {
      var b = leaves[j]
      if (a.contains(b) || b.contains(a)) continue
      var rb = b.getBoundingClientRect()
      if (rb.top > ra.bottom || ra.top > rb.bottom) continue
      var lb = rects[j]
      var hit = false
      for (var x of la) {
        for (var y of lb) {
          var ov = inter(x, y)
          if (ov > 4 && ov / Math.min(area(x), area(y)) > 0.3) { hit = true; break }
        }
      }
      if (hit) out.overlaps.push(where(a) + ' 「' + text(a, 12) + '」和「' + text(b, 12) + '」叠在一起')
    }
    for (var m of media) {
      if (m.contains(a) || a.contains(m)) continue
      var rm = m.getBoundingClientRect()
      if (rm.top > ra.bottom || ra.top > rm.bottom) continue
      var ov2 = inter(ra, rm)
      if (ov2 > 4 && ov2 / Math.max(1, area(ra)) > 0.3) out.overlaps.push(where(a) + ' 文字「' + text(a, 12) + '」压在 ' + short(m) + ' 上面')
    }
    if (out.overlaps.length >= 10) break
  }
  var parse = function (c) { var m = c.match(/[\d.]+/g); return m ? m.slice(0, 4).map(Number) : [0, 0, 0, 0] }
  var lum = function (rgb) {
    var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2])
  }
  var bgOf = function (el) {
    for (var n = el; n; n = n.parentElement) {
      var s = getComputedStyle(n)
      if (s.backgroundImage && s.backgroundImage !== 'none') return null
      var rgba = parse(s.backgroundColor)
      if (rgba[3] > 0.05) return rgba
    }
    return [255, 255, 255, 1]
  }
  var tiny = new Map(), contrast = new Map()
  for (var el of leaves) {
    var s = getComputedStyle(el), px = parseFloat(s.fontSize)
    if (px < 12) count(tiny, px + 'px ' + desc(el))
    var fg = parse(s.color), bg = bgOf(el)
    if (!bg || fg[3] === 0) continue
    var mix = fg.slice(0, 3).map(function (v, i) { return v * fg[3] + bg[i] * (1 - fg[3]) })
    var l1 = lum(mix), l2 = lum(bg.slice(0, 3))
    var ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    var big = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700)
    if (ratio < (big ? 3 : 4.5)) count(contrast, px + 'px「' + text(el, 14) + '」' + ratio.toFixed(1) + ':1')
  }
  out.tiny = [...tiny].map(function (kv) { return kv[0] + ' ×' + kv[1] })
  out.lowContrast = [...contrast].map(function (kv) { return kv[0] + (kv[1] > 1 ? ' ×' + kv[1] : '') })
  for (var el of leaves) {
    var u = null
    for (var n = el; n && n !== root; n = n.parentElement) {
      if (n.tagName === 'U' || getComputedStyle(n).textDecorationLine.includes('underline')) { u = n; break }
    }
    if (!u || u.closest('a[href], .k-term, abbr[title], summary, button, label') || u.matches('a[href], .k-term, abbr[title]')) continue
    out.linkLike.push(where(el) + ' 「' + text(el, 16) + '」带下划线，但点了没反应（要么改成 <dfn class="k-term" data-def="…">，要么去掉下划线）')
  }
  var allText = root.innerText
  var ids = allText.match(/\b(?:su|fig|frm|ast|crs)_[0-9a-f]{6,}\b|\bkey=[\w-]+|\bdsl=v\d|\bunit=su_/gi) || []
  out.leaked = [...new Set(ids)].slice(0, 6)
  for (var img of root.querySelectorAll('img')) {
    if (!(img.complete && img.naturalWidth > 0)) out.brokenImgs.push(where(img) + ' 图显示不出来（' + (img.hasAttribute('src') ? '地址无效' : '缺 src') + '）')
    if (!img.hasAttribute('alt')) out.noAlt += 1
  }
  out.headings = [...root.querySelectorAll('h1, h2, h3, h4')].map(function (h) {
    return { tag: h.tagName.toLowerCase(), px: parseFloat(getComputedStyle(h).fontSize), text: text(h, 46), screen: screen(topOf(h)) }
  })
  var bounds = []
  for (var el of all) {
    var r = el.getBoundingClientRect(), s = getComputedStyle(el)
    var filled = (s.backgroundColor && parse(s.backgroundColor)[3] > 0.05) || parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderLeftWidth) > 0
    var painted = hasDirectText(el) || el.matches('img, svg, canvas, input, button, hr') || filled
    if (painted && r.width > 12 && r.height > 4) bounds.push([r.top + scrollY, r.bottom + scrollY])
    if (!hasDirectText(el) && !text(el) && !el.querySelector('img, svg, canvas, input, button, .k-term') && r.height >= 56 && r.width >= 120 && filled) {
      out.emptyBlocks.push(where(el) + ' ' + desc(el) + ' 是个空块（' + Math.round(r.height) + 'px 高，里面什么都没有）')
    }
  }
  bounds.sort(function (a, b) { return a[0] - b[0] })
  var end = -Infinity
  for (var bd of bounds) {
    if (end > -Infinity && bd[0] - end >= 150) out.gaps.push('第 ' + screen(end) + ' 屏有 ' + Math.round(bd[0] - end) + 'px 空白')
    end = Math.max(end, bd[1])
  }
  var top = [...body.children]
  out.sequence = top.map(desc)
  // 页版课件：每页一个 .k-slide。量出每页的骨架和字数，预算是否超出只报事实
  var SLIDE_KIND = { cover: '开场', lecture: '讲解', quiz: '练习', replay: '实战', summary: '小结' }
  var kindOfSlide = function (sl) {
    return Object.keys(SLIDE_KIND).find(function (k) { return sl.classList.contains('k-slide--' + k) }) ||
      (sl.classList.contains('k-cover') ? 'cover' : sl.querySelector('.k-replay') ? 'replay' : sl.querySelector('.k-quiz') ? 'quiz' : sl.classList.contains('k-summary') ? 'summary' : 'lecture')
  }
  var charsOf = function (el) { return (el ? (el.innerText || '').replace(/\s/g, '') : '').length }
  var slideEls = [...body.querySelectorAll('.k-slide')]
  out.slides = slideEls.map(function (sl, i) {
    var h2 = sl.querySelector('.k-slide-head > h2') || sl.querySelector('h2')
    var notes = [...sl.querySelectorAll('.k-note')]
    var points = [...sl.querySelectorAll('.k-points > li')]
    var paras = [...sl.querySelectorAll(':scope > p, .k-slide-text > p')].filter(function (x) {
      return !x.classList.contains('k-note') && !x.classList.contains('k-lead')
    })
    var visuals = [...sl.querySelectorAll(':scope > figure, :scope > .k-replay, .k-slide-text > figure, .k-slide-text > .k-split, .k-slide-text > .k-grid, .k-slide-text > .k-stats')].map(short)
    var quiet = [...sl.querySelectorAll('figure, .k-replay, .k-quiz')]
    return {
      n: i + 1, kind: kindOfSlide(sl), layout: sl.classList.contains('k-slide--split') ? '左文右图' : '通栏',
      title: text(h2, 60), titleLen: charsOf(h2), notes: notes.map(charsOf), paras: paras.map(charsOf),
      points: points.length, pointLens: points.map(charsOf), visuals: visuals,
      quizzes: sl.querySelectorAll('.k-quiz').length,
      chars: charsOf(sl) - quiet.reduce(function (n, q) { return n + charsOf(q) }, 0),
      height: Math.round(sl.getBoundingClientRect().height),
    }
  })
  out.stray = top.filter(function (el) { return !el.classList.contains('k-slide') }).map(desc)
  if (out.slides.length) out.sequence = out.slides.map(function (x) { return String(x.n).padStart(2, '0') + ' ' + SLIDE_KIND[x.kind] })
  out.counts.chars = body.innerText.replace(/\s/g, '').length
  out.counts.imgs = root.querySelectorAll('img').length
  out.counts.terms = root.querySelectorAll('.k-term').length
  var TYPE = { 'k-quiz': '测验', 'k-replay': '回放', details: '揭示', 'k-checklist': '自检' }
  var kindOf = function (el) {
    var hit = Object.keys(TYPE).find(function (k) { return el.classList.contains(k) || el.tagName.toLowerCase() === k })
    return hit ? TYPE[hit] : null
  }
  var run = 0, runTop = null, seg = [], segs = []
  for (var el of top) {
    if (el.querySelector('h2, h3') && seg.length) { segs.push(seg); seg = [] }
    seg.push(desc(el))
    var hits = [...(el.matches('.k-quiz, .k-replay, details, .k-checklist') ? [el] : []), ...el.querySelectorAll('.k-quiz, .k-replay, details, .k-checklist')].filter(kindOf)
    if (hits.length) {
      if (run > 1100) out.longRuns.push('约 ' + run + ' 字没有互动（第 ' + screen(runTop) + ' 屏到第 ' + screen(topOf(el)) + ' 屏）')
      run = 0; runTop = null
      for (var h of hits) out.interactive.push(kindOf(h) + '（第 ' + screen(topOf(h)) + ' 屏）')
    } else { run += el.innerText.replace(/\s/g, '').length; runTop = runTop === null ? topOf(el) : runTop }
  }
  segs.push(seg)
  if (run > 1100) out.longRuns.push('结尾约 ' + run + ' 字没有互动')
  var same = 1
  if (out.slides.length) {
    var skel = out.slides.map(function (x) { return SLIDE_KIND[x.kind] + '·' + x.layout + '·' + (x.visuals.join('+') || '无图') })
    for (var i = 1; i <= skel.length; i++) {
      if (i < skel.length && skel[i] === skel[i - 1]) same += 1
      else { if (same >= 3) out.repeats.push('连续 ' + same + ' 页骨架一样：' + skel[i - 1]); same = 1 }
    }
  } else {
    for (var i = 1; i <= segs.length; i++) {
      if (i < segs.length && segs[i].join('·') === segs[i - 1].join('·')) same += 1
      else { if (same >= 2) out.repeats.push('连续 ' + same + ' 段版式一样：' + segs[i - 1].join(' · ').slice(0, 90)); same = 1 }
    }
  }
  // 手写的数字：不是套件填的（k-val、坐标轴、引语时间、引文都跳过；图里的标注文字 .k-lbl 要查），列给作者逐个对出处
  var NUM = /\d+(?:\.\d+)?\s*%|\d+(?:\.\d+)?\s*(?:倍|元|手|成|万亿|亿|万)(?![亿万一二三四五六七八九十])|\d+\s*(?:年|个月|周|天|日|次|根|点|轮|波|档|折|位|条|只|种|人|家|页|段|步)|(?:[二三四五六七八九十百千万]+|两|几)\s*(?:年|个月|周|天|日|次|根|成|倍|点|轮|波|档|折|百分之|元|手)|(?<![\d.])\d+\.\d{1,3}(?!\s*%|[\d.])/g
  var DATE = /\d{4}\s*[-./年]\s*\d{1,2}(?:\s*[-./月]\s*\d{1,2}\s*日?)?|\d{1,2}\s*月\s*\d{1,2}\s*日?|\d{1,2}\s*月(?!\s?\d)|\d{1,2}:\d{2}|\b\d{6}\b|M\s?\d+|第\s?[\d一二三四五六七八九十百]+\s?(?:天|日|周|月|年|次|个|根|条|位|段|屏|帧|步)/g
  var GENERIC = /^(?:一个|一点|一样|一种|一句|一番|一眼|一步|一会儿|一下|一起|一致|一天|一次|一线|一边|一段|一笔|一路|一轮|一手|几根|几档|几轮|几种|几次|几天|几步|几段)$/
  var seenNum = new Set()
  // 套件用占位符填进去的行情数字不算手写
  var filledText = ((window.__COURSEWARE__ && window.__COURSEWARE__.filled) || []).map(function (f) {
    var m = f.match(/→ ([^→]+) ——/)
    return m ? m[1] : null
  }).filter(Boolean).map(function (t) { return t.replace(/\s+/g, '') })
  var BLOCK = 'p, li, h2, h3, h4, figcaption, summary, td, th, dd, dt, label, button, .k-card, .k-stat, small'
  var walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  for (var n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue
    var svgLbl = n.parentElement.closest('svg text.k-lbl')
    if (!svgLbl && n.parentElement.closest('script, style, svg, .k-val, cite, .k-letter, .k-num, .k-replay-head, .k-scrub-info, noscript, template')) continue
    var raw = n.textContent.replace(DATE, ' ')
    var numHits = [...raw.matchAll(NUM)]
    if (!numHits.length) continue
    var block = svgLbl ? (svgLbl.closest('figure, .k-replay') || svgLbl) : (n.parentElement.closest(BLOCK) || n.parentElement)
    var sentence = (block.innerText || block.textContent || '').replace(/\s+/g, ' ').trim()
    for (var m of numHits) {
      var num = m[0].replace(/\s+/g, '')
      if (GENERIC.test(num) || /^\d+$/.test(num)) continue
      if (filledText.some(function (t) { return t.replace(/^[+−-]/, '') === num || t.replace(/^[+−-]/, '').startsWith(num) })) continue
      var at = sentence.indexOf(num)
      var win = at < 0 ? sentence.slice(0, 46) : sentence.slice(Math.max(0, at - 20), at + num.length + 22)
      var shown = (at > 20 ? '…' : '') + win + (at + num.length + 22 < sentence.length ? '…' : '')
      var key = num + '@' + shown
      if (seenNum.has(key)) continue
      seenNum.add(key)
      out.handtyped.push('「' + num + '」——' + shown)
    }
  }
  for (var v of root.querySelectorAll('.k-val')) {
    var s2 = v.closest('p, li, figcaption, td, div')
    out.values.push(v.title + ' → ' + v.textContent + (s2 ? ' ——「' + text(s2, 42) + '」' : ''))
  }
  for (var f of ((window.__COURSEWARE__ && window.__COURSEWARE__.filled) || [])) out.values.push(f)
  return out
}
