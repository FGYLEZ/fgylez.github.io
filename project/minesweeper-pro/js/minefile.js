/*
 * 雷区文件（.mf）
 * ------------------------------------------------------------
 * JSON 文本，记录尺寸与逐格雷数（0~3，兼容复雷）：
 * {
 *   "format": "minesweeper-mf",
 *   "version": 1,
 *   "rows": 9,
 *   "cols": 9,
 *   "mine": "0100..."
 * }
 */
(function (root) {
  'use strict';

  var FORMAT = 'minesweeper-mf';
  var VERSION = 1;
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
      if (v < 0 || v > 3) fail('单格雷数必须是 0~3');
      text += String(v);
      if (v) {
        cells++;
        units += v;
        if (v === 1) mix.single++;
        else if (v === 2) mix.double++;
        else mix.triple++;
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
    try { o = JSON.parse(text); } catch (e) { fail('文件不是有效的 .mf JSON'); }
    if (!o || typeof o !== 'object') fail('雷区文件内容无效');
    if (o.format !== FORMAT) fail('不是扫雷雷区文件（.mf）');
    if (o.version !== VERSION) fail('不支持的 .mf 版本：' + o.version);
    var rows = parseInt(o.rows, 10), cols = parseInt(o.cols, 10);
    if (!(rows >= 1 && rows <= MAX_ROWS) || !(cols >= 1 && cols <= MAX_COLS)) fail('雷区尺寸超出支持范围');
    var n = rows * cols;
    if (typeof o.mine !== 'string' || o.mine.length !== n) fail('雷区数据与尺寸不符');
    var mine = new Uint8Array(n);
    var mix = { single: 0, double: 0, triple: 0 };
    var units = 0, cells = 0;
    for (var i = 0; i < n; i++) {
      var c = o.mine[i];
      if (c < '0' || c > '3') fail('雷区包含非法字符');
      var v = c.charCodeAt(0) - 48;
      mine[i] = v;
      if (v) {
        cells++;
        units += v;
        if (v === 1) mix.single++;
        else if (v === 2) mix.double++;
        else mix.triple++;
      }
    }
    if (!cells || cells >= n) fail('雷区必须至少有一格雷且保留安全格');
    return { rows: rows, cols: cols, mine: mine, mix: mix, mines: units, mineCells: cells };
  }

  function filename(rows, cols, cells, multi) {
    return 'minefield-' + rows + 'x' + cols + '-' + cells + (multi ? '-multi' : '') + '.mf';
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
    download: download
  };
})(typeof window !== 'undefined' ? window : this);
