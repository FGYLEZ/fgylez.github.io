/*
 * 统计数据文件（.srd）
 * SRD2：JSON → 校验封装 → UTF-8 Base64 → 盐值派生密钥流 XOR → 反转 → 逐字符轮转 → Base64
 * 文件头携带盐值，导入时反向还原并校验完整性；兼容旧 SRD1 格式。
 */
(function (root) {
  'use strict';

  var P1 = 'SRD1:';
  var P2 = 'SRD2:';
  var KEY = 'MinesweeperPro-Stats-Dat';

  function fail(msg) { throw new Error(msg); }

  function hash(str) {
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = ((h1 ^ c) * 0x01000193) >>> 0;
      h2 = ((h2 + c + (h2 << 6) + (h2 >>> 2)) >>> 0);
    }
    return ((h1 ^ h2) >>> 0).toString(36);
  }

  function toBase64(str) {
    return root.btoa(unescape(encodeURIComponent(str)));
  }
  function fromBase64(str) {
    return decodeURIComponent(escape(root.atob(str)));
  }

  function xorLegacy(str) {
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var k = KEY.charCodeAt(i % KEY.length) ^ (i * 7 & 0xff);
      out += String.fromCharCode(str.charCodeAt(i) ^ k);
    }
    return out;
  }
  function reverse(str) {
    var out = '';
    for (var i = str.length - 1; i >= 0; i--) out += str[i];
    return out;
  }

  function xorStream(str, salt) {
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var k = parseInt(hash(KEY + '|' + salt + '|' + i).slice(0, 6), 36) & 0xff;
      out += String.fromCharCode(str.charCodeAt(i) ^ k);
    }
    return out;
  }
  function rotate(str, n) {
    var out = '';
    for (var i = 0; i < str.length; i++) out += String.fromCharCode((str.charCodeAt(i) + n) & 0xff);
    return out;
  }

  function encode(obj) {
    var json = JSON.stringify(obj);
    var salt = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    var wrap = JSON.stringify({ v: 2, at: Date.now(), salt: salt, sum: hash(json + salt), data: obj });
    var inner = toBase64(wrap);
    var enc = root.btoa(rotate(reverse(xorStream(inner, salt)), 11));
    return P2 + root.btoa(salt) + ':' + enc;
  }

  function decodeV1(text) {
    var payload;
    try { payload = fromBase64(xorLegacy(reverse(root.atob(text.slice(P1.length))))); }
    catch (e) { fail('统计文件已损坏'); }
    var wrap;
    try { wrap = JSON.parse(payload); } catch (e) { fail('统计文件格式错误'); }
    if (!wrap || wrap.v !== 1 || !wrap.data || typeof wrap.data !== 'object') fail('统计文件版本不支持');
    var json = JSON.stringify(wrap.data);
    if (hash(json) !== wrap.sum) fail('统计文件校验失败，可能已被修改');
    return wrap.data;
  }

  function decodeV2(text) {
    var parts = text.slice(P2.length).split(':');
    if (parts.length !== 2) fail('统计文件头不完整');
    var salt, inner;
    try {
      salt = root.atob(parts[0]);
      inner = fromBase64(xorStream(reverse(rotate(root.atob(parts[1]), -11)), salt));
    } catch (e) { fail('统计文件已损坏'); }
    var wrap;
    try { wrap = JSON.parse(inner); } catch (e) { fail('统计文件格式错误'); }
    if (!wrap || wrap.v !== 2 || !wrap.data || typeof wrap.data !== 'object') fail('统计文件版本不支持');
    var json = JSON.stringify(wrap.data);
    if (hash(json + salt) !== wrap.sum) fail('统计文件校验失败，可能已被修改');
    return wrap.data;
  }

  function decode(text) {
    text = String(text || '').trim();
    if (text.indexOf(P2) === 0) return decodeV2(text);
    if (text.indexOf(P1) === 0) return decodeV1(text);
    fail('不是有效的 .srd 统计文件');
  }

  root.MSStatsFile = { encode: encode, decode: decode, version: 2 };
})(typeof window !== 'undefined' ? window : this);
