/*
 * 雷区文件（.mf）
 * ------------------------------------------------------------
 * JSON 文本，记录尺寸与逐格雷数：
 *   version 1：字符 0~3（经典 / 复雷）
 *   version 2：字符 0~4 映射 −1/0/1/2/3（支持正反雷的反雷 −1）
 */
(function (root) {
  'use strict';

  var FORMAT = 'minesweeper-mf';
  var VERSION = 2;
  var MAX_ROWS = 24;
  var MAX_COLS = 30;

  function fail(message) { throw new Error(message); }

  function serialize(rows, cols, mine) {
    rows = parseInt(rows, 10);
    cols = parseInt(cols, 10);
    if (!(rows >= 1 && rows <= MAX_ROWS) || !(cols >= 1 && cols <= MAX_COLS)) fail('雷区尺寸超出支持范围');
    var n = rows * cols;
    if (!mine || mine.length !== n) fail('雷区数据与尺寸不符');
    var text = '', units = 0, cells = 0;
    var mix = { single: 0, double: 0, triple: 0 };
    for (var i = 0; i < n; i++) {
      var v = mine[i] | 0;
      if (v < -1 || v > 3) fail('单格雷数必须是 −1~3');
      text += String(v + 1); // v2: −1→'0', 0→'1', 1→'2', 2→'3', 3→'4'
      if (v) {
        cells++;
        units += v;
        if (v === 1) mix.single++;
        else if (v === 2) mix.double++;
        else if (v === 3) mix.triple++;
      }
    }
    if (!cells || cells >= n) fail('雷区必须至少有一格雷且保留安全格');
    return JSON.stringify({
      format: FORMAT,
      version: VERSION,
      rows: rows,
      cols: cols,
      mine: text
    });
  }

  function parse(text) {
    var o;
    try { o = JSON.parse(text); } catch (e) { fail('文件不是有效的雷区 JSON'); }
    if (!o || typeof o !== 'object') fail('雷区文件内容无效');
    // .mf 为带标识的专用格式；.json 允许省略 format/version 的简洁写法
    if (o.format && o.format !== FORMAT) fail('不是扫雷雷区文件（.mf / .json）');
    if (o.format && o.version != null && o.version !== 1 && o.version !== VERSION) fail('不支持的雷区版本：' + o.version);
    var rows = parseInt(o.rows, 10), cols = parseInt(o.cols, 10);
    if (!(rows >= 1 && rows <= MAX_ROWS) || !(cols >= 1 && cols <= MAX_COLS)) fail('雷区尺寸超出支持范围');
    var n = rows * cols;
    if (typeof o.mine !== 'string' || o.mine.length !== n) fail('雷区数据与尺寸不符');
    var shifted = o.version === VERSION;
    var mine = new Int8Array(n);
    var mix = { single: 0, double: 0, triple: 0 };
    var units = 0, cells = 0;
    for (var i = 0; i < n; i++) {
      var c = o.mine[i];
      var maxChar = shifted ? '4' : '3';
      if (c < '0' || c > maxChar) fail('雷区包含非法字符');
      var v = c.charCodeAt(0) - (shifted ? 49 : 48);
      mine[i] = v;
      if (v) {
        cells++;
        units += v;
        if (v === 1) mix.single++;
        else if (v === 2) mix.double++;
        else if (v === 3) mix.triple++;
      }
    }
    if (!cells || cells >= n) fail('雷区必须至少有一格雷且保留安全格');
    return { rows: rows, cols: cols, mine: mine, mix: mix, mines: units, mineCells: cells };
  }

  /** 本地时间 YYMMDD-HHmm，用于所有导出文件命名 */
  function stamp(d) {
    d = d || new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate()) +
      '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function filename(rows, cols, cells, multi) {
    var base = 'minefield-' + rows + 'x' + cols + '-' + (cells || 0) + (multi ? '-multi' : '');
    return base + '-' + stamp() + '.mf';
  }

  function download(text, name) {
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  root.MSMineFile = {
    format: FORMAT,
    version: VERSION,
    extension: '.mf',
    serialize: serialize,
    parse: parse,
    filename: filename,
    stamp: stamp,
    download: download
  };
})(typeof window !== 'undefined' ? window : this);
