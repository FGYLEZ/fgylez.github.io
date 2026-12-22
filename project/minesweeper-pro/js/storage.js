/*
 * 本地持久化（localStorage）
 * ------------------------------------------------------------
 * ms.settings  设置
 * ms.save      进行中的对局存档（单槽位）
 * ms.stats     按难度分桶的统计与排行榜
 */
(function (root) {
  'use strict';

  var KEY_SETTINGS = 'ms.settings';
  var KEY_SAVE = 'ms.save';
  var KEY_CHALLENGE = 'ms.challenge';
  var KEY_STATS = 'ms.stats';
  var KEY_GUIDE = 'ms.guide';
  var RECORD_LIMIT = 10;

  var DEFAULT_SETTINGS = {
    sound: true,
    vibrate: true,
    noGuess: false,
    guessMode: false,     // 纯猜模式：优化布局让必须猜的格子更多
    multiMine: false,     // 复雷模式：一格最多 3 雷，数字为八格雷数之和
    signedMine: false,    // 正反雷：正雷 +1 / 反雷 -1，数字为有符号和
    zeroTolerance: false, // 插旗 0 容错：插错旗立即全雷爆炸
    speedMode: false,     // 速战速决：开局倒计时，翻开安全格重置
    speedSeconds: 20,     // 倒计时长度：10 / 20 / 30
    hellMode: false,      // 地狱模式：强制三色旗 + 零容错 + 20 秒速战
    marks: true,          // 是否启用「问号」标记
    showWinRate: true,    // 对局页底部显示本局胜率
    autoFlag: false,      // 自动插旗：翻开后标记逻辑必然的雷
    infiniteMode: false,  // 闯关模式：逐关递增雷数（内部沿用 infiniteMode 键名）
    theme: 'auto',        // auto | light | dark
    skin: 'default',      // default | glass：界面材质，独立于明暗主题
    devMode: false,       // 开发者模式：连点版本号解锁，解锁后可关闭
    difficulty: 'easy',
    custom: { rows: 12, cols: 12, mines: 20, single: 10, double: 5, triple: 0, posMines: 26, negMines: 6 }
  };

  function read(key, fallback) {
    try {
      var raw = root.localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      root.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function remove(key) {
    try { root.localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  /* ---------------- 设置 ---------------- */
  function loadSettings() {
    var s = read(KEY_SETTINGS, null);
    var out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    if (s && typeof s === 'object') {
      Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
        if (typeof s[k] === typeof DEFAULT_SETTINGS[k]) out[k] = s[k];
      });
      if ([10, 20, 30].indexOf(out.speedSeconds) < 0) out.speedSeconds = 20;
      if (['default', 'glass'].indexOf(out.skin) < 0) out.skin = 'default';
      // 复雷与插旗 0 容错互斥；地狱模式自身包含零容错，不受此限
      if (out.multiMine && out.zeroTolerance && !out.hellMode) out.zeroTolerance = false;
      // 正反雷与复雷、地狱互斥；同时出现时保留后者
      if (out.signedMine && (out.multiMine || out.hellMode)) out.signedMine = false;
      if (s.custom && typeof s.custom === 'object') {
        var cm = clampInt(s.custom.mines, 1, 719, 20);
        var t = Math.floor(cm / 12), d = Math.floor((cm - 3 * t) / 4), sg = cm - 3 * t - 2 * d;
        var posDef = Math.max(2, Math.round(cm * 1.28)), negDef = Math.max(1, posDef - cm);
        out.custom = {
          rows: clampInt(s.custom.rows, 1, 24, 12),
          cols: clampInt(s.custom.cols, 1, 30, 12),
          mines: cm,
          single: clampInt(s.custom.single, 0, 719, sg),
          double: clampInt(s.custom.double, 0, 719, d),
          triple: clampInt(s.custom.triple, 0, 719, t),
          posMines: clampInt(s.custom.posMines, 1, 719, posDef),
          negMines: clampInt(s.custom.negMines, 1, 719, negDef)
        };
      }
    }
    return out;
  }

  function saveSettings(s) { return write(KEY_SETTINGS, s); }

  function clampInt(v, min, max, dflt) {
    var n = parseInt(v, 10);
    if (isNaN(n)) return dflt;
    return Math.min(max, Math.max(min, n));
  }

  /* ---------------- 存档 ---------------- */
  function loadSave() {
    var s = read(KEY_SAVE, null);
    if (!s || typeof s !== 'object') return null;
    if (s.v !== 1 && s.v !== 2 && s.v !== 3 && s.v !== 4) return null;
    if (!(s.rows > 0 && s.cols > 0 && s.mines > 0)) return null;
    var N = s.rows * s.cols;
    if (typeof s.cells !== 'string' || s.cells.length !== N) return null;
    if (s.generated && (typeof s.mine !== 'string' || s.mine.length !== N)) return null;
    if (s.status !== 'playing' && s.status !== 'ready') return null;
    return s;
  }

  function setSave(obj) { return write(KEY_SAVE, obj); }
  function clearSave() { remove(KEY_SAVE); }
  function saveChallenge(meta) { return write(KEY_CHALLENGE, meta); }
  function loadChallenge() { return read(KEY_CHALLENGE); }
  function clearChallenge() { remove(KEY_CHALLENGE); }

  /* ---------------- 统计 ---------------- */
  function emptyBucket() {
    return {
      played: 0,
      wins: 0,
      losses: 0,
      streak: 0,        // >0 连胜中；<0 连败中
      maxWin: 0,
      maxLoss: 0,
      maxLevel: 0,      // 闯关模式最高关卡
      best: null,       // 最佳用时（毫秒）
      records: []       // [{t, at, ng}] 按用时升序
    };
  }

  function loadStats() {
    var s = read(KEY_STATS, null);
    return (s && typeof s === 'object') ? s : {};
  }

  function saveStats(s) { return write(KEY_STATS, s); }

  function getBucket(key) {
    var all = loadStats();
    var b = all[key];
    if (!b || typeof b !== 'object') return emptyBucket();
    var out = emptyBucket();
    ['played', 'wins', 'losses', 'streak', 'maxWin', 'maxLoss', 'maxLevel'].forEach(function (k) {
      var n = parseInt(b[k], 10);
      out[k] = isNaN(n) ? 0 : n;
    });
    out.best = (typeof b.best === 'number' && b.best > 0) ? b.best : null;
    out.records = Array.isArray(b.records) ? b.records.filter(function (r) {
      return r && typeof r.t === 'number' && r.t > 0;
    }).slice(0, RECORD_LIMIT) : [];
    return out;
  }

  function getAllBuckets() {
    var all = loadStats();
    var out = {};
    Object.keys(all).forEach(function (k) { out[k] = getBucket(k); });
    return out;
  }

  /** 记录一局结果，返回 {bucket, isBest, rank} */
  function recordResult(o) {
    var all = loadStats();
    var b = getBucket(o.key);
    b.played++;
    var isBest = false;
    var rank = -1;
    if (o.level && o.level > b.maxLevel) b.maxLevel = o.level;
    if (o.win) {
      b.wins++;
      b.streak = b.streak > 0 ? b.streak + 1 : 1;
      if (b.streak > b.maxWin) b.maxWin = b.streak;
      // 闯关序列记录由 recordChallengeRun 统一写入，这里不再逐关入榜
      if (o.rankRecord !== false) {
        if (b.best == null || o.timeMs < b.best) { b.best = o.timeMs; isBest = true; }
        var rec = {
          t: o.timeMs, at: o.at || Date.now(),
          ng: !!o.noGuess, gm: !!o.guessMode, mm: !!o.multiMine, sm: !!o.signedMine,
          zt: !!o.zeroTolerance, sp: !!o.speedMode, hm: !!o.hellMode,
          lv: o.level || 0
        };
        b.records.push(rec);
        b.records.sort(function (x, y) { return x.t - y.t || x.at - y.at; });
        if (b.records.length > RECORD_LIMIT) b.records.length = RECORD_LIMIT;
        rank = b.records.indexOf(rec) + 1;
      }
    } else {
      b.losses++;
      b.streak = b.streak < 0 ? b.streak - 1 : -1;
      if (-b.streak > b.maxLoss) b.maxLoss = -b.streak;
    }
    all[o.key] = b;
    saveStats(all);
    return { bucket: b, isBest: isBest, rank: rank };
  }

  /** 记录一条闯关序列：只保留最高关卡与总用时 */
  function recordChallengeRun(o) {
    var all = loadStats();
    var b = getBucket(o.key);
    var lv = Math.max(0, o.level || 0);
    if (lv > b.maxLevel) b.maxLevel = lv;
    if (lv > 0) {
      var run = o.run || '';
      var existing = null;
      for (var i = 0; i < b.records.length; i++) {
        if (run && b.records[i].run === run) { existing = b.records[i]; break; }
      }
      if (existing) {
        existing.lv = Math.max(existing.lv || 0, lv);
        existing.t = Math.max(0, o.timeMs || 0);
        existing.at = o.at || Date.now();
      } else {
        b.records.push({ t: Math.max(0, o.timeMs || 0), at: o.at || Date.now(), lv: lv, run: run });
      }
      b.records.sort(function (x, y) { return (y.lv || 0) - (x.lv || 0) || x.t - y.t; });
      if (b.records.length > RECORD_LIMIT) b.records.length = RECORD_LIMIT;
    }
    all[o.key] = b;
    saveStats(all);
    return b;
  }

  /** 按当前展示顺序的索引删除指定记录 */
  function deleteRecords(key, indices) {
    var all = loadStats();
    var b = getBucket(key);
    var drop = {};
    (indices || []).forEach(function (i) { drop[Number(i)] = true; });
    b.records = b.records.filter(function (_, i) { return !drop[i]; });
    all[key] = b;
    saveStats(all);
    return b;
  }

  function clearStats(key) {
    var all = loadStats();
    if (key) { delete all[key]; } else { all = {}; }
    saveStats(all);
  }

  function clearAll() {
    remove(KEY_SETTINGS);
    remove(KEY_SAVE);
    remove(KEY_STATS);
    remove(KEY_GUIDE);
  }

  /* ---------------- 新手引导 ---------------- */
  function guideSeen() {
    try { return root.localStorage.getItem(KEY_GUIDE) === '1'; } catch (e) { return true; }
  }
  function markGuideSeen() {
    try { root.localStorage.setItem(KEY_GUIDE, '1'); } catch (e) { /* ignore */ }
  }

  root.MSStore = {
    RECORD_LIMIT: RECORD_LIMIT,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    clampInt: clampInt,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    loadSave: loadSave,
    setSave: setSave,
    clearSave: clearSave,
    saveChallenge: saveChallenge,
    loadChallenge: loadChallenge,
    clearChallenge: clearChallenge,
    loadStats: loadStats,
    saveStats: saveStats,
    getBucket: getBucket,
    getAllBuckets: getAllBuckets,
    recordResult: recordResult,
    recordChallengeRun: recordChallengeRun,
    deleteRecords: deleteRecords,
    clearStats: clearStats,
    clearAll: clearAll,
    guideSeen: guideSeen,
    markGuideSeen: markGuideSeen
  };
})(typeof self !== 'undefined' ? self : this);
