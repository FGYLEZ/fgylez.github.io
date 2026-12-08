/*
 * 扫雷核心逻辑（与 DOM 无关，可在 Node 中单测）
 * ------------------------------------------------------------
 * 单元格状态：0 未知 / 1 已翻开 / 2 旗子 / 3 问号
 * 对局状态：ready（未首击） / playing / won / lost
 */
(function (root) {
  'use strict';

  var Solver = root.MSSolver || (typeof require === 'function' ? require('./solver.js') : null);

  var HIDDEN = 0, REVEALED = 1, FLAG = 2, QUESTION = 3;

  function Game(opts) {
    this.rows = opts.rows;
    this.cols = opts.cols;
    this.mines = opts.mines;
    this.key = opts.key || 'custom';
    this.label = opts.label || '自定义';
    // 两种玩法互斥；同时传入时以纯猜为准
    this.guessMode = !!opts.guessMode;
    this.noGuess = !!opts.noGuess && !this.guessMode;
    this.allowQuestion = opts.allowQuestion !== false;

    var N = this.rows * this.cols;
    this.N = N;
    this.mine = new Uint8Array(N);
    this.adj = new Uint8Array(N);
    this.cells = new Uint8Array(N);
    this.nb = Solver.neighborsOf(this.rows, this.cols);

    this.generated = false;
    this.status = 'ready';
    this.elapsed = 0;
    this.revealedSafe = 0;
    this.boomIndex = -1;
    this.startIndex = -1;
    this.noGuessFailed = false;
    this.guessFailed = false;
    this.guessCount = 0;
    this.busy = false;

    this._listeners = [];
    this._timer = null;
    this._last = 0;
  }

  Game.HIDDEN = HIDDEN;
  Game.REVEALED = REVEALED;
  Game.FLAG = FLAG;
  Game.QUESTION = QUESTION;

  Game.prototype.on = function (fn) { this._listeners.push(fn); };
  Game.prototype.emit = function (type, data) {
    for (var i = 0; i < this._listeners.length; i++) {
      try { this._listeners[i](type, data || {}); } catch (e) { /* ignore */ }
    }
  };

  Game.prototype.isOver = function () { return this.status === 'won' || this.status === 'lost'; };

  Game.prototype.flagCount = function () {
    var n = 0;
    for (var i = 0; i < this.N; i++) if (this.cells[i] === FLAG) n++;
    return n;
  };

  /** 剩余雷数 = 总雷数 - 已插旗数（可为负） */
  Game.prototype.remainingMines = function () { return this.mines - this.flagCount(); };

  Game.prototype.revealedCount = function () {
    var n = 0;
    for (var i = 0; i < this.N; i++) if (this.cells[i] === REVEALED) n++;
    return n;
  };

  Game.prototype.progress = function () {
    var safe = this.N - this.mines;
    return safe > 0 ? this.revealedSafe / safe : 0;
  };

  /* ---------------- 计时 ---------------- */
  Game.prototype.startTimer = function () {
    if (this._timer || this.isOver()) return;
    var self = this;
    this._last = Date.now();
    this._timer = setInterval(function () { self._tick(); }, 100);
  };
  Game.prototype._tick = function () {
    var now = Date.now();
    this.elapsed += now - this._last;
    this._last = now;
    this.emit('tick', { elapsed: this.elapsed });
  };
  Game.prototype.stopTimer = function () {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  };
  Game.prototype.pauseTimer = function () { this.stopTimer(); };
  Game.prototype.resumeTimer = function () {
    if (this.status === 'playing') this.startTimer();
  };

  /* ---------------- 布雷 ---------------- */
  Game.prototype.generate = async function (start) {
    if (this.generated) return;
    this.busy = true;
    this.emit('generating', { start: start });
    try {
      var zone = Solver.buildZone(this.rows, this.cols, start, this.mines, this.nb);
      var mine = null;
      var self = this;
      var onProgress = function (p) { self.emit('gen-progress', p); };
      if (this.noGuess) {
        var res = await Solver.generateNoGuess({
          rows: this.rows, cols: this.cols, mines: this.mines, start: start, nb: this.nb,
          onProgress: onProgress
        });
        if (res.ok) {
          mine = res.mine;
        } else {
          // 生成失败：降级为随机布局，并告知调用方
          this.noGuess = false;
          this.noGuessFailed = true;
        }
      } else if (this.guessMode) {
        var gres = await Solver.generateGuessHeavy({
          rows: this.rows, cols: this.cols, mines: this.mines, start: start, nb: this.nb,
          onProgress: onProgress
        });
        if (gres.ok) {
          mine = gres.mine;
          this.guessCount = gres.unknown;
        } else {
          this.guessMode = false;
          this.guessFailed = true;
        }
      }
      if (!mine) {
        mine = Solver.placeRandom(this.N, this.mines, zone, Math.random);
        if (!mine) {
          zone = new Set([start]);
          mine = Solver.placeRandom(this.N, this.mines, zone, Math.random);
        }
        if (!mine) throw new Error('雷数超过可用格子数');
      }
      this.mine = mine;
      this.adj = Solver.computeAdj(mine, this.nb);
      this.generated = true;
      this.startIndex = start;
      this.status = 'playing';
    } finally {
      this.busy = false;
    }
    this.emit('generated', {});
  };

  /* ---------------- 翻开 ---------------- */
  Game.prototype._flood = function (i, changed) {
    var cells = this.cells, adj = this.adj, nb = this.nb;
    cells[i] = REVEALED;
    this.revealedSafe++;
    changed.push(i);
    var stack = [i];
    while (stack.length) {
      var cur = stack.pop();
      if (adj[cur] !== 0) continue;
      var list = nb[cur];
      for (var k = 0; k < list.length; k++) {
        var n = list[k];
        if (cells[n] === HIDDEN || cells[n] === QUESTION) {
          cells[n] = REVEALED;
          this.revealedSafe++;
          changed.push(n);
          if (adj[n] === 0) stack.push(n);
        }
      }
    }
  };

  Game.prototype._checkWin = function () {
    if (this.revealedSafe >= this.N - this.mines) {
      for (var i = 0; i < this.N; i++) {
        if (this.mine[i] && this.cells[i] !== FLAG) this.cells[i] = FLAG;
      }
      this.status = 'won';
      this.stopTimer();
      return true;
    }
    return false;
  };

  /** 翻开一格；若为首次点击则先布雷。返回 {type, changed, index} */
  Game.prototype.reveal = async function (i) {
    if (this.busy || this.isOver()) return { type: 'noop' };
    if (i < 0 || i >= this.N) return { type: 'noop' };
    if (this.cells[i] === REVEALED) return this.chord(i);
    if (this.cells[i] === FLAG) return { type: 'blocked', index: i };

    if (!this.generated) {
      try {
        await this.generate(i);
      } catch (e) {
        this.emit('error', { message: String(e && e.message || e) });
        return { type: 'noop' };
      }
      this.startTimer();
    }

    var changed = [];
    if (this.mine[i]) {
      this.cells[i] = REVEALED;
      this.boomIndex = i;
      this.status = 'lost';
      this.stopTimer();
      changed.push(i);
      this.emit('lost', { index: i });
      return { type: 'boom', changed: changed, index: i };
    }

    this._flood(i, changed);
    if (this._checkWin()) {
      this.emit('won', {});
      return { type: 'win', changed: changed, index: i };
    }
    return { type: changed.length > 1 ? 'flood' : 'reveal', changed: changed, index: i };
  };

  /** 和弦：点击已翻开的数字，若周围旗数等于数字则翻开其余格 */
  Game.prototype.chord = function (i) {
    if (this.busy || this.isOver()) return { type: 'noop' };
    if (this.cells[i] !== REVEALED || this.adj[i] === 0) return { type: 'noop' };

    var list = this.nb[i];
    var flagged = 0;
    var toOpen = [];
    for (var k = 0; k < list.length; k++) {
      var n = list[k];
      if (this.cells[n] === FLAG) flagged++;
      else if (this.cells[n] === HIDDEN || this.cells[n] === QUESTION) toOpen.push(n);
    }
    if (toOpen.length === 0) return { type: 'noop' };
    if (flagged !== this.adj[i]) return { type: 'chord-fail', index: i };

    // 旗子插错时，直接踩雷
    for (var t = 0; t < toOpen.length; t++) {
      var target = toOpen[t];
      if (this.mine[target]) {
        this.cells[target] = REVEALED;
        this.boomIndex = target;
        this.status = 'lost';
        this.stopTimer();
        this.emit('lost', { index: target });
        return { type: 'boom', changed: [target], index: target };
      }
    }

    var changed = [];
    for (var q = 0; q < toOpen.length; q++) {
      var c = toOpen[q];
      if (this.cells[c] === HIDDEN || this.cells[c] === QUESTION) this._flood(c, changed);
    }
    if (changed.length === 0) return { type: 'noop' };
    if (this._checkWin()) {
      this.emit('won', {});
      return { type: 'win', changed: changed, index: i };
    }
    return { type: changed.length > 1 ? 'flood' : 'reveal', changed: changed, index: i };
  };

  /* ---------------- 标记 ---------------- */
  /** 循环：未知 → 旗子 → 问号 → 未知（未启用问号时：未知 → 旗子 → 未知） */
  Game.prototype.cycleMark = function (i) {
    if (this.busy || this.isOver()) return { type: 'noop' };
    if (i < 0 || i >= this.N) return { type: 'noop' };
    var cur = this.cells[i];
    if (cur === REVEALED) return { type: 'noop' };
    var next;
    if (cur === HIDDEN) next = FLAG;
    else if (cur === FLAG) next = this.allowQuestion ? QUESTION : HIDDEN;
    else next = HIDDEN;
    this.cells[i] = next;
    return { type: 'mark', index: i, state: next };
  };

  /** 指定标记：'flag' | 'question' | 'none' */
  Game.prototype.setMark = function (i, kind) {
    if (this.busy || this.isOver()) return { type: 'noop' };
    if (i < 0 || i >= this.N) return { type: 'noop' };
    if (this.cells[i] === REVEALED) return { type: 'noop' };
    var next = kind === 'flag' ? FLAG : (kind === 'question' ? QUESTION : HIDDEN);
    if (next === QUESTION && !this.allowQuestion) next = FLAG;
    this.cells[i] = next;
    return { type: 'mark', index: i, state: next };
  };

  /* ---------------- 存档 ---------------- */
  Game.prototype.serialize = function () {
    var mine = '';
    var cells = '';
    for (var i = 0; i < this.N; i++) {
      mine += this.mine[i] ? '1' : '0';
      cells += String(this.cells[i]);
    }
    return {
      v: 1,
      key: this.key,
      label: this.label,
      rows: this.rows,
      cols: this.cols,
      mines: this.mines,
      noGuess: this.noGuess,
      guessMode: this.guessMode,
      guessCount: this.guessCount || 0,
      generated: this.generated,
      mine: this.generated ? mine : '',
      cells: cells,
      elapsed: Math.round(this.elapsed),
      status: this.status,
      savedAt: Date.now()
    };
  };

  Game.fromSave = function (s) {
    var g = new Game({
      rows: s.rows, cols: s.cols, mines: s.mines,
      key: s.key, label: s.label, noGuess: s.noGuess, guessMode: s.guessMode
    });
    g.guessCount = s.guessCount || 0;
    for (var i = 0; i < g.N; i++) {
      var c = s.cells.charCodeAt(i) - 48;
      g.cells[i] = (c === 1 || c === 2 || c === 3) ? c : 0;
      if (g.cells[i] === REVEALED) g.revealedSafe++;
    }
    if (s.generated) {
      for (var j = 0; j < g.N; j++) g.mine[j] = s.mine.charCodeAt(j) === 49 ? 1 : 0;
      g.adj = Solver.computeAdj(g.mine, g.nb);
      g.generated = true;
      g.status = 'playing';
    }
    g.elapsed = s.elapsed || 0;
    return g;
  };

  root.MSGame = Game;
  if (typeof module === 'object' && module.exports) module.exports = Game;
})(typeof self !== 'undefined' ? self : this);
