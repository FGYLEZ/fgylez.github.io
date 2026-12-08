/*
 * 界面层：首页 / 对局 / 统计 / 结算 / 设置
 */
(function () {
  'use strict';

  var Store = window.MSStore;
  var Sound = window.MSSound;
  var Game = window.MSGame;
  var Solver = window.MSSolver;

  var MAX_ROWS = 24;
  var MAX_COLS = 30;
  var MAX_MINES = 719;

  var PRESETS = [
    { key: 'wheelchair', name: '轮椅', rows: 8, cols: 8, mines: 8, glyph: '轮', cls: 'd-wheelchair', desc: '小棋盘少雷，适合热身' },
    { key: 'easy', name: '简单', rows: 10, cols: 10, mines: 15, glyph: '简', cls: 'd-easy', desc: '轻松上手，推理为主' },
    { key: 'normal', name: '一般', rows: 16, cols: 16, mines: 40, glyph: '般', cls: 'd-normal', desc: '标准难度，需要一点耐心' },
    { key: 'hard', name: '困难', rows: 16, cols: 30, mines: 99, glyph: '难', cls: 'd-hard', desc: '宽棋盘多雷，考验全局观' },
    { key: 'hell', name: '地狱', rows: 24, cols: 30, mines: 180, glyph: '狱', cls: 'd-hell', desc: '最大棋盘，建议配合无猜模式' }
  ];

  var CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  var settings = Store.loadSettings();
  var game = null;
  var cellEls = [];
  var mode = 'dig';
  var statsTab = 'easy';
  var ptr = null;
  var lastResultKey = null;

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

  /* ---------------- 主题 ---------------- */
  function applyTheme() {
    var t = settings.theme;
    var theme = t;
    if (t === 'auto') {
      theme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0c0d10' : '#f3f4f6');
    var btns = document.querySelectorAll('#theme-seg .m-seg__btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-on', btns[i].dataset.theme === t);
    }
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
      $('dialog-ok').textContent = o.okText || '确定';
      $('dialog-ok').className = 'm-btn m-btn--sm ' + (o.danger ? 'm-btn--danger' : 'm-btn--primary');
      dialogResolve = resolve;
      var d = $('dialog');
      d.hidden = false;
      requestAnimationFrame(function () { d.classList.add('is-open'); });
    });
  }
  function closeDialog(v) {
    var d = $('dialog');
    d.classList.remove('is-open');
    setTimeout(function () { d.hidden = true; }, 200);
    if (dialogResolve) { var r = dialogResolve; dialogResolve = null; r(v); }
  }

  /* ---------------- 底部面板 ---------------- */
  var sheetIds = ['sheet-stats', 'sheet-result', 'sheet-settings'];
  function openSheet(id) {
    sheetIds.forEach(function (sid) {
      var el = $(sid);
      if (sid === id) {
        el.hidden = false;
        requestAnimationFrame(function () { el.classList.add('is-open'); });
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
    var home = $('screen-home');
    var gm = $('screen-game');
    if (name === 'game') {
      home.classList.remove('is-active');
      home.classList.add('is-back');
      gm.classList.remove('is-back');
      gm.classList.add('is-active');
    } else {
      gm.classList.remove('is-active');
      gm.classList.add('is-back');
      home.classList.remove('is-back');
      home.classList.add('is-active');
    }
  }

  /* ---------------- 当前配置 ---------------- */
  function currentConfig() {
    if (settings.difficulty === 'custom') {
      var c = settings.custom;
      var mines = Math.max(1, Math.min(c.mines, c.rows * c.cols - 1));
      return {
        key: 'custom:' + c.rows + 'x' + c.cols + ':' + mines,
        label: '自定义', rows: c.rows, cols: c.cols, mines: mines,
        glyph: '自', cls: 'd-custom'
      };
    }
    var p = presetByKey(settings.difficulty) || PRESETS[1];
    return { key: p.key, label: p.name, rows: p.rows, cols: p.cols, mines: p.mines, glyph: p.glyph, cls: p.cls };
  }

  /* ---------------- 首页渲染 ---------------- */
  function renderDifficultyList() {
    var host = $('difficulty-list');
    var html = '';
    PRESETS.forEach(function (p) {
      var b = Store.getBucket(p.key);
      var meta = p.rows + '×' + p.cols + '<i class="sep">·</i>' + p.mines + ' 雷';
      if (b.best) meta += '<i class="sep">·</i>最佳 ' + fmtTime(b.best);
      html += '<button class="m-item m-item--press' + (settings.difficulty === p.key ? ' is-selected' : '') + '" data-key="' + p.key + '">' +
        '<span class="m-dot ' + p.cls + '">' + p.glyph + '</span>' +
        '<span class="m-item__main"><span class="m-item__title">' + p.name + '</span>' +
        '<span class="m-item__desc">' + p.desc + '</span>' +
        '<span class="m-item__meta">' + meta + '</span></span>' +
        '<span class="m-check">' + CHECK_SVG + '</span></button>';
    });
    var c = settings.custom;
    var cm = Math.max(1, Math.min(c.mines, c.rows * c.cols - 1));
    var cb = Store.getBucket('custom:' + c.rows + 'x' + c.cols + ':' + cm);
    var cmeta = c.rows + '×' + c.cols + '<i class="sep">·</i>' + cm + ' 雷';
    if (cb.best) cmeta += '<i class="sep">·</i>最佳 ' + fmtTime(cb.best);
    html += '<button class="m-item m-item--press' + (settings.difficulty === 'custom' ? ' is-selected' : '') + '" data-key="custom">' +
      '<span class="m-dot d-custom">自</span>' +
      '<span class="m-item__main"><span class="m-item__title">自定义</span>' +
      '<span class="m-item__desc">自己设定棋盘大小和雷数</span>' +
      '<span class="m-item__meta">' + cmeta + '</span></span>' +
      '<span class="m-check">' + CHECK_SVG + '</span></button>';
    host.innerHTML = html;
    // 自定义滑块只在选中「自定义」时展开，避免和预设难度混在一起造成困惑
    $('custom-wrap').hidden = settings.difficulty !== 'custom';
    syncStartButton();
  }

  /** 底部开始按钮带上当前配置摘要，避免「点了不知道开的是哪个」 */
  function syncStartButton() {
    var cfg = currentConfig();
    var sub = cfg.label + ' · ' + cfg.rows + '×' + cfg.cols + ' · ' + cfg.mines + ' 雷';
    if (settings.noGuess && Solver.noGuessFeasible(cfg.rows, cfg.cols, cfg.mines)) sub += ' · 无猜';
    else if (settings.guessMode) sub += ' · 纯猜';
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
    var maxMines = Math.max(1, Math.min(MAX_MINES, c.rows * c.cols - 1));
    if (c.mines > maxMines) c.mines = maxMines;
    if (c.mines < 1) c.mines = 1;
    minesEl.max = maxMines;
    minesEl.value = c.mines;

    $('val-rows').textContent = c.rows;
    $('val-cols').textContent = c.cols;
    $('val-mines').textContent = c.mines;
    $('mines-range-hint').textContent = '1 – ' + maxMines;

    var N = c.rows * c.cols;
    var density = (c.mines / N * 100).toFixed(1);
    var feasible = Solver.noGuessFeasible(c.rows, c.cols, c.mines);
    $('custom-hint').textContent = '共 ' + N + ' 格 · 雷占比 ' + density + '%' +
      (feasible ? '' : ' · 密度过高，无法启用无猜模式');

    updateRangeFill(rowsEl);
    updateRangeFill(colsEl);
    updateRangeFill(minesEl);
    syncNoGuessUI();
  }

  function syncNoGuessUI() {
    var cfg = currentConfig();
    var ok = Solver.noGuessFeasible(cfg.rows, cfg.cols, cfg.mines);
    if (!ok && settings.noGuess) {
      settings.noGuess = false;
      Store.saveSettings(settings);
    }
    if (settings.noGuess && settings.guessMode) {
      settings.guessMode = false;
      Store.saveSettings(settings);
    }
    var sw = document.querySelectorAll('[data-setting="noGuess"]');
    for (var i = 0; i < sw.length; i++) sw[i].setAttribute('aria-disabled', ok ? 'false' : 'true');
    $('noguess-sub').textContent = ok
      ? '全程靠推理，不用碰运气'
      : '雷密度超过 36%，无法保证无猜';
    syncSwitches();
    syncStartButton();
  }

  function syncSwitches() {
    var els = document.querySelectorAll('[data-setting]');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].dataset.setting;
      var v = !!settings[k];
      els[i].setAttribute('aria-checked', v ? 'true' : 'false');
      var sw = els[i].querySelector('.m-switch');
      if (sw) sw.setAttribute('aria-checked', v ? 'true' : 'false');
    }
    syncModeUI();
  }

  function refreshContinue() {
    var s = Store.loadSave();
    var card = $('continue-card');
    if (!s) { card.hidden = true; return; }
    var g = Game.fromSave(s);
    card.hidden = false;
    $('continue-desc').textContent = (s.label || '自定义') + ' · ' + s.rows + '×' + s.cols + ' · ' + s.mines + ' 雷 · 用时 ' + fmtTime(s.elapsed || 0) +
      (s.guessMode ? ' · 纯猜' : (s.noGuess ? ' · 无猜' : ''));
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
      if (type === 'tick') {
        updateTime();
      } else if (type === 'generating') {
        scheduleMask(g.noGuess ? '正在生成无猜布局…' : (g.guessMode ? '正在生成纯猜布局…' : '正在布雷…'));
        updateHud();
      } else if (type === 'gen-progress') {
        $('mask-text').textContent = (g.guessMode ? '正在生成纯猜布局…' : '正在生成无猜布局…') +
          '（已尝试 ' + data.attempts + ' 次）';
      } else if (type === 'generated') {
        hideMask();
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
    $('game-sub').textContent = game.rows + '×' + game.cols + ' · ' + game.mines + ' 雷';
    var chip = $('game-chip');
    chip.hidden = !(game.noGuess || game.guessMode);
    chip.textContent = game.guessMode ? '纯猜' : '无猜';
    chip.classList.toggle('m-chip--accent', !!game.guessMode);
  }

  function showMask(on, text) {
    var m = $('board-mask');
    m.hidden = !on;
    if (text) $('mask-text').textContent = text;
  }

  function layoutBoard() {
    if (!game) return;
    var area = $('board-area');
    var board = $('board');
    var availW = area.clientWidth - 24 - 8 - 20;
    var availH = area.clientHeight - 12 - 8 - 20;
    if (availW <= 0 || availH <= 0) return;

    var maxDim = Math.max(game.rows, game.cols);
    var wide = window.innerWidth >= 760;
    // 宽屏间距略大，小棋盘的圆角与留白才不会显得局促；大棋盘仍压紧间隙
    var gap = (maxDim > 18) ? 2 : (wide ? 4 : 3);
    // 空间越充裕，小棋盘越应该放大。上限按棋盘规模分级，避免大棋盘格子过大。
    var cap = maxDim <= 8 ? 72 : maxDim <= 12 ? 60 : maxDim <= 18 ? 50 : 44;
    var size = Math.floor(Math.min(
      cap,
      (availW - gap * (game.cols - 1)) / game.cols,
      (availH - gap * (game.rows - 1)) / game.rows
    ));
    size = Math.max(15, size);
    board.style.setProperty('--cell', size + 'px');
    board.style.setProperty('--gap', gap + 'px');
    board.style.setProperty('--cols', game.cols);
    // 宽屏下让顶栏 / HUD / 模式栏跟随棋盘宽度居中，避免元素被拉散
    document.documentElement.style.setProperty('--board-w', Math.round(board.getBoundingClientRect().width) + 'px');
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
    layoutBoard();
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
    var lost = game.status === 'lost';
    var won = game.status === 'won';

    if (st === Game.REVEALED) {
      cls += ' is-open';
      if (game.mine[i]) {
        cls += ' is-mine';
        if (game.boomIndex === i) cls += ' is-boom';
      } else {
        var n = game.adj[i];
        if (n > 0) { cls += ' n' + n; text = String(n); }
      }
    } else if (st === Game.FLAG) {
      cls += ' is-flag';
      if (lost && !game.mine[i]) cls += ' is-wrong';
      if (won) cls += ' is-win-flag';
    } else if (st === Game.QUESTION) {
      cls += ' is-q';
      text = '?';
    } else if (lost && game.generated && game.mine[i]) {
      cls += ' is-mine';
    }

    if (el.className !== cls) el.className = cls;
    if (el.textContent !== text) el.textContent = text;
  }

  function renderAllCells() {
    for (var i = 0; i < game.N; i++) renderCell(i);
  }

  function updateHud() {
    if (!game) return;
    var left = game.remainingMines();
    $('mines-left').textContent = left;
    $('hud-mines').classList.toggle('is-negative', left < 0);
    var face = $('btn-face');
    face.textContent = game.status === 'won' ? '😎' : (game.status === 'lost' ? '😵' : (game.busy ? '😮' : '🙂'));
  }

  function updateTime() {
    if (!game) return;
    $('time-text').textContent = fmtTime(game.elapsed);
  }

  function autosave() {
    if (!game || game.isOver()) return;
    Store.setSave(game.serialize());
  }

  function startNewGame() {
    var cfg = currentConfig();
    if (cfg.mines >= cfg.rows * cfg.cols) {
      toast('雷数必须小于格子总数');
      return;
    }
    var noGuess = settings.noGuess && Solver.noGuessFeasible(cfg.rows, cfg.cols, cfg.mines);
    game = new Game({
      rows: cfg.rows, cols: cfg.cols, mines: cfg.mines,
      key: cfg.key, label: cfg.label, noGuess: noGuess,
      guessMode: settings.guessMode && !noGuess,
      allowQuestion: settings.marks
    });
    bindGame(game);
    mode = 'dig';
    syncModeUI();
    syncGameTitle();
    showScreen('game');
    showMask(false);
    buildBoard();
    Sound.play('start');
    autosave();
    if (!Store.guideSeen()) showGuide();
  }

  function loadSavedGame(s) {
    game = Game.fromSave(s);
    game.allowQuestion = settings.marks;
    bindGame(game);
    mode = 'dig';
    syncModeUI();
    syncGameTitle();
    showScreen('game');
    showMask(false);
    buildBoard();
    game.resumeTimer();
    Sound.play('start');
  }

  function leaveGame() {
    if (game) {
      autosave();
      game.pauseTimer();
    }
    showScreen('home');
    refreshContinue();
    renderDifficultyList();
    syncCustomUI();
  }

  /* ---------------- 结算 ---------------- */
  function onWin() {
    var g = game;
    renderAllCells();
    updateHud();
    var res = Store.recordResult({
      key: game.key, win: true, timeMs: Math.round(game.elapsed),
      noGuess: game.noGuess, guessMode: game.guessMode
    });
    Store.clearSave();
    lastResultKey = game.key;
    Sound.play(res.isBest ? 'record' : 'win');
    Sound.vibrate([30, 60, 30], settings.vibrate);
    confetti();
    setTimeout(function () { if (game === g) showResult(true, res); }, 700);
  }

  function onLose() {
    var g = game;
    renderAllCells();
    updateHud();
    var board = $('board');
    board.classList.add('is-shake');
    setTimeout(function () { board.classList.remove('is-shake'); }, 460);
    Store.recordResult({
      key: game.key, win: false, timeMs: Math.round(game.elapsed),
      noGuess: game.noGuess, guessMode: game.guessMode
    });
    Store.clearSave();
    lastResultKey = game.key;
    Sound.play('boom');
    Sound.vibrate(220, settings.vibrate);
    setTimeout(function () { if (game === g) showResult(false, null); }, 900);
  }

  function showResult(win, res) {
    if (!game) return;
    var b = Store.getBucket(game.key);
    var box = $('result-box');
    box.className = 'result ' + (win ? 'is-win' : 'is-lose');
    var chips = '';
    if (win) {
      if (res && res.isBest) chips += '<span class="m-chip m-chip--accent">新纪录</span>';
      if (res && res.rank > 0) chips += '<span class="m-chip">排行第 ' + res.rank + '</span>';
    }
    if (game.guessMode) {
      chips += '<span class="m-chip m-chip--accent">纯猜模式</span>';
      if (game.guessCount > 0) chips += '<span class="m-chip">必猜 ' + game.guessCount + ' 格</span>';
    } else if (game.noGuess) {
      chips += '<span class="m-chip m-chip--success">无猜模式</span>';
    }
    if (!win) chips += '<span class="m-chip m-chip--danger">失败</span>';

    var rate = b.played > 0 ? Math.round(b.wins / b.played * 100) + '%' : '—';
    box.innerHTML =
      '<div class="result__icon">' + (win ? '🎉' : '💥') + '</div>' +
      '<h2>' + (win ? '扫雷成功' : '踩到雷了') + '</h2>' +
      '<p>' + esc(game.label) + ' · ' + game.rows + '×' + game.cols + ' · ' + game.mines + ' 雷</p>' +
      '<div class="result__time">' + (win ? fmtTimePrecise(game.elapsed) : fmtTime(game.elapsed)) + '</div>' +
      '<div class="result__chips">' + chips + '</div>' +
      '<div class="result__stats">' +
        '<div class="stat"><b>' + b.played + '</b><span>本档已玩</span></div>' +
        '<div class="stat"><b>' + rate + '</b><span>胜率</span></div>' +
        '<div class="stat"><b>' + (b.best ? fmtTimePrecise(b.best) : '—') + '</b><span>最佳用时</span></div>' +
      '</div>';
    openSheet('sheet-result');
  }

  function confetti() {
    var host = document.createElement('div');
    host.className = 'confetti';
    var colors = ['#3482ff', '#ff7a1a', '#1fae5b', '#f5453b', '#8b5cf6', '#ffb020'];
    for (var i = 0; i < 28; i++) {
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
    for (var i = 0; i < cellEls.length; i++) {
      if (cellEls[i].classList.contains('is-pressed')) cellEls[i].classList.remove('is-pressed');
    }
  }

  function afterMark(r) {
    if (!r || r.type !== 'mark') return;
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
      if (e.button === 2) { e.preventDefault(); markCycle(i); return; }
      if (e.button !== 0) return;
      if (ptr) return;
      ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, index: i, fired: false, moved: false, timer: null };
      cellEls[i].classList.add('is-pressed');
      ptr.timer = setTimeout(function () {
        if (!ptr || ptr.fired) return;
        ptr.fired = true;
        clearPress();
        Sound.vibrate(18, settings.vibrate);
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
      clearPress();
      if (cancelled || p.fired || p.moved) return;
      var up = indexFromPoint(e.clientX, e.clientY);
      if (up !== p.index) return;
      primaryAction(p.index);
    }
    board.addEventListener('pointerup', function (e) { endPointer(e, false); });
    board.addEventListener('pointercancel', function (e) { endPointer(e, true); });
  }

  function syncModeUI() {
    var q = document.querySelector('#mode-seg [data-mode="question"]');
    if (q) q.hidden = !settings.marks;
    if (!settings.marks && mode === 'question') mode = 'dig';
    var btns = document.querySelectorAll('#mode-seg .mode-btn');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('is-on', btns[i].dataset.mode === mode);
  }

  /* ---------------- 新手引导 ---------------- */
  function showGuide() {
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
            (r.gm ? '<span class="m-chip m-chip--accent">纯猜</span>' : (r.ng ? '<span class="m-chip m-chip--success">无猜</span>' : '')) +
            fmtDate(r.at) + '</span>' +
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
      '</div>' +
      '<div class="rank-head"><h3>最佳用时排行（Top ' + Store.RECORD_LIMIT + '）· 当前' + streakText + '</h3>' +
        '<button class="m-btn m-btn--danger m-btn--sm" data-clear="' + esc(key) + '">清空</button></div>' +
      '<div class="m-card">' + ranks + '</div>';
  }

  function renderStats(tab) {
    statsTab = tab;
    var tabs = $('stats-tabs');
    var html = '';
    PRESETS.forEach(function (p) {
      html += '<button class="m-tab' + (p.key === tab ? ' is-on' : '') + '" data-tab="' + p.key + '">' + p.name + '</button>';
    });
    html += '<button class="m-tab' + (tab === 'custom' ? ' is-on' : '') + '" data-tab="custom">自定义</button>';
    tabs.innerHTML = html;

    var body = $('stats-body');
    if (tab === 'custom') {
      var all = Store.getAllBuckets();
      var keys = Object.keys(all).filter(function (k) { return k.indexOf('custom:') === 0; }).sort();
      if (keys.length === 0) {
        body.innerHTML = '<div class="m-empty">还没有自定义棋盘的对局记录</div>';
      } else {
        var out = '';
        keys.forEach(function (k) {
          var parts = k.split(':');
          var size = parts[1] || '';
          var m = parseInt(parts[2], 10) || 0;
          out += '<div class="custom-group">' + bucketHTML(k, esc(size.replace('x', '×')) + ' · ' + m + ' 雷') + '</div>';
        });
        body.innerHTML = out;
      }
    } else {
      var p = presetByKey(tab) || PRESETS[1];
      body.innerHTML = bucketHTML(p.key, p.name + ' · ' + p.rows + '×' + p.cols + ' · ' + p.mines + ' 雷');
    }
  }

  function openStats(tab) {
    renderStats(tab || lastResultKey || (settings.difficulty === 'custom' ? 'custom' : settings.difficulty));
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
      settings.custom = {
        rows: parseInt($('rng-rows').value, 10) || 12,
        cols: parseInt($('rng-cols').value, 10) || 12,
        mines: parseInt($('rng-mines').value, 10) || 1
      };
      Store.saveSettings(settings);
      syncCustomUI();
      renderDifficultyList();
    }
    ['rng-rows', 'rng-cols', 'rng-mines'].forEach(function (id) {
      $(id).addEventListener('input', onRange);
    });

    // 所有开关（首页 + 设置）
    document.addEventListener('click', function (e) {
      var sw = e.target.closest('[data-setting]');
      if (!sw) return;
      var k = sw.dataset.setting;
      if (sw.getAttribute('aria-disabled') === 'true') {
        toast('当前配置无法启用无猜模式');
        return;
      }
      settings[k] = !settings[k];
      // 无猜与纯猜互斥：打开其中一个就关掉另一个
      if (k === 'noGuess' && settings.noGuess) settings.guessMode = false;
      if (k === 'guessMode' && settings.guessMode) settings.noGuess = false;
      Store.saveSettings(settings);
      Sound.setEnabled(settings.sound);
      Sound.play('tap');
      syncSwitches();
      if (k === 'marks' && game) game.allowQuestion = settings.marks;
      if (k === 'noGuess' || k === 'guessMode') syncNoGuessUI();
    });

    // 开始 / 继续 / 放弃
    $('btn-start').addEventListener('click', startNewGame);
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

    // 设置：主题
    $('theme-seg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-theme]');
      if (!b) return;
      settings.theme = b.dataset.theme;
      Store.saveSettings(settings);
      applyTheme();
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
    $('btn-face').addEventListener('click', askRestart);

    // 新手引导
    $('btn-guide-ok').addEventListener('click', function () {
      Sound.play('tap');
      hideGuide();
    });
    $('guide-scrim').addEventListener('click', hideGuide);

    $('mode-seg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-mode]');
      if (!b) return;
      mode = b.dataset.mode;
      Sound.play('tap');
      syncModeUI();
    });

    // 结算面板
    $('btn-result-again').addEventListener('click', function () {
      closeSheets();
      setTimeout(startNewGame, 120);
    });
    $('btn-result-home').addEventListener('click', function () {
      closeSheets();
      leaveGame();
    });
    $('btn-result-rank').addEventListener('click', function () {
      openStats(lastResultKey || (settings.difficulty === 'custom' ? 'custom' : settings.difficulty));
    });

    // 对话框
    $('dialog-cancel').addEventListener('click', function () { closeDialog(false); });
    $('dialog-ok').addEventListener('click', function () { closeDialog(true); });
    $('dialog').addEventListener('click', function (e) {
      if (e.target === $('dialog')) closeDialog(false);
    });

    // 键盘
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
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
      if (document.hidden) { autosave(); game.pauseTimer(); }
      else if ($('screen-game').classList.contains('is-active')) game.resumeTimer();
    });
    window.addEventListener('pagehide', autosave);
    window.addEventListener('beforeunload', autosave);

    // 尺寸自适应
    if (window.ResizeObserver) {
      new ResizeObserver(function () { layoutBoard(); }).observe($('board-area'));
    } else {
      window.addEventListener('resize', layoutBoard);
    }
    window.addEventListener('orientationchange', function () { setTimeout(layoutBoard, 200); });

    // 系统主题变化
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', function () { if (settings.theme === 'auto') applyTheme(); });
    }

    bindBoardEvents();
  }

  function askRestart() {
    if (!game) return;
    if (game.status === 'playing' && game.revealedCount() > 0) {
      confirmDialog({ title: '重新开始？', text: '当前对局将被放弃，且不计入统计。', okText: '重新开始', danger: true })
        .then(function (ok) { if (ok) { Store.clearSave(); startNewGame(); } });
    } else {
      Store.clearSave();
      startNewGame();
    }
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    applyTheme();
    Sound.setEnabled(settings.sound);
    syncSwitches();
    syncCustomUI();
    renderDifficultyList();
    refreshContinue();
    bindUI();
    // 预热音频上下文（需用户手势）
    document.addEventListener('pointerdown', function once() {
      Sound.resume();
      document.removeEventListener('pointerdown', once);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
