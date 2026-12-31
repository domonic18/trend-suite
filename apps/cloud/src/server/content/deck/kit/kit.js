/* 课件套件 · 脚本（零依赖；页面 CSP 只放行这一个脚本）。
   行情读 <script type="application/json" id="k-data">（装配器注入真实日线），作者不写任何可执行代码。
   标注一律用日期定位；价位用 at: open|high|low|close 从当根 K 线取，作者不手写数字。
   在 iframe 里运行时经宿主桥上报高度、接收主题（deck:resize / deck:theme）。 */
(function () {
  'use strict'
  var NS = 'http://www.w3.org/2000/svg'
  var CW = (window.__COURSEWARE__ = window.__COURSEWARE__ || {})
  var MA_COLOR = ['var(--c-ma1)', 'var(--c-ma2)', 'var(--c-ma3)']
  var KIND_COLOR = { key: 'var(--c-brand)', warn: 'var(--c-warn)', bad: 'var(--c-danger)', up: 'var(--c-up)', down: 'var(--c-down)' }
  var TONE_FILL = { up: 'var(--c-up)', down: 'var(--c-down)', key: 'var(--c-brand)', warn: 'var(--c-warn)', bad: 'var(--c-danger)' }

  try {
    var dataNode = document.getElementById('k-data')
    CW.stocks = (dataNode ? JSON.parse(dataNode.textContent) : {}).stocks || {}
  } catch (err) {
    CW.stocks = {}
    console.error('[课件套件] k-data 不是合法 JSON：' + err.message)
  }

  function el(name, attrs, text) {
    var node = document.createElementNS(NS, name)
    for (var k in attrs) {
      if (k === 'fill' || k === 'stroke') node.style[k] = attrs[k]
      else if (k === 'halo') { node.style.paintOrder = 'stroke'; node.style.stroke = 'var(--c-bg)'; node.style.strokeWidth = '3px'; node.style.strokeLinejoin = 'round' }
      else node.setAttribute(k, attrs[k])
    }
    if (text != null) node.textContent = text
    return node
  }
  function html(name, cls, text) {
    var node = document.createElement(name)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }
  function sma(values, n) {
    var out = new Array(values.length).fill(null), s = 0, i
    for (i = 0; i < values.length; i++) {
      s += values[i]
      if (i >= n) s -= values[i - n]
      if (i >= n - 1) out[i] = s / n
    }
    return out
  }
  function fail(node, msg) {
    node.setAttribute('data-kit-error', msg)
    console.error('[课件套件] ' + msg)
  }
  function readJson(node, cls, what) {
    what = what || '数据块'
    var script = node.querySelector('script[type="application/json"].' + cls)
    if (!script) return null
    try { return JSON.parse(script.textContent) } catch (err) { fail(node, what + '的 JSON 写错了：' + err.message); return null }
  }
  function indexOfDate(rows, date) {
    if (!date) return -1
    for (var i = 0; i < rows.length; i++) if (rows[i][0] === date) return i
    return -1
  }
  function around(rows, date) {
    var prev = null, next = null
    for (var i = 0; i < rows.length; i++) { if (rows[i][0] < date) prev = rows[i][0]; else if (rows[i][0] > date) { next = rows[i][0]; break } }
    return prev || next ? '（行情里它前后两个交易日是 ' + (prev || '—') + ' 和 ' + (next || '—') + '）' : ''
  }
  function priceAt(rows, ref) {
    if (!ref) return null
    var i = indexOfDate(rows, ref.date)
    if (i < 0) return null
    if (typeof ref.price === 'number') return ref.price
    return ref.at === 'open' ? rows[i][1] : ref.at === 'high' ? rows[i][2] : ref.at === 'low' ? rows[i][3] : rows[i][4]
  }
  function bound(node, attr) {
    var rows = CW.stocks[node.getAttribute('data-stock')].rows
    var value = node.getAttribute('data-' + attr)
    return value ? indexOfDate(rows, value) : attr === 'from' ? 0 : rows.length - 1
  }
  function windowOf(node) {
    var from = bound(node, 'from'), to = bound(node, 'to') + 1
    return from >= 0 && to > from ? { from: from, to: to } : null
  }
  function pctText(x) { return (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(1) + '%' }
  function clsOf(x) { return x > 0 ? 'is-up' : x < 0 ? 'is-down' : '' }

  /**
   * 画一段 K 线。view：可见范围（to 不含）；total：横轴总范围（回放时比 view 长，右边留白给"还没显示"的部分）。
   * opts：{ mas:[60], markers, zones, levels, lines, height, volume, axis, nowLine }
   * 图上的文字标签自动躲让：先放的挑位置，后来的避开先放的（圆圈、均线图例、别的标签），也不出绘图区。
   */
  function draw(svg, rows, view, total, opts) {
    opts = opts || {}
    var width = Math.max(280, Math.floor(svg.parentElement.getBoundingClientRect().width)), narrow = width < 520
    var volH = opts.volume === false ? 0 : 44
    var axisH = opts.axis === false ? 4 : 18, padT = 34, padB = 6, padL = 8, padR = opts.axis === false ? 8 : narrow ? 46 : 54
    var height = opts.height || 300
    var plotW = width - padL - padR, plotH = height - volH - axisH - padT - padB
    var span = Math.max(1, total.to - total.from), step = plotW / span
    function xOf(i) { return padL + (i - total.from + 0.5) * step }
    var visTo = Math.max(view.from + 1, Math.min(view.to, rows.length))
    var hi = -Infinity, lo = Infinity, vMax = 1, i
    for (i = view.from; i < visTo; i++) { hi = Math.max(hi, rows[i][2]); lo = Math.min(lo, rows[i][3]); vMax = Math.max(vMax, rows[i][5]) }
    var closes = null, mas = [], maCache = {}
    ;(opts.mas || []).forEach(function (period) {
      if (!period) return
      closes = closes || rows.map(function (b) { return b[4] })
      maCache[period] = sma(closes, period)
      mas.push(period)
      for (i = view.from; i < visTo; i++) { var mv = maCache[period][i]; if (mv != null) { hi = Math.max(hi, mv); lo = Math.min(lo, mv) } }
    })
    ;(opts.levels || []).forEach(function (lv) { hi = Math.max(hi, lv.price); lo = Math.min(lo, lv.price) })
    ;(opts.lines || []).forEach(function (ln) { [ln.a, ln.b].forEach(function (p) { hi = Math.max(hi, p.price); lo = Math.min(lo, p.price) }) })
    var pad = (hi - lo || 1)
    hi += pad * 0.2; lo -= pad * 0.08
    function yOf(p) { return padT + (hi - p) / (hi - lo) * plotH }

    while (svg.firstChild) svg.removeChild(svg.firstChild)
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
    var g = el('g', { 'font-size': '12', 'font-family': 'inherit' })
    svg.appendChild(g)

    var used = []
    function tw(text, size) { var w = 0; for (var n = 0; n < text.length; n++) w += text.charCodeAt(n) > 255 ? size : size * 0.56; return w }
    function hits(r) {
      if (r.x0 < padL - 2 || r.x1 > width - padR + 2 || r.y0 < 2 || r.y1 > padT + plotH + volH - 2) return true
      for (var n = 0; n < used.length; n++) { var u = used[n]; if (r.x0 < u.x1 + 3 && r.x1 > u.x0 - 3 && r.y0 < u.y1 + 2 && r.y1 > u.y0 - 2) return true }
      return false
    }
    function place(text, size, cands) {
      var w = tw(text, size)
      for (var n = 0; n < cands.length; n++) {
        var c = cands[n], x0 = c.anchor === 'middle' ? c.x - w / 2 : c.anchor === 'end' ? c.x - w : c.x
        var r = { x0: x0, y0: c.y - size * 0.9, x1: x0 + w, y1: c.y + size * 0.3 }
        if (!hits(r)) { used.push(r); return c }
      }
      return cands[0]
    }
    function label(text, size, color, weight, cands) {
      var p = place(text, size, cands)
      g.appendChild(el('text', { x: p.x, y: p.y, 'text-anchor': p.anchor, fill: color, 'font-weight': weight, 'font-size': String(size), class: 'k-lbl', halo: 1 }, text))
    }

    ;(opts.zones || []).forEach(function (z) {
      var zl = xOf(z._from) - step / 2, zr = xOf(Math.min(z._to, view.to) - 1) + step / 2
      if (zr <= zl) return
      g.appendChild(el('rect', { x: zl, y: padT, width: zr - zl, height: plotH + volH, fill: TONE_FILL[z.tone] || TONE_FILL.key, opacity: '.1' }))
    })

    for (var k = 0; k <= 4; k++) {
      var p = lo + (hi - lo) * k / 4, y = yOf(p)
      g.appendChild(el('line', { x1: padL, x2: width - padR, y1: y, y2: y, stroke: 'var(--c-line)', 'stroke-width': '1', 'stroke-dasharray': k === 0 ? '' : '2 4' }))
      if (opts.axis !== false) g.appendChild(el('text', { x: width - padR + 8, y: y + 4, fill: 'var(--c-ink3)' }, p.toFixed(2)))
    }
    if (opts.axis !== false) {
      var tickText = function (t) { return String(rows[t][0]).slice(narrow ? 5 : 2) }
      var need = tw(tickText(total.from), 12) + 14, lastText = tickText(total.to - 1), lastW = tw(lastText, 12)
      var tick = Math.max(1, Math.round(span / (narrow ? 5 : 6)), Math.ceil(need / step))
      for (var t = total.from; t < total.to - 1; t += tick) {
        var tx = xOf(t), tt = tickText(t)
        if (t !== total.from && tx + tw(tt, 12) / 2 + 6 > width - padR - lastW) break
        g.appendChild(el('text', { x: t === total.from ? padL : tx, y: height - 3, 'text-anchor': t === total.from ? 'start' : 'middle', fill: 'var(--c-ink3)' }, tt))
      }
      g.appendChild(el('text', { x: width - padR, y: height - 3, 'text-anchor': 'end', fill: 'var(--c-ink3)' }, lastText))
    }

    if (volH) {
      var volTop = padT + plotH + 10
      for (i = view.from; i < visTo; i++) {
        var b = rows[i], up = b[4] >= b[1]
        g.appendChild(el('rect', { x: xOf(i) - step * .3, y: volTop + volH - b[5] / vMax * volH, width: Math.max(1, step * .6), height: Math.max(1, b[5] / vMax * volH), fill: up ? 'var(--c-up)' : 'var(--c-down)', opacity: '.4' }))
      }
    }
    mas.forEach(function (period, n) {
      var d = '', started = false
      for (i = view.from; i < visTo; i++) { var mv = maCache[period][i]; if (mv == null) continue; d += (started ? 'L' : 'M') + xOf(i).toFixed(1) + ' ' + yOf(mv).toFixed(1); started = true }
      if (started) g.appendChild(el('path', { d: d, fill: 'none', stroke: MA_COLOR[n % 3], 'stroke-width': '1.4', 'stroke-linejoin': 'round' }))
    })
    var bodyW = Math.max(1.5, Math.min(11, step * .62))
    for (i = view.from; i < visTo; i++) {
      var bar = rows[i], isUp = bar[4] >= bar[1], color = isUp ? 'var(--c-up)' : 'var(--c-down)', x = xOf(i)
      g.appendChild(el('line', { x1: x, x2: x, y1: yOf(bar[2]), y2: yOf(bar[3]), stroke: color, 'stroke-width': '1' }))
      var yO = yOf(bar[1]), yC = yOf(bar[4])
      g.appendChild(el('rect', { x: x - bodyW / 2, y: Math.min(yO, yC), width: bodyW, height: Math.max(1.2, Math.abs(yO - yC)), fill: color }))
    }
    ;(opts.levels || []).forEach(function (lv) {
      var x1 = xOf(lv._from) - step / 2, x2 = xOf(Math.min(lv._to, view.to) - 1) + step / 2
      if (x2 > x1) g.appendChild(el('line', { x1: x1, x2: x2, y1: yOf(lv.price), y2: yOf(lv.price), stroke: 'var(--c-ink2)', 'stroke-width': '1.2', 'stroke-dasharray': '5 4' }))
    })
    ;(opts.lines || []).forEach(function (ln) {
      g.appendChild(el('line', { x1: xOf(ln._a), y1: yOf(ln.a.price), x2: xOf(ln._b), y2: yOf(ln.b.price), stroke: TONE_FILL[ln.tone] || TONE_FILL.key, 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-dasharray': ln.dash ? '6 4' : '' }))
    })

    // 圆圈先占位；文字最后放，躲开圆圈、图例和彼此
    var shown = []
    ;(opts.markers || []).forEach(function (m) {
      if (m._idx < view.from || m._idx >= visTo) return
      var above = m.pos !== 'below', bar = rows[m._idx]
      var y0 = above ? yOf(bar[2]) - 4 : yOf(bar[3]) + 4, y1 = above ? y0 - 16 : y0 + 16, color = KIND_COLOR[m.kind] || KIND_COLOR.key, x = xOf(m._idx)
      var cy = y1 + (above ? -9 : 9)
      g.appendChild(el('line', { x1: x, x2: x, y1: y0, y2: y1, stroke: color, 'stroke-width': '1' }))
      g.appendChild(el('circle', { cx: x, cy: cy, r: 10, fill: color }))
      g.appendChild(el('text', { x: x, y: cy + 4.2, 'text-anchor': 'middle', fill: '#fff', 'font-weight': '700', 'font-size': String(m.n).length > 1 ? '9.5' : '11.5' }, String(m.n)))
      used.push({ x0: x - 11, y0: cy - 11, x1: x + 11, y1: cy + 11 })
      shown.push({ m: m, x: x, cy: cy, above: above, color: color })
    })
    if (mas.length) {
      var lx = padL + 2
      mas.forEach(function (period, n) {
        g.appendChild(el('line', { x1: lx, x2: lx + 14, y1: 13, y2: 13, stroke: MA_COLOR[n % 3], 'stroke-width': '1.6' }))
        g.appendChild(el('text', { x: lx + 18, y: 17, fill: 'var(--c-ink2)', 'font-weight': '600' }, 'M' + period))
        lx += 18 + tw('M' + period, 12) + 12
      })
      used.push({ x0: padL, y0: 3, x1: lx, y1: 20 })
    }
    if (opts.nowLine) {
      var nx = xOf(visTo - 1) + step / 2
      g.appendChild(el('line', { x1: nx, x2: nx, y1: padT - 6, y2: padT + plotH + volH + 4, stroke: 'var(--c-ink3)', 'stroke-width': '1', 'stroke-dasharray': '4 4' }))
      label('后面的走势还没显示', 11.5, 'var(--c-ink3)', '500', [{ x: nx + 6, y: padT - 9, anchor: 'start' }, { x: nx - 6, y: padT - 9, anchor: 'end' }])
    }
    shown.forEach(function (s) {
      if (!s.m.label) return
      var right = { x: s.x + 14, y: s.cy + 4, anchor: 'start' }, left = { x: s.x - 14, y: s.cy + 4, anchor: 'end' }
      var up = { x: s.x, y: s.cy - 14, anchor: 'middle' }, down = { x: s.x, y: s.cy + 23, anchor: 'middle' }
      var cands = s.m.side === 'left' ? [left, right, up, down] : s.m.side === 'middle' ? [up, down, left, right] : s.above ? [right, left, up, down] : [right, left, down, up]
      label(s.m.label, 12.5, s.color, '650', cands)
    })
    ;(opts.levels || []).forEach(function (lv) {
      if (!lv.label) return
      var x1 = xOf(lv._from) - step / 2, x2 = xOf(Math.min(lv._to, view.to) - 1) + step / 2, y = yOf(lv.price), mid = (x1 + x2) / 2
      var r = { x: x2 - 4, y: y - 5, anchor: 'end' }, l = { x: x1 + 4, y: y - 5, anchor: 'start' }
      label(lv.label + ' ' + lv.price.toFixed(2), 12, 'var(--c-ink2)', '600', lv.side === 'left' ? [l, r] : [r, l, { x: mid, y: y - 5, anchor: 'middle' }, { x: mid, y: y + 13, anchor: 'middle' }])
    })
    ;(opts.lines || []).forEach(function (ln) {
      if (!ln.label) return
      var ax = xOf(ln._a), ay = yOf(ln.a.price), bx = xOf(ln._b), by = yOf(ln.b.price)
      var at = function (t, dy) { return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t + dy, anchor: 'middle' } }
      label(ln.label, 12.5, TONE_FILL[ln.tone] || TONE_FILL.key, '650', [at(.5, -9), at(.5, 15), at(.25, -9), at(.75, -9), at(.25, 15), at(.75, 15), { x: ax + 6, y: ay - 9, anchor: 'start' }, { x: bx - 6, y: by - 9, anchor: 'end' }])
    })
    ;(opts.zones || []).forEach(function (z) {
      if (!z.label) return
      var zl = xOf(z._from) - step / 2, zr = xOf(Math.min(z._to, view.to) - 1) + step / 2, cx = (zl + zr) / 2
      label(z.label, 12.5, TONE_FILL[z.tone] || TONE_FILL.key, '650', [{ x: cx, y: padT - 7, anchor: 'middle' }, { x: cx, y: padT + 14, anchor: 'middle' }, { x: cx, y: padT + plotH - 6, anchor: 'middle' }])
    })
    return { xOf: xOf, padL: padL, step: step, width: width, plotTop: padT, plotBottom: padT + plotH }
  }

  /* 日期 → 下标；untilIdx 给了就只保留"已经显示到"的标注（回放不剧透） */
  function prepare(node, rows, anno, untilIdx) {
    var out = { markers: [], zones: [], levels: [], lines: [] }
    anno = anno || {}
    ;(anno.zones || []).forEach(function (z) {
      var a = indexOfDate(rows, z.from), b = indexOfDate(rows, z.to)
      if (a < 0 || b < 0 || b < a) return fail(node, '区间底色的日期不对：' + z.from + ' ~ ' + z.to)
      if (untilIdx != null && a > untilIdx) return
      out.zones.push({ _from: a, _to: b + 1, tone: z.tone, label: fillVals(node, '区间标注', z.label) })
    })
    ;(anno.markers || []).forEach(function (m) {
      var i = indexOfDate(rows, m.date)
      if (i < 0) return fail(node, '标注的日期不是交易日或不在行情区间内：' + m.date + around(rows, m.date))
      if (untilIdx != null && i > untilIdx) return
      out.markers.push(Object.assign({}, m, { _idx: i, label: fillVals(node, '标注', m.label) }))
    })
    ;(anno.levels || []).forEach(function (lv) {
      var a = indexOfDate(rows, lv.from), b = indexOfDate(rows, lv.to)
      var price = lv.price != null ? lv.price : priceAt(rows, { date: lv.atDate || lv.from, at: lv.at || 'low' })
      if (a < 0 || b < 0 || b < a || price == null) return fail(node, '水平参考线缺日期或价位：' + JSON.stringify(lv))
      if (untilIdx != null && a > untilIdx) return
      out.levels.push({ _from: a, _to: untilIdx == null ? b + 1 : Math.min(b + 1, untilIdx + 1), price: price, label: fillVals(node, '参考线标注', lv.label), side: lv.side })
    })
    ;(anno.lines || []).forEach(function (ln) {
      var a = indexOfDate(rows, ln.a && ln.a.date), b = indexOfDate(rows, ln.b && ln.b.date)
      var pa = priceAt(rows, ln.a), pb = priceAt(rows, ln.b)
      if (a < 0 || b < 0 || pa == null || pb == null) return fail(node, '线段的端点缺日期或价位：' + JSON.stringify(ln))
      if (untilIdx != null && (a > untilIdx || b > untilIdx)) return
      out.lines.push({ a: { price: pa }, b: { price: pb }, _a: a, _b: b, tone: ln.tone, label: fillVals(node, '线段标注', ln.label), dash: ln.dash })
    })
    return out
  }

  function observe(node, fn) {
    if (node._kitRo) node._kitRo.disconnect()
    node._kitRo = new ResizeObserver(fn)
    node._kitRo.observe(node)
  }

  /* ---------- 静态标注图：<figure class="k-chart" data-stock data-from data-to data-ma data-height> ---------- */
  function buildChart(node) {
    if (node._kitChart) return
    node._kitChart = true
    var stock = CW.stocks[node.getAttribute('data-stock')]
    if (!stock) return fail(node, '找不到 ' + node.getAttribute('data-stock') + ' 的行情数据（代码写错，或服务端没注入）')
    var rows = stock.rows, win = windowOf(node)
    if (!win) return fail(node, stock.name + ' 的起止日期不在行情区间内')
    var svg = node.querySelector('svg')
    if (!svg) { svg = el('svg', { role: 'img' }); node.insertBefore(svg, node.firstChild) }
    svg.setAttribute('aria-label', stock.name + ' ' + node.getAttribute('data-stock') + ' 日线')
    var anno = prepare(node, rows, readJson(node, 'k-anno'), null)
    var opts = { mas: (node.getAttribute('data-ma') || '').split(',').filter(Boolean).map(Number), height: Number(node.getAttribute('data-height')) || 300, volume: node.getAttribute('data-volume') !== 'off' }
    var geo = null
    var render = function () { geo = draw(svg, rows, win, win, Object.assign({}, opts, anno)) }
    render()
    observe(node, render)
    var cross = null
    svg.addEventListener('mousemove', function (evt) {
      if (!geo) return
      if (cross) cross.remove()
      cross = null
      var rect = svg.getBoundingClientRect()
      var i = win.from + Math.floor(((evt.clientX - rect.left) * (geo.width / rect.width) - geo.padL) / geo.step)
      if (i < win.from || i >= win.to) return
      cross = el('g', { 'pointer-events': 'none' })
      cross.appendChild(el('line', { x1: geo.xOf(i), x2: geo.xOf(i), y1: geo.plotTop, y2: geo.plotBottom, stroke: 'var(--c-ink3)', 'stroke-width': '1', 'stroke-dasharray': '3 3' }))
      cross.appendChild(el('text', { x: geo.xOf(i), y: 14, 'text-anchor': 'middle', fill: 'var(--c-ink2)', 'font-weight': '600' }, rows[i][0].slice(5) + '  收 ' + rows[i][4].toFixed(2)))
      svg.appendChild(cross)
    })
    svg.addEventListener('mouseleave', function () { if (cross) cross.remove(); cross = null })
  }

  /* ---------- 回放：<div class="k-replay" data-stock data-from data-to data-ma data-start> + k-stops / k-anno ---------- */
  function buildReplay(node) {
    if (node._kitReplay) return
    node._kitReplay = true
    var code = node.getAttribute('data-stock'), stock = CW.stocks[code]
    if (!stock) return fail(node, '找不到 ' + code + ' 的行情数据（代码写错，或服务端没注入）')
    var rows = stock.rows, win = windowOf(node)
    if (!win) return fail(node, stock.name + ' 的起止日期不在行情区间内')
    var annoRaw = readJson(node, 'k-anno') || {}
    var stops = readJson(node, 'k-stops') || []
    stops.forEach(function (st) {
      st.question = fillVals(node, '题干', st.question); st.hint = fillVals(node, '提示', st.hint); st.reveal = fillVals(node, '揭示', st.reveal)
      ;(st.options || []).forEach(function (o) { o.label = fillVals(node, '选项', o.label); o.feedback = fillVals(node, '反馈', o.feedback) })
    })
    var mas = (node.getAttribute('data-ma') || '').split(',').filter(Boolean).map(Number)
    stops = stops.filter(function (s) {
      s._idx = indexOfDate(rows, s.at)
      if (s._idx < win.from || s._idx > win.to - 1) { fail(node, '判断点的日期不是交易日或不在行情区间内：' + s.at + around(rows, s.at)); return false }
      return true
    })
    stops.sort(function (a, b) { return a._idx - b._idx })
    var k = node.getAttribute('data-start') ? indexOfDate(rows, node.getAttribute('data-start')) : stops[0] ? stops[0]._idx : win.from
    if (k < win.from || k > win.to - 1) k = win.from
    var state = { answered: stops.map(function () { return false }), k: k, timer: null, lastFeedback: null }
    var height = Number(node.getAttribute('data-height')) || 300, volume = node.getAttribute('data-volume') !== 'off'
    var closes = rows.map(function (b) { return b[4] }), maCache = {}
    mas.forEach(function (period) { maCache[period] = sma(closes, period) })

    node.innerHTML = ''
    var head = html('div', 'k-replay-head')
    var shown = html('span', '', '')
    head.appendChild(shown)
    head.appendChild(html('span', '', stock.name + ' ' + code + ' · ' + (stock.periodLabel || '日线')))
    var chartBox = html('div', 'k-scrub-chart'); var svg = el('svg', { role: 'img' }); chartBox.appendChild(svg)
    var bar = html('div', 'k-scrub-bar')
    var play = html('button', 'k-play', '▶'); play.type = 'button'; play.setAttribute('aria-label', '播放')
    var range = html('input', 'k-scrub'); range.type = 'range'; range.min = String(win.from); range.max = String(win.to - 1); range.step = '1'
    range.setAttribute('aria-label', '拖动查看第几根 K 线')
    var info = html('div', 'k-scrub-info')
    bar.appendChild(play); bar.appendChild(range); bar.appendChild(info)
    var stopBox = html('div', 'k-stop')
    node.appendChild(head); node.appendChild(chartBox); node.appendChild(bar); node.appendChild(stopBox)

    function pending() {
      for (var i = 0; i < stops.length; i++) if (!state.answered[i] && stops[i]._idx <= state.k) return i
      return -1
    }
    function render() {
      var pi = pending()
      if (pi >= 0) state.k = Math.min(state.k, stops[pi]._idx)
      var visTo = state.k + 1
      draw(svg, rows, { from: win.from, to: visTo }, win, Object.assign({ mas: mas, height: height, volume: volume, nowLine: visTo < win.to }, prepare(node, rows, annoRaw, state.k)))
      range.value = String(state.k)
      range.setAttribute('aria-valuetext', rows[state.k][0])
      shown.textContent = '已显示 ' + (visTo - win.from) + ' / ' + (win.to - win.from) + ' 根'
      var parts = [rows[state.k][0].slice(5) + ' 收 ' + rows[state.k][4].toFixed(2)]
      if (state.k > win.from) parts.push('较起点 ' + pctText(rows[state.k][4] / closes[win.from] - 1))
      mas.forEach(function (period) { var v = maCache[period][state.k]; if (v != null) parts.push('M' + period + ' ' + (rows[state.k][4] >= v ? '上方 ' : '下方 ') + Math.abs((rows[state.k][4] / v - 1) * 100).toFixed(1) + '%') })
      info.textContent = parts.join(' · ')
      stopBox.innerHTML = ''
      if (pi >= 0) stopBox.appendChild(makeStop(stops[pi], pi))
      else if (state.k >= win.to - 1) {
        var reveals = stops.map(function (s) { return s.reveal }).filter(Boolean)
        if (reveals.length) {
          var box = html('div')
          box.appendChild(html('span', 'k-stop-tag', '走完了，回头看'))
          stops.forEach(function (s) { if (s.reveal) box.appendChild(html('p', '', s.reveal)) })
          stopBox.appendChild(box)
        }
      } else if (state.lastFeedback) stopBox.appendChild(state.lastFeedback)
    }
    function makeStop(stop, pi) {
      var box = html('div')
      box.appendChild(html('span', 'k-stop-tag', stop.title || '走到这里，先停一下'))
      if (stop.question) box.appendChild(html('div', 'k-quiz-q', stop.question))
      if (stop.hint) box.appendChild(html('p', 'k-hint', stop.hint))
      var opts = html('div', 'k-opts')
      stop.options.forEach(function (opt, oi) {
        var b = html('button', 'k-opt'); b.type = 'button'
        b.appendChild(html('span', 'k-letter', String.fromCharCode(65 + oi)))
        b.appendChild(document.createTextNode(opt.label))
        b.addEventListener('click', function () {
          state.answered[pi] = true
          opts.remove()
          var fb = html('div', 'k-feedback ' + (opt.ok ? 'is-right' : 'is-wrong'))
          fb.appendChild(html('b', '', opt.ok ? '对。' : '不对。'))
          fb.appendChild(document.createTextNode(opt.feedback || ''))
          box.appendChild(fb)
          box.appendChild(html('div', 'k-skip', '接着往后拖，看看后来怎么走。'))
          state.lastFeedback = fb
        })
        opts.appendChild(b)
      })
      box.appendChild(opts)
      var skip = html('div', 'k-skip')
      var a = html('a', '', '不想答，直接看结果'); a.href = '#'; a.setAttribute('role', 'button')
      a.addEventListener('click', function (evt) { evt.preventDefault(); for (var i = 0; i < stops.length; i++) state.answered[i] = true; state.k = win.to - 1; state.lastFeedback = null; render() })
      skip.appendChild(a)
      box.appendChild(skip)
      return box
    }
    var stopPlay = function () { if (state.timer) { clearInterval(state.timer); state.timer = null } play.textContent = '▶' }
    range.addEventListener('input', function () { stopPlay(); state.k = Number(range.value); if (pending() < 0) state.lastFeedback = null; render() })
    play.addEventListener('click', function () {
      if (state.timer) return stopPlay()
      play.textContent = '❚❚'
      state.timer = setInterval(function () {
        if (state.k >= win.to - 1 || pending() >= 0) return stopPlay()
        state.k += 1
        if (pending() >= 0) state.lastFeedback = null
        render()
      }, 110)
    })
    render()
    observe(node, render)
  }

  /* ---------- 测验：<div class="k-quiz"> 里放一段 type=application/json、class=k-quiz-data 的数据 ---------- */
  function buildQuiz(node) {
    if (node._kitQuiz) return
    node._kitQuiz = true
    var data = readJson(node, 'k-quiz-data', '测验')
    if (!data || !Array.isArray(data.options) || data.options.length < 2) return fail(node, '测验至少要有两个选项')
    var answer = Number.isInteger(data.answer) ? data.answer : data.options.findIndex(function (o) { return o.ok })
    if (answer < 0) return fail(node, '测验没有标出正确选项（ok: true）')
    data.title = fillVals(node, '测验标题', data.title); data.question = fillVals(node, '题干', data.question); data.hint = fillVals(node, '提示', data.hint)
    data.options.forEach(function (o) { o.label = fillVals(node, '选项', o.label); o.feedback = fillVals(node, '反馈', o.feedback) })
    node.innerHTML = ''
    // 一页多题时给每题编号（H5P 题组的做法）；一页一题时不编号，页标题就是题干
    var mates = [].slice.call(node.parentNode.children).filter(function (c) { return c.classList.contains('k-quiz') })
    if (mates.length > 1) node.appendChild(html('div', 'k-quiz-no', '第 ' + (mates.indexOf(node) + 1) + ' / ' + mates.length + ' 题'))
    if (data.title) node.appendChild(html('div', 'k-quiz-title', data.title))
    if (data.question) node.appendChild(html('div', 'k-quiz-q', data.question))
    if (data.hint) node.appendChild(html('p', 'k-hint', data.hint))
    var opts = html('div', 'k-opts')
    data.options.forEach(function (opt, oi) {
      var b = html('button', 'k-opt'); b.type = 'button'
      b.appendChild(html('span', 'k-letter', String.fromCharCode(65 + oi)))
      b.appendChild(document.createTextNode(opt.label))
      b.addEventListener('click', function () {
        opts.querySelectorAll('button').forEach(function (x) { x.disabled = true; x.setAttribute('aria-pressed', 'false') })
        b.setAttribute('aria-pressed', 'true')
        var right = oi === answer
        b.classList.add(right ? 'is-right' : 'is-wrong')
        b.firstChild.textContent = right ? '✓' : '✕'
        if (!right && opts.children[answer]) { opts.children[answer].classList.add('is-right'); opts.children[answer].firstChild.textContent = '✓' }
        var old = node.querySelector('.k-feedback'); if (old) old.remove()
        var fb = html('div', 'k-feedback ' + (right ? 'is-right' : 'is-wrong'))
        fb.appendChild(html('b', '', right ? '对。' : '不对。'))
        fb.appendChild(document.createTextNode(opt.feedback || (right ? '' : '正确的是：' + data.options[answer].label + '。' + (data.options[answer].feedback || ''))))
        node.appendChild(fb)
      })
      opts.appendChild(b)
    })
    node.appendChild(opts)
  }

  /* ---------- 页：每页一个 <section class="k-slide">；套件补编号、类型标签和版式类 ---------- */
  var KIND_NAME = { cover: '开场', lecture: '讲解', quiz: '练习', replay: '实战', summary: '小结' }
  var KIND_ORDER = ['cover', 'lecture', 'quiz', 'replay', 'summary']
  function kindOfSlide(slide) {
    if (slide.classList.contains('k-cover')) return 'cover'
    if (slide.querySelector('.k-replay')) return 'replay'
    if (slide.querySelector('.k-quiz')) return 'quiz'
    if (slide.classList.contains('k-summary')) return 'summary'
    return 'lecture'
  }
  function buildSlides(root) {
    var slides = [].slice.call(root.querySelectorAll('.k-slide'))
    if (!slides.length) return
    var tally = {}, nos = []
    slides.forEach(function (slide) {
      if (slide._kitSlide) return
      slide._kitSlide = true
      var kind = kindOfSlide(slide)
      tally[kind] = (tally[kind] || 0) + 1
      slide.classList.add('k-slide--' + kind)
      if (kind === 'quiz' || kind === 'replay') slide.classList.add('k-exercise')
      var h2 = [].slice.call(slide.children).filter(function (c) { return c.tagName === 'H2' })[0]
      var head = html('header', 'k-slide-head'), tag = html('div', 'k-slide-tag')
      nos.push(tag.appendChild(html('span', 'k-slide-no')))
      tag.appendChild(html('span', 'k-slide-kind', KIND_NAME[kind]))
      head.appendChild(tag)
      if (h2) { slide.insertBefore(head, h2); head.appendChild(h2) } else slide.insertBefore(head, slide.firstChild)
      // 左文右图：图之外的块收进一列；只有图没有文字，或作者写了 is-stack，就通栏
      var rest = [].slice.call(slide.children).filter(function (c) { return c !== head && c.tagName !== 'FIGURE' })
      var hasFigure = [].slice.call(slide.children).some(function (c) { return c.tagName === 'FIGURE' })
      if (slide.classList.contains('is-stack') || !hasFigure || !rest.length) slide.classList.add('k-slide--stack')
      else {
        slide.classList.add('k-slide--split')
        ;[].slice.call(slide.children).filter(function (c) { return c.tagName === 'FIGURE' })[0].classList.add('k-slide-main')
        var box = html('div', 'k-slide-text')
        slide.insertBefore(box, rest[0])
        rest.forEach(function (c) { box.appendChild(c) })
      }
    })
    var pad = function (n) { return (n < 10 ? '0' : '') + n }
    nos.forEach(function (n, i) { n.textContent = pad(i + 1) + ' / ' + pad(slides.length) })
    var head = root.querySelector('.k-head')
    if (head && !head.querySelector('.k-deck-meta')) {
      var parts = KIND_ORDER.filter(function (k) { return tally[k] }).map(function (k) { return KIND_NAME[k] + ' ' + tally[k] })
      head.appendChild(html('div', 'k-deck-meta', '共 ' + slides.length + ' 页 · ' + parts.join(' · ')))
    }
  }

  /* ---------- 示意图：<figure class="k-sketch" data-height> + k-sketch-data（坐标 x 0~100 从左到右，y 0~100 从下到上） ---------- */
  function buildSketch(node) {
    if (node._kitSketch) return
    node._kitSketch = true
    var d = readJson(node, 'k-sketch-data', '示意图')
    if (!d) return fail(node, '示意图缺 k-sketch-data')
    var path = d.path
    var okPoint = function (p) { return Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1]) }
    if (!Array.isArray(path) || path.length < 2 || !path.every(okPoint)) return fail(node, '示意图的 path 至少要有两个点，每个点写成 [x, y]（0~100）')
    var svg = node.querySelector('svg')
    if (!svg) { svg = el('svg', { role: 'img' }); node.insertBefore(svg, node.firstChild) }
    svg.setAttribute('aria-label', d.alt || '示意图')
    var render = function () {
      var width = Math.max(260, Math.floor(node.getBoundingClientRect().width)), height = Number(node.getAttribute('data-height')) || 260
      var padL = 10, padR = 12, padT = 28, padB = 24
      var X = function (x) { return padL + x / 100 * (width - padL - padR) }, Y = function (y) { return padT + (100 - y) / 100 * (height - padT - padB) }
      while (svg.firstChild) svg.removeChild(svg.firstChild)
      svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
      var g = el('g', { 'font-size': '12.5', 'font-family': 'inherit' })
      svg.appendChild(g)
      g.appendChild(el('line', { x1: padL, x2: width - padR, y1: height - padB, y2: height - padB, stroke: 'var(--c-line)', 'stroke-width': '1' }))
      ;(d.zones || []).forEach(function (z) {
        var a = path[z.from], b = path[z.to], fill = TONE_FILL[z.tone] || TONE_FILL.key
        if (!a || !b) return fail(node, '示意图的区间 from/to 指向了 path 里没有的点')
        var x1 = X(Math.min(a[0], b[0])), x2 = X(Math.max(a[0], b[0]))
        g.appendChild(el('rect', { x: x1, y: padT, width: x2 - x1, height: height - padT - padB, fill: fill, opacity: '.1' }))
        if (z.label) g.appendChild(el('text', { x: (x1 + x2) / 2, y: padT - 8, 'text-anchor': 'middle', fill: fill, 'font-weight': '650', class: 'k-lbl', halo: 1 }, z.label))
      })
      ;(d.guides || []).forEach(function (gd) {
        if (!okPoint(gd.a) || !okPoint(gd.b)) return fail(node, '示意图的参考线要写 a 和 b 两个点，每个点 [x, y]')
        var color = KIND_COLOR[gd.kind] || KIND_COLOR.key
        g.appendChild(el('line', { x1: X(gd.a[0]), y1: Y(gd.a[1]), x2: X(gd.b[0]), y2: Y(gd.b[1]), stroke: color, 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-dasharray': gd.dash === false ? '' : '6 4' }))
        if (gd.label) {
          var rightward = gd.a[0] <= gd.b[0], ex = X(rightward ? gd.b[0] : gd.a[0]), ey = Y(rightward ? gd.b[1] : gd.a[1])
          g.appendChild(el('text', { x: ex, y: ey - 8, 'text-anchor': ex > width * 0.72 ? 'end' : ex < width * 0.3 ? 'start' : 'middle', fill: color, 'font-weight': '650', class: 'k-lbl', halo: 1 }, gd.label))
        }
      })
      g.appendChild(el('polyline', { points: path.map(function (p) { return X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1) }).join(' '), fill: 'none', stroke: 'var(--c-ink)', 'stroke-width': '2.4', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }))
      ;(d.marks || []).forEach(function (m) {
        var p = path[m.at], color = KIND_COLOR[m.kind] || KIND_COLOR.key
        if (!p) return fail(node, '示意图的标注 at 指向了 path 里没有的点（第 ' + m.at + ' 个）')
        var x = X(p[0]), y = Y(p[1])
        g.appendChild(el('circle', { cx: x, cy: y, r: 5, fill: 'var(--c-bg)', stroke: color, 'stroke-width': '2.4' }))
        if (m.label) g.appendChild(el('text', { x: x, y: m.pos === 'below' ? y + 22 : y - 12, 'text-anchor': x > width * 0.8 ? 'end' : x < width * 0.2 ? 'start' : 'middle', fill: color, 'font-weight': '650', class: 'k-lbl', halo: 1 }, m.label))
      })
      ;(d.labels || []).forEach(function (l) { g.appendChild(el('text', { x: X(l.x), y: Y(l.y), 'text-anchor': l.anchor || 'middle', fill: 'var(--c-ink3)', class: 'k-lbl' }, l.text)) })
      g.appendChild(el('text', { x: width - padR, y: height - 7, 'text-anchor': 'end', fill: 'var(--c-ink3)', 'font-size': '12' }, '示意 · 非真实行情'))
    }
    render()
    observe(node, render)
  }

  /* ---------- 术语气泡：<dfn class="k-term" data-def="一句话解释">术语</dfn> ---------- */
  var pop = null, popFor = null
  function closePop() { if (pop) { pop.remove(); pop = null } if (popFor) { popFor.setAttribute('aria-expanded', 'false'); popFor = null } }
  function openPop(root, t, def) {
    closePop()
    pop = html('div', 'k-term-pop', def)
    pop.setAttribute('role', 'tooltip')
    root.appendChild(pop)
    var r = t.getBoundingClientRect(), pr = root.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight
    var flip = r.bottom + 10 + ph > pr.bottom && r.top - pr.top > ph + 20
    pop.style.top = Math.max(4, (flip ? r.top - ph - 10 : r.bottom + 10) - pr.top + root.scrollTop) + 'px'
    pop.style.left = Math.max(8, Math.min(r.left - pr.left + r.width / 2 - pw / 2, root.clientWidth - pw - 8)) + 'px'
    popFor = t; t.setAttribute('aria-expanded', 'true')
  }
  function buildTerms(root) {
    root.querySelectorAll('.k-term').forEach(function (t) {
      if (t._kitTerm) return
      t._kitTerm = true
      var def = t.getAttribute('data-def')
      if (!def) return fail(t, '术语没写解释（data-def）：' + t.textContent)
      t.setAttribute('tabindex', '0'); t.setAttribute('role', 'button'); t.setAttribute('aria-expanded', 'false')
      var toggle = function () { if (popFor === t) closePop(); else openPop(root, t, def) }
      t.addEventListener('click', function (evt) { evt.preventDefault(); toggle() })
      t.addEventListener('keydown', function (evt) { if (evt.key === 'Enter' || evt.key === ' ') { evt.preventDefault(); toggle() } })
    })
    if (!root._kitDoc) {
      root._kitDoc = true
      document.addEventListener('click', function (evt) { if (pop && !pop.contains(evt.target) && evt.target !== popFor) closePop() })
      document.addEventListener('keydown', function (evt) { if (evt.key === 'Escape') closePop() })
    }
  }

  /* ---------- 行情数值：<data class="k-val" data-stock data-date data-field>（文本由套件从真实日线填） ---------- */
  var FIELD_NAME = { open: '开盘价', high: '最高价', low: '最低价', close: '收盘价', chg: '当日涨跌幅', range: '区间涨跌幅', volx: '成交量倍数', vol: '成交量', maoff: '相对均线位置', days: '交易日数', hi: '区间最高价', lo: '区间最低价' }
  /* 取一个行情数字：k-val 和 {{代码|日期|字段}} 占位符共用这一套算法 */
  function valText(code, date, from, to, field, period) {
    var stock = CW.stocks[code]
    if (!stock) return { error: '找不到行情：' + code }
    var rows = stock.rows
    var i = indexOfDate(rows, date)
    var a = from ? indexOfDate(rows, from) : i
    var b = to ? indexOfDate(rows, to) : i
    if (a < 0 || b < a) { var bad = a < 0 ? [date, from].filter(Boolean)[0] : to; return { error: '日期不是交易日或不在行情区间内：' + bad + around(rows, bad) } }
    var text = null, cls = ''
    if (field === 'range') { text = pctText(rows[b][4] / rows[a][4] - 1); cls = clsOf(rows[b][4] - rows[a][4]) }
    else if (field === 'days') text = String(b - a) + ' 个交易日'
    else if (field === 'hi' || field === 'lo') { var pick = rows.slice(a, b + 1).map(function (r) { return r[field === 'hi' ? 2 : 3] }); text = (field === 'hi' ? Math.max.apply(null, pick) : Math.min.apply(null, pick)).toFixed(2) }
    else if (i < 0) return { error: '缺日期' }
    else if (field === 'open' || field === 'high' || field === 'low' || field === 'close') text = rows[i][field === 'open' ? 1 : field === 'high' ? 2 : field === 'low' ? 3 : 4].toFixed(2)
    else if (field === 'chg') { if (i === 0) return { error: '第一天没有前一根 K 线，算不出涨跌幅' }; text = pctText(rows[i][4] / rows[i - 1][4] - 1); cls = clsOf(rows[i][4] - rows[i - 1][4]) }
    else if (field === 'volx') { var prev = rows.slice(Math.max(0, i - 20), i); if (!prev.length) return { error: '前面没有 K 线，算不出量比' }; var mean = prev.reduce(function (s, r) { return s + r[5] }, 0) / prev.length; text = (rows[i][5] / mean).toFixed(1) + ' 倍' }
    else if (field === 'vol') text = (rows[i][5] / 10000).toFixed(0) + ' 万手'
    else if (field === 'maoff') { var ma = sma(rows.map(function (r) { return r[4] }), period)[i]; if (ma == null) return { error: '这一根 K 线之前不足 ' + period + ' 根，算不出 M' + period }; var off = rows[i][4] / ma - 1; text = (off >= 0 ? '上方 ' : '下方 ') + Math.abs(off * 100).toFixed(1) + '%'; cls = clsOf(off) }
    else return { error: '不认识的字段：' + field }
    return { text: text, cls: cls, title: (stock.name ? stock.name + ' ' : '') + code + ' ' + [date, from, to].filter(Boolean).join(' → ') + ' ' + (FIELD_NAME[field] || field) + '（真实日线）' }
  }
  function buildVals(root) {
    root.querySelectorAll('.k-val').forEach(function (n) {
      if (n._kitVal) return
      n._kitVal = true
      var r = valText(n.getAttribute('data-stock'), n.getAttribute('data-date'), n.getAttribute('data-from'), n.getAttribute('data-to'), n.getAttribute('data-field') || 'close', Number(n.getAttribute('data-ma')) || 60)
      if (r.error) return fail(n, 'k-val ' + r.error)
      n.textContent = r.text
      if (r.cls) n.classList.add(r.cls)
      n.title = r.title
    })
    fillTextNodes(root)
  }

  /* 文字里的占位符同样从真实日线取（作者在正文句子里写了 {{代码|日期|字段}} 也成立） */
  function fillTextNodes(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = []
    for (var n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n)
    nodes.forEach(function (node) {
      var text = node.textContent, parent = node.parentElement
      if (text.indexOf('{{') < 0 || !parent || parent.closest('script, style, svg, .k-val')) return
      var re = new RegExp(PLACEHOLDER.source, 'g'), frag = document.createDocumentFragment(), last = 0, m
      while ((m = re.exec(text))) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)))
        var r = valText(m[1], m[3] ? null : m[2], m[3] ? m[2] : null, m[3] || null, m[4], Number(m[5]) || 60)
        if (r.error) { fail(parent, '文字里的占位符 ' + m[0] + '：' + r.error); frag.appendChild(document.createTextNode(m[0])) }
        else {
          var span = html('span', 'k-val' + (r.cls ? ' ' + r.cls : ''), r.text)
          span.title = r.title
          frag.appendChild(span)
          CW.filled.push(r.title + ' → ' + r.text + ' ——「' + text.slice(0, 60) + (text.length > 60 ? '…' : '') + '」')
        }
        last = m.index + m[0].length
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)))
      node.parentNode.replaceChild(frag, node)
    })
  }

  /* 题干、选项、反馈、图上标注里的行情数字：写 {{代码|日期|字段}} 或 {{代码|起..止|字段}}，由套件从真实日线填 */
  var PLACEHOLDER = /\{\{\s*(\d{6})\s*\|\s*(\d{4}-\d{2}-\d{2})(?:\s*\.\.\s*(\d{4}-\d{2}-\d{2}))?\s*\|\s*([a-z]+)(?:\s*\|\s*(\d+))?\s*\}\}/g
  CW.filled = []
  function fillVals(node, what, value) {
    if (typeof value !== 'string' || value.indexOf('{{') < 0) return value
    var from = CW.filled.length
    var out = value.replace(PLACEHOLDER, function (m, code, date, to, field, ma) {
      var r = valText(code, to ? null : date, to ? date : null, to || null, field, Number(ma) || 60)
      if (r.error) { fail(node, what + '里的占位符 ' + m + '：' + r.error); return m }
      CW.filled.push(r.title + ' → ' + r.text)
      return r.text
    })
    for (var i = from; i < CW.filled.length; i++) CW.filled[i] += ' ——「' + out.slice(0, 60) + (out.length > 60 ? '…' : '') + '」'
    return out
  }

  function init(root) {
    buildSlides(root)
    root.querySelectorAll('.k-chart[data-stock]').forEach(buildChart)
    root.querySelectorAll('.k-replay').forEach(buildReplay)
    root.querySelectorAll('.k-quiz').forEach(buildQuiz)
    root.querySelectorAll('.k-sketch').forEach(buildSketch)
    buildVals(root)
    buildTerms(root)
  }
  /* ---------- 宿主桥：页在 iframe 里时上报高度、接收主题（直接打开时没有宿主，什么都不做） ---------- */
  function bridge() {
    if (window.parent === window) return
    var root = document.documentElement
    var post = function () {
      window.parent.postMessage({ type: 'deck:resize', height: Math.ceil(Math.max(document.body.scrollHeight, root.scrollHeight)) }, '*')
    }
    window.addEventListener('message', function (evt) {
      var d = evt.data
      if (d && d.type === 'deck:theme') { root.setAttribute('data-theme', d.theme === 'dark' ? 'dark' : 'light'); post() }
    })
    if (typeof ResizeObserver === 'function') new ResizeObserver(post).observe(document.body)
    window.addEventListener('load', post)
    post()
  }

  CW.render = function () { init(document.querySelector('.k-lesson') || document.body); bridge() }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', CW.render)
  else CW.render()
})()
