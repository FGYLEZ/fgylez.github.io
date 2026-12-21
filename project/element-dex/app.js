/* 元素周期表交互逻辑 · 青音液态玻璃 3.0 控件接入 */
(function () {
  'use strict';

  var DATA = window.ELEMENT_DATA;
  var els = (DATA && DATA.elements) || [];
  var byNumber = {};
  // 预计算分字段索引：不再把所有字段拼成一个长串做子串匹配，
  // 否则「26」会撞进相对原子质量，「Fe」会撞进 Fermium 的英文名
  els.forEach(function (e) {
    byNumber[e.n] = e;
    // 核素俗称也纳入索引：既匹配「钴-60」，也匹配无连字符的「钴60」
    var isoNames = (e.iso || []).map(function (i) {
      var label = i.label || '';
      return label + (label.indexOf('-') >= 0 ? ' ' + label.replace(/-/g, '') : '');
    }).join(' ');
    e._search = {
      zh: e.zh.toLowerCase(),
      s: e.s.toLowerCase(),
      name: e.name.toLowerCase(),
      cat: e.cat.toLowerCase(),
      iso: isoNames.toLowerCase(),
      n: String(e.n),
      period: String(e.period),
      group: String(e.group || ''),
      mass: String(e.mass)
    };
  });

  var CAT_COLORS = {
    'alkali metal': '#e8703a',
    'alkaline earth metal': '#e0a12f',
    'transition metal': '#4f86e8',
    'post-transition metal': '#7d9cc0',
    'metalloid': '#8f6fd6',
    'diatomic nonmetal': '#35ae82',
    'polyatomic nonmetal': '#2fa7a1',
    'noble gas': '#a35fd0',
    'lanthanide': '#d06ba8',
    'actinide': '#c85f7f',
    'unknown, but predicted to be an alkali metal': '#e8703a',
    'unknown, predicted to be noble gas': '#a35fd0',
    'unknown, probably metalloid': '#8f6fd6',
    'unknown, probably post-transition metal': '#7d9cc0',
    'unknown, probably transition metal': '#4f86e8'
  };

  var FILTER_GROUPS = {
    metal: ['alkali metal', 'alkaline earth metal', 'transition metal', 'post-transition metal',
      'lanthanide', 'actinide', 'unknown, but predicted to be an alkali metal',
      'unknown, probably transition metal', 'unknown, probably post-transition metal'],
    nonmetal: ['diatomic nonmetal', 'polyatomic nonmetal'],
    metalloid: ['metalloid', 'unknown, probably metalloid'],
    noble: ['noble gas', 'unknown, predicted to be noble gas']
  };

  var FILTER_NAMES = {
    all: '全部元素', metal: '金属', nonmetal: '非金属',
    metalloid: '类金属', noble: '稀有气体', radioactive: '放射性元素'
  };

  var table = document.getElementById('ptable');
  var searchInput = document.getElementById('searchInput');
  var statusChip = document.getElementById('statusChip');
  var legend = document.getElementById('legend');
  var themeToggle = document.getElementById('themeToggle');
  var filterTabs = document.getElementById('filterTabs');
  var dialog = document.getElementById('detailDialog');
  var dialogBody = document.getElementById('dialogBody');
  var dialogVeil = document.getElementById('dialogVeil');

  var activeFilter = 'all';
  var cardNodes = {};
  var placeholderNodes = [];
  var tabNodes = [];

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmt(value, digits) {
    if (value == null || value === '' || !isFinite(Number(value))) return '—';
    return Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits == null ? 3 : digits });
  }

  function shortCat(cat) {
    if (!cat) return '未知';
    if (cat.indexOf('镧系') >= 0) return '镧系';
    if (cat.indexOf('锕系') >= 0) return '锕系';
    if (cat.indexOf('稀有气体') >= 0) return '稀有气体';
    if (cat.indexOf('碱土') >= 0) return '碱土金属';
    if (cat.indexOf('碱金属') >= 0) return '碱金属';
    if (cat.indexOf('过渡') >= 0) return '过渡金属';
    if (cat.indexOf('类金属') >= 0) return '类金属';
    if (cat.indexOf('非金属') >= 0) return '非金属';
    if (cat.indexOf('未知') >= 0) return '预测元素';
    return cat;
  }

  function catColor(el) {
    return CAT_COLORS[el.catKey] || '#7d9cc0';
  }

  // 周期 8 的预测元素需要独立一行，不能落进镧系前的间隔行
  function gridRowOf(y) {
    if (y <= 8) return y + 1;
    if (y === 9) return 11;
    if (y === 10) return 12;
    return y + 1;
  }

  // 族系名称：优先使用熟悉的族名（卤素、碱金属、稀有气体等）
  function familyOf(el) {
    if (el.group === 17) return '卤素';
    if (el.group === 18) return '稀有气体';
    if (el.group === 1 && el.n !== 1) return '碱金属';
    if (el.group === 2) return '碱土金属';
    return shortCat(el.cat);
  }

  /* ---------- 构建周期表 ---------- */
  function buildTable() {
    var frag = document.createDocumentFragment();

    function cell(className, text, styleText) {
      var node = document.createElement('div');
      node.className = className;
      node.textContent = text;
      if (styleText) node.setAttribute('style', styleText);
      return node;
    }

    frag.appendChild(cell('col-head corner-head', '周期'));
    for (var col = 1; col <= 18; col++) {
      frag.appendChild(cell('col-head', String(col), 'grid-column:' + (col + 1) + ';grid-row:1'));
    }

    for (var period = 1; period <= 8; period++) {
      frag.appendChild(cell('row-head', String(period), 'grid-row:' + (period + 1)));
    }
    frag.appendChild(cell('row-head fblock', '镧系', 'grid-row:11'));
    frag.appendChild(cell('row-head fblock', '锕系', 'grid-row:12'));
    frag.appendChild(cell('spacer-row', ''));

    els.forEach(function (el) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'element' + (el.radio ? ' radioactive' : '');
      btn.style.setProperty('--cat', catColor(el));
      btn.style.gridColumn = String(el.x + 1);
      btn.style.gridRow = String(gridRowOf(el.y));
      btn.dataset.number = String(el.n);
      btn.setAttribute('aria-label',
        el.zh + ' ' + el.s + '，原子序数 ' + el.n + '，第 ' + el.period + ' 周期第 ' + el.group +
        ' 族，' + el.cat + (el.radio ? '，放射性元素' : '') + '，点击查看详情');
      btn.innerHTML =
        '<span class="glass-bg" aria-hidden="true"></span>' +
        '<span class="num">' + el.n + '</span>' +
        '<span class="sym">' + esc(el.s) + '</span>' +
        '<span class="zh">' + esc(el.zh) + '</span>' +
        '<span class="mass">' + fmt(el.mass, 3) + '</span>';
      btn.addEventListener('click', function () { openDetail(el); });
      cardNodes[el.n] = btn;
      frag.appendChild(btn);
    });

    [[7, 4, '57–71 镧系'], [8, 4, '89–103 锕系']].forEach(function (item) {
      var ph = document.createElement('button');
      ph.type = 'button';
      ph.className = 'fblock-placeholder';
      ph.textContent = item[2];
      ph.style.gridColumn = String(item[1]);
      ph.style.gridRow = String(item[0]);
      ph.setAttribute('aria-label', '查看' + item[2] + '元素');
      ph.addEventListener('click', function () {
        var target = item[0] === 7 ? cardNodes[57] : cardNodes[89];
        if (target) {
          target.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
          target.focus({ preventScroll: true });
          target.classList.add('hit');
          setTimeout(function () { target.classList.remove('hit'); }, 1200);
        }
      });
      placeholderNodes.push(ph);
      frag.appendChild(ph);
    });

    table.appendChild(frag);
  }

  function buildLegend() {
    var items = [
      ['碱金属', '#e8703a'], ['碱土金属', '#e0a12f'], ['过渡金属', '#4f86e8'],
      ['后过渡金属', '#7d9cc0'], ['类金属', '#8f6fd6'], ['非金属 / 卤素', '#35ae82'],
      ['稀有气体', '#a35fd0'], ['镧系', '#d06ba8'], ['锕系', '#c85f7f']
    ];
    items.forEach(function (item) {
      var span = document.createElement('span');
      span.className = 'legend-item';
      span.innerHTML = '<i class="legend-dot" style="background:' + item[1] + '"></i>' + esc(item[0]);
      legend.appendChild(span);
    });
    var radio = document.createElement('span');
    radio.className = 'legend-item radio';
    radio.innerHTML = '<i class="legend-dot"></i>放射性（红字）';
    legend.appendChild(radio);
  }

  /* ---------- 筛选与搜索 ---------- */
  function matchesFilter(el, filter) {
    if (filter === 'all') return true;
    if (filter === 'radioactive') return !!el.radio;
    var group = FILTER_GROUPS[filter] || [];
    return group.indexOf(el.catKey) >= 0;
  }

  function matchesQuery(el, qLower) {
    if (!qLower) return true;
    var s = el._search;
    // 纯整数：只按原子序数 / 周期 / 族精确匹配，不进相对原子质量里找子串
    if (/^\d+$/.test(qLower)) {
      return s.n === qLower || s.period === qLower || s.group === qLower;
    }
    // 带小数点：按相对原子质量匹配（允许前缀，如 55.84 命中 55.845）
    if (/^\d+\.\d+$/.test(qLower)) {
      return s.mass.indexOf(qLower) === 0;
    }
    // 1~2 位字母：只认元素符号，避免 Fe 命中 Fermium、H 命中 Helium 之类误高亮
    if (/^[a-z]{1,2}$/.test(qLower)) {
      return s.s === qLower;
    }
    // 其余（中文名、完整英文名、族系、核素俗称）才做子串匹配
    return s.zh.indexOf(qLower) >= 0 || s.name.indexOf(qLower) >= 0 ||
      s.cat.indexOf(qLower) >= 0 || s.iso.indexOf(qLower) >= 0;
  }

  function applyFilter() {
    var query = searchInput.value.trim();
    var qLower = query.toLowerCase();
    var count = 0;
    els.forEach(function (el) {
      var show = matchesFilter(el, activeFilter) && matchesQuery(el, qLower);
      var node = cardNodes[el.n];
      // 仅当明暗状态真的改变时才写 DOM，避免每次按键都触发 119 次 classList 操作
      if (node.classList.contains('dim') === show) node.classList.toggle('dim', !show);
      if (show) count++;
    });
    var isDefault = activeFilter === 'all' && !query;
    placeholderNodes.forEach(function (ph) {
      if (ph.classList.contains('dim') === isDefault) ph.classList.toggle('dim', !isDefault);
    });

    var parts = [];
    if (activeFilter !== 'all') parts.push(FILTER_NAMES[activeFilter]);
    if (query) parts.push('搜索「' + query + '」');
    statusChip.textContent = (parts.length ? parts.join(' · ') : '显示全部') + ' · 共 ' + count + ' 种元素';
  }

  // 连续输入合并到一帧：快速打字时只做一次全量筛选，观感无差别
  var filterFrame = 0;
  function scheduleFilter() {
    if (filterFrame) return;
    filterFrame = requestAnimationFrame(function () {
      filterFrame = 0;
      applyFilter();
    });
  }

  /* ---------- 详情弹窗 ---------- */
  function infoItem(label, value, cls) {
    return '<div class="info-item"><span class="k">' + esc(label) + '</span>' +
      '<span class="v' + (cls ? ' ' + cls : '') + '">' + value + '</span></div>';
  }

  function tempText(value) {
    if (value == null || !isFinite(Number(value))) return '—';
    var c = Number(value) - 273.15;
    return fmt(value, 2) + ' K <small>约 ' + fmt(c, 1) + ' °C</small>';
  }

  var PHASE_ZH = { solid: '固态', liquid: '液态', gas: '气态', plasma: '等离子态' };
  function phaseText(phase) {
    if (!phase) return '—';
    var zh = PHASE_ZH[String(phase).toLowerCase()];
    return zh ? zh + ' <small>' + esc(phase) + '</small>' : esc(phase);
  }

  /* 常见氧化态（化合价）：数据来自 data/oxidation.js */
  var OX_DATA = window.OXIDATION_DATA || {};
  var OX_PREDICTED = Object.prototype.hasOwnProperty.call(OX_DATA, '_pred') ? OX_DATA._pred : [];
  function oxText(v) {
    v = Number(v);
    return v > 0 ? '+' + v : String(v);
  }
  function oxidationCard(el) {
    var list = OX_DATA[String(el.n)];
    if (!list || !list.length) return '';
    var chips = list.map(function (pair) {
      var main = !!pair[1];
      return '<span class="ox-chip' + (main ? ' main' : '') + '" title="' +
        (main ? '最常见氧化态' : '常见氧化态') + '">' + oxText(pair[0]) + '</span>';
    }).join('');
    var predicted = OX_PREDICTED.indexOf(el.n) >= 0;
    return '<section class="dialog-section ox-section">' +
      '<h3>化合价 <small>常见氧化态</small></h3>' +
      '<div class="ox-list">' + chips + '</div>' +
      (predicted ? '<p class="ox-note">超重元素的氧化态多为理论预测</p>' : '') +
      '</section>';
  }

  function openDetail(el) {
    var color = catColor(el);
    dialog.style.setProperty('--cat', color);
    var symbol = document.getElementById('dSymbol');
    document.getElementById('dSymbolGlyph').textContent = el.s;
    symbol.classList.toggle('radioactive', !!el.radio);
    document.getElementById('dialogTitle').innerHTML =
      esc(el.zh) + ' <small>' + esc(el.name) + '</small>';
    document.getElementById('dMeta').textContent =
      '第 ' + el.period + ' 周期 · 第 ' + (el.group || '—') + ' 族 · ' + el.cat +
      (el.radio ? ' · 放射性元素' : '');

    var info = '<div class="info-grid">' +
      infoItem('原子序数', String(el.n)) +
      infoItem('相对原子质量', fmt(el.mass, 4)) +
      infoItem('周期 / 族', el.period + ' / ' + (el.group || '—')) +
      infoItem('族系', esc(familyOf(el))) +
      infoItem('密度', fmt(el.density, 4) + ' <small>g/cm³</small>') +
      infoItem('熔点', tempText(el.melt)) +
      infoItem('沸点', tempText(el.boil)) +
      infoItem('常温状态', phaseText(el.phase)) +
      infoItem('电子排布', esc(el.cfg || '—')) +
      infoItem('电负性', fmt(el.electro, 2)) +
      infoItem('第一电离能', fmt(el.ie, 1) + ' <small>kJ/mol</small>') +
      infoItem('放射性', el.radio ? '<span class="radio">是</span>' : '否') +
      '</div>';

    var isoRows = el.iso.map(function (iso) {
      // label 仅用于搜索索引，表格只显示质量数，避免与青音玻璃层叠出小字
      return '<tr><td>' + (iso.m == null ? '—' : iso.m) + '</td>' +
        '<td>' + esc(iso.hl === '稳定' ? '无' : iso.hl) + '</td>' +
        '<td class="' + (iso.r ? 'tag-radio' : 'tag-stable') + '">' +
        (iso.r ? '放射性' : '稳定') + '</td></tr>';
    }).join('');

    // 元素简介紧跟主要信息，之后才是化合价、化学性质与同位素
    var intro = '<section class="dialog-section intro-section"><h3>元素简介</h3>' +
      '<p class="prose">' + esc(el.zh) + '（' + esc(el.s) + '）属于' + esc(el.cat) + '。' +
      (el.radio ? '其同位素均具放射性。' : '') + '</p></section>';

    dialogBody.innerHTML =
      info +
      intro +
      oxidationCard(el) +
      '<section class="dialog-section"><h3>化学性质</h3>' +
      '<p class="prose">' + esc(el.chem) + '</p>' +
      '<p class="prose">电子亲和能 ' + fmt(el.affinity, 2) + ' kJ/mol；电子层 ' +
      (el.shells && el.shells.length ? el.shells.join(' / ') : '—') +
      '。发现者：' + esc(el.disc || '古代已知') + '。</p></section>' +
      '<section class="dialog-section"><h3>同位素与半衰期</h3>' +
      '<table class="iso-table"><thead><tr><th>质量数</th><th>半衰期</th><th>类型</th></tr></thead>' +
      '<tbody>' + isoRows + '</tbody></table></section>';

    dialog.classList.remove('closing');
    if (!dialog.open) dialog.showModal();
    dialogVeil.classList.add('show');
  }

  function closeDetail() {
    if (!dialog.open || dialog.classList.contains('closing')) return;
    dialogVeil.classList.remove('show');
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { dialog.close(); return; }
    dialog.classList.add('closing');
    setTimeout(function () {
      dialog.classList.remove('closing');
      dialog.close();
    }, 200);
  }

  /* ---------- 主题 ---------- */
  var themeConfigFrame = 0;
  function applyTheme(theme, glass) {
    document.documentElement.dataset.theme = theme;
    // 只在值不同时同步：用户点击后 checked 已是新值，重复赋值会触发青音开关的
    // MutationObserver，令镜片在全量 configure 之外再重绘一次，是切换掉帧的主因之一。
    if (themeToggle.checked !== (theme === 'dark')) {
      themeToggle.checked = theme === 'dark';
    }
    try { localStorage.setItem('pt-theme', theme); } catch (error) { /* file:// 下可能不可写 */ }
    var labelLight = document.getElementById('themeLabel');
    var labelDark = document.getElementById('themeLabelDark');
    labelLight.style.opacity = theme === 'light' ? '1' : '.5';
    labelDark.style.opacity = theme === 'dark' ? '1' : '.5';
    if (glass) {
      var next = {
        theme: theme,
        // 显式同步深墨标记：body 的 color 过渡会让运行时在过渡初期读到旧文字色，
        // 导致镜片按上一主题配方绘制，直到刷新才恢复。
        darkInk: theme === 'dark' ? 0 : 1,
        backgroundColor: theme === 'dark' ? '#121417' : '#f4f5f7'
      };
      // 合并到下一帧：让全页样式重算先完成，镜片采样不与 CSS 过渡挤在同一帧；
      // 快速连续切换只保留最后一次 configure。
      if (themeConfigFrame) cancelAnimationFrame(themeConfigFrame);
      themeConfigFrame = requestAnimationFrame(function () {
        themeConfigFrame = 0;
        glass.configure(next);
      });
    }
  }

  /* ---------- 青音液态玻璃接入 ---------- */
  function paintBackdrop(ctx, bounds) {
    var dark = document.documentElement.dataset.theme === 'dark';
    var gradient = ctx.createLinearGradient(bounds.left, bounds.top,
      bounds.left, bounds.top + bounds.height);
    gradient.addColorStop(0, dark ? '#16181c' : '#f7f8fa');
    gradient.addColorStop(1, dark ? '#0f1114' : '#f0f1f3');
    ctx.fillStyle = gradient;
    ctx.fillRect(bounds.left, bounds.top, bounds.width, bounds.height);
  }

  function initGlass() {
    var glass = window.QyinGlass;
    if (!glass) return null;
    var theme = document.documentElement.dataset.theme;

    glass.configure({
      // schema 3 全局默认：连续切换栏平滑放大
      tabMode: 'smooth',
      reflection: 'soft',
      appearance: 'persistent',
      thickness: 0.7,
      // 与页面主题同步，切换时由 applyTheme 重新传入，避免依赖过渡期的 computed color
      darkInk: theme === 'dark' ? 0 : 1,
      // 性能：standard 档把采样率 d 2→1.25、纹理 rate 1.4→1.0，合成像素大幅下降；
      // 背景为纯色渐变，折射视觉增益≈0，关闭以省去 shader 的位移与环境采样分支。
      refraction: 0,
      // 固定 standard：light 档会把镜片退化成极淡轮廓，在系统开启「减少透明度」时
      // 筛选栏与按钮的玻璃近乎消失；开销已由 refraction:0 与 backdrop:null 控制
      quality: 'standard',
      // 浅色主题下降低镀膜厚度（coat），让镜片透出更多浅色背景，避免控件显深
      light: { opacity: 0.68, frost: 1.12 },
      dark: { opacity: 1, frost: 1 },
      theme: theme,
      backdrop: paintBackdrop,
      backgroundColor: theme === 'dark' ? '#121417' : '#f4f5f7'
    });

    glass.tabs('#filterTabs', {
      keyboard: true,
      onSelect: function (index, node) {
        activeFilter = node.getAttribute('data-filter') || 'all';
        tabNodes.forEach(function (tab) {
          tab.setAttribute('aria-selected', String(tab === node));
        });
        applyFilter();
      }
    });
    glass.switch('#themeToggle');
    // schema 3 组件映射：button → 重置/关闭按钮（material:0 水晶材质）
    glass.button('#resetBtn', { material: 0 });
    glass.button('#closeDialog', { material: 0 });
    // schema 3 组件映射：surface → 搜索框（material:0），液态玻璃镜片由青音挂载；
    // 框内含 input，关闭 interactive 手势与内容位移，避免指针拖动影响输入与选区
    glass.surface('#searchWrap', {
      material: 0, backdrop: null, interactive: false, contentMotion: 'fixed'
    });
    // schema 3 组件映射：surface → 详情弹窗内部壳（material:0），挂在内容节点，
    // 不改 dialog 的定位与焦点；青音自带玻璃层，原有的 .glass-bg 会移除以防双重玻璃
    var dialogShell = document.querySelector('#detailDialog .glass-content');
    // 性能：弹窗已有独立磨砂 veil，surface 不再逐帧采样纯色背景，走轻量 CSS 玻璃
    if (dialogShell) glass.surface(dialogShell, { material: 0, backdrop: null });
    // 供 CSS 判断静态玻璃兜底是否该退场：镜片真正渲染后即隐去兜底层
    if (document.documentElement.classList) document.documentElement.classList.add('glass-ready');
    return glass;
  }

  /* ---------- 启动 ---------- */
  function init() {
    buildTable();
    buildLegend();
    // 缓存 tab 节点：筛选切换与重置时不再重复查询 DOM
    tabNodes = Array.prototype.slice.call(filterTabs.querySelectorAll('[role="tab"]'));
    applyFilter();

    var glass = initGlass();
    // initGlass 已按当前主题完成 configure，这里只同步标签/开关，避免启动二次全量重绘
    applyTheme(document.documentElement.dataset.theme, null);

    searchInput.addEventListener('input', scheduleFilter);
    themeToggle.addEventListener('change', function () {
      applyTheme(themeToggle.checked ? 'dark' : 'light', glass);
    });
    document.getElementById('resetBtn').addEventListener('click', function () {
      activeFilter = 'all';
      searchInput.value = '';
      tabNodes.forEach(function (tab) {
        tab.setAttribute('aria-selected', String(tab.getAttribute('data-filter') === 'all'));
      });
      applyFilter();
      var handle = glass && glass.get('#filterTabs');
      if (handle && handle.sync) handle.sync();
    });
    document.getElementById('closeDialog').addEventListener('click', closeDetail);
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) closeDetail();
    });
    dialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      closeDetail();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === '/' && !dialog.open &&
          !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
        event.preventDefault();
        searchInput.focus();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
