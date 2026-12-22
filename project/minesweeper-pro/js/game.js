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
    // 地狱模式与其它布局玩法互斥；同时传入时自动关闭无猜 / 纯猜 / 复雷 / 正反雷
    this.hellMode = !!opts.hellMode;
    this.multiMine = !this.hellMode && !!opts.multiMine;
    // 正反雷与复雷、地狱互斥；优先级：复雷 > 正反雷 > 纯猜 > 无猜
    this.signedMine = !this.hellMode && !this.multiMine && !!opts.signedMine;
    this.guessMode = !this.hellMode && !!opts.guessMode && !this.multiMine && !this.signedMine;
    this.noGuess = !this.hellMode && !!opts.noGuess && !this.guessMode && !this.multiMine && !this.signedMine;
    this.allowQuestion = opts.allowQuestion !== false;

    // 地狱模式：强制三色旗、插旗 0 容错、20 秒速战，与棋盘尺寸和难度无关
    this.flagStyles = this.hellMode || this.multiMine || !!opts.flagStyles;
    // 复雷与插旗 0 容错互斥（地狱模式自身保留零容错）
    this.zeroTolerance = this.hellMode || (!this.multiMine && !!opts.zeroTolerance);
    this.speedMode = this.hellMode || !!opts.speedMode;
    this.speedSeconds = this.hellMode ? 20 : ([10, 20, 30].indexOf(opts.speedSeconds) >= 0 ? opts.speedSeconds : 20);

    // 复雷模式：一格最多 3 雷；mines 仍是雷的总颗数，mineMix 记录三档雷格数量
    this.mineMix = opts.mineMix || Solver.splitMineMix(this.mines);
    // 经典模式一格一雷，雷格数 = 雷颗数；复雷/正反雷需单独统计
    this.mineCells = this.multiMine ? Solver.mixCells(this.mineMix) : this.mines;
    // 正反雷：正雷 +1、反雷 -1；mines 为净值（正雷数 - 反雷数）
    // 未首击时按与生成器一致的公式预估正/反雷数，让 HUD 一开始就能分开显示
    var N = this.rows * this.cols;
    this.N = N;
    this.posMines = opts.posMines || 0;
    this.negMines = opts.negMines || 0;
    if (this.signedMine && !this.posMines && !this.negMines) {
      var net = Math.max(1, this.mines | 0);
      var negMax = Math.max(0, Math.floor((N - 1 - net) / 2));
      var neg = Math.min(negMax, Math.max(1, Math.round(net * 0.28)));
      var pos = net + neg;
      if (pos + neg <= N - 1 && neg >= 1) {
        this.posMines = pos;
        this.negMines = neg;
      }
    }
    // Int8 同时容纳复雷 0~3 与正反雷 -1/0/1；邻接和有符号，避免 Uint8 回绕
    this.mine = new Int8Array(N);
    this.adj = new Int8Array(N);
    this.cells = new Uint8Array(N);
    this.flagMarks = new Uint8Array(N); // 旗子样式：0 无 / 1 单雷 / 2 双雷 / 3 三雷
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
    this.allBoom = false;  // 0 容错 / 倒计时归零：所有雷一起爆炸
    this.deadline = 0;     // 速战速决：本轮倒计时截止时间戳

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

  /** 复雷模式：按雷格类型统计剩余数量（旗子所覆盖格子的实际类型） */
  Game.prototype.remainingMix = function () {
    var out = {
      single: this.mineMix.single || 0,
      double: this.mineMix.double || 0,
      triple: this.mineMix.triple || 0
    };
    if (!this.generated) return out;
    for (var i = 0; i < this.N; i++) {
      if (this.cells[i] !== FLAG) continue;
      if (this.mine[i] === 1) out.single--;
      else if (this.mine[i] === 2) out.double--;
      else if (this.mine[i] === 3) out.triple--;
    }
    return out;
  };

  /** 正反雷：正雷与反雷剩余数分开统计（正雷按有效旗扣除，反雷按已封印扣除） */
  Game.prototype.remainingSigned = function () {
    var out = { pos: this.posMines || 0, neg: this.negMines || 0 };
    if (!this.generated) return out;
    var pos = 0, neg = 0;
    for (var i = 0; i < this.N; i++) {
      if (!this.mine[i]) continue;
      if (this.mine[i] > 0) {
        pos++;
        if (this.cells[i] === FLAG) pos--;
      } else {
        neg++;
        if (this.cells[i] === REVEALED || this.cells[i] === FLAG) neg--;
      }
    }
    return { pos: pos, neg: neg };
  };

  /** 该格周围是否真的存在雷（正反雷中正雷与反雷可抵消为 0，不能当空格处理） */
  Game.prototype.hasAdjMine = function (i) {
    var list = this.nb[i];
    for (var k = 0; k < list.length; k++) if (this.mine[list[k]]) return true;
    return false;
  };

  Game.prototype.revealedCount = function () {
    var n = 0;
    for (var i = 0; i < this.N; i++) if (this.cells[i] === REVEALED) n++;
    return n;
  };

  Game.prototype.progress = function () {
    var safe = this.N - this.mineCells;
    return safe > 0 ? this.revealedSafe / safe : 0;
  };

  /* ---------------- 计时 ---------------- */
  Game.prototype.resetCountdown = function () {
    if (!this.speedMode || this.isOver()) return;
    this.deadline = Date.now() + this.speedSeconds * 1000;
    this.emit('countdown', { remaining: this.speedSeconds * 1000 });
  };
  Game.prototype.countdownLeft = function () {
    return this.deadline ? Math.max(0, this.deadline - Date.now()) : 0;
  };
  Game.prototype.startTimer = function () {
    if (this.isOver()) return;
    if (!this._timer) {
      var self = this;
      this._last = Date.now();
      this._timer = setInterval(function () { self._tick(); }, 100);
    }
    this.resetCountdown();
  };
  Game.prototype._tick = function () {
    var now = Date.now();
    this.elapsed += now - this._last;
    this._last = now;
    this.emit('tick', { elapsed: this.elapsed });
    if (this.speedMode && this.deadline && now >= this.deadline) {
      this.deadline = 0;
      this._explodeAll(-1, 'timeout');
    } else if (this.speedMode) {
      this.emit('countdown', { remaining: this.countdownLeft() });
    }
  };
  Game.prototype.stopTimer = function () {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    this.deadline = 0;
  };
  Game.prototype.pauseTimer = function () { this.stopTimer(); };
  Game.prototype.resumeTimer = function () {
    if (this.status === 'playing') this.startTimer();
  };

  /** 插错旗 / 倒计时归零：所有雷同时爆炸并判负 */
  Game.prototype._explodeAll = function (index, reason) {
    if (this.isOver()) return { type: 'noop' };
    this.allBoom = true;
    this.boomIndex = typeof index === 'number' ? index : -1;
    this.status = 'lost';
    this.stopTimer();
    this.emit('lost', { index: this.boomIndex, all: true, reason: reason });
    return { type: 'boom-all', index: this.boomIndex, reason: reason };
  };

  /* ---------------- 布雷 ---------------- */
  /**
   * 首次点击后生成整盘雷区：统一走 Solver.generateBoard 的布雷管线，
   * 由它按模式调度（经典 / 无猜 / 纯猜 / 复雷）并在生成失败时退回随机布局。
   */
  Game.prototype.generate = async function (start) {
    if (this.generated) return;
    this.busy = true;
    this.emit('generating', { start: start });
    try {
      var self = this;
      var mode = this.multiMine ? 'multiMine'
        : (this.signedMine ? 'signedMine'
          : (this.noGuess ? 'noGuess' : (this.guessMode ? 'guessHeavy' : 'classic')));
      var res = await Solver.generateBoard({
        rows: this.rows, cols: this.cols, mines: this.mines, start: start,
        nb: this.nb, mode: mode, mix: this.mineMix,
        posMines: this.signedMine ? this.posMines : 0,
        negMines: this.signedMine ? this.negMines : 0,
        onProgress: function (p) { self.emit('gen-progress', p); }
      });
      if (!res || !res.mine) {
        throw new Error((res && res.error) || '雷数超过可用格子数');
      }
      // 对应模式生成失败已退回随机布局：关闭该模式并标记，供界面提示
      if (res.fallback === 'multiMine') {
        this.multiMine = false;
        this.multiFailed = true;
      } else if (res.signed) {
        this.posMines = res.signed.pos;
        this.negMines = res.signed.neg;
      } else if (res.fallback === 'noGuess') {
        this.noGuess = false;
        this.noGuessFailed = true;
      } else if (res.fallback === 'guessHeavy') {
        this.guessMode = false;
        this.guessFailed = true;
      }
      this.mine = res.mine;
      this.mineMix = res.mix || { single: res.mineCells || this.mines, double: 0, triple: 0 };
      this.mineCells = res.mineCells != null ? res.mineCells : this.mines;
      // 复雷降级时若可用格不足，雷数会被修正回实际布置的雷格数
      if (res.mines != null) this.mines = res.mines;
      if (res.guessCount) this.guessCount = res.guessCount;
      if (res.firstFlood != null) this.firstFlood = res.firstFlood;
      this.adj = Solver.computeAdj(this.mine, this.nb);
      this.generated = true;
      this.startIndex = start;
      this.status = 'playing';
    } finally {
      this.busy = false;
    }
    this.emit('generated', {});
  };

  /* ---------------- 翻开 ---------------- */
  /** 真正可连锁展开的空白格：adj 为 0 且周围确实没有雷（正反雷的抵消 0 不算空格） */
  Game.prototype._isBlank = function (i) {
    if (this.adj[i] !== 0) return false;
    return this.signedMine ? !this.hasAdjMine(i) : true;
  };

  Game.prototype._flood = function (i, changed) {
    var cells = this.cells, mine = this.mine, nb = this.nb;
    cells[i] = REVEALED;
    this.revealedSafe++;
    changed.push(i);
    var stack = [i];
    while (stack.length) {
      var cur = stack.pop();
      if (!this._isBlank(cur)) continue;
      var list = nb[cur];
      for (var k = 0; k < list.length; k++) {
        var n = list[k];
        if (mine[n]) continue; // 连锁展开绝不自动揭开雷格
        if (cells[n] === HIDDEN || cells[n] === QUESTION) {
          cells[n] = REVEALED;
          this.revealedSafe++;
          changed.push(n);
          if (this._isBlank(n)) stack.push(n);
        }
      }
    }
  };

  Game.prototype._checkWin = function () {
    if (this.revealedSafe >= this.N - this.mineCells) {
      for (var i = 0; i < this.N; i++) {
        if (!this.mine[i] || this.cells[i] === FLAG) continue;
        if (this.signedMine) {
          // 正反雷：正雷自动补旗，反雷直接封印显示
          if (this.mine[i] > 0) this.cells[i] = FLAG;
          else this.cells[i] = REVEALED;
        } else {
          this.cells[i] = FLAG;
        }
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
      // 正反雷：反雷可翻开并封印，不计入安全格进度，也不判负
      if (this.signedMine && this.mine[i] < 0) {
        this.cells[i] = REVEALED;
        this.flagMarks[i] = 0;
        changed.push(i);
        return { type: 'seal', changed: changed, index: i };
      }
      this.cells[i] = REVEALED;
      this.boomIndex = i;
      this.status = 'lost';
      this.stopTimer();
      changed.push(i);
      this.emit('lost', { index: i });
      return { type: 'boom', changed: changed, index: i };
    }

    this._flood(i, changed);
    // 速战速决：每翻开一颗安全格（含连锁展开）重置倒计时；踩雷不重置
    if (this.speedMode) this.resetCountdown();
    if (this._checkWin()) {
      this.emit('won', {});
      return { type: 'win', changed: changed, index: i };
    }
    return { type: changed.length > 1 ? 'flood' : 'reveal', changed: changed, index: i };
  };

  /** 和弦：点击已翻开的数字，若周围旗数等于数字则翻开其余格 */
  Game.prototype.chord = function (i) {
    if (this.busy || this.isOver()) return { type: 'noop' };
    // 正反雷的数字是正负之和，旗数不再等于数字，禁用和弦避免误开
    if (this.signedMine) return { type: 'noop' };
    if (this.cells[i] !== REVEALED || this.adj[i] === 0) return { type: 'noop' };

    var list = this.nb[i];
    var flagged = 0, flaggedUnits = 0;
    var toOpen = [];
    for (var k = 0; k < list.length; k++) {
      var n = list[k];
      if (this.cells[n] === FLAG) {
        flagged++;
        if (this.multiMine) flaggedUnits += this.mine[n];
      } else if (this.cells[n] === HIDDEN || this.cells[n] === QUESTION) toOpen.push(n);
    }
    if (toOpen.length === 0) return { type: 'noop' };
    // 复雷模式下数字是八格雷数之和，因此要和旗子覆盖的雷「颗数」比较
    var marked = this.multiMine ? flaggedUnits : flagged;
    if (marked !== this.adj[i]) return { type: 'chord-fail', index: i };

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
    if (this.speedMode) this.resetCountdown();
    if (this._checkWin()) {
      this.emit('won', {});
      return { type: 'win', changed: changed, index: i };
    }
    return { type: changed.length > 1 ? 'flood' : 'reveal', changed: changed, index: i };
  };

  /* ---------------- 标记 ---------------- */
  Game.prototype.flagStyle = function (i) {
    return this.flagMarks[i] || 0;
  };

  /** 插旗是否错误：无雷，或三色旗标记的雷数与实际不符 */
  Game.prototype.isFlagWrong = function (i) {
    if (!this.generated || this.cells[i] !== FLAG) return false;
    // 正反雷：只有正雷可插旗，反雷与安全格都算错旗
    if (this.signedMine) return this.mine[i] <= 0;
    if (!this.mine[i]) return true;
    return this.flagStyles && this.flagMarks[i] !== this.mine[i];
  };

  Game.prototype._applyMark = function (i, state, style) {
    this.cells[i] = state;
    this.flagMarks[i] = state === FLAG ? Math.max(1, Math.min(3, style || 1)) : 0;
    // 正反雷的反雷不可插旗，一旦插上立即判负（与 0 容错设置无关）
    if (state === FLAG && this.signedMine && this.generated && this.mine[i] < 0) {
      return this._explodeAll(i, 'anti-flag');
    }
    if (state === FLAG && this.zeroTolerance && this.isFlagWrong(i)) {
      return this._explodeAll(i, 'flag');
    }
    return { type: 'mark', index: i, state: state, style: this.flagMarks[i] };
  };

  /**
   * 右键 / 长按循环：
   * 经典：未知 → 旗 → 问号 → 未知
   * 三色旗：未知 → 单雷旗 → 双雷旗 → 三雷旗 → 问号 → 未知
   * 问号标记仍可通过底部「问号」模式独立使用，互不干扰。
   */
  Game.prototype.cycleMark = function (i) {
    if (this.busy || this.isOver()) return { type: 'noop' };
    if (i < 0 || i >= this.N) return { type: 'noop' };
    var cur = this.cells[i];
    if (cur === REVEALED) return { type: 'noop' };
    var next, style = 1;
    if (cur === HIDDEN) next = FLAG;
    else if (cur === FLAG) {
      var s = this.flagStyle(i);
      if (this.flagStyles && s < 3) { next = FLAG; style = s + 1; }
      else { next = this.allowQuestion ? QUESTION : HIDDEN; }
    } else next = HIDDEN;
    return this._applyMark(i, next, style);
  };

  /** 指定标记：'flag' | 'question' | 'none'，可附带 1–3 的旗样式 */
  Game.prototype.setMark = function (i, kind, style) {
    if (this.busy || this.isOver()) return { type: 'noop' };
    if (i < 0 || i >= this.N) return { type: 'noop' };
    if (this.cells[i] === REVEALED) return { type: 'noop' };
    var next = kind === 'flag' ? FLAG : (kind === 'question' ? QUESTION : HIDDEN);
    if (next === QUESTION && !this.allowQuestion) next = FLAG;
    return this._applyMark(i, next, style);
  };

  /* ---------------- 开发者工具（不影响正常玩法） ---------------- */
  /** 根据当前 mine 重算雷颗数、三档分布与雷格数，供开发者改雷后保持统计一致 */
  Game.prototype.devResyncStats = function () {
    var single = 0, double = 0, triple = 0, cells = 0, units = 0;
    var pos = 0, neg = 0;
    for (var i = 0; i < this.N; i++) {
      var v = this.mine[i];
      if (v === 1) single++;
      else if (v === 2) double++;
      else if (v === 3) triple++;
      if (v) { cells++; units += v; }
      if (v > 0) pos++;
      else if (v < 0) neg++;
    }
    this.mineMix = { single: single, double: double, triple: triple };
    this.mineCells = cells;
    this.mines = this.signedMine ? pos - neg : units;
    this.posMines = pos;
    this.negMines = neg;
  };

  /** 把整盘雷替换为给定数组（值 0-3），重算邻接与统计；供开发者查看/排雷/编辑使用 */
  Game.prototype.devApplyMines = function (next) {
    if (this.isOver()) return false;
    if (!next || next.length !== this.N) return false;
    var min = this.signedMine ? -1 : 0;
    var max = this.signedMine ? 1 : (this.multiMine ? 3 : 1);
    for (var i = 0; i < this.N; i++) this.mine[i] = Math.max(min, Math.min(max, next[i] | 0));
    this.adj = Solver.computeAdj(this.mine, this.nb);
    this.devResyncStats();
    if (!this.generated) {
      // 未首击也要让开发者改动立即生效
      this.generated = true;
      this.status = 'playing';
      this.startIndex = -1;
    }
    return true;
  };

  /** 直接设置单格雷数，供开发者左键放雷 / 右键移除共用 */
  Game.prototype.devSetCellMines = function (i, value) {
    if (this.isOver()) return false;
    if (i < 0 || i >= this.N) return false;
    var min = this.signedMine ? -1 : 0;
    var max = this.signedMine ? 1 : (this.multiMine ? 3 : 1);
    var v = Math.max(min, Math.min(max, value | 0));
    if (this.mine[i] === v) return false;
    var next = this.mine.slice();
    next[i] = v;
    return this.devApplyMines(next);
  };

  /** 切换单格雷数：经典 0→1→0；复雷 0→1→2→3→0；正反雷 0→1→-1→0 */
  Game.prototype.devCycleCell = function (i) {
    if (this.isOver()) return false;
    if (i < 0 || i >= this.N) return false;
    if (this.signedMine) {
      var v = this.mine[i];
      return this.devSetCellMines(i, v === 0 ? 1 : (v === 1 ? -1 : 0));
    }
    var max = this.multiMine ? 3 : 1;
    return this.devSetCellMines(i, (this.mine[i] + 1) % (max + 1));
  };

  /** 开发者：给所有未翻开的雷格插旗，三色旗按实际雷数标记；返回插旗数量 */
  Game.prototype.devFlagAllMines = function () {
    if (this.isOver() || !this.generated) return 0;
    var count = 0;
    for (var i = 0; i < this.N; i++) {
      if (!this.mine[i] || this.cells[i] === REVEALED) continue;
      // 正反雷的反雷不能插旗，只给正雷插旗
      if (this.signedMine && this.mine[i] < 0) continue;
      this.cells[i] = FLAG;
      this.flagMarks[i] = Math.max(1, Math.min(3, this.mine[i]));
      count++;
    }
    return count;
  };

  /**
   * 开发者：以「已插旗且判定有效」的格子为雷，翻开其余所有格子。
   * 场上没有有效插旗时不做任何动作；否则未插旗的雷、样式不符的旗都会被视为待翻开格并可能判负。
   * 返回本次翻开的格数（含踩雷格）。
   */
  Game.prototype.devRevealAllSafe = function () {
    if (this.isOver() || !this.generated) return 0;
    var protectedCells = [], validFlags = 0;
    for (var k = 0; k < this.N; k++) {
      protectedCells[k] = this.cells[k] === FLAG && !this.isFlagWrong(k);
      if (protectedCells[k]) validFlags++;
    }
    // 没有任何已确定的雷时不动作，避免把未插旗的雷直接翻开
    if (validFlags === 0) return 0;
    var opened = 0, boom = -1;
    for (var i = 0; i < this.N; i++) {
      if (protectedCells[i] || this.cells[i] === REVEALED) continue;
      this.cells[i] = REVEALED;
      this.flagMarks[i] = 0;
      opened++;
      if (this.mine[i]) {
        // 正反雷反雷翻开即封印，不算踩雷
        if (!(this.signedMine && this.mine[i] < 0) && boom < 0) boom = i;
      } else {
        this.revealedSafe++;
      }
    }
    if (opened === 0) return 0;
    if (boom >= 0) {
      this.boomIndex = boom;
      this.status = 'lost';
      this.stopTimer();
      this.emit('lost', { index: boom });
      return opened;
    }
    if (this.speedMode) this.resetCountdown();
    if (this._checkWin()) this.emit('won', {});
    return opened;
  };

  /** 保留上一盘雷局重开：原样套用雷区，重置所有格子状态后直接进入可玩状态 */
  Game.prototype.replayWithMines = function (mineArr) {
    this.stopTimer();
    this.cells.fill(HIDDEN);
    this.flagMarks.fill(0);
    this.revealedSafe = 0;
    this.boomIndex = -1;
    this.startIndex = -1;
    this.elapsed = 0;
    this.status = 'ready';
    this.generated = false;
    this.allBoom = false;
    this.deadline = 0;
    if (mineArr && mineArr.length === this.N) {
      this.devApplyMines(mineArr);
    }
  };

  /* ---------------- 存档 ---------------- */
  Game.prototype.serialize = function () {
    var mine = '';
    var cells = '';
    var marks = '';
    // 只有正反雷需要 v4 偏移编码（−1→'0', 0→'1', 1→'2'）；其余模式沿用 v3 原样字符
    var shifted = !!this.signedMine;
    for (var i = 0; i < this.N; i++) {
      mine += String(shifted ? this.mine[i] + 1 : this.mine[i]);
      cells += String(this.cells[i]);
      marks += String(this.flagMarks[i]);
    }
    return {
      v: shifted ? 4 : 3,
      key: this.key,
      label: this.label,
      rows: this.rows,
      cols: this.cols,
      mines: this.mines,
      noGuess: this.noGuess,
      guessMode: this.guessMode,
      multiMine: this.multiMine,
      signedMine: this.signedMine,
      posMines: this.posMines,
      negMines: this.negMines,
      hellMode: this.hellMode,
      flagStyles: this.flagStyles,
      zeroTolerance: this.zeroTolerance,
      speedMode: this.speedMode,
      speedSeconds: this.speedSeconds,
      mineMix: this.mineMix,
      mineCells: this.mineCells,
      guessCount: this.guessCount || 0,
      generated: this.generated,
      mine: this.generated ? mine : '',
      cells: cells,
      flagMarks: marks,
      elapsed: Math.round(this.elapsed),
      status: this.status,
      savedAt: Date.now()
    };
  };

  Game.fromSave = function (s) {
    var mix = (s.v >= 2 && s.mineMix) ? s.mineMix : null;
    var g = new Game({
      rows: s.rows, cols: s.cols, mines: s.mines,
      key: s.key, label: s.label, mineMix: mix,
      noGuess: s.noGuess, guessMode: s.guessMode, multiMine: !!s.multiMine,
      signedMine: !!s.signedMine, posMines: s.posMines || 0, negMines: s.negMines || 0,
      hellMode: !!s.hellMode, flagStyles: !!s.flagStyles,
      zeroTolerance: !!s.zeroTolerance, speedMode: !!s.speedMode,
      speedSeconds: s.speedSeconds
    });
    g.guessCount = s.guessCount || 0;
    for (var i = 0; i < g.N; i++) {
      var c = s.cells.charCodeAt(i) - 48;
      g.cells[i] = (c === 1 || c === 2 || c === 3) ? c : 0;
      if (s.v >= 3 && s.flagMarks && s.flagMarks.length === g.N) {
        var fm = s.flagMarks.charCodeAt(i) - 48;
        g.flagMarks[i] = fm >= 1 && fm <= 3 ? fm : 0;
      }
      if (g.cells[i] === REVEALED) g.revealedSafe++;
    }
    if (s.generated) {
      for (var j = 0; j < g.N; j++) {
        g.mine[j] = s.v >= 4
          ? (s.mine.charCodeAt(j) - 49)   // v4: '0'→-1, '1'→0, '2'→1, '3'→2, '4'→3
          : (s.v >= 2 ? (s.mine.charCodeAt(j) - 48) : (s.mine.charCodeAt(j) === 49 ? 1 : 0));
      }
      g.adj = Solver.computeAdj(g.mine, g.nb);
      g.devResyncStats();
      g.generated = true;
      g.status = 'playing';
    } else if (s.v >= 2 && s.mineCells) {
      g.mineCells = s.mineCells;
    }
    g.elapsed = s.elapsed || 0;
    return g;
  };

  root.MSGame = Game;
  if (typeof module === 'object' && module.exports) module.exports = Game;
})(typeof self !== 'undefined' ? self : this);
