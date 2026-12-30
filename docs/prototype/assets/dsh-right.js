/* ============================================================
   dsh 框架交互（学员端共享行为 · R31–R34）
   1. 右栏页签：.right 内 .rtab[data-pane] 点击切换 .rpane[data-pane]
   2. 中央视图页签：.main 内 .vtab[data-view] 点击切换 .viewpane[data-view]
   3. 侧栏折叠：.tgl 点击切换 .dsh-row 的 sb-hide（DSH sidebar toggle）
   4. 右栏开合：[data-action=toggle-right] 切换 .dsh-row 的 has-right
   5. 底部终端收起：.bt-close 隐藏 .dsh-bottom；[data-action=toggle-bottom] 恢复
   6. 模式循环：[data-cycle="a,b"] 点击轮换 <span class="cv"> 的值
   7. 主题切换：[data-action=toggle-theme] 切换 body.dsh-light 并更新标签
   8. 自动上下文开关：[data-action=toggle-ctx] 开/关并置灰
   9. 外观三态：[details.appear] 图标钮弹菜单，.opt[data-mode=light|dark|auto] 单选（当前项打勾；跟随取系统偏好）
   10. 弹出菜单：details.appear / details.acct 外部点击或 Esc 收起
   页签是页内动作用 <button>；跨页导航不经过此脚本。
   ============================================================ */
(function () {
  'use strict';

  function pick(root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }

  /* 1. 右栏页签 */
  pick(document, '.right').forEach(function (right) {
    var tabs = pick(right, '.rtab'), panes = pick(right, '.rpane');
    if (!tabs.length || !panes.length) return;
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var key = tab.getAttribute('data-pane');
        tabs.forEach(function (t) { t.classList.toggle('on', t === tab); });
        panes.forEach(function (p) { p.classList.toggle('on', p.getAttribute('data-pane') === key); });
      });
    });
  });

  /* 2. 中央视图页签（对话/轨迹/用量）*/
  pick(document, '.main').forEach(function (main) {
    var tabs = pick(main, '.vtab'), panes = pick(main, '.viewpane');
    if (!tabs.length || !panes.length) return;
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var key = tab.getAttribute('data-view');
        tabs.forEach(function (t) { t.classList.toggle('on', t === tab); });
        panes.forEach(function (p) { p.classList.toggle('on', p.getAttribute('data-view') === key); });
        var sc = main.querySelector('.scroll');
        if (sc) sc.scrollTop = 0;
      });
    });
  });

  /* 3. 侧栏折叠 */
  pick(document, '.tgl').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var row = btn.closest('.dsh-row');
      if (row) row.classList.toggle('sb-hide');
    });
  });

  /* 4. 右栏开合 */
  pick(document, '[data-action="toggle-right"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var row = btn.closest('.dsh-row');
      if (row) row.classList.toggle('has-right');
    });
  });

  /* 5. 底部终端收起 / 恢复 */
  pick(document, '.bt-close').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var bar = btn.closest('.dsh-bottom');
      if (bar) bar.classList.add('hide');
    });
  });
  pick(document, '[data-action="toggle-bottom"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var frame = btn.closest('.dsh');
      var bar = frame ? frame.querySelector('.dsh-bottom') : null;
      if (bar) bar.classList.toggle('hide');
    });
  });

  /* 6. 模式循环：[data-cycle="自动,每次询问"] + <span class="cv">当前值</span> */
  pick(document, '[data-cycle]').forEach(function (btn) {
    var vals = btn.getAttribute('data-cycle').split(',');
    var cv = btn.querySelector('.cv');
    if (!cv || vals.length < 2) return;
    btn.addEventListener('click', function () {
      var cur = cv.textContent.trim();
      var i = vals.indexOf(cur);
      cv.textContent = vals[(i + 1) % vals.length];
    });
  });

  /* 7. 主题切换：明亮 ↔ 暗黑（body.dsh-light）*/
  pick(document, '[data-action="toggle-theme"]').forEach(function (btn) {
    var cv = btn.querySelector('.cv');
    btn.addEventListener('click', function () {
      var light = document.body.classList.toggle('dsh-light');
      if (cv) cv.textContent = light ? '明亮' : '暗黑';
    });
  });

  /* 8. 自动上下文开关：开 ↔ 关，关闭时整钮置灰 */
  pick(document, '[data-action="toggle-ctx"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var off = btn.classList.toggle('off');
      var x = btn.querySelector('.x');
      if (x) x.textContent = off ? '开' : '关';
    });
  });

  /* 9. 外观三态（菜单单选）：details.appear 内三选一；模式存于 data-mode（summary 图标由 CSS 按模式显示）；
        明亮 / 暗黑 / 跟随系统；「跟随」取系统偏好并实时随系统切换（body.dsh-light 表示明亮） */
  var prefersDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var APPEARANCE_LABEL = { light: '明亮', dark: '暗黑', auto: '跟随系统' };
  var appear = pick(document, 'details.appear')[0] || null;
  function applyAppearance(mode) {
    var dark = mode === 'dark' || (mode === 'auto' && prefersDark && prefersDark.matches);
    document.body.classList.toggle('dsh-light', !dark);
  }
  if (appear) {
    applyAppearance(appear.getAttribute('data-mode') || 'light');
    pick(appear, '.opt').forEach(function (opt) {
      opt.addEventListener('click', function () {
        var mode = opt.getAttribute('data-mode') || 'light';
        appear.setAttribute('data-mode', mode);
        pick(appear, '.opt').forEach(function (o) {
          o.setAttribute('aria-checked', o === opt ? 'true' : 'false');
        });
        applyAppearance(mode);
        var sum = appear.querySelector('summary');
        if (sum) { sum.title = '外观：' + APPEARANCE_LABEL[mode]; sum.focus(); }
        appear.open = false;
      });
    });
  }
  if (prefersDark) {
    prefersDark.addEventListener('change', function () {
      if (appear && appear.getAttribute('data-mode') === 'auto') applyAppearance('auto');
    });
  }

  /* 10. 弹出菜单（details.appear / details.acct）：外部点击或 Esc 收起 */
  pick(document, 'details.appear, details.acct').forEach(function (d) {
    document.addEventListener('pointerdown', function (e) {
      if (d.open && !d.contains(e.target)) d.open = false;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && d.open) {
        d.open = false;
        var sum = d.querySelector('summary');
        if (sum) sum.focus();
      }
    });
  });
})();
