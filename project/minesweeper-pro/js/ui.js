/*
 * 界面层：首页 / 对局 / 统计 / 结算 / 设置
 */
(function () {
  'use strict';

  var Store = window.MSStore;
  var Sound = window.MSSound;
  var Game = window.MSGame;
  var Solver = window.MSSolver;
  var MineFile = window.MSMineFile;
  var StatsFile = window.MSStatsFile;
  var Glass = window.QyinGlass;

  var MAX_ROWS = 24;
  var MAX_COLS = 30;
  var MAX_MINES = 719;

  /* 难度图标：纯图形，不依赖文字，缩小到小尺寸也能一眼分辨 */
  var ICON = {
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><path d="M17 13.5v7M13.5 17h7"/></svg>',
    flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 21V4"/><path d="M6 4.5h11l-2.6 4L17 12.5H6"/></svg>',
    mine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="5.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg>',
    flame: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22c4.4 0 7-2.8 7-6.6 0-2.7-1.6-5-3.7-7.4-.5 2-1.5 3.2-2.7 3.8C12.9 8.4 11.6 5 14 2c-5 1-8.9 5.4-8.9 10.8C5.1 17.4 7.7 22 12 22Z"/><path d="M12 22c1.9 0 3.2-1.3 3.2-3.1 0-1.6-1.1-2.7-2.3-3.9-.6 1.2-1.5 1.9-2.4 2.3-.3-.9-.2-2 .3-3.1-1.9 1.2-3 3.2-3 5 0 1.7 1.4 2.8 4.2 2.8Z"/></svg>',
    sprout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21v-8"/><path d="M12 13C7 13 4 10 4 5c5 0 8 3 8 8Z"/><path d="M12 15c0-4 3-7 8-7 0 5-3 8-8 8Z"/></svg>',
    crown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5l4.2 3.4L12 5l4.8 5.9L21 7.5l-1.6 11H4.6L3 7.5Z"/><path d="M6 21h12"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.4" fill="currentColor" stroke="none"/><circle cx="16" cy="17" r="2.4" fill="currentColor" stroke="none"/></svg>'
  };

  var PRESETS = [
    { key: 'wheelchair', name: '入门', rows: 8, cols: 8, mines: 8, icon: ICON.sprout, cls: 'd-wheelchair', desc: '8×8 少雷，先熟悉规则' },
    { key: 'easy', name: '初级', rows: 10, cols: 10, mines: 15, icon: ICON.flag, cls: 'd-easy', desc: '10×10，推理为主' },
    { key: 'normal', name: '中级', rows: 16, cols: 16, mines: 40, icon: ICON.mine, cls: 'd-normal', desc: '16×16，标准强度' },
    { key: 'hard', name: '高级', rows: 16, cols: 30, mines: 99, icon: ICON.flame, cls: 'd-hard', desc: '16×30，考验全局观' },
    { key: 'hell', name: '专家', rows: 24, cols: 30, mines: 180, icon: ICON.crown, cls: 'd-expert', desc: '24×30 最大雷区' }
  ];

  var CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  var settings = Store.loadSettings();
  var game = null;
  var cellEls = [];
  var pressedIndex = -1;
  var saveTimer = null;
  var mode = 'dig';
  var statsTab = 'easy';
  var statsSwitchTimer = 0;  // 统计子页切换动画计时器，连点时只保留最后一次
  var deleteTargetKey = '';
  var ptr = null;
  var lastResultKey = null;
  var devShowMines = false;   // 开发者：临时高亮所有雷
  var devEdit = false;        // 开发者：自由编辑雷区
  var devTapCount = 0;        // 版本号连点计数
  var devTapTimer = null;
  var lastMine = null;        // 上一盘雷区快照，供结算「重开」保留雷局
  var lastBoard = null;       // 上一盘雷区（含尺寸），供 .mf 保存使用
  var infiniteLevel = 1;      // 闯关模式当前关卡
  var infiniteBase = null;    // 闯关模式起始难度快照
  var infiniteActive = false; // 闯关模式一轮进行中
  var infiniteKey = '';       // 当前闯关序列所属难度
  var challengeRunMs = 0;     // 本轮闯关累计用时
  var challengeRunId = '';    // 当前闯关序列 ID（排行按序列更新）
  var challengeRunRecorded = false;
  var glassMounted = false;   // 青音液态玻璃是否已挂载
  var scrollPerfBound = false; // 滚动性能降级监听是否已绑定（只绑一次）
  var glassRows = [];         // 玻璃主题下由开关行临时生成的原生控件记录
  var glassButtons = [];      // 已挂载玻璃按钮，便于动态重绘时释放失效实例
  var glassLabels = [];       // 已挂载玻璃标签（HUD / 胜率）
  var hudMultiState = null;   // 复雷胶囊上一次的可见状态，避免每次刷新都触发镜片重测
  var hudSignedState = null;  // 正反雷胶囊上一次的可见状态
  var glassGlyphs = [];       // 按钮文字的跟随位移包装，切回默认主题时完整还原

  /* ---------------- 工具 ---------------- */
  function $(id) { return document.getElementById(id); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(ms) {
    var t = Math.max(0, Math.floor(ms / 1000));
    return pad(Math.floor(t / 60)) + ':' + pad(t % 60);
  }
  function fmtTimePrecise(ms) {
    var m = Math.floor(ms / 60000);
    var s = Math.floor((ms % 60000) / 1000);
    var cs = Math.floor((ms % 1000) / 10);
    return pad(m) + ':' + pad(s) + '.' + pad(cs);
  }
  function fmtDate(ts) {
    var d = new Date(ts);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function presetByKey(k) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].key === k) return PRESETS[i];
    return null;
  }
  function mixText(m) {
    return '单' + m.single + ' 双' + m.double + ' 三' + m.triple;
  }
  /** 正反雷开局前按生成器同款公式预估正/反雷数，供难度列表与开始按钮分开显示 */
  function expectedSigned(net, N) {
    var n = Math.max(1, net | 0);
    var negMax = Math.max(0, Math.floor((N - 1 - n) / 2));
    var neg = Math.min(negMax, Math.max(1, Math.round(n * 0.28)));
    var pos = n + neg;
    if (pos + neg > N - 1 || neg < 1) return { pos: n, neg: 0 };
    return { pos: pos, neg: neg };
  }
  function signedText(pos, neg) {
    return '正' + pos + ' 反' + neg;
  }
  /** 对局中的雷数摘要：普通模式显示总雷数，复雷/正反雷分开显示 */
  function mineSummary(g) {
    if (g.multiMine) return mixText(g.mineMix);
    if (g.signedMine) return signedText(g.posMines, g.negMines);
    return g.mines + ' 雷';
  }
  // 手机竖屏下把横向大棋盘转为纵向，减少两侧留白
  function isPortraitPhone() {
    return typeof window !== 'undefined' && !!window.matchMedia &&
      window.matchMedia('(orientation: portrait) and (max-width: 760px)').matches;
  }
  function orientedBoard(rows, cols) {
    if (isPortraitPhone() && cols > rows && Math.max(rows, cols) >= 20) {
      return { rows: cols, cols: rows };
    }
    return { rows: rows, cols: cols };
  }
  /** 把三档雷格数量约束到棋盘容量与 719 颗上限内；超限时只削减，不转换成单雷 */
  function normalizeMix(mix, N) {
    var s = Math.max(0, parseInt(mix.single, 10) || 0);
    var d = Math.max(0, parseInt(mix.double, 10) || 0);
    var t = Math.max(0, parseInt(mix.triple, 10) || 0);
    var cap = Math.min(MAX_MINES, N - 1);
    while (s + 2 * d + 3 * t > cap) {
      if (t > 0) t--;
      else if (d > 0) d--;
      else if (s > 0) s--;
      else break;
    }
    while (s + d + t > N - 1) {
      if (t > 0) t--;
      else if (d > 0) d--;
      else if (s > 0) s--;
      else break;
    }
    if (s + d + t === 0 && cap >= 1) s = 1;
    return { single: s, double: d, triple: t };
  }
  /** 把自定义正/反雷数约束到棋盘容量：两者至少 1、正雷多于反雷（净值 ≥ 1）、合计不超可用格 */
  function normalizeSigned(pos, neg, N) {
    var cap = Math.min(MAX_MINES, N - 1);
    var p = Math.max(2, parseInt(pos, 10) || 0);
    var q = Math.max(1, parseInt(neg, 10) || 0);
    if (cap < 3) return { pos: 2, neg: 1 };
    q = Math.min(q, Math.max(1, Math.floor((cap - 1) / 2)));
    p = Math.max(p, q + 1);
    if (p + q > cap) p = cap - q;
    return { pos: p, neg: q };
  }
  /** 两根滑块的可调上限，随另一根联动，避免调着调着突然跳变 */
  function signedCaps(N, sg) {
    var cap = Math.min(MAX_MINES, N - 1);
    return {
      posMax: Math.max(sg.pos, cap - sg.neg),
      negMax: Math.max(sg.neg, Math.min(sg.pos - 1, cap - sg.pos))
    };
  }
  /** 根据另外两档的当前值算出每根滑块还能加多少，避免调到一半突然“拉满单雷” */
  function mixCaps(N, mix) {
    var cap = Math.min(MAX_MINES, N - 1);
    var s = Math.max(0, mix.single | 0);
    var d = Math.max(0, mix.double | 0);
    var t = Math.max(0, mix.triple | 0);
    return {
      single: Math.max(0, Math.min(cap, cap - 2 * d - 3 * t, N - 1 - d - t)),
      double: Math.max(0, Math.min(Math.floor(cap / 2), Math.floor((cap - s - 3 * t) / 2), N - 1 - s - t)),
      triple: Math.max(0, Math.min(Math.floor(cap / 3), Math.floor((cap - s - 2 * d) / 3), N - 1 - s - d))
    };
  }

  /* ---------------- 主题与界面材质 ---------------- */
  function resolvedTheme() {
    if (settings.theme === 'auto') {
      return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    return settings.theme === 'dark' ? 'dark' : 'light';
  }

  function applyTheme() {
    var t = settings.theme;
    var theme = resolvedTheme();
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0c0d10' : '#f3f4f6');
    var btns = document.querySelectorAll('#theme-seg .m-seg__btn');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].dataset.theme === t;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if (Glass && glassMounted && settings.skin === 'glass') {
      Glass.configure({ theme: theme });
    }
  }

  /** 液态玻璃使用独立视觉系统与真实组件；默认主题完全保留原样式 */
  function applySkin(defer) {
    var isGlass = settings.skin === 'glass';
    document.documentElement.setAttribute('data-skin', isGlass ? 'glass' : 'default');
    var btns = document.querySelectorAll('#skin-seg .m-seg__btn');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].dataset.skin === settings.skin;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if (defer) setTimeout(syncGlass, 0);
    else syncGlass();
  }

  function segIndex(selector, attr, value) {
    var btns = document.querySelectorAll(selector + ' [data-' + attr + ']');
    for (var i = 0; i < btns.length; i++) if (btns[i].dataset[attr] === value) return i;
    return 0;
  }

  function selectedIndex(selector) {
    var host = document.querySelector(selector);
    if (!host) return 0;
    var items = host.querySelectorAll('[data-qg-tab]');
    var selected = host.querySelector('.is-selected[data-qg-tab], .is-on[data-qg-tab]');
    var idx = selected ? Array.prototype.indexOf.call(items, selected) : 0;
    return idx < 0 ? 0 : idx;
  }

  var GLASS_BUTTON_SELECTORS = [
    '#btn-start', '.m-iconbtn', '.m-textbtn', '[data-close]', '#btn-continue', '#btn-continue-drop',
    '#btn-face', '#btn-guide-ok',
    '#btn-result-home', '#btn-result-rank', '#btn-result-new', '#btn-result-replay',
    '#btn-result-next', '#btn-result-settle',
    '#dialog-cancel', '#dialog-alt', '#dialog-ok', '#btn-formulas', '#formula-close', '#formula-ok',
    '#btn-details', '#details-close', '#details-ok',
    '#btn-delete-cancel', '#btn-delete-confirm', '[data-delete]', '[data-clear]',
    '.dev-tool', '#dev-level-prev', '#dev-level-go', '#dev-level-next'
  ];
  var GLASS_TAB_SELECTORS = ['#skin-seg', '#theme-seg', '#speed-seg', '#mode-seg', '#stats-tabs'];
  var GLASS_LABEL_SELECTORS = ['#hud-mines', '#hud-mix', '#hud-signed', '#hud-time', '#winrate'];

  /* schema 3 工作台配置按类型映射到本项目的真实实例（见 glass/project.json）。
   * 只覆盖工作台明确给出的属性，其余手感继续跟随项目默认。 */
  var GLASS_BUTTON_OPTIONS = { '#btn-start': { material: 0 } };
  // 水晶材质（material:0）+ 原色还原（clarity:1），由组件库绘制滑块按钮镜片
  var GLASS_SEEK_OPTIONS = {
    material: 0, clarity: 1, reflection: 'soft', quality: 'standard',
    elasticity: 1, stretch: 1, follow: 1, damping: 1, release: 1
  };
  var GLASS_FLIGHT_OPTIONS = { material: 0 };

  function copyAttributes(from, to) {
    Array.prototype.forEach.call(from.attributes, function (a) {
      to.setAttribute(a.name, a.value);
    });
  }

  /** 只替换标签，不替换子元素；用来避免 button 内嵌原生 checkbox 的非法结构 */
  function swapTag(el, tag) {
    var next = document.createElement(tag);
    copyAttributes(el, next);
    while (el.firstChild) next.appendChild(el.firstChild);
    if (el.parentNode) el.parentNode.replaceChild(next, el);
    return next;
  }

  /** 玻璃主题使用组件库的开关，原 .m-switch 只在默认主题出现 */
  function setupGlassRows() {
    var rows = document.querySelectorAll('[data-setting], #dev-edit-toggle');
    glassRows = [];
    Array.prototype.forEach.call(rows, function (row) {
      var span = row.querySelector('.m-switch');
      if (!span) return;
      var title = row.querySelector('.m-item__title');
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'qg-glass-input';
      input.setAttribute('role', 'switch');
      input.setAttribute('aria-label', title ? title.textContent.trim() : (row.dataset.setting || '设置'));
      input.checked = row.getAttribute('aria-checked') === 'true';
      span.parentNode.replaceChild(input, span);
      var glassRow = swapTag(row, 'div');
      glassRow.classList.add('glass-switch-row');
      glassRows.push({ row: glassRow, originalTag: 'button', span: span, input: input });
    });
  }

  function restoreGlassRows() {
    glassRows.forEach(function (rec) {
      if (rec.input.parentNode) rec.input.parentNode.replaceChild(rec.span, rec.input);
      var button = swapTag(rec.row, rec.originalTag);
      button.classList.remove('glass-switch-row');
    });
    glassRows = [];
  }

  /** 统一同步真实 aria、旧开关视觉与玻璃 checkbox */
  function setSwitchState(row, on) {
    if (!row) return;
    row.setAttribute('aria-checked', on ? 'true' : 'false');
    var span = row.querySelector('.m-switch');
    if (span) span.setAttribute('aria-checked', on ? 'true' : 'false');
    var input = row.querySelector('input.qg-glass-input');
    if (input) {
      if (input.checked !== on) input.checked = on;
      var h = Glass && Glass.get(input);
      if (h) {
        h.sync();
        // 触屏滚动时主循环被冻结，这里补一次重绘，避免开关偶发停留在旧色
        if (!document.documentElement.classList.contains('qg-scrolling')) h.refresh();
      }
    }
  }

  /** 青音镜片只位移带 data-qg-glyph 的直接子元素；纯文字需要包一层才能一起跟随 */
  function markGlassGlyphs(el) {
    var wrappers = [], attrs = [];
    Array.prototype.slice.call(el.childNodes).forEach(function (node) {
      if (node.nodeType === 3) {
        if (!node.nodeValue.trim()) return;
        var span = document.createElement('span');
        span.className = 'qg-text';
        span.setAttribute('data-qg-glyph', '');
        node.parentNode.replaceChild(span, node);
        span.appendChild(node);
        wrappers.push(span);
      } else if (node.nodeType === 1) {
        if (node.classList.contains('qg-lens') || node.matches('svg,img,canvas,input')) return;
        if (!node.hasAttribute('data-qg-glyph')) {
          node.setAttribute('data-qg-glyph', '');
          attrs.push(node);
        }
      }
    });
    if (wrappers.length || attrs.length) glassGlyphs.push({ el: el, wrappers: wrappers, attrs: attrs });
  }

  function unmarkGlassGlyphs(el) {
    for (var i = glassGlyphs.length - 1; i >= 0; i--) {
      if (glassGlyphs[i].el !== el) continue;
      var rec = glassGlyphs.splice(i, 1)[0];
      rec.wrappers.forEach(function (span) {
        if (!span.parentNode) return;
        var text = span.firstChild;
        span.parentNode.replaceChild(text, span);
      });
      rec.attrs.forEach(function (node) { node.removeAttribute('data-qg-glyph'); });
    }
  }

  function mountGlassButtons() {
    GLASS_BUTTON_SELECTORS.forEach(function (sel) {
      Array.prototype.forEach.call(document.querySelectorAll(sel), function (el) {
        if (!Glass.get(el)) {
          markGlassGlyphs(el);
          Glass.button(el, GLASS_BUTTON_OPTIONS[sel] || {});
          glassButtons.push(el);
        }
      });
    });
  }

  /** HUD 与胜率标签挂载轻量玻璃实例：只有按压/拖动反馈，不做背景采样 */
  function mountGlassLabels() {
    GLASS_LABEL_SELECTORS.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (!el || Glass.get(el)) return;
      Glass.label(el);
      glassLabels.push(el);
    });
  }

  function refreshGlassButtons() {
    if (!Glass || settings.skin !== 'glass') return;
    setTimeout(function () {
      if (!glassMounted) return;
      // 统计列表重绘会丢弃旧按钮，先释放旧实例再挂载新按钮，避免镜片残留与内存增长
      glassButtons = glassButtons.filter(function (el) {
        if (document.contains(el)) return true;
        var h = Glass.get(el);
        if (h) h.destroy();
        unmarkGlassGlyphs(el);
        return false;
      });
      mountGlassButtons();
    }, 0);
  }

  /** 面板从 hidden 变为可见后，原本 0 尺寸的镜片需要重新测量，否则按钮背景会消失 */
  function refreshGlassIn(root) {
    if (!Glass || !glassMounted || !root) return;
    // 先唤醒首屏暂停镜片，再等一帧测量尺寸；避免面板滑入动画期间按钮只剩文字。
    if (Glass.resumeIn) Glass.resumeIn(root);
    setTimeout(function () {
      var rootRect = root.getBoundingClientRect();
      var sheetLike = !!root.closest('.m-sheet, .m-dialog, .guide');
      var limit = sheetLike ? Math.min(window.innerHeight, rootRect.height || window.innerHeight) : window.innerHeight;
      var hosts = [];
      Array.prototype.forEach.call(root.querySelectorAll('.qg-host'), function (host) {
        if (host.clientWidth <= 0 || host.clientHeight <= 0) return;
        var r = host.getBoundingClientRect();
        var top = sheetLike ? (r.top - rootRect.top) : r.top;
        if (top > limit + 240 || top + r.height < -240) return;
        var h = Glass.get(host);
        if (h) hosts.push(h);
      });
      // 分两帧错峰刷新首屏镜片，避免打开设置页时一次性重绘造成掉帧
      var mid = Math.ceil(hosts.length / 2);
      hosts.slice(0, mid).forEach(function (h) { h.refresh(); });
      if (hosts.length > mid) requestAnimationFrame(function () {
        hosts.slice(mid).forEach(function (h) { h.refresh(); });
      });
    }, 0);
  }

  function mountGlassControls() {
    if (!Glass || glassMounted || settings.skin !== 'glass') return;
    Glass.configure({
      tabMode: 'smooth',
      reflection: 'soft', appearance: 'persistent', quality: 'light',
      theme: resolvedTheme(), frost: 0.8, thickness: 0.7,
      // 按钮采用青音「柔雾磨砂」配方：material 1（磨砂）+ soft 柔和反光，
      // 主按钮沿用 schema 3 的 material 0 水晶映射
      components: { button: { material: 1, reflection: 'soft' } }
    });
    setupGlassRows();
    Array.prototype.forEach.call(document.querySelectorAll('input.qg-glass-input'), function (el) {
      if (!Glass.get(el)) Glass.switch(el);
    });
    mountGlassButtons();
    mountGlassLabels();
    GLASS_TAB_SELECTORS.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el && !Glass.get(el)) {
        Glass.tabs(el, glassTabConfig(sel));
        enableTabsDragScroll(el);
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll('.m-range'), function (el) {
      if (!Glass.get(el)) Glass.slider(el, GLASS_SEEK_OPTIONS);
    });
    // 工作台 game.flight 按类型映射到棋盘容器，新增 surface 实例，不改棋盘业务与格子事件。
    var board = $('board');
    if (board && !Glass.get(board)) Glass.surface(board, GLASS_FLIGHT_OPTIONS);
    glassMounted = true;
    syncSwitches();
  }

  /** 标签栏溢出时的整体拖动：鼠标任意位置、触屏非选中按钮位置。
   *  触屏按住蓝色选中按钮由玻璃组件接管镜片拖动，边缘停顿后自动滚动；
   *  其余触屏位置在这里横向滚动，纵向仍交给浏览器原生滚动。 */
  function enableTabsDragScroll(el) {
    if (!el || el.__qgDragScroll) return;
    var st = { down: false, x: 0, left: 0, moved: false };
    el.__qgDragScroll = st;
    el.addEventListener('pointerdown', function (e) {
      var touch = e.pointerType === 'touch';
      if (!touch && (e.pointerType !== 'mouse' || e.button !== 0)) return;
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (touch) {
        var selected = el.querySelector('.is-on[data-qg-tab], [aria-selected="true"][data-qg-tab]');
        var tab = e.target.closest ? e.target.closest('[data-qg-tab]') : null;
        if (selected && tab === selected) return; // 选中按钮交给玻璃组件
      }
      st.down = true; st.x = e.clientX; st.left = el.scrollLeft; st.moved = false;
    }, true);
    el.addEventListener('pointermove', function (e) {
      if (!st.down) return;
      var dx = e.clientX - st.x;
      if (!st.moved && Math.abs(dx) < 5) return;
      st.moved = true;
      el.scrollLeft = st.left - dx;
    }, true);
    // 玻璃组件自己的 click 监听在宿主上更早注册，必须在 document 捕获阶段拦住拖拽后的误选。
    function blockClick(e) {
      window.removeEventListener('click', blockClick, true);
      if (!st.moved) return;
      st.moved = false;
      e.stopImmediatePropagation(); e.preventDefault();
    }
    var end = function () {
      st.down = false;
      if (st.moved) {
        window.addEventListener('click', blockClick, true);
        setTimeout(function () { window.removeEventListener('click', blockClick, true); }, 0);
      }
    };
    el.addEventListener('pointerup', end, true);
    el.addEventListener('pointercancel', end, true);
  }

  function unmountGlassControls() {
    if (!glassMounted) return;
    if (Glass) Glass.destroy();
    Array.prototype.forEach.call(document.querySelectorAll('.qg-tabs'), function (el) {
      if (el.__qgDragScroll) { delete el.__qgDragScroll; }
    });
    restoreGlassRows();
    glassButtons.forEach(unmarkGlassGlyphs);
    glassButtons = [];
    glassLabels = [];
    hudMultiState = null;
    hudSignedState = null;
    glassGlyphs = [];
    glassMounted = false;
    syncSwitches();
  }

  function glassTabConfig(sel) {
    var get;
    if (sel === '#skin-seg') get = function () { return segIndex(sel, 'skin', settings.skin); };
    else if (sel === '#theme-seg') get = function () { return segIndex(sel, 'theme', settings.theme); };
    else if (sel === '#speed-seg') get = function () { return segIndex(sel, 'speed', String(settings.speedSeconds)); };
    else get = function () { return selectedIndex(sel); };
    // ink 重绘会在动态列表里偶发丢失文字；选中态改由 CSS + pill 镜片直接绘制
    if (sel === '#mode-seg') {
      return { items: '[data-qg-tab]', keyboard: true, highlight: false, inset: 4, getSelected: get };
    }
    return { items: '[data-qg-tab]', keyboard: true, highlight: false, getSelected: get };
  }

  /** 滚动期间临时关闭滚动容器内的实时背景模糊，避免滑动卡顿。
   *  用事件委托绑在 document 上，passive 监听，不阻塞滚动。 */
  function bindScrollPerf() {
    if (scrollPerfBound) return;
    scrollPerfBound = true;
    var timer = 0, guardTimer = 0;
    function endScroll() {
      clearTimeout(timer);
      clearTimeout(guardTimer);
      timer = guardTimer = 0;
      document.documentElement.classList.remove('qg-scrolling');
      // 滚动结束后补刷一次，恢复弹簧动画与刚切换的开关状态
      if (Glass && glassMounted) Glass.refresh();
    }
    document.addEventListener('scroll', function () {
      if (settings.skin !== 'glass') return;
      var root = document.documentElement;
      if (!root.classList.contains('qg-scrolling')) {
        root.classList.add('qg-scrolling');
        // 安全阀：防止异常连续 scroll 事件把冻结类永久卡住，导致动画与拖动失效
        guardTimer = setTimeout(endScroll, 600);
      }
      clearTimeout(timer);
      timer = setTimeout(endScroll, 140);
    }, { capture: true, passive: true }); // 捕获 .m-scroll 等内部容器的滚动，且不阻塞滚动
  }

  function syncGlass() {
    if (!Glass) return;
    bindScrollPerf();
    if (settings.skin !== 'glass') {
      document.documentElement.classList.remove('qg-scrolling');
      unmountGlassControls();
      return;
    }
    if (glassMounted) Glass.configure({ theme: resolvedTheme() });
    else mountGlassControls();
  }

  function refreshGlassTabs(selector) {
    // 难度卡片只加外围高光，内部选项保持原生可点击，不挂连续切换栏
    if (selector === '#difficulty-list') return;
    if (!Glass || settings.skin !== 'glass') return;
    setTimeout(function () {
      var el = document.querySelector(selector);
      if (!el) return;
      var h = Glass.get(el);
      // renderStats / renderDifficultyList 会整体替换 innerHTML，
      // 组件先前注入的镜片与 ink 会一起被移除，此时必须重建实例。
      if (h && !el.querySelector('.qg-lens')) {
        h.destroy();
        h = null;
      }
      if (h) h.refresh();
      else if (glassMounted) Glass.tabs(el, glassTabConfig(selector));
      else mountGlassControls();
    }, 0);
  }

  /* ---------------- Toast / 对话框 ---------------- */
  function toast(text, ms) {
    var host = $('toasts');
    var el = document.createElement('div');
    el.className = 'm-toast';
    el.textContent = text;
    host.appendChild(el);
    setTimeout(function () {
      el.classList.add('is-out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
    }, ms || 1800);
  }

  var dialogResolve = null;
  function confirmDialog(o) {
    return new Promise(function (resolve) {
      $('dialog-title').textContent = o.title || '提示';
      $('dialog-text').textContent = o.text || '';
      // 只改内部文案节点：直接写按钮 textContent 会删掉青音注入的镜片
      $('dialog-ok-label').textContent = o.okText || '确定';
      var ok = $('dialog-ok');
      ok.classList.toggle('m-btn--danger', !!o.danger);
      ok.classList.toggle('m-btn--primary', !o.danger);
      var alt = $('dialog-alt');
      alt.hidden = !o.altText;
      $('dialog-alt-label').textContent = o.altText || '';
      dialogResolve = resolve;
      var d = $('dialog');
      d.hidden = false;
      requestAnimationFrame(function () { d.classList.add('is-open'); });
      refreshGlassIn(d);
    });
  }
  function closeDialog(v) {
    var d = $('dialog');
    d.classList.remove('is-open');
    setTimeout(function () { d.hidden = true; }, 200);
    if (dialogResolve) { var r = dialogResolve; dialogResolve = null; r(v); }
  }

  function openFormulaDialog() {
    var d = $('formula-dialog');
    if (!d || !d.hidden) return;
    d.hidden = false;
    requestAnimationFrame(function () { d.classList.add('is-open'); });
    refreshGlassIn(d);
    setTimeout(function () { $('formula-close').focus({ preventScroll: true }); }, 0);
  }
  function closeFormulaDialog() {
    var d = $('formula-dialog');
    if (!d || d.hidden) return;
    d.classList.remove('is-open');
    setTimeout(function () {
      d.hidden = true;
      $('btn-formulas').focus({ preventScroll: true });
    }, 200);
  }

  function openDetailsDialog() {
    var d = $('details-dialog');
    if (!d || !d.hidden) return;
    d.hidden = false;
    requestAnimationFrame(function () { d.classList.add('is-open'); });
    refreshGlassIn(d);
    setTimeout(function () { $('details-close').focus({ preventScroll: true }); }, 0);
  }
  function closeDetailsDialog() {
    var d = $('details-dialog');
    if (!d || d.hidden) return;
    d.classList.remove('is-open');
    setTimeout(function () {
      d.hidden = true;
      $('btn-details').focus({ preventScroll: true });
    }, 200);
  }

  /* ---------------- 底部面板 ---------------- */
  var sheetIds = ['sheet-stats', 'sheet-result', 'sheet-dev', 'sheet-settings', 'sheet-delete'];
  function openSheet(id) {
    sheetIds.forEach(function (sid) {
      var el = $(sid);
      if (sid === id) {
        el.hidden = false;
        requestAnimationFrame(function () { el.classList.add('is-open'); });
        refreshGlassIn(el);
      } else if (!el.hidden) {
        el.classList.remove('is-open');
        setTimeout(function () { if (!el.classList.contains('is-open')) el.hidden = true; }, 320);
      }
    });
    var scrim = $('scrim');
    scrim.hidden = false;
    requestAnimationFrame(function () { scrim.classList.add('is-open'); });
  }
  function closeSheets() {
    syncGameActionUI();
    sheetIds.forEach(function (sid) {
      var el = $(sid);
      if (!el.hidden) {
        el.classList.remove('is-open');
        setTimeout(function () { if (!el.classList.contains('is-open')) el.hidden = true; }, 320);
      }
    });
    var scrim = $('scrim');
    scrim.classList.remove('is-open');
    setTimeout(function () { scrim.hidden = true; }, 260);
  }
  function anySheetOpen() {
    return sheetIds.some(function (sid) { return !$(sid).hidden; });
  }

  /* ---------------- 屏幕切换 ---------------- */
  function showScreen(name) {
    resetPointer();
    var home = $('screen-home');
    var gm = $('screen-game');
    if (name === 'game') {
      home.classList.remove('is-active');
      home.classList.add('is-back');
      gm.classList.remove('is-back');
      gm.classList.add('is-active');
      refreshGlassIn(gm);
    } else {
      gm.classList.remove('is-active');
      gm.classList.add('is-back');
      home.classList.remove('is-back');
      home.classList.add('is-active');
    }
  }

  /* ---------------- 当前配置 ---------------- */
  function customConfig() {
    var c = settings.custom;
    var N = c.rows * c.cols;
    var mines = Math.max(1, Math.min(c.mines, N - 1));
    // 经典模式以「雷数」为准；复雷以三档雷格数量为准；正反雷可分别指定正/反雷
    var mix = settings.multiMine ? normalizeMix(c, N) : Solver.splitMineMix(mines);
    var units = settings.multiMine ? Solver.mixUnits(mix) : mines;
    var dim = orientedBoard(c.rows, c.cols);
    if (settings.signedMine && !settings.multiMine) {
      var sg = normalizeSigned(c.posMines, c.negMines, N);
      return {
        key: 'custom:' + c.rows + 'x' + c.cols + ':' + sg.pos + 'p' + sg.neg + 'n',
        label: '自定义', rows: dim.rows, cols: dim.cols,
        mines: sg.pos - sg.neg, posMines: sg.pos, negMines: sg.neg,
        mix: mix, mineCells: sg.pos + sg.neg,
        icon: ICON.sliders, cls: 'd-custom'
      };
    }
    return {
      key: 'custom:' + c.rows + 'x' + c.cols + ':' + units,
      label: '自定义', rows: dim.rows, cols: dim.cols, mines: units,
      mix: mix, mineCells: settings.multiMine ? Solver.mixCells(mix) : mines,
      icon: ICON.sliders, cls: 'd-custom'
    };
  }

  function currentConfig() {
    if (settings.difficulty === 'custom') return customConfig();
    var p = presetByKey(settings.difficulty) || PRESETS[1];
    var pm = Solver.splitMineMix(p.mines);
    var dim = orientedBoard(p.rows, p.cols);
    var ps = expectedSigned(p.mines, p.rows * p.cols);
    return {
      key: p.key, label: p.name, rows: dim.rows, cols: dim.cols, mines: p.mines,
      posMines: ps.pos, negMines: ps.neg,
      mix: pm, mineCells: settings.multiMine ? Solver.mixCells(pm) : p.mines,
      icon: p.icon, cls: p.cls
    };
  }

  /* ---------------- 首页渲染 ---------------- */
  function renderDifficultyList() {
    var host = $('difficulty-list');
    var html = '';
    PRESETS.forEach(function (p) {
      var b = Store.getBucket(p.key);
      var pm = Solver.splitMineMix(p.mines);
      var ps = expectedSigned(p.mines, p.rows * p.cols);
      var meta = p.rows + '×' + p.cols + '<i class="sep">·</i>' +
        (settings.multiMine ? mixText(pm) : (settings.signedMine ? signedText(ps.pos, ps.neg) : p.mines + ' 雷'));
      if (b.best) meta += '<i class="sep">·</i>最佳 ' + fmtTime(b.best);
      html += '<button class="m-item m-item--press' + (settings.difficulty === p.key ? ' is-selected' : '') +
        '" data-key="' + p.key + '" data-qg-tab aria-selected="' + (settings.difficulty === p.key ? 'true' : 'false') + '">' +
        '<span class="m-dot ' + p.cls + '">' + p.icon + '</span>' +
        '<span class="m-item__main"><span class="m-item__title">' + p.name + '</span>' +
        '<span class="m-item__meta">' + meta + '</span></span>' +
        '<span class="m-check">' + CHECK_SVG + '</span></button>';
    });
    var c = settings.custom;
    var cfg = customConfig();
    var cb = Store.getBucket(cfg.key);
    var cmeta = c.rows + '×' + c.cols + '<i class="sep">·</i>' +
      (settings.multiMine ? mixText(cfg.mix) : (settings.signedMine ? signedText(cfg.posMines, cfg.negMines) : cfg.mines + ' 雷'));
    if (cb.best) cmeta += '<i class="sep">·</i>最佳 ' + fmtTime(cb.best);
    html += '<button class="m-item m-item--press' + (settings.difficulty === 'custom' ? ' is-selected' : '') +
      '" data-key="custom" data-qg-tab aria-selected="' + (settings.difficulty === 'custom' ? 'true' : 'false') + '">' +
      '<span class="m-dot d-custom">' + ICON.sliders + '</span>' +
      '<span class="m-item__main"><span class="m-item__title">自定义</span>' +
      '<span class="m-item__meta">' + cmeta + '</span></span>' +
      '<span class="m-check">' + CHECK_SVG + '</span></button>';
    host.innerHTML = html;
    // 自定义滑块只在选中「自定义」时展开，避免和预设难度混在一起造成困惑
    $('custom-wrap').hidden = settings.difficulty !== 'custom';
    syncStartButton();
    refreshGlassTabs('#difficulty-list');
  }

  /** 底部开始按钮带上当前配置摘要，避免「点了不知道开的是哪个」 */
  function syncStartButton() {
    var cfg = currentConfig();
    var sub = cfg.label + ' · ' + cfg.rows + '×' + cfg.cols + ' · ' +
      (settings.multiMine ? mixText(cfg.mix) : (settings.signedMine ? signedText(cfg.posMines, cfg.negMines) : cfg.mines + ' 雷'));
    if (settings.hellMode) sub += ' · 地狱';
    else if (settings.multiMine) sub += ' · 复雷';
    else if (settings.signedMine) sub += ' · 正反雷';
    else if (settings.noGuess && Solver.noGuessFeasible(cfg.rows, cfg.cols, cfg.mines)) sub += ' · 无猜';
    else if (settings.guessMode) sub += ' · 纯猜';
    if (settings.zeroTolerance || settings.hellMode) sub += ' · 零容错';
    if (settings.speedMode || settings.hellMode) {
      sub += ' · ' + (settings.hellMode ? 20 : settings.speedSeconds) + ' 秒';
    }
    $('start-sub').textContent = sub;
  }

  function updateRangeFill(el) {
    var min = parseFloat(el.min), max = parseFloat(el.max), v = parseFloat(el.value);
    var p = max > min ? ((v - min) / (max - min)) * 100 : 0;
    el.style.setProperty('--fill', p + '%');
  }

  function syncCustomUI() {
    var c = settings.custom;
    var rowsEl = $('rng-rows'), colsEl = $('rng-cols'), minesEl = $('rng-mines');
    rowsEl.value = c.rows;
    colsEl.value = c.cols;
    var N = c.rows * c.cols;
    var maxMines = Math.max(1, Math.min(MAX_MINES, N - 1));
    var changed = false;
    if (c.mines > maxMines) { c.mines = maxMines; changed = true; }
    if (c.mines < 1) { c.mines = 1; changed = true; }
    minesEl.max = maxMines;
    minesEl.value = c.mines;

    var mix = settings.multiMine ? normalizeMix(c, N) : Solver.splitMineMix(c.mines);
    if (c.single !== mix.single || c.double !== mix.double || c.triple !== mix.triple) changed = true;
    c.single = mix.single; c.double = mix.double; c.triple = mix.triple;
    if (settings.multiMine && c.mines !== Solver.mixUnits(mix)) {
      c.mines = Solver.mixUnits(mix);
      changed = true;
    }
    // 正反雷自定义：保持正/反雷数量合法，并同步净值 mines
    var sg = null;
    if (settings.signedMine && !settings.multiMine) {
      sg = normalizeSigned(c.posMines, c.negMines, N);
      if (c.posMines !== sg.pos || c.negMines !== sg.neg) changed = true;
      c.posMines = sg.pos; c.negMines = sg.neg;
      if (c.mines !== sg.pos - sg.neg) { c.mines = sg.pos - sg.neg; changed = true; }
      minesEl.value = c.mines;
    }
    if (changed) Store.saveSettings(settings);
    var m1 = $('rng-mines1'), m2 = $('rng-mines2'), m3 = $('rng-mines3');
    var caps = mixCaps(N, mix);
    m1.max = caps.single;
    m2.max = caps.double;
    m3.max = caps.triple;
    m1.value = Math.min(mix.single, caps.single);
    m2.value = Math.min(mix.double, caps.double);
    m3.value = Math.min(mix.triple, caps.triple);
    $('val-mines1').textContent = mix.single;
    $('val-mines2').textContent = mix.double;
    $('val-mines3').textContent = mix.triple;

    var posEl = $('rng-pos-mines'), negEl = $('rng-neg-mines');
    if (sg && posEl && negEl) {
      var sc = signedCaps(N, sg);
      posEl.max = sc.posMax;
      negEl.max = sc.negMax;
      posEl.min = sg.neg + 1;
      negEl.min = 1;
      posEl.value = sg.pos;
      negEl.value = sg.neg;
      $('val-pos-mines').textContent = sg.pos;
      $('val-neg-mines').textContent = sg.neg;
    }

    $('val-rows').textContent = c.rows;
    $('val-cols').textContent = c.cols;
    $('val-mines').textContent = c.mines;
    $('mines-range-hint').textContent = '1 – ' + maxMines;

    var units = Solver.mixUnits(mix);
    if (settings.multiMine) {
      $('custom-hint').textContent = '共 ' + N + ' 格 · 雷格 ' + Solver.mixCells(mix) +
        ' 个 · 雷数合计 ' + units + '/' + MAX_MINES + ' · ' + mixText(mix);
    } else if (settings.signedMine && sg) {
      var sDensity = ((sg.pos + sg.neg) / N * 100).toFixed(1);
      $('custom-hint').textContent = '共 ' + N + ' 格 · ' + signedText(sg.pos, sg.neg) +
        ' · 净值 ' + (sg.pos - sg.neg) + ' · 雷格占比 ' + sDensity + '%';
    } else {
      var density = (c.mines / N * 100).toFixed(1);
      var feasible = Solver.noGuessFeasible(c.rows, c.cols, c.mines);
      $('custom-hint').textContent = '共 ' + N + ' 格 · 雷占比 ' + density + '%' +
        (feasible ? '' : ' · 当前状态下不支持无猜');
    }

    updateRangeFill(rowsEl);
    updateRangeFill(colsEl);
    updateRangeFill(minesEl);
    updateRangeFill(m1); updateRangeFill(m2); updateRangeFill(m3);
    if (sg) { updateRangeFill(posEl); updateRangeFill(negEl); }
    syncNoGuessUI();
  }

  // 布局玩法互斥：四种玩法同一时刻至多开启一种。
  // 当前玩法自身可关闭；其余冲突玩法统一标记「不支持」并禁用，不允许点击切换。
  var LAYOUT_MODES = [
    { key: 'noGuess',   sub: 'noguess-sub',   normal: '优化布局，尽量让你不需要碰运气', label: '无猜' },
    { key: 'guessMode', sub: 'guessmode-sub', normal: '优化布局，让必须猜的格子更多，受虐狂可以开', label: '纯猜' },
    { key: 'multiMine', sub: 'multimine-sub', normal: '一格可藏 1～3 颗雷',           label: '复雷' },
    { key: 'signedMine', sub: 'signedmine-sub', normal: '正雷 +1、反雷 −1；反雷可翻开封印，插旗即负', label: '正反雷' },
    { key: 'hellMode',  sub: 'hellmode-sub',  normal: '三色旗 · 零容错 · 20 秒速战，任意雷区大小可用', label: '地狱' }
  ];
  var ZT_NORMAL = '旗子插错，所有雷立即爆炸';

  function syncNoGuessUI() {
    var cfg = currentConfig();
    var noGuessOK = Solver.noGuessFeasible(cfg.rows, cfg.cols, cfg.mines);
    var changed = false;
    var active = '';

    // 兼容旧存档：若出现多个布局玩法同时开启，仅保留第一个
    for (var a = 0; a < LAYOUT_MODES.length; a++) {
      var kk = LAYOUT_MODES[a].key;
      if (settings[kk]) {
        if (active) { settings[kk] = false; changed = true; }
        else active = kk;
      }
    }
    // 雷密度过高时自动关闭无猜
    if (settings.noGuess && !noGuessOK) { settings.noGuess = false; changed = true; active = ''; }
    // 复雷与插旗 0 容错互斥；地狱模式自身包含零容错，不走这条限制
    if (!settings.hellMode && settings.multiMine && settings.zeroTolerance) {
      settings.zeroTolerance = false;
      changed = true;
    }
    // 自动插旗仅与地狱模式互斥
    if (settings.hellMode && settings.autoFlag) { settings.autoFlag = false; changed = true; }
    if (changed) Store.saveSettings(settings);

    var afBlocked = !!settings.hellMode;
    var afEls = document.querySelectorAll('[data-setting="autoFlag"]');
    for (var af = 0; af < afEls.length; af++) afEls[af].setAttribute('aria-disabled', afBlocked ? 'true' : 'false');
    var afSub = $('autoflag-sub');
    if (afSub) afSub.textContent = afBlocked ? '当前状态下不支持自动插旗' : '翻开安全格后自动标记可推出的雷';

    for (var i = 0; i < LAYOUT_MODES.length; i++) {
      var m = LAYOUT_MODES[i];
      var enabled = !active || active === m.key;
      var reason = '';
      if (active && active !== m.key) reason = '当前状态下不支持' + m.label;
      else if (m.key === 'noGuess' && !noGuessOK) { enabled = false; reason = '当前状态下不支持无猜'; }
      var els = document.querySelectorAll('[data-setting="' + m.key + '"]');
      for (var j = 0; j < els.length; j++) els[j].setAttribute('aria-disabled', enabled ? 'false' : 'true');
      var sub = $(m.sub);
      if (sub) sub.textContent = reason || m.normal;
    }

    // 复雷与插旗 0 容错互斥：双方开启时对方不可切换（地狱模式除外）
    var ztBlocked = !!settings.multiMine && !settings.hellMode;
    var ztEls = document.querySelectorAll('[data-setting="zeroTolerance"]');
    for (var z = 0; z < ztEls.length; z++) ztEls[z].setAttribute('aria-disabled', ztBlocked ? 'true' : 'false');
    var ztSub = $('zerotolerance-sub');
    if (ztSub && !settings.hellMode) ztSub.textContent = ztBlocked ? '当前状态下不支持插旗 0 容错' : ZT_NORMAL;
    var mmBlocked = !!settings.zeroTolerance && !settings.hellMode;
    if (mmBlocked) {
      var mmEls = document.querySelectorAll('[data-setting="multiMine"]');
      for (var q = 0; q < mmEls.length; q++) mmEls[q].setAttribute('aria-disabled', 'true');
      var mmSub = $('multimine-sub');
      if (mmSub) mmSub.textContent = '当前状态下不支持复雷';
    }

    // 地狱模式强制零容错 / 速战：显示为开启且禁用；复雷不属于强制项，按布局互斥显示为「不支持」
    // 关闭地狱时必须显式恢复各开关可用性，尤其速战（它没有其它禁用来源，否则会永久禁用）
    for (var f = 0; f < HELL_FORCED.length; f++) {
      var rule = HELL_FORCED[f];
      var forced = !!settings.hellMode;
      var disabled = forced || (rule.key === 'zeroTolerance' && ztBlocked);
      var ruleEls = document.querySelectorAll('[data-setting="' + rule.key + '"]');
      for (var r = 0; r < ruleEls.length; r++) ruleEls[r].setAttribute('aria-disabled', disabled ? 'true' : 'false');
      var rsub = $(rule.sub);
      if (rsub) {
        if (forced) rsub.textContent = '地狱模式强制开启';
        else if (rule.key === 'zeroTolerance' && ztBlocked) rsub.textContent = '当前状态下不支持插旗 0 容错';
        else rsub.textContent = rule.normal;
      }
    }

    // 正反雷说明常驻首页玩法框，不随开关显隐
    syncSwitches();
    syncStartButton();
  }

  // 地狱模式强制开启的规则开关（显示为开启，且不可关闭）
  // 复雷不再属于强制项：地狱下显示为关闭 + 「当前状态下不支持复雷」
  var HELL_FORCED = [
    { key: 'zeroTolerance', sub: 'zerotolerance-sub', normal: '旗子插错，所有雷立即爆炸' },
    { key: 'speedMode',     sub: 'speedmode-sub',     normal: '开局倒计时，翻开安全格重置' }
  ];

  function syncSwitches() {
    var els = document.querySelectorAll('[data-setting]');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].dataset.setting;
      var v = !!settings[k];
      // 地狱模式强制：仅零容错 / 速战显示为开启；复雷显示为真实值（关闭）
      if (settings.hellMode && (k === 'zeroTolerance' || k === 'speedMode')) v = true;
      setSwitchState(els[i], v);
    }
    var wr = $('winrate');
    if (wr) {
      wr.hidden = !settings.showWinRate;
      if (!wr.hidden && Glass && glassMounted) {
        var wrGlass = Glass.get(wr);
        if (wrGlass) wrGlass.refresh();
      }
    }
    var speedBtns = document.querySelectorAll('#speed-seg .m-seg__btn');
    for (var j = 0; j < speedBtns.length; j++) {
      speedBtns[j].setAttribute('aria-selected',
        speedBtns[j].dataset.speed === String(settings.speedSeconds) ? 'true' : 'false');
    }
    syncModeUI();
  }

  function refreshContinue() {
    var s = Store.loadSave();
    var card = $('continue-card');
    if (!s) { card.hidden = true; return; }
    var g = Game.fromSave(s);
    card.hidden = false;
    $('continue-desc').textContent = (s.label || '自定义') + ' · ' + s.rows + '×' + s.cols + ' · ' + mineSummary(g) + ' · 用时 ' + fmtTime(s.elapsed || 0) +
      (s.hellMode ? ' · 地狱' : (s.multiMine ? ' · 复雷' : (s.signedMine ? ' · 正反雷' : (s.guessMode ? ' · 纯猜' : (s.noGuess ? ' · 无猜' : ''))))) +
      (s.zeroTolerance ? ' · 零容错' : '') + (s.speedMode ? ' · 速战' : '');
    $('continue-bar').style.width = Math.round(g.progress() * 100) + '%';
  }

  /* ---------------- 对局 ---------------- */
  var maskTimer = null;
  function scheduleMask(text) {
    clearTimeout(maskTimer);
    maskTimer = setTimeout(function () { showMask(true, text); }, 140);
  }
  function hideMask() {
    clearTimeout(maskTimer);
    showMask(false);
  }

  function bindGame(g) {
    g.on(function (type, data) {
      if (type === 'tick' || type === 'countdown') {
        updateTime();
      } else if (type === 'generating') {
        scheduleMask(g.multiMine ? '正在生成复雷布局…' : (g.signedMine ? '正在生成正反雷布局…' : (g.noGuess ? '正在生成无猜布局…' : (g.guessMode ? '正在生成纯猜布局…' : '正在布雷…'))));
        updateHud();
      } else if (type === 'gen-progress') {
        $('mask-text').textContent = (g.multiMine ? '正在生成复雷布局…' : (g.signedMine ? '正在生成正反雷布局…' : (g.guessMode ? '正在生成纯猜布局…' : '正在生成无猜布局…'))) +
          '（已尝试 ' + data.attempts + ' 次）';
      } else if (type === 'generated') {
        hideMask();
        if (g.multiFailed) {
          toast('复雷布局生成失败，已降级为随机布局', 2600);
        }
        if (g.noGuessFailed) {
          toast('该配置无法生成无猜布局，已降级为随机布局', 2600);
        }
        if (g.guessFailed) {
          toast('纯猜布局生成失败，已降级为随机布局', 2600);
        }
        syncGameTitle();
        updateHud();
      } else if (type === 'won') {
        onWin();
      } else if (type === 'lost') {
        onLose();
      } else if (type === 'error') {
        hideMask();
        toast('出错了：' + data.message, 2600);
      }
    });
  }

  function syncGameTitle() {
    if (!game) return;
    $('game-title').textContent = game.label;
    $('game-sub').textContent = game.rows + '×' + game.cols + ' · ' + mineSummary(game);
    var chip = $('game-chip');
    chip.hidden = !(game.hellMode || game.noGuess || game.guessMode || game.multiMine || game.signedMine);
    chip.textContent = game.hellMode ? '地狱'
      : (game.multiMine ? '复雷' : (game.signedMine ? '正反' : (game.guessMode ? '纯猜' : '无猜')));
    chip.classList.toggle('m-chip--accent', !!(game.guessMode || game.multiMine || game.signedMine));
    chip.classList.toggle('m-chip--danger', !!game.hellMode);
    var extra = $('game-extra');
    var tags = [];
    if (game.zeroTolerance) tags.push('零容错');
    if (game.speedMode) tags.push(game.speedSeconds + ' 秒速战');
    extra.hidden = tags.length === 0;
    extra.textContent = tags.join(' · ');
    $('app').classList.toggle('is-hell', !!game.hellMode);
  }

  function showMask(on, text) {
    var m = $('board-mask');
    m.hidden = !on;
    if (text) $('mask-text').textContent = text;
  }

  var boardLayoutKey = '', boardCellSize = 0, boardResizeTimer = 0;
  function layoutBoard(force) {
    if (!game) return;
    var area = $('board-area');
    var board = $('board');
    var wrap = area.querySelector('.board-wrap');
    var key = game.rows + 'x' + game.cols;
    board.classList.toggle('is-large', game.N >= 300);
    // 按真实盒模型精确扣除 .board-area 与 .board-wrap 的内边距，再留 3px 亚像素安全量。
    // clientWidth/clientHeight 本身已扣除滚动条宽度，因此棋盘装得下时不会再出现滚动条。
    var areaCs = getComputedStyle(area);
    var wrapCs = wrap ? getComputedStyle(wrap) : null;
    var areaPadX = (parseFloat(areaCs.paddingLeft) || 0) + (parseFloat(areaCs.paddingRight) || 0);
    var areaPadY = (parseFloat(areaCs.paddingTop) || 0) + (parseFloat(areaCs.paddingBottom) || 0);
    var wrapPadX = wrapCs ? (parseFloat(wrapCs.paddingLeft) || 0) + (parseFloat(wrapCs.paddingRight) || 0) : 0;
    var wrapPadY = wrapCs ? (parseFloat(wrapCs.paddingTop) || 0) + (parseFloat(wrapCs.paddingBottom) || 0) : 0;
    var availW = area.clientWidth - areaPadX - wrapPadX - 3;
    var availH = area.clientHeight - areaPadY - wrapPadY - 3;
    if (availW < 80 || availH < 80) return;

    var maxDim = Math.max(game.rows, game.cols);
    var wide = window.innerWidth >= 760;
    // 宽屏间距略大，小棋盘的圆角与留白才不会显得局促；大棋盘仍压紧间隙
    var gap = (maxDim > 18) ? 2 : (wide ? 4 : 3);
    // 空间越充裕，小棋盘越应该放大。上限按棋盘规模分级，避免大棋盘格子过大。
    var cap = maxDim <= 8 ? 84 : maxDim <= 12 ? 70 : maxDim <= 18 ? 56 : 48;
    // .board 的 padding 与 --cell 联动（clamp(8px, .16*cell, 14px)），迭代求出精确格宽
    var padOf = function (s) { return Math.max(8, Math.min(14, s * 0.16)); };
    var size = Math.floor(Math.min(
      cap,
      (availW - 16 - gap * (game.cols - 1)) / game.cols,
      (availH - 16 - gap * (game.rows - 1)) / game.rows
    ));
    for (var iter = 0; iter < 3; iter++) {
      var p2 = padOf(Math.max(8, size)) * 2;
      size = Math.floor(Math.min(
        cap,
        (availW - p2 - gap * (game.cols - 1)) / game.cols,
        (availH - p2 - gap * (game.rows - 1)) / game.rows
      ));
    }
    size = Math.max(12, size);
    // 滞回：同一棋盘在临界尺寸只有 1px 波动时保持原值，打断「滚动条 ↔ 格子尺寸」反馈环
    if (!force && key === boardLayoutKey && boardCellSize > 0 && Math.abs(size - boardCellSize) < 2) {
      size = boardCellSize;
    }
    var pad = padOf(size);
    var boardW = Math.round(pad * 2 + game.cols * size + (game.cols - 1) * gap);
    // 宽屏下 --board-w 驱动顶栏/HUD/模式栏宽度；设下限避免 HUD 换行改变棋盘可用高度
    document.documentElement.style.setProperty('--board-w', Math.max(440, boardW) + 'px');
    if (force || key !== boardLayoutKey || size !== boardCellSize) {
      board.style.setProperty('--cell', size + 'px');
      board.style.setProperty('--gap', gap + 'px');
      board.style.setProperty('--cols', game.cols);
      boardLayoutKey = key;
      boardCellSize = size;
    }
  }

  function buildBoard() {
    var board = $('board');
    board.innerHTML = '';
    cellEls = new Array(game.N);
    var frag = document.createDocumentFragment();
    for (var i = 0; i < game.N; i++) {
      var el = document.createElement('div');
      el.className = 'cell';
      el.dataset.i = i;
      frag.appendChild(el);
      cellEls[i] = el;
    }
    board.appendChild(frag);
    layoutBoard(true);
    renderAllCells();
    updateHud();
    updateTime();
  }

  function renderCell(i) {
    var el = cellEls[i];
    if (!el) return;
    var st = game.cells[i];
    var cls = 'cell';
    var text = '';
    var flagNum = '';
    var sign = '';
    var lost = game.status === 'lost';
    var won = game.status === 'won';

    var signed = !!game.signedMine;
    // 开发者查看雷区：未翻开的雷格以醒目样式显示雷图标与 +/- 徽标，不触发胜负
    if (devShowMines && st !== Game.REVEALED && game.mine[i]) {
      cls += ' is-dev-mine';
      if (signed) {
        cls += ' is-mine ' + (game.mine[i] < 0 ? ' is-anti-mine' : ' is-pos-mine');
        sign = game.mine[i] < 0 ? '−' : '+';
      } else if (game.multiMine || game.mine[i] > 1) {
        cls += ' is-multi-mine';
        text = String(game.mine[i]);
      }
    } else if (st === Game.REVEALED) {
      cls += ' is-open';
      if (game.mine[i]) {
        cls += ' is-mine';
        if (signed) {
          var anti = game.mine[i] < 0;
          // 正雷 / 反雷都显示雷图标，右下角分别标红 + / 蓝 −；反雷翻开即为封印
          cls += anti ? ' is-anti-mine is-sealed' : ' is-pos-mine';
          sign = anti ? '−' : '+';
          if (!anti && (game.boomIndex === i || game.allBoom)) cls += ' is-boom';
        } else {
          if (game.boomIndex === i || game.allBoom) cls += ' is-boom';
          if (game.multiMine) {
            cls += ' is-multi-mine';
            text = String(game.mine[i]);
          }
        }
      } else {
        var n = game.adj[i];
        if (n < 0) {
          // 每个负数按绝对值独立配色，避免与正数数字撞色
          cls += ' is-negative neg' + Math.min(8, -n);
          text = String(n);
        } else if (n > 0) {
          cls += ' n' + n;
          if (n >= 10) cls += ' is-bignum';
          text = String(n);
        } else if (signed && game.hasAdjMine(i)) {
          // 只有正雷与反雷抵消时才是真正的数字 0；周围无雷的空格保持空白
          cls += ' is-zero';
          text = '0';
        }
      }
    } else if (st === Game.FLAG) {
      cls += ' is-flag';
      if (game.flagStyles) {
        flagNum = String(game.flagStyle(i));
        cls += ' is-flag-' + flagNum;
      }
      if (lost && game.isFlagWrong(i)) cls += ' is-wrong';
      if (won) cls += ' is-win-flag';
    } else if (st === Game.QUESTION) {
      cls += ' is-q';
      text = '?';
    } else if (lost && game.generated && game.mine[i]) {
      cls += ' is-mine';
      if (game.allBoom) cls += ' is-boom';
      if (signed) {
        var anti2 = game.mine[i] < 0;
        cls += anti2 ? ' is-anti-mine is-sealed' : ' is-pos-mine';
        sign = anti2 ? '−' : '+';
      } else if (game.multiMine) {
        cls += ' is-multi-mine';
        text = String(game.mine[i]);
      }
    }

    if (el.className !== cls) el.className = cls;
    if (flagNum) el.dataset.flag = flagNum;
    else if (el.dataset.flag) delete el.dataset.flag;
    if (sign) el.dataset.sign = sign;
    else if (el.dataset.sign) delete el.dataset.sign;
    if (el.textContent !== text) el.textContent = text;
  }

  function renderAllCells() {
    for (var i = 0; i < game.N; i++) renderCell(i);
    syncGameActionUI();
    syncDevUI();
  }

  /** 本局胜率：基于可见信息精确后验采样一致雷区，模拟「先推理、受阻时最小风险猜」的通关率 */
  function setWinRate(rate, guess, mines, suffix, certain) {
    if (!(rate >= 0)) rate = 0;
    if (rate > 1) rate = 1;
    // 100% 只保留给逻辑必然通关的局面，避免采样全胜时虚报 100% 或与 9x% 来回跳动
    if (!certain && rate >= 0.995) rate = 0.99;
    var pct;
    if (rate >= 1) pct = 100;
    else if (rate <= 0) pct = 0;
    else {
      pct = Math.round(rate * 100);
      if (pct >= 100) pct = 99;
      else if (pct <= 0) pct = 1;
    }
    $('winrate-value').textContent = pct + '%';
    $('winrate-detail').textContent = suffix || ('待猜 ' + guess + ' 格 · ' + mines + ' 雷');
  }

  /** 有效旗：确实压在雷格上，且三色旗样式与雷数一致 */
  function validFlagAt(i) {
    return game.cells[i] === Game.FLAG && !game.isFlagWrong(i);
  }

  /** 胜率与自动插旗共用同一对缓冲，避免每次 HUD 刷新重新分配两个全盘数组 */
  var solveStateBuf = null;
  var solveAdjBuf = null;
  function solverBuffers(N) {
    if (!solveStateBuf || solveStateBuf.length !== N) {
      solveStateBuf = new Uint8Array(N);
      solveAdjBuf = new Int8Array(N);
    }
    return { state: solveStateBuf, adj: solveAdjBuf };
  }

  var WR_TARGET = 220;       // 单次估算的目标采样局数（样本越多越不易跳动）
  var WR_SYNC_MS = 8;        // 同步先跑一小段，避免拖慢点击
  var WR_ASYNC_BUDGET = 220; // 异步细化最长时间（毫秒），超时保留当前估计
  var wrJob = null;
  var wrTimer = 0;
  var wrToken = 0;

  function cancelWinRateJob() {
    wrToken++;
    wrJob = null;
    if (wrTimer) { clearTimeout(wrTimer); wrTimer = 0; }
  }

  /** 小样本时用拉普拉斯平滑，避免刚创建任务时 0/6 之类的极端闪烁 */
  function wrDisplayRate(st) {
    if (st.samples >= 48) return st.wins / st.samples;
    return (st.wins + 0.5) / (st.samples + 1);
  }

  function visibleWinSeed(state, adj, N, totalMines) {
    var h = (2166136261 ^ (totalMines | 0)) >>> 0;
    for (var i = 0; i < N; i++) {
      var s = state[i];
      if (s === 0) continue;
      h ^= (i * 3 + s * 7 + (s === 1 ? (adj[i] + 1) * 11 : 0));
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function scheduleWinRateStep() {
    if (wrTimer) return;
    wrTimer = setTimeout(function () {
      wrTimer = 0;
      var j = wrJob;
      if (!j || j.token !== wrToken) return;
      if (!game || j.game !== game || game.status !== 'playing') { wrJob = null; return; }
      var t0 = Date.now();
      var st;
      do {
        st = j.job.run(3);
      } while (st.samples < j.target && Date.now() - t0 < 8);
      if (!wrJob || wrJob !== j || wrToken !== j.token) return;
      setWinRate(wrDisplayRate(st), j.guessN, j.mineLeftN, j.desc);
      var elapsed = Date.now() - j.start;
      if (st.samples < j.target && elapsed < WR_ASYNC_BUDGET) scheduleWinRateStep();
      else wrJob = null;
    }, 10);
  }

  function updateWinRate() {
    if (!game) return;
    var box = $('winrate');
    if (box && box.hidden) { cancelWinRateJob(); return; } // 关闭显示时不做全盘统计

    if (!game.generated) { cancelWinRateJob(); setWinRate(1, 0, 0, '首击安全 · ' + mineSummary(game), true); return; }
    if (game.status === 'won') { cancelWinRateJob(); setWinRate(1, 0, 0, '本局已获胜', true); return; }
    if (game.status === 'lost') { cancelWinRateJob(); setWinRate(0, 0, 0, '本局已结束', true); return; }

    // 正反雷：三值约束传播 + 均匀后验采样，估算「先推理、受阻猜最小正雷风险」的通关概率
    if (game.signedMine) {
      var sBufs = solverBuffers(game.N);
      var sState = sBufs.state, sAdj = sBufs.adj;
      sState.fill(0);
      sAdj.fill(-1);
      var sm = game.remainingSigned();
      for (var si = 0; si < game.N; si++) {
        if (game.cells[si] === Game.REVEALED) {
          sState[si] = game.mine[si] < 0 ? 3 : 1; // 3 = 已封印反雷
          sAdj[si] = game.adj[si];
        } else if (validFlagAt(si)) {
          sState[si] = 2; // 有效旗必为正雷
        }
      }
      var sUnknown = 0;
      for (var sj = 0; sj < game.N; sj++) if (sState[sj] === 0) sUnknown++;
      var sMineLeft = sm.pos + sm.neg;
      var sDesc = '正反雷 · 未知 ' + sUnknown + ' 格 · ' + signedText(sm.pos, sm.neg);
      cancelWinRateJob();
      if (sUnknown === 0 || sm.pos === 0) {
        setWinRate(1, sUnknown, sMineLeft, sDesc, true);
        return;
      }
      var sJob = null;
      try {
        sJob = Solver.createSignedWinProbJob({
          rows: game.rows, cols: game.cols, state: sState, adj: sAdj,
          posMines: sm.pos, negMines: sm.neg, nb: game.nb,
          seed: visibleWinSeed(sState, sAdj, game.N, sMineLeft)
        });
      } catch (e) {
        sJob = null;
      }
      if (!sJob || !sJob.ok) {
        // 复杂局面不可估算时退回避开正雷的保守比例，不虚报 100%
        var sSafe = Math.max(0, sUnknown - Math.max(0, sm.pos));
        setWinRate(sUnknown > 0 ? sSafe / sUnknown : 1, sUnknown, sMineLeft, sDesc, sUnknown === 0);
        return;
      }
      if (sJob.trivial) { setWinRate(1, sUnknown, sMineLeft, sDesc, true); return; }
      var sEntry = {
        token: wrToken, game: game, job: sJob, desc: sDesc,
        guessN: sUnknown, mineLeftN: sMineLeft,
        target: 72, start: Date.now() // 正反雷单局模拟更重，目标样本数适度降低
      };
      wrJob = sEntry;
      var stS, tS = Date.now();
      do {
        stS = sJob.run(1);
      } while (stS.samples < 20 && Date.now() - tS < WR_SYNC_MS);
      setWinRate(wrDisplayRate(stS), sUnknown, sMineLeft, sDesc);
      if (stS.samples < WR_TARGET) scheduleWinRateStep();
      else wrJob = null;
      return;
    }

    var bufs = solverBuffers(game.N);
    var state = bufs.state, adj = bufs.adj;
    state.fill(0);
    adj.fill(-1);
    var revealed = 0, validFlags = 0;
    var flagMix = { single: 0, double: 0, triple: 0 };
    // 只使用玩家当前真正可见的信息：已翻开格的数字 + 判定有效的旗。
    // 未翻开格的 adj 保持 -1，概率引擎与胜率模拟都不会读取它的数字。
    for (var i = 0; i < game.N; i++) {
      if (game.cells[i] === Game.REVEALED) {
        state[i] = 1;
        adj[i] = game.adj[i];
        revealed++;
      } else if (validFlagAt(i)) {
        state[i] = 2;
        validFlags++;
        var w = game.flagMarks[i];
        if (w === 1) flagMix.single++;
        else if (w === 2) flagMix.double++;
        else if (w === 3) flagMix.triple++;
      }
    }

    cancelWinRateJob();

    if (game.multiMine) {
      // 复雷以「雷格」为单位：三档剩余按 mineMix 减去有效旗，无效旗退回待猜
      var mix = game.mineMix || {};
      var mixLeft = Math.max(0, (mix.single || 0) - flagMix.single) +
        Math.max(0, (mix.double || 0) - flagMix.double) +
        Math.max(0, (mix.triple || 0) - flagMix.triple);
      var mixGuess = Math.max(0, game.N - revealed - validFlags);
      var mixRate = mixGuess > 0 ? Math.max(0, mixGuess - mixLeft) / mixGuess : 1;
      setWinRate(mixRate, mixGuess, mixLeft, '待猜 ' + mixGuess + ' 格 · ' + mixLeft + ' 雷格', mixGuess === 0);
      return;
    }

    // 经典模式：当前可见信息下的精确后验 + 通关概率蒙特卡洛估算
    var r = Solver.analyzeProbabilities({
      rows: game.rows, cols: game.cols, state: state, adj: adj,
      totalMines: game.mines, nb: game.nb
    });
    var guessN, mineLeftN;
    if (r.valid) {
      guessN = r.unknown;
      mineLeftN = Math.max(0, r.minesLeft);
      // 没有待猜格 / 剩余未知格全是雷 / 没有未确定雷 → 必然已可通关
      if (guessN === 0 || mineLeftN === 0 || mineLeftN >= guessN) {
        setWinRate(1, guessN, mineLeftN, undefined, true);
        return;
      }
    } else {
      // 可见信息自相矛盾时的保守回退：按未知格安全比例
      guessN = Math.max(0, game.N - revealed - validFlags);
      mineLeftN = Math.max(0, game.mines - validFlags);
      var safeN = Math.max(0, guessN - mineLeftN);
      setWinRate(guessN > 0 ? safeN / guessN : 1, guessN, mineLeftN, undefined, guessN === 0);
      return;
    }

    // 无猜模式同样按当前可见信息估算：布局只保证「存在纯逻辑解」，
    // 玩家一旦插错旗或点了非逻辑安全格，仍可能被迫猜雷，不能硬报 100%。
    var job = null;
    try {
      job = Solver.createWinProbJob({
        rows: game.rows, cols: game.cols, state: state, adj: adj,
        totalMines: game.mines, nb: game.nb,
        seed: visibleWinSeed(state, adj, game.N, game.mines)
      });
    } catch (e) {
      job = null;
    }
    if (!job || !job.ok) {
      // 极端复杂局面估算器不可用：退回按未知格安全比例的保守估计（不虚报 100%）
      var safeN2 = Math.max(0, guessN - mineLeftN);
      setWinRate(guessN > 0 ? safeN2 / guessN : 1, guessN, mineLeftN, undefined, guessN === 0);
      return;
    }
    if (job.trivial) { setWinRate(1, guessN, mineLeftN, undefined, true); return; }

    var entry = {
      token: wrToken, game: game, job: job,
      guessN: guessN, mineLeftN: mineLeftN,
      target: WR_TARGET, start: Date.now()
    };
    wrJob = entry;
    // 同步先跑一小段：小棋盘可立即得到稳定结果，大棋盘只花几毫秒
    var t0 = Date.now();
    var st;
    do {
      st = job.run(1);
    } while (st.samples < 32 && Date.now() - t0 < WR_SYNC_MS);
    setWinRate(wrDisplayRate(st), guessN, mineLeftN);
    if (st.samples < WR_TARGET) scheduleWinRateStep();
    else wrJob = null;
  }

  /** 自动插旗：仅标记当前可见约束下逻辑必然的雷，不猜雷 */
  function applyAutoFlag() {
    if (!settings.autoFlag || !game || !game.generated || game.isOver()) return;
    if (game.signedMine) return; // 正负约束非单调，经典推理不适用，避免误插反雷判负
    var bufs = solverBuffers(game.N);
    var state = bufs.state, adj = bufs.adj;
    state.fill(0);
    // 关键：自动插旗必须站在「玩家当前实际看到的」信息上推理。
    // 只有真正翻开的格子才有可见数字；被逻辑推定为安全的格子玩家并未翻开，
    // 不能读取它的 adj 继续推理，否则会沿零值展开长链一路推出全盘的雷。
    // 未翻开格 adj 置 -1，求解器会跳过其数字约束。
    adj.fill(-1);
    var hasClue = false;
    for (var i = 0; i < game.N; i++) {
      if (game.cells[i] === Game.REVEALED) {
        state[i] = 1;
        adj[i] = game.adj[i];
        if (game.adj[i] > 0) hasClue = true;
      } else if (validFlagAt(i)) {
        state[i] = 2;
      }
    }
    if (!hasClue) return; // 没有任何已翻开的数字约束时无需启动求解器
    // 只用「单约束」这类玩家肉眼可直接推理的规则，且只看实际可见数字：
    // 不插需要长链推理、成对约束/全局/连通分量枚举才能推出的雷。
    var r = Solver.analyzeVisible({
      rows: game.rows, cols: game.cols, mine: game.mine, adj: adj,
      state: state, totalMines: game.mines, nb: game.nb, nodeCap: 12000,
      wantState: true, basicOnly: true
    });
    if (r.invalid) return;
    var marked = 0;
    for (var k = 0; k < game.N; k++) {
      if (r.state[k] !== 2 || game.cells[k] === Game.REVEALED || game.cells[k] === Game.FLAG) continue;
      var res = game.setMark(k, 'flag', game.multiMine ? game.mine[k] : 1);
      if (res.type === 'mark') { renderCell(k); marked++; }
      else if (res.type === 'boom-all') { renderAllCells(); updateHud(); return; }
    }
    if (marked) { updateHud(); autosave(); }
  }

  /** 闯关胜利后，顶栏重开与 emoji 都作为「下一关」入口 */
  function challengeWon() {
    return settings.infiniteMode && infiniteActive && !!game && game.status === 'won';
  }

  function advanceChallenge() {
    if (!challengeWon()) return false;
    if (infiniteLevel >= 999) showInfiniteSettle();
    else startInfiniteLevel(infiniteLevel + 1, false);
    return true;
  }

  function syncGameActionUI() {
    var next = challengeWon();
    var label = next ? (infiniteLevel >= 999 ? '结算' : '下一关') : '重开';
    var el = $('btn-restart-label');
    if (el) el.textContent = label;
    var restartIcon = $('btn-restart-icon');
    var nextIcon = $('btn-next-icon');
    // SVGElement 不反射 hidden 属性，必须显式设置/移除 attribute
    if (restartIcon) {
      if (next) restartIcon.setAttribute('hidden', '');
      else restartIcon.removeAttribute('hidden');
    }
    if (nextIcon) {
      if (next) nextIcon.removeAttribute('hidden');
      else nextIcon.setAttribute('hidden', '');
    }
    var btn = $('btn-restart');
    if (btn) btn.setAttribute('aria-label', label);
    var face = $('btn-face');
    if (face) face.title = next ? label : '重新开始';
  }

  function updateHud() {
    if (!game) return;
    syncGameActionUI();
    updateWinRate();
    var multi = !!game.multiMine;
    var signed = !!game.signedMine;
    $('hud-mines').hidden = multi || signed;
    $('hud-mix').hidden = !multi;
    $('hud-signed').hidden = !signed;
    // 复雷 / 正反雷胶囊从 hidden 变为可见后需要重新测量镜片尺寸
    if (glassMounted && multi !== hudMultiState) {
      hudMultiState = multi;
      var mixGlass = Glass.get($('hud-mix'));
      if (mixGlass && multi) mixGlass.refresh();
    }
    if (glassMounted && signed !== hudSignedState) {
      hudSignedState = signed;
      var signedGlass = Glass.get($('hud-signed'));
      if (signedGlass && signed) signedGlass.refresh();
    }
    var left = game.remainingMines();
    $('mines-left').textContent = left;
    $('hud-mines').classList.toggle('is-negative', left < 0);
    if (multi) {
      var m = game.remainingMix();
      $('mix-single').textContent = m.single;
      $('mix-double').textContent = m.double;
      $('mix-triple').textContent = m.triple;
    }
    if (signed) {
      var sm = game.remainingSigned();
      $('signed-pos').textContent = sm.pos;
      $('signed-neg').textContent = sm.neg;
    }
    var face = $('btn-face-emoji') || $('btn-face');
    if (game.hellMode) {
      face.textContent = game.status === 'won' ? '👿' : (game.status === 'lost' ? '👹' : '😈');
    } else {
      face.textContent = game.status === 'won' ? '😎' : (game.status === 'lost' ? '😵' : (game.busy ? '😮' : '🙂'));
    }
  }

  function updateTime() {
    if (!game) return;
    var txt = $('time-text');
    var label = $('time-label');
    var capsule = $('hud-time');
    if (game.speedMode && !game.isOver()) {
      var left = Math.ceil(game.countdownLeft() / 1000);
      txt.textContent = fmtTime(left * 1000);
      label.textContent = '剩余时间';
      capsule.classList.toggle('is-urgent', left <= 5);
    } else {
      txt.textContent = fmtTime(game.elapsed);
      label.textContent = '已用时间';
      capsule.classList.remove('is-urgent');
    }
  }

  function autosave(immediate) {
    if (!game || game.isOver()) return;
    clearTimeout(saveTimer);
    if (immediate) {
      saveTimer = null;
      Store.setSave(game.serialize());
      saveChallengeMeta();
      return;
    }
    // 大棋盘连续翻开时避免每次都序列化并写 localStorage
    saveTimer = setTimeout(function () {
      saveTimer = null;
      if (game && !game.isOver()) { Store.setSave(game.serialize()); saveChallengeMeta(); }
    }, 180);
  }

  /** 按当前设置构造一个新 Game（尚未布雷），供「新开」与「重开」共用 */
  function makeGameFromSettings(cfgOverride) {
    var cfg = cfgOverride || currentConfig();
    if (cfg.mineCells >= cfg.rows * cfg.cols) {
      toast('雷格数必须小于格子总数');
      return null;
    }
    var noGuess = !settings.multiMine && !settings.hellMode && settings.noGuess &&
      Solver.noGuessFeasible(cfg.rows, cfg.cols, cfg.mines);
    var g = new Game({
      rows: cfg.rows, cols: cfg.cols, mines: cfg.mines,
      key: cfg.key, label: cfg.label,
      noGuess: noGuess && !settings.signedMine,
      guessMode: settings.guessMode && !noGuess && !settings.multiMine && !settings.hellMode && !settings.signedMine,
      multiMine: !!settings.multiMine,
      signedMine: !!settings.signedMine,
      hellMode: !!settings.hellMode,
      flagStyles: !!settings.multiMine || !!settings.hellMode,
      zeroTolerance: !!settings.zeroTolerance,
      speedMode: !!settings.speedMode,
      speedSeconds: settings.speedSeconds,
      mineMix: cfg.mix,
      posMines: cfg.posMines || 0,
      negMines: cfg.negMines || 0,
      allowQuestion: settings.marks
    });
    return g;
  }

  /** 进入对局页的公共收尾：绑定事件、渲染棋盘、启动计时 */
  function enterGame(g) {
    game = g;
    bindGame(game);
    mode = 'dig';
    syncModeUI();
    syncGameTitle();
    showScreen('game');
    showMask(false);
    buildBoard();
    // 重开本局带着已布雷状态进入，计时器不能等首击才启动
    if (game.speedMode || game.generated || (settings.infiniteMode && infiniteActive)) game.startTimer();
    Sound.play('start');
    autosave(true);
    if (!Store.guideSeen()) showGuide();
  }

  function challengeKey() {
    return 'challenge:' + (settings.difficulty === 'custom' ? 'custom' : settings.difficulty);
  }

  function newChallengeRunId() {
    challengeRunId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    return challengeRunId;
  }

  function saveChallengeMeta() {
    if (!settings.infiniteMode || !infiniteActive) { Store.clearChallenge(); return; }
    Store.saveChallenge({
      active: true,
      key: infiniteKey || challengeKey(),
      level: infiniteLevel,
      runMs: challengeRunMs,
      runId: challengeRunId,
      recorded: challengeRunRecorded,
      base: infiniteBase
    });
  }

  function restoreChallengeMeta() {
    var m = Store.loadChallenge();
    if (!m || !settings.infiniteMode || m.key !== challengeKey()) {
      if (m) Store.clearChallenge();
      return;
    }
    infiniteActive = !!m.active;
    infiniteKey = m.key;
    infiniteLevel = Math.max(1, Math.min(999, m.level || 1));
    infiniteBase = m.base || null;
    challengeRunMs = m.runMs || 0;
    challengeRunId = m.runId || newChallengeRunId();
    challengeRunRecorded = !!m.recorded;
  }

  /** 闯关模式关卡配置：棋盘尺寸固定，难度由第 1 关到第 999 关线性均匀增长 */
  function infiniteConfig(level) {
    var b = infiniteBase || currentConfig();
    var N = b.rows * b.cols;
    var baseCells = Math.max(1, b.mineCells || b.mines);
    // 无猜布局可稳定生成到约 38% 密度；开启无猜时后期关卡用更高上限，
    // 其余模式仍维持三成左右，避免高密度导致体验下降。
    var capRatio = (settings.noGuess && !settings.multiMine && !settings.hellMode) ? 0.36 : 0.32;
    var maxCells = Math.max(baseCells, Math.floor(N * capRatio));
    // 难度 1 → 999 线性映射：首关为起始难度，末关抵达上限，每关增量恒定
    var t = Math.min(1, Math.max(0, level - 1) / 998);
    var cells = Math.min(maxCells, Math.round(baseCells + (maxCells - baseCells) * t));
    var cfg = {};
    Object.keys(b).forEach(function (k) { cfg[k] = b[k]; });
    cfg.key = challengeKey();
    cfg.label = '第 ' + level + ' 关';
    if (settings.multiMine) {
      var old = b.mix || { single: baseCells, double: 0, triple: 0 };
      var total = Math.max(1, (old.single || 0) + (old.double || 0) + (old.triple || 0));
      var mix = {
        single: Math.floor(cells * (old.single || 0) / total),
        double: Math.floor(cells * (old.double || 0) / total),
        triple: Math.floor(cells * (old.triple || 0) / total)
      };
      var used = mix.single + mix.double + mix.triple;
      var order = ['single', 'double', 'triple'].sort(function (a, c) { return mix[c] - mix[a]; });
      for (var r = used; r < cells; r++) mix[order[(r - used) % 3]]++;
      cfg.mix = mix;
      cfg.mines = Solver.mixUnits(mix);
      cfg.mineCells = Solver.mixCells(mix);
    } else if (settings.signedMine) {
      // 按起始正/反雷比例随关卡等比增长，保持正雷多于反雷
      var bsg = b.posMines && b.negMines ? { pos: b.posMines, neg: b.negMines } : expectedSigned(b.mines, N);
      var ratio = cells / Math.max(1, bsg.pos + bsg.neg);
      var sg = normalizeSigned(Math.round(bsg.pos * ratio), Math.round(bsg.neg * ratio), N);
      cfg.posMines = sg.pos;
      cfg.negMines = sg.neg;
      cfg.mines = sg.pos - sg.neg;
      cfg.mineCells = sg.pos + sg.neg;
      cfg.mix = Solver.splitMineMix(cfg.mines);
    } else {
      cfg.mines = cells;
      cfg.mineCells = cells;
      cfg.mix = Solver.splitMineMix(cells);
    }
    return cfg;
  }

  function startInfiniteLevel(level, keepMine) {
    infiniteLevel = Math.max(1, Math.min(999, level));
    infiniteActive = true;
    infiniteKey = challengeKey();
    if (!challengeRunId) newChallengeRunId();
    resetPointer();
    devShowMines = false;
    setDevEdit(false);
    var g = makeGameFromSettings(infiniteConfig(infiniteLevel));
    if (!g) return;
    if (keepMine && lastMine && lastMine.length === g.N) g.replayWithMines(lastMine);
    g.elapsed = challengeRunMs; // 闯关计时跨关延续
    enterGame(g);
    syncDevUI();
    saveChallengeMeta();
    if (infiniteLevel >= 999) toast('已抵达第 999 关', 2200);
  }

  function devJumpLevel(target) {
    if (!settings.infiniteMode || !infiniteActive) { toast('请先开始闯关模式'); return; }
    target = Math.max(1, Math.min(999, parseInt(target, 10) || 1));
    closeSheets();
    setTimeout(function () {
      startInfiniteLevel(target, false);
      toast('已跳转至第 ' + target + ' 关', 1600);
    }, 120);
  }

  function startNewGame() {
    resetPointer();
    devShowMines = false;
    setDevEdit(false);
    if (settings.infiniteMode) {
      var key = challengeKey();
      if (!infiniteActive || !infiniteBase || infiniteKey !== key) {
        infiniteBase = currentConfig();
        infiniteLevel = 1;
        infiniteKey = key;
        challengeRunMs = 0;
        challengeRunRecorded = false;
        newChallengeRunId();
      }
      startInfiniteLevel(infiniteLevel, false);
      return;
    }
    infiniteActive = false;
    infiniteLevel = 1;
    infiniteKey = '';
    challengeRunMs = 0;
    challengeRunId = '';
    Store.clearChallenge();
    var g = makeGameFromSettings();
    if (g) enterGame(g);
  }

  /** 结算「重开本局」：同配置、保留上一盘雷局，格子全部重置后直接开始 */
  function startReplayGame() {
    if (settings.infiniteMode && infiniteActive) { startInfiniteLevel(infiniteLevel, true); return; }
    resetPointer();
    devShowMines = false;
    setDevEdit(false);
    var g = makeGameFromSettings();
    if (!g) return;
    if (lastMine && lastMine.length === g.N) {
      g.replayWithMines(lastMine);
    }
    enterGame(g);
  }

  /* ---------------- 雷区文件（.mf） ---------------- */
  function currentMineSource() {
    if (game && game.generated) return { rows: game.rows, cols: game.cols, mine: game.mine };
    var s = Store.loadSave();
    if (s && s.generated && typeof s.mine === 'string' && s.mine.length === s.rows * s.cols) {
      var arr = new Int8Array(s.mine.length);
      for (var i = 0; i < arr.length; i++) arr[i] = s.v >= 4 ? s.mine.charCodeAt(i) - 49 : +s.mine[i];
      return { rows: s.rows, cols: s.cols, mine: arr };
    }
    return lastBoard;
  }

  function saveMineFile() {
    var src = currentMineSource();
    if (!src) { toast('当前没有可保存的雷区'); return; }
    try {
      var text = MineFile.serialize(src.rows, src.cols, src.mine);
      var cells = 0, multi = false;
      for (var i = 0; i < src.mine.length; i++) {
        if (src.mine[i]) cells++;
        if (src.mine[i] > 1 || src.mine[i] < 0) multi = true;
      }
      MineFile.download(text, MineFile.filename(src.rows, src.cols, cells, multi));
      toast('已保存雷区文件（.mf）');
    } catch (e) {
      toast(e && e.message ? e.message : '保存失败');
    }
  }

  function startImportedGame(data) {
    var signed = Array.prototype.some.call(data.mine, function (v) { return v < 0; });
    var multi = !signed && (data.mix.double > 0 || data.mix.triple > 0);
    settings.noGuess = false;
    settings.guessMode = false;
    settings.hellMode = false;
    settings.multiMine = multi;
    settings.signedMine = signed;
    if (multi) settings.zeroTolerance = false;
    Store.saveSettings(settings);
    syncNoGuessUI();
    syncCustomUI();
    syncSwitches();
    renderDifficultyList();

    var g = new Game({
      rows: data.rows, cols: data.cols, mines: data.mines,
      key: 'imported', label: '导入雷区', noGuess: false, guessMode: false,
      multiMine: multi, signedMine: signed, hellMode: false, flagStyles: multi,
      zeroTolerance: multi ? false : !!settings.zeroTolerance,
      speedMode: !!settings.speedMode, speedSeconds: settings.speedSeconds,
      mineMix: data.mix, allowQuestion: settings.marks
    });
    g.replayWithMines(data.mine);
    lastMine = data.mine.slice();
    lastBoard = { rows: data.rows, cols: data.cols, mine: data.mine.slice() };
    resetPointer();
    devShowMines = false;
    setDevEdit(false);
    enterGame(g);
    toast('已导入 ' + data.rows + '×' + data.cols + ' 雷区', 1600);
  }

  function importMineFile(file) {
    if (!file) return;
    if (!/\.(mf|json|txt)$/i.test(file.name)) { toast('请选择 .mf / .json / .txt 雷区文件'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      try { startImportedGame(MineFile.parse(String(reader.result))); }
      catch (e) { toast(e && e.message ? e.message : '导入失败'); }
    };
    reader.onerror = function () { toast('读取文件失败'); };
    reader.readAsText(file);
  }

  /* ---------------- 统计数据文件（.srd） ---------------- */
  function exportStatsFile() {
    try {
      var text = StatsFile.encode(Store.loadStats());
      MineFile.download(text, 'stat-rank-data-' + MineFile.stamp() + '.srd');
      toast('已导出统计数据（.srd）');
    } catch (e) {
      toast(e && e.message ? e.message : '导出失败');
    }
  }

  function importStatsFile(file) {
    if (!file) return;
    if (!/\.(srd|txt)$/i.test(file.name)) { toast('请选择 .srd / .txt 统计数据文件'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = StatsFile.decode(String(reader.result));
        Store.saveStats(data);
        renderStats(statsTab);
        renderDifficultyList();
        toast('统计数据已导入');
      } catch (e) { toast(e && e.message ? e.message : '导入失败'); }
    };
    reader.onerror = function () { toast('读取文件失败'); };
    reader.readAsText(file);
  }

  /** 全窗口拖放导入：仅在拖入文件时显示投放层，用计数避免子元素进出闪烁 */
  function bindMineDrop() {
    var overlay = $('drop-overlay');
    if (!overlay) return;
    var depth = 0;
    function isFileDrag(e) {
      var types = e.dataTransfer && e.dataTransfer.types;
      return types && Array.prototype.indexOf.call(types, 'Files') >= 0;
    }
    function statsDrop() { return !$('sheet-stats').hidden; }
    document.addEventListener('dragenter', function (e) {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      depth++;
      $('drop-title').textContent = statsDrop() ? '松开导入统计数据' : '松开导入雷区';
      $('drop-desc').textContent = statsDrop()
        ? '支持 .srd / .txt · 多层加密文件'
        : '支持 .mf / .json / .txt · 含复雷与雷区尺寸';
      overlay.hidden = false;
    });
    document.addEventListener('dragover', function (e) {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('dragleave', function (e) {
      if (!isFileDrag(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) overlay.hidden = true;
    });
    document.addEventListener('drop', function (e) {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      depth = 0;
      overlay.hidden = true;
      var files = e.dataTransfer.files;
      if (files && files.length) {
        if (statsDrop()) importStatsFile(files[0]);
        else importMineFile(files[0]);
      }
    });
  }

  function loadSavedGame(s) {
    resetPointer();
    devShowMines = false;
    setDevEdit(false);
    if (settings.infiniteMode && infiniteActive && s.key !== challengeKey()) {
      infiniteActive = false;
      infiniteKey = '';
      challengeRunMs = 0;
      challengeRunId = '';
      Store.clearChallenge();
    }
    game = Game.fromSave(s);
    game.allowQuestion = settings.marks;
    bindGame(game);
    mode = 'dig';
    syncModeUI();
    syncGameTitle();
    showScreen('game');
    showMask(false);
    buildBoard();
    syncGameActionUI();
    if (game.speedMode) game.startTimer();
    else game.resumeTimer();
    Sound.play('start');
  }

  function leaveGame() {
    if (game) {
      autosave(true);
      game.pauseTimer();
    }
    $('app').classList.remove('is-hell');
    showScreen('home');
    refreshContinue();
    renderDifficultyList();
    syncCustomUI();
  }

  /* ---------------- 结算 ---------------- */
  function onWin() {
    var g = game;
    lastMine = g.generated ? g.mine.slice() : null;
    lastBoard = g.generated ? { rows: g.rows, cols: g.cols, mine: g.mine.slice() } : null;
    renderAllCells();
    updateHud();
    var level = settings.infiniteMode && infiniteActive ? infiniteLevel : 0;
    if (level) challengeRunMs = Math.round(g.elapsed); // 累计时间已注入本局计时器
    var res = Store.recordResult({
      key: game.key, win: true, timeMs: Math.round(game.elapsed), level: level,
      rankRecord: level === 0,
      noGuess: game.noGuess, guessMode: game.guessMode, multiMine: game.multiMine, signedMine: game.signedMine,
      zeroTolerance: game.zeroTolerance, speedMode: game.speedMode, hellMode: game.hellMode
    });
    if (level && challengeRunId) {
      Store.recordChallengeRun({
        key: game.key, run: challengeRunId, level: level,
        timeMs: challengeRunMs, at: Date.now()
      });
      saveChallengeMeta();
    }
    Store.clearSave();
    lastResultKey = game.key;
    Sound.play(res.isBest ? 'record' : 'win');
    Sound.vibrate([30, 60, 30], settings.vibrate);
    confetti();
    if (level === 999) { setTimeout(confetti, 350); setTimeout(confetti, 700); }
    setTimeout(function () { if (game === g) showResult(true, res); }, 700);
  }

  function onLose() {
    var g = game;
    lastMine = g.generated ? g.mine.slice() : null;
    lastBoard = g.generated ? { rows: g.rows, cols: g.cols, mine: g.mine.slice() } : null;
    renderAllCells();
    updateHud();
    // 逐个爆炸：按索引顺序错开动画，总时长控制在 900ms 内
    var mineIdx = [];
    for (var m = 0; m < g.N; m++) {
      if (!g.mine[m]) continue;
      // 正反雷中已封印的反雷不参与爆炸动画
      if (g.signedMine && g.mine[m] < 0 && g.cells[m] === Game.REVEALED) continue;
      mineIdx.push(m);
    }
    var step = mineIdx.length ? Math.min(45, Math.floor(820 / mineIdx.length)) : 0;
    for (var b = 0; b < mineIdx.length; b++) {
      var el = cellEls[mineIdx[b]];
      if (!el) continue;
      el.style.setProperty('--boom-delay', (b * step) + 'ms');
      el.classList.add('is-booming');
    }
    var board = $('board');
    board.classList.add('is-shake');
    setTimeout(function () { board.classList.remove('is-shake'); }, 460);
    // 闯关失败不计入本关记录，只承认此前已完成的关卡
    var inChallenge = settings.infiniteMode && infiniteActive;
    if (inChallenge) challengeRunMs = Math.round(g.elapsed);
    var level = inChallenge ? Math.max(0, infiniteLevel - 1) : 0;
    if (inChallenge) saveChallengeMeta();
    Store.recordResult({
      key: game.key, win: false, timeMs: Math.round(game.elapsed), level: level,
      noGuess: game.noGuess, guessMode: game.guessMode, multiMine: game.multiMine, signedMine: game.signedMine,
      zeroTolerance: game.zeroTolerance, speedMode: game.speedMode, hellMode: game.hellMode
    });
    Store.clearSave();
    lastResultKey = game.key;
    Sound.play('boom');
    Sound.vibrate(220, settings.vibrate);
    // 闯关失败保留当前关卡，玩家可重试本关
    setTimeout(function () { if (game === g) showResult(false, null); }, 900);
  }

  function showResult(win, res) {
    if (!game) return;
    var b = Store.getBucket(game.key);
    var box = $('result-box');
    var infinite = settings.infiniteMode && infiniteActive;
    var canAdvance = infinite && win;
    box.className = 'result ' + (win ? 'is-win' : 'is-lose') + (infinite && infiniteLevel >= 999 && win ? ' is-legend' : '');
    $('btn-result-new').hidden = infinite;
    $('btn-result-replay').hidden = infinite && win;
    $('btn-result-replay-label').textContent = infinite ? '重试本关' : '重开本局';
    $('btn-result-next').hidden = !canAdvance || infiniteLevel >= 999;
    $('btn-result-settle').hidden = !infinite;
    $('result-hint').textContent = infinite
      ? (win
          ? (infiniteLevel >= 999 ? '已抵达最高关卡' : '进入下一关或结束本轮结算')
          : '本关失败，可重试本关或结束结算')
      : '重开重新排雷 · 重开本局沿用本局雷区';
    var chips = '';
    if (win) {
      if (res && res.isBest) chips += '<span class="m-chip m-chip--accent">新纪录</span>';
      if (res && res.rank > 0) chips += '<span class="m-chip">排行第 ' + res.rank + '</span>';
    }
    if (game.hellMode) {
      chips += '<span class="m-chip m-chip--danger">地狱模式</span>';
    } else if (game.signedMine) {
      chips += '<span class="m-chip m-chip--accent">正反雷</span>';
      chips += '<span class="m-chip">' + signedText(game.posMines, game.negMines) + '</span>';
    } else if (game.multiMine) {
      chips += '<span class="m-chip m-chip--accent">复雷模式</span>';
      chips += '<span class="m-chip">' + mixText(game.mineMix) + '</span>';
    } else if (game.guessMode) {
      chips += '<span class="m-chip m-chip--accent">纯猜模式</span>';
      if (game.guessCount > 0) chips += '<span class="m-chip">必猜 ' + game.guessCount + ' 格</span>';
    } else if (game.noGuess) {
      chips += '<span class="m-chip m-chip--success">无猜模式</span>';
    }
    if (infinite) chips += '<span class="m-chip m-chip--accent">第 ' + infiniteLevel + ' 关</span>';
    if (game.zeroTolerance) chips += '<span class="m-chip m-chip--danger">零容错</span>';
    if (game.speedMode) chips += '<span class="m-chip">' + game.speedSeconds + ' 秒速战</span>';
    if (!win) chips += '<span class="m-chip m-chip--danger">失败</span>';

    var rate = b.played > 0 ? Math.round(b.wins / b.played * 100) + '%' : '—';
    box.innerHTML =
      '<div class="result__icon">' + (game.hellMode ? (win ? '👿' : '👹') : (win ? '🎉' : '💥')) + '</div>' +
      '<h2>' + (win ? '恭喜，您赢了' : '哦不，您输了，下次走运') + '</h2>' +
      '<p>' + esc(game.label) + ' · ' + game.rows + '×' + game.cols + ' · ' + mineSummary(game) + '</p>' +
      '<div class="result__time">' + (win ? fmtTimePrecise(game.elapsed) : fmtTime(game.elapsed)) + '</div>' +
      '<div class="result__chips">' + chips + '</div>' +
      '<div class="result__stats">' +
        '<div class="stat"><b>' + b.played + '</b><span>本档已玩</span></div>' +
        '<div class="stat"><b>' + rate + '</b><span>胜率</span></div>' +
        '<div class="stat"><b>' + (b.best ? fmtTimePrecise(b.best) : '—') + '</b><span>最佳用时</span></div>' +
      '</div>';
    syncGameActionUI();
    openSheet('sheet-result');
  }

  function showInfiniteSettle() {
    var box = $('result-box');
    var failed = !!game && game.status === 'lost';
    var level = failed ? Math.max(0, infiniteLevel - 1) : infiniteLevel;
    var key = challengeKey();
    if (!challengeRunRecorded) {
      Store.recordChallengeRun({ key: key, run: challengeRunId, level: level, timeMs: challengeRunMs, at: Date.now() });
      challengeRunRecorded = true;
    }
    var b = Store.getBucket(key);
    box.className = 'result is-win is-settle' + (level >= 999 ? ' is-legend' : '');
    box.innerHTML =
      '<div class="result__icon">🏁</div>' +
      '<h2>闯关模式结算</h2>' +
      '<p>本轮完成第 ' + level + ' 关 · 最高 ' + (b.maxLevel || level) + ' 关</p>' +
      '<div class="result__time">' + fmtTimePrecise(game ? game.elapsed : 0) + '</div>' +
      '<div class="result__chips"><span class="m-chip m-chip--accent">闯关挑战</span>' +
      (level >= 999 ? '<span class="m-chip m-chip--success">999 关达成</span>' : '') + '</div>';
    $('result-hint').textContent = '';
    $('btn-result-next').hidden = true;
    $('btn-result-settle').hidden = true;
    $('btn-result-home').hidden = false;
    $('btn-result-rank').hidden = false;
    infiniteActive = false;
    infiniteLevel = 1;
    infiniteBase = null;
    infiniteKey = '';
    challengeRunMs = 0;
    challengeRunId = '';
    challengeRunRecorded = false;
    Store.clearChallenge();
  }

  function confetti() {
    var host = document.createElement('div');
    host.className = 'confetti';
    var colors = ['#3482ff', '#ff7a1a', '#1fae5b', '#f5453b', '#8b5cf6', '#ffb020'];
    for (var i = 0; i < 18; i++) {
      var p = document.createElement('i');
      p.style.left = (Math.random() * 100) + '%';
      p.style.background = colors[i % colors.length];
      p.style.animationDuration = (1200 + Math.random() * 1200) + 'ms';
      p.style.animationDelay = (Math.random() * 260) + 'ms';
      host.appendChild(p);
    }
    document.body.appendChild(host);
    setTimeout(function () { if (host.parentNode) host.parentNode.removeChild(host); }, 2800);
  }

  /* ---------------- 输入 ---------------- */
  function indexFromTarget(t) {
    if (!t || !t.closest) return -1;
    var el = t.closest('.cell');
    if (!el) return -1;
    var i = parseInt(el.dataset.i, 10);
    return isNaN(i) ? -1 : i;
  }
  function indexFromPoint(x, y) {
    var t = document.elementFromPoint(x, y);
    return indexFromTarget(t);
  }

  function clearPress() {
    if (pressedIndex >= 0 && cellEls[pressedIndex]) {
      cellEls[pressedIndex].classList.remove('is-pressed');
    }
    pressedIndex = -1;
  }

  /** 彻底清空指针状态：防止 pointerup 落在棋盘外导致 ptr 残留、棋盘永久无法点击 */
  function resetPointer() {
    if (ptr) {
      clearTimeout(ptr.timer);
      ptr = null;
    }
    clearPress();
  }

  function afterMark(r) {
    if (!r) return;
    if (r.type === 'boom-all') { renderAllCells(); updateHud(); return; }
    if (r.type !== 'mark') return;
    renderCell(r.index);
    updateHud();
    if (r.state === Game.FLAG) Sound.play('flag');
    else if (r.state === Game.QUESTION) Sound.play('question');
    else Sound.play('unflag');
    Sound.vibrate(12, settings.vibrate);
    autosave();
  }

  function markCycle(i) {
    if (!game) return;
    var r = game.cycleMark(i);
    if (r.type === 'mark') afterMark(r);
  }

  async function doReveal(i) {
    if (!game || game.busy) return;
    var g = game;
    var r = await g.reveal(i);
    if (game !== g) return; // 对局已被替换（重开/退出）
    if (r.type === 'reveal' || r.type === 'flood' || r.type === 'win') {
      for (var k = 0; k < r.changed.length; k++) renderCell(r.changed[k]);
      Sound.play(r.type === 'flood' ? 'flood' : 'reveal');
      applyAutoFlag();
      updateHud();
      autosave();
    } else if (r.type === 'seal') {
      // 反雷翻开：显示封印图标并播放封印动画，不判负
      renderCell(r.index);
      var sealEl = cellEls[r.index];
      if (sealEl) {
        sealEl.classList.remove('is-sealing');
        void sealEl.offsetWidth;
        sealEl.classList.add('is-sealing');
      }
      Sound.play('seal');
      updateHud();
      autosave();
    } else if (r.type === 'blocked' || r.type === 'chord-fail') {
      Sound.play('error');
      var el = cellEls[r.index];
      if (el) {
        el.style.animation = 'none';
        void el.offsetWidth;
        el.style.animation = 'boardShake 320ms var(--m-ease)';
      }
    }
  }

  function primaryAction(i) {
    if (!game || game.busy || game.isOver()) return;
    if (devEditCell(i)) return;
    var st = game.cells[i];
    if (mode === 'dig') {
      doReveal(i);
    } else if (mode === 'flag') {
      if (st === Game.REVEALED) return;
      afterMark(game.setMark(i, st === Game.FLAG ? 'none' : 'flag'));
    } else {
      if (st === Game.REVEALED) return;
      afterMark(game.setMark(i, st === Game.QUESTION ? 'none' : 'question'));
    }
  }

  function bindBoardEvents() {
    var board = $('board');

    board.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    board.addEventListener('pointerdown', function (e) {
      if (!game || game.busy) return;
      var i = indexFromTarget(e.target);
      if (i < 0) return;
      if (e.button === 2) { e.preventDefault(); if (devRemoveMine(i)) return; markCycle(i); return; }
      if (e.button !== 0) return;
      if (ptr) resetPointer(); // 上一次指针若意外残留，先清理，避免棋盘卡死
      // 捕获指针：即便松手落在棋盘之外，pointerup / pointercancel 仍会派发到 board
      try { board.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, index: i, fired: false, moved: false, timer: null };
      pressedIndex = i;
      cellEls[i].classList.add('is-pressed');
      ptr.timer = setTimeout(function () {
        if (!ptr || ptr.fired) return;
        ptr.fired = true;
        clearPress();
        Sound.vibrate(18, settings.vibrate);
        if (devRemoveMine(ptr.index)) return;
        markCycle(ptr.index);
      }, 360);
    });

    board.addEventListener('pointermove', function (e) {
      if (!ptr || e.pointerId !== ptr.id) return;
      var dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
      if (!ptr.moved && (dx * dx + dy * dy > 64)) {
        ptr.moved = true;
        clearTimeout(ptr.timer);
        clearPress();
      }
    });

    function endPointer(e, cancelled) {
      if (!ptr || e.pointerId !== ptr.id) return;
      var p = ptr;
      ptr = null;
      clearTimeout(p.timer);
      try { board.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      clearPress();
      if (cancelled || p.fired || p.moved) return;
      var up = indexFromPoint(e.clientX, e.clientY);
      if (up !== p.index) return;
      primaryAction(p.index);
    }
    board.addEventListener('pointerup', function (e) { endPointer(e, false); });
    board.addEventListener('pointercancel', function (e) { endPointer(e, true); });
    // 兜底：任何在棋盘外结束的指针都要清理 ptr，否则下次点击会被 `if (ptr) return` 吞掉
    document.addEventListener('pointerup', function (e) {
      if (ptr && e.pointerId === ptr.id) endPointer(e, false);
    });
    document.addEventListener('pointercancel', function (e) {
      if (ptr && e.pointerId === ptr.id) endPointer(e, true);
    });
  }

  function syncModeUI() {
    var q = document.querySelector('#mode-seg [data-mode="question"]');
    if (q) q.hidden = !settings.marks;
    if (!settings.marks && mode === 'question') mode = 'dig';
    var btns = document.querySelectorAll('#mode-seg .mode-btn');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].dataset.mode === mode;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if ($('classic-mines')) $('classic-mines').hidden = !!settings.multiMine || !!settings.signedMine;
    if ($('multi-mines')) $('multi-mines').hidden = !settings.multiMine;
    if ($('signed-mines')) $('signed-mines').hidden = !settings.signedMine;
    var opts = $('speed-opts');
    if (opts) opts.hidden = !settings.speedMode && !settings.hellMode;
    var secs = settings.hellMode ? 20 : settings.speedSeconds;
    var sb = document.querySelectorAll('#speed-seg [data-speed]');
    for (var j = 0; j < sb.length; j++) {
      sb[j].classList.toggle('is-on', parseInt(sb[j].dataset.speed, 10) === secs);
      sb[j].disabled = !!settings.hellMode;
    }
  }

  /* ---------------- 开发者模式 ---------------- */
  function syncDevUI() {
    var wrap = $('dev-wrap');
    if (wrap) wrap.hidden = !settings.devMode;
    setSwitchState(document.querySelector('[data-setting="devMode"]'), settings.devMode);
    var challenge = $('dev-challenge');
    var inChallenge = (settings.infiniteMode && infiniteActive) ||
      (!!game && !!game.key && game.key.indexOf('challenge:') === 0);
    if (challenge) challenge.hidden = !(settings.devMode && inChallenge);
  }

  /** 开发者「查看/隐藏雷区」按钮文案与状态同步 */
  function syncDevPeekUI() {
    var icon = $('dev-peek-icon');
    var label = $('dev-peek-label');
    var desc = $('dev-peek-desc');
    if (icon) icon.textContent = devShowMines ? '🙈' : '👁';
    if (label) label.textContent = devShowMines ? '隐藏雷区' : '查看雷区';
    if (desc) desc.textContent = devShowMines ? '取消高亮，恢复普通视图' : '高亮所有雷，不影响对局';
  }

  function unlockDev() {
    settings.devMode = true;
    Store.saveSettings(settings);
    syncDevUI();
    Sound.play('record');
    toast('开发者模式已开启', 2200);
  }

  function setDevEdit(on) {
    devEdit = !!on;
    // 编辑开/关与雷区显隐同步：开即显、关即隐
    devShowMines = devEdit;
    setSwitchState($('dev-edit-toggle'), devEdit);
    var note = $('dev-note');
    if (note) note.textContent = devEdit ? '编辑中：左键放雷，右键 / 长按移除' : '编辑会即时重算数字与剩余雷数';
    syncDevPeekUI();
    if (game) renderAllCells();
  }

  function openDevTools() {
    if (!settings.devMode || !game) return;
    if (game.isOver()) { toast('对局已结束，无法编辑'); return; }
    // 半持久化：关闭面板再打开时保留自由编辑状态，不在这里重置
    syncDevUI();
    renderAllCells();
    Sound.play('sheet');
    openSheet('sheet-dev');
  }

  function devRefresh() {
    if (!game) return;
    syncGameTitle();
    updateHud();
    renderAllCells();
  }

  function bindDevUI() {
    // 版本号连点 5 下解锁
    var about = $('about-card');
    if (about) {
      about.addEventListener('click', function () {
        if (settings.devMode) return;
        devTapCount++;
        clearTimeout(devTapTimer);
        devTapTimer = setTimeout(function () { devTapCount = 0; }, 1200);
        if (devTapCount >= 5) {
          devTapCount = 0;
          clearTimeout(devTapTimer);
          unlockDev();
        }
      });
    }
    // 开发者模式开关：关闭后立即隐藏，需重新连点解锁
    document.addEventListener('click', function (e) {
      var sw = e.target.closest('[data-setting="devMode"]');
      if (!sw) return;
      if (settings.devMode) {
        settings.devMode = false;
        devShowMines = false;
        setDevEdit(false);
        Store.saveSettings(settings);
        syncDevUI();
        syncDevPeekUI();
        if (game) renderAllCells();
        toast('开发者模式已关闭');
      }
    });
    $('dev-peek').addEventListener('click', function () {
      if (!game) return;
      if (!game.generated) { toast('先翻开一格生成雷区'); return; }
      devShowMines = !devShowMines;
      syncDevPeekUI();
      renderAllCells();
      toast(devShowMines ? '已显示雷区' : '已隐藏雷区', 900);
    });
    $('dev-level-prev').addEventListener('click', function () { devJumpLevel(infiniteLevel - 1); });
    $('dev-level-next').addEventListener('click', function () { devJumpLevel(infiniteLevel + 1); });
    $('dev-level-go').addEventListener('click', function () { devJumpLevel($('dev-level-input').value); });
    $('dev-level-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') devJumpLevel($('dev-level-input').value);
    });
    $('dev-flag').addEventListener('click', function () {
      if (!game) return;
      if (!game.generated) { toast('先翻开一格生成雷区'); return; }
      var count = game.devFlagAllMines();
      if (!count) { toast('没有需要插旗的雷'); return; }
      devRefresh();
      autosave(true);
      toast('已给 ' + count + ' 颗雷插旗');
    });
    $('dev-reveal').addEventListener('click', function () {
      if (!game) return;
      if (!game.generated) { toast('先翻开一格生成雷区'); return; }
      var count = game.devRevealAllSafe();
      if (!count) { toast('没有已确定的雷，未执行翻格'); return; }
      closeSheets();
      toast(game.status === 'lost' ? '有未插旗或无效的雷，已踩雷' : '已翻开 ' + count + ' 个格子', 900);
    });
    // 玻璃主题下该行会被替换为 div，使用委托保证两套主题共用同一入口
    document.addEventListener('click', function (e) {
      if (e.target.closest('#dev-edit-toggle')) setDevEdit(!devEdit);
    });
  }

  /** 开发者自由编辑：左键点击格子循环雷数；返回 true 表示已处理，不再执行正常翻开 */
  function devEditCell(i) {
    if (!devEdit || !game || game.isOver()) return false;
    game.devCycleCell(i);
    renderCell(i);
    syncGameTitle();
    updateHud();
    autosave(true);
    return true;
  }

  /** 开发者自由编辑：右键 / 长按直接移除该格雷；返回 true 表示已处理 */
  function devRemoveMine(i) {
    if (!devEdit || !game || game.isOver()) return false;
    game.devSetCellMines(i, 0);
    renderCell(i);
    syncGameTitle();
    updateHud();
    autosave(true);
    return true;
  }

  /* ---------------- 新手引导 ---------------- */
  function showGuide() {
    var multi = !!settings.multiMine;
    var signed = !!settings.signedMine;
    var desc = $('guide-num-desc');
    if (desc) {
      desc.innerHTML = signed
        ? '<b>轻点</b>翻开，数字 = 周围正雷与反雷（−1）之和；空格不显示 0'
        : '<b>轻点</b>翻开，数字 = 周围 8 格雷数之和';
    }
    var chord = $('guide-chord-desc');
    if (chord) {
      chord.innerHTML = signed ? '<b>点数字</b>暂不自动展开（正反雷）' : '<b>点数字</b>自动展开周围';
    }
    var items = {
      'guide-multi-item': multi,
      'guide-signed-item': true,
      'guide-flag-item': multi || !!settings.hellMode,
      'guide-zero-item': !!settings.zeroTolerance || !!settings.hellMode,
      'guide-speed-item': !!settings.speedMode || !!settings.hellMode,
      'guide-hell-item': !!settings.hellMode
    };
    Object.keys(items).forEach(function (id) { var el = $(id); if (el) el.hidden = !items[id]; });
    var sd = $('guide-speed-desc');
    if (sd) sd.innerHTML = '<b>速战速决</b>：' + (settings.hellMode ? 20 : settings.speedSeconds) +
      ' 秒倒计时，翻安全格重置，归零全爆';
    $('guide').hidden = false;
    $('guide-scrim').hidden = false;
    requestAnimationFrame(function () {
      $('guide').classList.add('is-open');
      $('guide-scrim').classList.add('is-open');
    });
  }
  function hideGuide() {
    $('guide').classList.remove('is-open');
    $('guide-scrim').classList.remove('is-open');
    setTimeout(function () {
      $('guide').hidden = true;
      $('guide-scrim').hidden = true;
    }, 220);
    Store.markGuideSeen();
  }

  /* ---------------- 统计面板 ---------------- */
  function rankActionsHTML(key) {
    return '<div class="rank-head__actions">' +
      '<button class="m-btn m-btn--ghost m-btn--sm" data-delete="' + esc(key) + '">删除</button>' +
      '<button class="m-btn m-btn--danger m-btn--sm" data-clear="' + esc(key) + '">清空</button>' +
      '</div>';
  }

  function bucketHTML(key, title) {
    var b = Store.getBucket(key);
    var rate = b.played > 0 ? Math.round(b.wins / b.played * 100) + '%' : '—';
    var streakText = b.streak > 0 ? ('连胜 ' + b.streak) : (b.streak < 0 ? ('连败 ' + (-b.streak)) : '—');

    var ranks = '';
    if (b.records.length === 0) {
      ranks = '<div class="m-empty">还没有通关记录，去赢一局吧</div>';
    } else {
      b.records.forEach(function (r, idx) {
        ranks += '<div class="rank">' +
          '<span class="rank__no' + (idx < 3 ? ' is-' + (idx + 1) : '') + '">' + (idx + 1) + '</span>' +
          '<span class="rank__time">' + fmtTimePrecise(r.t) + '</span>' +
          '<span class="rank__meta">' +
            '<span class="rank__chips">' +
              (r.hm ? '<span class="m-chip m-chip--danger">地狱</span>' : (r.mm ? '<span class="m-chip m-chip--accent">复雷</span>' : (r.sm ? '<span class="m-chip m-chip--accent">正反</span>' : (r.gm ? '<span class="m-chip m-chip--accent">纯猜</span>' : (r.ng ? '<span class="m-chip m-chip--success">无猜</span>' : ''))))) +
              (!r.hm && r.zt ? '<span class="m-chip m-chip--xs">零容错</span>' : '') +
              (!r.hm && r.sp ? '<span class="m-chip m-chip--xs">速战</span>' : '') +
              (r.lv ? '<span class="m-chip m-chip--xs">第 ' + r.lv + ' 关</span>' : '') +
            '</span>' +
            '<span class="rank__date">' + fmtDate(r.at) + '</span>' +
          '</span>' +
          '</div>';
      });
    }

    return (title ? '<div class="custom-group__head">' + title + '</div>' : '') +
      '<div class="stat-grid">' +
        '<div class="stat is-primary"><b>' + (b.best ? fmtTimePrecise(b.best) : '—') + '</b><span>最佳用时</span></div>' +
        '<div class="stat"><b>' + b.played + '</b><span>已玩局数</span></div>' +
        '<div class="stat"><b>' + b.wins + '</b><span>胜利局数</span></div>' +
        '<div class="stat"><b>' + rate + '</b><span>胜率</span></div>' +
        '<div class="stat"><b>' + b.maxWin + '</b><span>最多连胜</span></div>' +
        '<div class="stat"><b>' + b.maxLoss + '</b><span>最多连败</span></div>' +
        (b.maxLevel ? '<div class="stat"><b>' + b.maxLevel + '</b><span>最高关卡</span></div>' : '') +
      '</div>' +
      '<div class="rank-head"><h3>最佳用时排行（Top ' + Store.RECORD_LIMIT + '）· 当前' + streakText + '</h3>' +
        rankActionsHTML(key) + '</div>' +
      '<div class="m-card">' + ranks + '</div>';
  }

  /** 闯关统计：最高关卡取代最佳用时，排行按到达关卡降序 */
  function challengeBucketHTML(key, title) {
    var b = Store.getBucket(key);
    var rate = b.played > 0 ? Math.round(b.wins / b.played * 100) + '%' : '—';
    var ranks = b.records.filter(function (r) { return (r.lv || 0) > 0; }).sort(function (a, c) {
      return (c.lv || 0) - (a.lv || 0) || a.t - c.t;
    });
    var rankHTML = ranks.length === 0
      ? '<div class="m-empty">还没有闯关记录，去挑战吧</div>'
      : ranks.map(function (r, idx) {
        return '<div class="rank">' +
          '<span class="rank__no' + (idx < 3 ? ' is-' + (idx + 1) : '') + '">' + (idx + 1) + '</span>' +
          '<span class="rank__time">第 ' + (r.lv || 0) + ' 关</span>' +
          '<span class="rank__meta">总用时 ' + fmtTimePrecise(r.t) + ' · ' + fmtDate(r.at) + '</span>' +
          '</div>';
      }).join('');
    return (title ? '<div class="custom-group__head">' + title + '</div>' : '') +
      '<div class="stat-grid">' +
        '<div class="stat is-primary"><b>' + (b.maxLevel || 0) + '</b><span>最高关卡</span></div>' +
        '<div class="stat"><b>' + b.played + '</b><span>已玩局数</span></div>' +
        '<div class="stat"><b>' + b.wins + '</b><span>通关局数</span></div>' +
        '<div class="stat"><b>' + rate + '</b><span>胜率</span></div>' +
        '<div class="stat"><b>' + b.maxWin + '</b><span>最多连胜</span></div>' +
        '<div class="stat"><b>' + b.maxLoss + '</b><span>最多连败</span></div>' +
      '</div>' +
      '<div class="rank-head"><h3>最多闯关排行（Top ' + Store.RECORD_LIMIT + '）</h3>' +
        rankActionsHTML(key) + '</div>' +
      '<div class="m-card">' + rankHTML + '</div>' +
      (b.maxLevel >= 999 ? '<div class="m-card is-legend-card">🏆 999 关达成</div>' : '');
  }

  function openDeleteRecords(key) {
    deleteTargetKey = key;
    var b = Store.getBucket(key);
    var challenge = key.indexOf('challenge:') === 0;
    var html = '';
    b.records.forEach(function (r, i) {
      var label = challenge
        ? ('第 ' + (r.lv || 0) + ' 关 · 总用时 ' + fmtTimePrecise(r.t))
        : fmtTimePrecise(r.t);
      html += '<label class="delete-row">' +
        '<input type="checkbox" data-del="' + i + '">' +
        '<b>' + label + '</b><small>' + fmtDate(r.at) + '</small></label>';
    });
    $('delete-list').innerHTML = html || '<div class="delete-empty">暂无可删除的记录</div>';
    refreshGlassButtons();
    openSheet('sheet-delete');
  }

  function confirmDeleteRecords() {
    var inputs = document.querySelectorAll('#delete-list input[data-del]:checked');
    var indices = [];
    for (var i = 0; i < inputs.length; i++) indices.push(parseInt(inputs[i].dataset.del, 10));
    if (!indices.length) { toast('请先选择记录'); return; }
    Store.deleteRecords(deleteTargetKey, indices);
    closeSheets();
    setTimeout(function () { renderStats(statsTab); }, 120);
    toast('已删除 ' + indices.length + ' 条记录');
  }

  function renderStats(tab) {
    var changed = statsTab !== tab;
    statsTab = tab;
    var tabs = $('stats-tabs');
    var html = '';
    PRESETS.forEach(function (p) {
      html += '<button class="m-tab' + (p.key === tab ? ' is-on' : '') + '" data-tab="' + p.key +
        '" data-qg-tab aria-selected="' + (p.key === tab ? 'true' : 'false') + '">' + p.name + '</button>';
    });
    html += '<button class="m-tab' + (tab === 'challenge' ? ' is-on' : '') +
      '" data-tab="challenge" data-qg-tab aria-selected="' + (tab === 'challenge' ? 'true' : 'false') + '">闯关</button>';
    html += '<button class="m-tab' + (tab === 'custom' ? ' is-on' : '') +
      '" data-tab="custom" data-qg-tab aria-selected="' + (tab === 'custom' ? 'true' : 'false') + '">自定义</button>';
    tabs.innerHTML = html;
    refreshGlassTabs('#stats-tabs');

    var body = $('stats-body');
    var bodyHTML = '';
    if (tab === 'challenge') {
      var all = Store.getAllBuckets();
      var keys = Object.keys(all).filter(function (k) { return k.indexOf('challenge:') === 0; }).sort();
      if (keys.length === 0) {
        bodyHTML = '<div class="m-empty">还没有闯关记录，去挑战吧</div>';
      } else {
        var out = '';
        keys.forEach(function (k) {
          var dk = k.slice('challenge:'.length);
          var p = presetByKey(dk);
          var name = p ? p.name : '自定义';
          out += '<div class="custom-group">' + challengeBucketHTML(k, name) + '</div>';
        });
        bodyHTML = out;
      }
    } else if (tab === 'custom') {
      var all = Store.getAllBuckets();
      var keys = Object.keys(all).filter(function (k) { return k.indexOf('custom:') === 0; }).sort();
      if (keys.length === 0) {
        bodyHTML = '<div class="m-empty">还没有自定义雷区的对局记录</div>';
      } else {
        var out = '';
        keys.forEach(function (k) {
          var parts = k.split(':');
          var size = parts[1] || '';
          var m = parseInt(parts[2], 10) || 0;
          var sm = /^(\d+)p(\d+)n$/.exec(parts[2] || '');
          var title = esc(size.replace('x', '×')) + ' · ' +
            (sm ? signedText(+sm[1], +sm[2]) : (m + ' 雷'));
          out += '<div class="custom-group">' + bucketHTML(k, title) + '</div>';
        });
        bodyHTML = out;
      }
    } else {
      var p = presetByKey(tab) || PRESETS[1];
      bodyHTML = bucketHTML(p.key, p.name + ' · ' + p.rows + '×' + p.cols + ' · ' + p.mines + ' 雷');
    }

    function applyBody() {
      body.innerHTML = bodyHTML;
      refreshGlassButtons();
    }
    clearTimeout(statsSwitchTimer);
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (changed && !reduced) {
      // 先淡出旧内容，再换 DOM 并淡入；连续切换只保留最后一次目标
      body.classList.add('is-switching');
      statsSwitchTimer = setTimeout(function () {
        applyBody();
        requestAnimationFrame(function () {
          requestAnimationFrame(function () { body.classList.remove('is-switching'); });
        });
      }, 120);
    } else {
      body.classList.remove('is-switching');
      applyBody();
    }
  }

  function openStats(tab) {
    var target = tab || lastResultKey || (settings.difficulty === 'custom' ? 'custom' : settings.difficulty);
    if (typeof target === 'string' && target.indexOf('challenge:') === 0) target = 'challenge';
    renderStats(target);
    openSheet('sheet-stats');
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindUI() {
    // 首页：难度选择
    $('difficulty-list').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-key]');
      if (!btn) return;
      settings.difficulty = btn.dataset.key;
      Store.saveSettings(settings);
      Sound.play('tap');
      renderDifficultyList();
      syncNoGuessUI();
    });

    // 首页：自定义滑块
    function onRange() {
      settings.difficulty = 'custom';
      var c = settings.custom;
      c.rows = parseInt($('rng-rows').value, 10) || 12;
      c.cols = parseInt($('rng-cols').value, 10) || 12;
      if (settings.signedMine && !settings.multiMine) {
        var sg = normalizeSigned($('rng-pos-mines').value, $('rng-neg-mines').value, c.rows * c.cols);
        c.posMines = sg.pos;
        c.negMines = sg.neg;
        c.mines = sg.pos - sg.neg;
      } else if (settings.multiMine) {
        c.single = parseInt($('rng-mines1').value, 10) || 0;
        c.double = parseInt($('rng-mines2').value, 10) || 0;
        c.triple = parseInt($('rng-mines3').value, 10) || 0;
      } else {
        c.mines = parseInt($('rng-mines').value, 10) || 1;
      }
      Store.saveSettings(settings);
      syncCustomUI();
      renderDifficultyList();
    }
    ['rng-rows', 'rng-cols', 'rng-mines', 'rng-mines1', 'rng-mines2', 'rng-mines3',
      'rng-pos-mines', 'rng-neg-mines'].forEach(function (id) {
      $(id).addEventListener('input', onRange);
    });

    // 所有开关（首页 + 设置）
    document.addEventListener('click', function (e) {
      var sw = e.target.closest('[data-setting]');
      if (!sw) return;
      var k = sw.dataset.setting;
      if (k === 'devMode') return; // 开发者模式开关由专用处理器负责
      if (sw.getAttribute('aria-disabled') === 'true') {
        toast('当前模式下该玩法不可更改');
        return;
      }
      settings[k] = !settings[k];
      Store.saveSettings(settings);
      Sound.setEnabled(settings.sound);
      Sound.play('tap');
      syncSwitches();
      if (k === 'showWinRate') updateWinRate();
      if (k === 'marks' && game) game.allowQuestion = settings.marks;
      if (k === 'noGuess' || k === 'guessMode' || k === 'multiMine' || k === 'signedMine' || k === 'hellMode' || k === 'zeroTolerance') {
        syncNoGuessUI(); syncCustomUI(); renderDifficultyList();
      }
      if (k === 'speedMode' || k === 'zeroTolerance') syncStartButton();
    });

    // 速战速决：倒计时长度
    $('speed-seg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-speed]');
      if (!b || settings.hellMode) return;
      settings.speedSeconds = parseInt(b.dataset.speed, 10) || 20;
      Store.saveSettings(settings);
      Sound.play('tap');
      syncModeUI();
      syncStartButton();
    });

    // 开始 / 继续 / 放弃
    $('btn-start').addEventListener('click', startNewGame);
    $('btn-import-mine').addEventListener('click', function () { $('file-mine').click(); });
    $('file-mine').addEventListener('change', function (e) {
      importMineFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });
    $('btn-save-mine-home').addEventListener('click', saveMineFile);
    $('btn-import-stats').addEventListener('click', function () { $('file-stats').click(); });
    $('btn-export-stats').addEventListener('click', exportStatsFile);
    $('file-stats').addEventListener('change', function (e) {
      importStatsFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });
    $('btn-continue').addEventListener('click', function () {
      var s = Store.loadSave();
      if (!s) { refreshContinue(); return; }
      loadSavedGame(s);
    });
    $('btn-continue-drop').addEventListener('click', function () {
      confirmDialog({ title: '放弃存档？', text: '当前保存的对局将被清除，且不计入统计。', okText: '放弃', danger: true })
        .then(function (ok) {
          if (!ok) return;
          Store.clearSave();
          refreshContinue();
          toast('存档已清除');
        });
    });

    // 统计 / 设置入口
    $('btn-delete-cancel').addEventListener('click', closeSheets);
    $('btn-delete-confirm').addEventListener('click', confirmDeleteRecords);
    $('btn-stats').addEventListener('click', function () { Sound.play('sheet'); openStats(); });
    $('btn-settings').addEventListener('click', function () { Sound.play('sheet'); openSheet('sheet-settings'); });

    // 面板关闭
    $('scrim').addEventListener('click', closeSheets);
    document.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) closeSheets();
    });

    // 统计面板：切换标签 / 清空
    $('stats-tabs').addEventListener('click', function (e) {
      var t = e.target.closest('[data-tab]');
      if (!t) return;
      Sound.play('tap');
      renderStats(t.dataset.tab);
    });
    $('stats-body').addEventListener('click', function (e) {
      var d = e.target.closest('[data-delete]');
      if (d) { openDeleteRecords(d.dataset.delete); return; }
      var c = e.target.closest('[data-clear]');
      if (!c) return;
      var key = c.dataset.clear;
      confirmDialog({ title: '清空记录？', text: '该难度下的统计与排行将被清除，不可恢复。', okText: '清空', danger: true })
        .then(function (ok) {
          if (!ok) return;
          Store.clearStats(key);
          renderStats(statsTab);
          renderDifficultyList();
          toast('已清空');
        });
    });

    // 设置：明暗主题
    $('theme-seg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-theme]');
      if (!b) return;
      settings.theme = b.dataset.theme;
      Store.saveSettings(settings);
      applyTheme();
      Sound.play('tap');
    });

    // 设置：界面材质（默认主题 / 液态玻璃）
    $('skin-seg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-skin]');
      if (!b || b.dataset.skin === settings.skin) return;
      settings.skin = b.dataset.skin;
      Store.saveSettings(settings);
      applySkin(true);
      Sound.play('tap');
    });

    // 设置：数据
    $('btn-clear-save').addEventListener('click', function () {
      confirmDialog({ title: '清除存档？', text: '当前保存的对局将被清除。', okText: '清除', danger: true })
        .then(function (ok) {
          if (!ok) return;
          Store.clearSave();
          refreshContinue();
          toast('存档已清除');
        });
    });
    $('btn-clear-stats').addEventListener('click', function () {
      confirmDialog({ title: '清空全部统计？', text: '所有难度的统计与排行都会被清除，不可恢复。', okText: '清空', danger: true })
        .then(function (ok) {
          if (!ok) return;
          Store.clearStats(null);
          renderStats(statsTab);
          renderDifficultyList();
          toast('统计已清空');
        });
    });
    $('btn-clear-all').addEventListener('click', function () {
      confirmDialog({ title: '重置全部数据？', text: '设置、存档、统计与排行都会被清除，不可恢复。', okText: '重置', danger: true })
        .then(function (ok) {
          if (!ok) return;
          Store.clearAll();
          settings = Store.loadSettings();
          Sound.setEnabled(settings.sound);
          applyTheme();
          applySkin(true);
          syncSwitches();
          syncCustomUI();
          renderDifficultyList();
          refreshContinue();
          if (statsTab) renderStats(statsTab);
          toast('已重置为默认设置');
        });
    });

    // 对局页
    $('btn-back').addEventListener('click', leaveGame);
    $('btn-restart').addEventListener('click', askRestart);
    $('btn-face').addEventListener('click', function () {
      if (advanceChallenge()) return;
      // 对局结束后 emoji 始终开新局，开发者模式也不例外
      if (game && game.isOver()) { startNewGame(); return; }
      if (settings.devMode) openDevTools();
      else askRestart();
    });

    // 新手引导
    $('btn-guide-ok').addEventListener('click', function () {
      Sound.play('tap');
      hideGuide();
    });
    $('guide-scrim').addEventListener('click', hideGuide);

    // 拖动模式栏时记录当前指向的目标，供玻璃高光实时取色；悬停不触发，避免误改选中色
    var modeSeg = $('mode-seg');
    var modeDragging = false;
    function updateModeDragTarget(e) {
      var under = document.elementFromPoint(e.clientX, e.clientY);
      var b = under && under.closest('[data-mode]');
      if (b) modeSeg.setAttribute('data-drag-target', b.dataset.mode);
    }
    modeSeg.addEventListener('pointerdown', function (e) {
      if (!e.target.closest('[data-mode]')) return;
      modeDragging = true;
      updateModeDragTarget(e);
    });
    modeSeg.addEventListener('pointermove', function (e) {
      if (modeDragging) updateModeDragTarget(e);
    });
    function clearModeDragTarget() {
      if (!modeDragging) return;
      modeDragging = false;
      modeSeg.removeAttribute('data-drag-target');
    }
    window.addEventListener('pointerup', clearModeDragTarget);
    window.addEventListener('pointercancel', clearModeDragTarget);

    modeSeg.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mode]');
      if (!b) return;
      mode = b.dataset.mode;
      Sound.play('tap');
      syncModeUI();
      refreshGlassTabs('#mode-seg');
    });

    // 结算面板：「重开」重新排雷，「重开本局」保留上一盘雷局
    $('btn-result-new').addEventListener('click', function () {
      closeSheets();
      setTimeout(startNewGame, 120);
    });
    $('btn-result-replay').addEventListener('click', function () {
      closeSheets();
      setTimeout(startReplayGame, 120);
    });
    $('btn-result-next').addEventListener('click', function () {
      var next = infiniteLevel + 1;
      closeSheets();
      setTimeout(function () { startInfiniteLevel(next, false); }, 120);
    });
    $('btn-result-settle').addEventListener('click', showInfiniteSettle);
    $('btn-result-home').addEventListener('click', function () {
      closeSheets();
      leaveGame();
    });
    $('btn-result-rank').addEventListener('click', function () {
      openStats(lastResultKey || (settings.difficulty === 'custom' ? 'custom' : settings.difficulty));
    });

    // 对话框
    $('dialog-cancel').addEventListener('click', function () { closeDialog(false); });
    $('dialog-alt').addEventListener('click', function () { closeDialog('alt'); });
    $('dialog-ok').addEventListener('click', function () { closeDialog(true); });
    $('dialog').addEventListener('click', function (e) {
      if (e.target === $('dialog')) closeDialog(false);
    });
    $('btn-formulas').addEventListener('click', function () { Sound.play('tap'); openFormulaDialog(); });
    $('formula-close').addEventListener('click', closeFormulaDialog);
    $('formula-ok').addEventListener('click', closeFormulaDialog);
    $('formula-dialog').addEventListener('click', function (e) {
      if (e.target === $('formula-dialog')) closeFormulaDialog();
    });
    $('btn-details').addEventListener('click', function () { Sound.play('tap'); openDetailsDialog(); });
    $('details-close').addEventListener('click', closeDetailsDialog);
    $('details-ok').addEventListener('click', closeDetailsDialog);
    $('details-dialog').addEventListener('click', function (e) {
      if (e.target === $('details-dialog')) closeDetailsDialog();
    });

    // 键盘
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('details-dialog').hidden) { closeDetailsDialog(); return; }
        if (!$('formula-dialog').hidden) { closeFormulaDialog(); return; }
        if (!$('dialog').hidden) { closeDialog(false); return; }
        if (!$('guide').hidden) { hideGuide(); return; }
        if (anySheetOpen()) { closeSheets(); return; }
      }
      if ((e.key === 'f' || e.key === 'F') && game && $('screen-game').classList.contains('is-active')) {
        mode = mode === 'dig' ? 'flag' : 'dig';
        syncModeUI();
        toast(mode === 'dig' ? '翻开模式' : '标记模式', 700);
      }
    });

    // 页面可见性 / 卸载：暂停计时并保存
    document.addEventListener('visibilitychange', function () {
      if (!game) return;
      if (document.hidden) { autosave(true); game.pauseTimer(); }
      else if ($('screen-game').classList.contains('is-active')) game.resumeTimer();
    });
    window.addEventListener('pagehide', autosave);
    window.addEventListener('beforeunload', autosave);

    // 尺寸自适应：拖窗期间做尾沿防抖，待窗口尺寸稳定后再统一重算一次，
    // 避免中间帧的滚动条/容器抖动被反复放大成棋盘抽搐
    function scheduleBoardLayout() {
      clearTimeout(boardResizeTimer);
      boardResizeTimer = setTimeout(function () {
        boardResizeTimer = 0;
        layoutBoard(false);
      }, 90);
    }
    if (window.ResizeObserver) {
      new ResizeObserver(scheduleBoardLayout).observe($('board-area'));
    } else {
      window.addEventListener('resize', scheduleBoardLayout);
    }
    window.addEventListener('orientationchange', function () { setTimeout(function () { layoutBoard(true); }, 200); });

    // 系统主题变化
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', function () { if (settings.theme === 'auto') applyTheme(); });
    }

    bindBoardEvents();
  }

  function askRestart() {
    if (!game) return;
    if (advanceChallenge()) return;
    // 所有模式统一快照当前雷区，供「保留雷局」复用（含已套用雷局但尚未首击的局）
    var hasLayout = !!game.generated;
    if (!hasLayout && game.mine) {
      for (var i = 0; i < game.N; i++) {
        if (game.mine[i]) { hasLayout = true; break; }
      }
    }
    if (hasLayout) {
      lastMine = game.mine.slice();
      lastBoard = { rows: game.rows, cols: game.cols, mine: game.mine.slice() };
    }
    if (settings.infiniteMode && infiniteActive) {
      var challengeOpts = {
        title: '重新开始本关？', text: '可选择保留当前雷布局，或重新排雷。',
        okText: '重新排雷', danger: true
      };
      if (hasLayout) challengeOpts.altText = '保留雷局';
      confirmDialog(challengeOpts).then(function (v) {
        if (v !== true && v !== 'alt') return;
        Store.clearSave();
        startInfiniteLevel(infiniteLevel, v === 'alt');
      });
      return;
    }
    if (hasLayout || (game.status === 'playing' && game.revealedCount() > 0)) {
      var opts = {
        title: '重新开始？',
        text: hasLayout
          ? '可选择保留当前雷布局，或重新排雷。当前对局将被放弃，且不计入统计。'
          : '当前对局将被放弃，且不计入统计。',
        okText: '重新排雷', danger: true
      };
      if (hasLayout) opts.altText = '保留雷局';
      confirmDialog(opts).then(function (v) {
        if (v === true) { Store.clearSave(); startNewGame(); }
        else if (v === 'alt') { Store.clearSave(); startReplayGame(); }
      });
    } else {
      Store.clearSave();
      startNewGame();
    }
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    applyTheme();
    applySkin();
    Sound.setEnabled(settings.sound);
    syncSwitches();
    syncDevUI();
    syncCustomUI();
    restoreChallengeMeta();
    renderDifficultyList();
    refreshContinue();
    bindUI();
    bindDevUI();
    bindMineDrop();
    // 预热音频上下文（需用户手势）
    document.addEventListener('pointerdown', function once() {
      Sound.resume();
      document.removeEventListener('pointerdown', once);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
