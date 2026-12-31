/* 运营后台界面套件交互（ops-* 原型共用）：
   页签 [data-tabs]/[data-tab] ↔ [data-panels]/[data-panel]、弹窗 [data-open]/[data-close]、
   行菜单 [data-menu-btn]、分段筛选 [data-filter] ↔ 行 [data-filter-row]、
   搜索 [data-filter-input] ↔ 表 [data-filter-table]、开关 .ok-switch、用途多选 .ok-chip[data-multi]。 */
(function () {
  function closeMenus(except) {
    document.querySelectorAll('.ok-menu-wrap.open').forEach(function (w) {
      if (w === except) return;
      w.classList.remove('open');
      w.querySelector('.ok-menu').hidden = true;
      w.querySelector('[data-menu-btn]').setAttribute('aria-expanded', 'false');
    });
  }
  function closeMasks() {
    document.querySelectorAll('.ok-mask:not([hidden])').forEach(function (m) { m.hidden = true; });
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    var mb = t.closest && t.closest('[data-menu-btn]');
    if (mb) {
      var wrap = mb.closest('.ok-menu-wrap');
      var menu = wrap.querySelector('.ok-menu');
      var open = menu.hidden;
      closeMenus(wrap);
      menu.hidden = !open;
      wrap.classList.toggle('open', open);
      mb.setAttribute('aria-expanded', String(open));
      return;
    }
    var ob = t.closest && t.closest('[data-open]');
    if (ob) {
      closeMenus();
      var d = document.getElementById(ob.getAttribute('data-open'));
      if (d) d.hidden = false;
      return;
    }
    var cb = t.closest && t.closest('[data-close]');
    if (cb) { var m = cb.closest('.ok-mask'); if (m) m.hidden = true; return; }
    if (t.classList && t.classList.contains('ok-mask')) { t.hidden = true; return; }
    var sw = t.closest && t.closest('.ok-switch');
    if (sw) {
      sw.classList.toggle('on');
      sw.setAttribute('aria-checked', String(sw.classList.contains('on')));
      return;
    }
    var chip = t.closest && t.closest('.ok-chip');
    if (chip) {
      var box = chip.parentNode;
      if (box.hasAttribute('data-multi')) {
        chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
      } else {
        box.querySelectorAll('.ok-chip').forEach(function (c) { c.setAttribute('aria-pressed', String(c === chip)); });
      }
      return;
    }
    closeMenus();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    closeMenus();
    closeMasks();
  });

  // 页签
  document.querySelectorAll('[data-tabs]').forEach(function (group) {
    var panels = group.parentNode.parentNode.querySelector(':scope > [data-panels]');
    if (!panels) return;
    group.querySelectorAll('[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-tab');
        group.querySelectorAll('[data-tab]').forEach(function (b) { b.classList.toggle('on', b === btn); });
        panels.querySelectorAll('[data-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== id; });
      });
    });
  });

  // 分段筛选（用途 / 状态）：行上 data-filter-row 写空格分隔的命中值
  document.querySelectorAll('[data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var value = btn.getAttribute('data-filter');
      var group = btn.parentNode;
      group.querySelectorAll('[data-filter]').forEach(function (b) { b.classList.toggle('on', b === btn); });
      document.querySelectorAll('[data-filter-row]').forEach(function (row) {
        var keys = row.getAttribute('data-filter-row').split(' ');
        row.hidden = value !== 'all' && keys.indexOf(value) === -1;
      });
    });
  });

  // 搜索：按行文本包含
  document.querySelectorAll('[data-filter-input]').forEach(function (input) {
    input.addEventListener('input', function () {
      var table = document.querySelector(input.getAttribute('data-filter-input'));
      if (!table) return;
      var q = input.value.trim().toLowerCase();
      table.querySelectorAll('tbody tr').forEach(function (row) {
        row.hidden = q !== '' && row.textContent.toLowerCase().indexOf(q) === -1;
      });
    });
  });
})();
