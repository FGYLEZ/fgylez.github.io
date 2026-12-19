/*! Qyin Liquid Glass 2.0.0 | Copyright (c) 2026 Qyin24 | MIT */
(function (q) {
  'use strict';
  /**
   * 玻璃标签：给 HUD / 胜率这类静态信息胶囊加上与按钮同款的按压、拖动镜片反馈。
   * 与 button 不同，标签没有点击行为，也不做背景采样（canvas），
   * 只复用宿主已有的玻璃背景，按压时通过 CSS 变量让镜片与内容一起位移。
   */
  q.register('label', function (m) {
    var el = m.el;
    q.host(m, el);
    m.mark(el, 'qg-label');

    var press = new q.Press(m.spring);
    var lens = q.layer(m, 'qg-lens qg-label');
    var glyphs = [];
    var initial = ['--qg-tx', '--qg-ty', '--qg-scale'].map(function (k) {
      return [k, el.style.getPropertyValue(k), el.style.getPropertyPriority(k)];
    });

    Array.prototype.slice.call(el.children).forEach(function (node) {
      if (node === lens || node.classList.contains('qg-lens')) return;
      if (!node.hasAttribute('data-qg-glyph')) {
        node.setAttribute('data-qg-glyph', '');
        glyphs.push(node);
      }
    });

    q.gesture(m, el, {
      start: function () { press.touch(m.cfg.reduced); },
      move: function (e, p, dx, dy) {
        press.move(dx, dy, el.getBoundingClientRect().width, m.cfg);
      },
      end: function () { press.lift(false, m.cfg); }
    });

    m.step = function () { press.step(m.cfg); };
    m.pending = function () { return press.wait; };
    m.paint = function () {
      var w = el.clientWidth, h = el.clientHeight;
      var t = press.geometry(m.cfg);
      var dx = w * t.x, dy = w * t.y;
      el.style.setProperty('--qg-tx', dx + 'px');
      el.style.setProperty('--qg-ty', dy + 'px');
      el.style.setProperty('--qg-scale', String(t.mark));
      lens.style.width = w + 'px';
      lens.style.height = h + 'px';
      lens.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(' + t.sx + ',' + t.sy + ')';
      lens.style.setProperty('--qg-heat', String(press.p.x * 0.55));
      lens.style.setProperty('--qg-hotx', (50 + 42 * t.x * 4) + '%');
      lens.style.setProperty('--qg-hoty', (50 + 42 * t.y * 4) + '%');
      lens.style.setProperty('--qg-angle', (145 + 30 * (t.x - t.y)) + 'deg');
    };

    m.undo(function () {
      glyphs.forEach(function (node) { node.removeAttribute('data-qg-glyph'); });
      initial.forEach(function (rec) { el.style.setProperty(rec[0], rec[1], rec[2]); });
    });
  });
})(window.QyinGlass);
