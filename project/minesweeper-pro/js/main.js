/*
 * 启动入口：全局兜底错误处理 + 版本信息
 */
(function () {
  'use strict';

  window.MS_VERSION = '1.4.2';

  function report(msg) {
    try {
      var host = document.getElementById('toasts');
      if (!host) return;
      var el = document.createElement('div');
      el.className = 'm-toast';
      el.textContent = '发生异常：' + msg;
      host.appendChild(el);
      setTimeout(function () {
        el.classList.add('is-out');
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
      }, 3000);
    } catch (e) { /* ignore */ }
  }

  window.addEventListener('error', function (e) {
    if (!e || !e.message) return;
    // 浏览器在 ResizeObserver 回调 churn 时会抛出这条无害通知，
    // 运行时已用宏任务合并刷新，这里避免再把系统提示弹给用户。
    if (/ResizeObserver loop/.test(e.message)) return;
    report(e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    report((r && r.message) ? r.message : String(r));
  });

  // localStorage 不可用时给出提示（隐私模式等）
  try {
    var k = '__ms_probe__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
  } catch (e) {
    window.addEventListener('DOMContentLoaded', function () {
      report('当前浏览器禁用了本地存储，存档与统计将无法保存');
    });
  }
})();
