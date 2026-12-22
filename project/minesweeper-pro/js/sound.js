/*
 * 音效（WebAudio 实时合成，零外部资源）
 */
(function (root) {
  'use strict';

  var ctx = null;
  var master = null;
  var enabled = true;
  var noiseBuf = null;

  function ensureCtx() {
    if (ctx) return ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      // 预生成 1 秒白噪声
      var len = ctx.sampleRate;
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = noiseBuf.getChannelData(0);
      for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  function resume() {
    var c = ensureCtx();
    if (c && c.state === 'suspended') {
      try { c.resume(); } catch (e) { /* ignore */ }
    }
  }

  /** 单音：频率、时长、波形、音量、延迟、终点频率（滑音） */
  function tone(freq, dur, type, vol, delay, slideTo) {
    var c = ensureCtx();
    if (!c) return;
    var t0 = c.currentTime + (delay || 0);
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.2, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** 噪声脉冲（爆炸） */
  function noise(dur, vol, delay, lowpass) {
    var c = ensureCtx();
    if (!c || !noiseBuf) return;
    var t0 = c.currentTime + (delay || 0);
    var src = c.createBufferSource();
    src.buffer = noiseBuf;
    var filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(lowpass || 900, t0);
    filter.frequency.exponentialRampToValueAtTime(90, t0 + dur);
    var g = c.createGain();
    g.gain.setValueAtTime(vol || 0.4, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  var SOUNDS = {
    tap: function () { tone(520, 0.05, 'sine', 0.08); },
    reveal: function () { tone(660, 0.07, 'triangle', 0.14, 0, 880); },
    flood: function () { tone(520, 0.09, 'triangle', 0.12, 0, 780); tone(700, 0.09, 'triangle', 0.1, 0.05, 980); },
    flag: function () { tone(880, 0.06, 'square', 0.07); tone(1180, 0.08, 'square', 0.06, 0.05); },
    unflag: function () { tone(700, 0.06, 'square', 0.06); tone(500, 0.07, 'square', 0.05, 0.05); },
    question: function () { tone(600, 0.08, 'sine', 0.12, 0, 760); },
    seal: function () {
      tone(920, 0.14, 'sine', 0.13, 0, 620);
      tone(620, 0.2, 'triangle', 0.11, 0.07, 380);
      tone(1180, 0.16, 'sine', 0.06, 0.12);
    },
    error: function () { tone(200, 0.09, 'sawtooth', 0.07); },
    boom: function () { noise(0.55, 0.55, 0, 1200); tone(120, 0.45, 'sawtooth', 0.25, 0, 40); },
    win: function () {
      [523, 659, 784, 1047].forEach(function (f, i) { tone(f, 0.22, 'triangle', 0.16, i * 0.09); });
    },
    record: function () {
      [659, 784, 988, 1319, 1568].forEach(function (f, i) { tone(f, 0.26, 'sine', 0.16, i * 0.08); });
    },
    lose: function () {
      tone(392, 0.18, 'triangle', 0.14);
      tone(311, 0.2, 'triangle', 0.14, 0.14);
      tone(233, 0.32, 'triangle', 0.14, 0.3);
    },
    start: function () { tone(440, 0.07, 'sine', 0.12); tone(660, 0.1, 'sine', 0.12, 0.06); },
    save: function () { tone(740, 0.06, 'sine', 0.1); tone(990, 0.09, 'sine', 0.1, 0.06); },
    sheet: function () { tone(480, 0.06, 'sine', 0.07, 0, 620); }
  };

  function play(name) {
    if (!enabled) return;
    var fn = SOUNDS[name];
    if (!fn) return;
    try {
      resume();
      fn();
    } catch (e) { /* 音频失败不影响游戏 */ }
  }

  function setEnabled(v) { enabled = !!v; }
  function isEnabled() { return enabled; }

  /** 震动反馈（仅部分移动端支持） */
  function vibrate(pattern, on) {
    if (!on) return;
    try {
      if (root.navigator && root.navigator.vibrate) root.navigator.vibrate(pattern);
    } catch (e) { /* ignore */ }
  }

  root.MSSound = { play: play, setEnabled: setEnabled, isEnabled: isEnabled, vibrate: vibrate, resume: resume };
})(typeof self !== 'undefined' ? self : this);
