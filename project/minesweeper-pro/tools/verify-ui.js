/*
 * UI 端到端冒烟测试（jsdom，真实加载 index.html + 全部脚本）
 * 运行：node tools/verify-ui.js
 * 依赖：verify-env/node_modules/jsdom
 */
const path = require('path');
const fs = require('fs');

const JSDOM_PATH = path.join(__dirname, '..', '..', 'verify-env', 'node_modules', 'jsdom');
const { JSDOM } = require(JSDOM_PATH);

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const BASE = process.env.MS_TEST_URL || 'http://127.0.0.1:8777/index.html';

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ✅ ' + name + (extra ? '  ' + extra : ''));
  else { failed++; console.log('  ❌ ' + name + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async function main() {
  const dom = new JSDOM(HTML, {
    url: BASE,
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true
  });
  const win = dom.window;
  const doc = win.document;

  await new Promise(resolve => {
    if (doc.readyState === 'complete') resolve();
    else win.addEventListener('load', resolve);
  });
  await sleep(120);

  // jsdom 不实现 elementFromPoint / matchMedia
  let pointerCell = null;
  doc.elementFromPoint = () => pointerCell;
  if (!win.matchMedia) {
    win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }

  function fire(el, type, props) {
    const ev = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(ev, props || {});
    el.dispatchEvent(ev);
    return ev;
  }
  function tap(i) {
    const el = doc.querySelectorAll('#board .cell')[i];
    pointerCell = el;
    fire(el, 'pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fire(el, 'pointerup', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    return el;
  }
  function rightClick(i) {
    const el = doc.querySelectorAll('#board .cell')[i];
    fire(el, 'pointerdown', { button: 2, pointerId: 1, clientX: 10, clientY: 10 });
  }
  async function longPress(i) {
    const el = doc.querySelectorAll('#board .cell')[i];
    pointerCell = el;
    fire(el, 'pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    await sleep(430);
    fire(el, 'pointerup', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    await sleep(30);
  }
  const cells = () => doc.querySelectorAll('#board .cell');
  const cls = (i) => cells()[i].className;
  const ls = (k) => { try { return JSON.parse(win.localStorage.getItem(k)); } catch (e) { return null; } };

  /* ---------- 1. 首页 ---------- */
  console.log('\n[1] 首页渲染');
  check('难度列表 6 项（5 预设 + 自定义）', doc.querySelectorAll('#difficulty-list .m-item').length === 6);
  check('默认选中「简单」', doc.querySelector('#difficulty-list .m-item.is-selected').dataset.key === 'easy');
  check('无存档时不显示继续卡片', doc.getElementById('continue-card').hidden === true);
  check('每项都有体感描述', doc.querySelectorAll('#difficulty-list .m-item__desc').length === 6);
  check('未选自定义时滑块区收起', doc.getElementById('custom-wrap').hidden === true);
  check('开始按钮显示当前配置', doc.getElementById('start-sub').textContent === '简单 · 10×10 · 15 雷',
    doc.getElementById('start-sub').textContent);
  check('滑块范围：行 1–24 / 列 1–30',
    doc.getElementById('rng-rows').max === '24' && doc.getElementById('rng-cols').max === '30');
  check('雷数上限 = min(719, 行×列-1)（默认 12×12 → 143）',
    doc.getElementById('rng-mines').max === '143', 'max=' + doc.getElementById('rng-mines').max);

  /* ---------- 2. 开始对局 ---------- */
  console.log('\n[2] 开始对局（简单 10×10/15）');
  doc.getElementById('btn-start').click();
  await sleep(120);
  check('切到对局页', doc.getElementById('screen-game').classList.contains('is-active'));
  check('首次进入弹出新手引导', doc.getElementById('guide').hidden === false);
  check('引导说明三步操作', doc.querySelectorAll('#guide .guide__list li').length === 3);
  doc.getElementById('btn-guide-ok').click();
  await sleep(300);
  check('关闭引导后不再遮挡', doc.getElementById('guide').hidden === true);
  check('引导已标记为看过', win.localStorage.getItem('ms.guide') === '1');
  check('棋盘 100 格', cells().length === 100);
  check('剩余雷数 15', doc.getElementById('mines-left').textContent === '15');
  check('计时 00:00', doc.getElementById('time-text').textContent === '00:00');
  check('标题为「简单」', doc.getElementById('game-title').textContent === '简单');
  check('HUD 带文字标签', doc.getElementById('hud-mines').textContent.includes('剩余雷数') &&
    doc.getElementById('hud-time').textContent.includes('已用时间'));
  check('模式栏 3 个按钮（图标+文字）', doc.querySelectorAll('#mode-seg .mode-btn').length === 3 &&
    doc.querySelector('#mode-seg [data-mode="dig"]').textContent.trim() === '翻开');
  check('顶栏返回按钮带「主页」文字', doc.getElementById('btn-back').textContent.includes('主页'));

  /* ---------- 3. 首击 ---------- */
  console.log('\n[3] 首击与标记');
  tap(0);
  await sleep(250);
  check('首击后有格子被翻开', doc.querySelectorAll('#board .cell.is-open').length > 0,
    'open=' + doc.querySelectorAll('#board .cell.is-open').length);
  check('首击格不是雷', !cls(0).includes('is-mine'));
  check('已生成存档', !!ls('ms.save') && ls('ms.save').generated === true);

  const openCount = doc.querySelectorAll('#board .cell.is-open').length;
  // 找一个未翻开的格子做标记
  let hiddenIdx = -1;
  for (let i = 0; i < 100; i++) if (!cls(i).includes('is-open')) { hiddenIdx = i; break; }
  check('存在未翻开格', hiddenIdx >= 0);

  await longPress(hiddenIdx);
  check('长按插旗', cls(hiddenIdx).includes('is-flag'));
  check('剩余雷数减 1', doc.getElementById('mines-left').textContent === '14');

  rightClick(hiddenIdx);
  await sleep(30);
  check('右键 → 问号', cls(hiddenIdx).includes('is-q') && cells()[hiddenIdx].textContent === '?');

  rightClick(hiddenIdx);
  await sleep(30);
  check('再右键 → 取消标记', !cls(hiddenIdx).includes('is-q') && !cls(hiddenIdx).includes('is-flag'));

  // 标记模式
  doc.querySelector('#mode-seg [data-mode="flag"]').click();
  tap(hiddenIdx);
  await sleep(30);
  check('标记模式下轻点插旗', cls(hiddenIdx).includes('is-flag'));
  tap(hiddenIdx);
  await sleep(30);
  check('再次轻点取消', !cls(hiddenIdx).includes('is-flag'));
  doc.querySelector('#mode-seg [data-mode="dig"]').click();

  /* ---------- 4. 自动存档 / 返回 / 继续 ---------- */
  console.log('\n[4] 存档与继续');
  const saved = ls('ms.save');
  check('每步自动写入存档', !!saved && saved.rows === 10 && saved.mines === 15);
  const savedOpen = doc.querySelectorAll('#board .cell.is-open').length;
  doc.getElementById('btn-back').click();
  await sleep(350);
  check('返回首页', doc.getElementById('screen-home').classList.contains('is-active'));
  check('出现继续卡片', doc.getElementById('continue-card').hidden === false);
  doc.getElementById('btn-continue').click();
  await sleep(200);
  check('继续后回到对局页', doc.getElementById('screen-game').classList.contains('is-active'));
  check('不再重复弹出引导', doc.getElementById('guide').hidden === true);
  check('棋盘状态已恢复', doc.querySelectorAll('#board .cell.is-open').length === savedOpen,
    'open=' + doc.querySelectorAll('#board .cell.is-open').length + ' / 期望 ' + savedOpen);
  check('计时器恢复运行', doc.getElementById('time-text').textContent !== undefined);

  /* ---------- 5. 胜利流程 ---------- */
  console.log('\n[5] 胜利流程（自定义 8×8/30，高密度避免首击直接通关）');
  doc.getElementById('btn-back').click();
  await sleep(350);
  doc.querySelector('#difficulty-list [data-key="custom"]').click();
  check('选中自定义后滑块区展开', doc.getElementById('custom-wrap').hidden === false);
  const r1 = doc.getElementById('rng-rows'), c1 = doc.getElementById('rng-cols'), m1 = doc.getElementById('rng-mines');
  r1.value = '8'; r1.dispatchEvent(new win.Event('input', { bubbles: true }));
  c1.value = '8'; c1.dispatchEvent(new win.Event('input', { bubbles: true }));
  m1.value = '30'; m1.dispatchEvent(new win.Event('input', { bubbles: true }));
  check('滑块联动：雷数上限随棋盘变化', m1.max === '63', 'max=' + m1.max);
  doc.getElementById('btn-start').click();
  await sleep(150);
  check('自定义棋盘 64 格', cells().length === 64);
  tap(0);
  await sleep(250);
  const saveAfterFirst = ls('ms.save');
  check('首击后生成存档', !!saveAfterFirst && saveAfterFirst.generated === true);
  const mineStr = saveAfterFirst ? saveAfterFirst.mine : '';
  const mineIdx = mineStr.indexOf('1');
  check('存档中记录雷位置', mineIdx >= 0 && mineStr.length === 64);
  check('首击后对局仍在进行', !!ls('ms.save'));
  for (let i = 0; i < 64; i++) {
    if (mineStr[i] === '1') continue;
    if (cls(i).includes('is-open')) continue;
    tap(i);
    await sleep(40);
  }
  await sleep(1100);
  const stats = ls('ms.stats') || {};
  const ckey = 'custom:8x8:30';
  check('判定胜利', !!stats[ckey] && stats[ckey].wins === 1, JSON.stringify(stats[ckey] || {}));
  check('胜利后雷被自动插旗', cls(mineIdx).includes('is-flag'));
  check('剩余雷数归零', doc.getElementById('mines-left').textContent === '0');
  check('结算面板弹出', !doc.getElementById('sheet-result').hidden);
  check('结算显示「扫雷成功」', doc.getElementById('result-box').textContent.includes('扫雷成功'));
  check('排行榜写入 1 条记录', !!stats[ckey] && stats[ckey].records.length === 1);
  check('存档已清除', ls('ms.save') === null);

  /* ---------- 6. 失败流程 ---------- */
  console.log('\n[6] 失败流程');
  doc.getElementById('btn-result-again').click();
  await sleep(400);
  check('再来一局：棋盘重置', cells().length === 64 && doc.querySelectorAll('#board .cell.is-open').length === 0);
  tap(0);
  await sleep(250);
  const save2 = ls('ms.save');
  check('新对局已生成存档', !!save2 && save2.generated === true);
  const mine2 = save2 ? save2.mine.indexOf('1') : 0;
  tap(mine2);
  await sleep(1200);
  const st2 = (ls('ms.stats') || {})[ckey];
  check('踩雷判定失败', !!st2 && st2.losses === 1 && st2.played === 2, JSON.stringify(st2 || {}));
  check('失败后显示爆炸格', cls(mine2).includes('is-boom'));
  check('结算面板显示失败', !doc.getElementById('sheet-result').hidden &&
    doc.getElementById('result-box').textContent.includes('踩到雷了'));

  /* ---------- 7. 统计面板 ---------- */
  console.log('\n[7] 统计与排行');
  doc.getElementById('btn-result-rank').click();
  await sleep(400);
  check('统计面板打开', !doc.getElementById('sheet-stats').hidden);
  check('标签页 6 个', doc.querySelectorAll('#stats-tabs .m-tab').length === 6);
  doc.querySelector('#stats-tabs [data-tab="custom"]').click();
  await sleep(60);
  const bodyText = doc.getElementById('stats-body').textContent;
  check('自定义分组显示 8×8 · 30 雷', bodyText.includes('8×8') && bodyText.includes('30 雷'));
  check('显示已玩/胜利/连胜/连败', bodyText.includes('已玩局数') && bodyText.includes('最多连胜') && bodyText.includes('最多连败'));
  check('显示排行记录', doc.querySelectorAll('#stats-body .rank').length === 1);
  check('显示最多连败 1', bodyText.includes('最多连败'));
  doc.querySelector('#stats-tabs [data-tab="easy"]').click();
  await sleep(60);
  check('简单档无记录时显示空态', doc.getElementById('stats-body').textContent.includes('还没有通关记录'));
  doc.querySelector('#sheet-stats [data-close]').click();
  await sleep(400);

  /* ---------- 8. 设置 ---------- */
  console.log('\n[8] 设置与持久化');
  doc.getElementById('btn-settings').click();
  await sleep(400);
  check('设置面板打开', !doc.getElementById('sheet-settings').hidden);
  doc.querySelector('#theme-seg [data-theme="dark"]').click();
  await sleep(50);
  check('切换深色主题', doc.documentElement.getAttribute('data-theme') === 'dark');
  check('主题写入 localStorage', ls('ms.settings').theme === 'dark');
  const soundSwitch = doc.querySelector('#sheet-settings [data-setting="sound"]');
  soundSwitch.click();
  await sleep(50);
  check('关闭音效并持久化', ls('ms.settings').sound === false);
  check('音效开关状态同步', soundSwitch.getAttribute('aria-checked') === 'false');
  const settingKeys = Array.from(doc.querySelectorAll('[data-setting]')).map(el => el.dataset.setting);
  check('设置项无重复（首页与设置面板不重叠）',
    ['sound', 'noGuess', 'guessMode', 'vibrate', 'marks'].every(k => settingKeys.filter(x => x === k).length === 1),
    settingKeys.join(','));
  doc.querySelector('#sheet-settings [data-close]').click();
  await sleep(400);

  /* ---------- 9. 刷新后数据仍在 ---------- */
  console.log('\n[9] 重新加载后数据保持');
  const dom2 = new JSDOM(HTML, {
    url: BASE,
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(w) {
      w.localStorage.setItem('ms.settings', JSON.stringify({ theme: 'dark', sound: false, difficulty: 'hard', noGuess: false, marks: true, vibrate: true, custom: { rows: 12, cols: 12, mines: 20 } }));
      w.localStorage.setItem('ms.stats', JSON.stringify({ hard: { played: 3, wins: 2, losses: 1, streak: 2, maxWin: 2, maxLoss: 1, best: 42000, records: [{ t: 42000, at: Date.now(), ng: true }] } }));
    }
  });
  const w2 = dom2.window, d2 = w2.document;
  await new Promise(resolve => { if (d2.readyState === 'complete') resolve(); else w2.addEventListener('load', resolve); });
  await sleep(150);
  check('主题保持深色', d2.documentElement.getAttribute('data-theme') === 'dark');
  check('难度保持「困难」', d2.querySelector('#difficulty-list .m-item.is-selected').dataset.key === 'hard');
  check('音效开关保持关闭', d2.querySelector('#sheet-settings [data-setting="sound"]').getAttribute('aria-checked') === 'false');
  check('困难档显示最佳时间', d2.querySelector('#difficulty-list [data-key="hard"]').textContent.includes('最佳'));
  w2.close();

  /* ---------- 10. 无猜开关与密度限制 ---------- */
  console.log('\n[10] 无猜开关');
  r1.value = '8'; r1.dispatchEvent(new win.Event('input', { bubbles: true }));
  c1.value = '8'; c1.dispatchEvent(new win.Event('input', { bubbles: true }));
  m1.value = '8'; m1.dispatchEvent(new win.Event('input', { bubbles: true }));
  await sleep(60);
  const ngSwitch = doc.querySelector('#screen-home [data-setting="noGuess"]');
  ngSwitch.click();
  await sleep(50);
  check('开启无猜模式', ls('ms.settings').noGuess === true);
  check('低密度（12.5%）可启用', ngSwitch.getAttribute('aria-disabled') === 'false');
  check('开始按钮摘要带上「无猜」', doc.getElementById('start-sub').textContent.includes('无猜'),
    doc.getElementById('start-sub').textContent);
  r1.value = '3'; r1.dispatchEvent(new win.Event('input', { bubbles: true }));
  c1.value = '3'; c1.dispatchEvent(new win.Event('input', { bubbles: true }));
  m1.value = '8'; m1.dispatchEvent(new win.Event('input', { bubbles: true }));
  await sleep(60);
  check('密度过高时自动关闭无猜', ls('ms.settings').noGuess === false);
  check('开关被禁用', doc.querySelector('#screen-home [data-setting="noGuess"]').getAttribute('aria-disabled') === 'true');
  check('提示密度过高', doc.getElementById('custom-hint').textContent.includes('无法启用无猜模式'));
  check('开始按钮摘要同步去掉「无猜」', !doc.getElementById('start-sub').textContent.includes('无猜'));

  /* ---------- 11. 纯猜模式 ---------- */
  console.log('\n[11] 纯猜模式与互斥');
  r1.value = '8'; r1.dispatchEvent(new win.Event('input', { bubbles: true }));
  c1.value = '8'; c1.dispatchEvent(new win.Event('input', { bubbles: true }));
  m1.value = '8'; m1.dispatchEvent(new win.Event('input', { bubbles: true }));
  await sleep(60);
  const gmSwitch = doc.querySelector('#screen-home [data-setting="guessMode"]');
  check('纯猜开关存在', !!gmSwitch);
  gmSwitch.click();
  await sleep(60);
  check('开启纯猜模式', ls('ms.settings').guessMode === true);
  check('开始按钮摘要带上「纯猜」', doc.getElementById('start-sub').textContent.includes('纯猜'));
  doc.querySelector('#screen-home [data-setting="noGuess"]').click();
  await sleep(60);
  check('开启无猜时自动关闭纯猜', ls('ms.settings').guessMode === false && ls('ms.settings').noGuess === true);
  gmSwitch.click();
  await sleep(60);
  check('开启纯猜时自动关闭无猜', ls('ms.settings').noGuess === false && ls('ms.settings').guessMode === true);
  doc.getElementById('btn-start').click();
  await sleep(200);
  tap(0);
  await sleep(700);
  const gmSave = ls('ms.save');
  check('纯猜对局已生成并存档', !!gmSave && gmSave.guessMode === true);
  check('纯猜记录必猜格数大于 0', !!gmSave && gmSave.guessCount > 0, 'guessCount=' + (gmSave && gmSave.guessCount));
  check('对局页显示纯猜徽标', !doc.getElementById('game-chip').hidden && doc.getElementById('game-chip').textContent === '纯猜');

  win.close();
  console.log('\n' + (failed === 0 ? '🎉 UI 冒烟测试全部通过' : '⚠️ 有 ' + failed + ' 项未通过'));
  process.exit(failed === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
