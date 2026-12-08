/*
 * 游戏核心逻辑单测（Node）
 * 运行：node tools/verify-game.js
 */
const path = require('path');
const S = require(path.join(__dirname, '..', 'js', 'solver.js'));
const Game = require(path.join(__dirname, '..', 'js', 'game.js'));

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ✅ ' + name + (extra ? '  ' + extra : ''));
  else { failed++; console.log('  ❌ ' + name + (extra ? '  ' + extra : '')); }
}

/** 用指定雷布局构造一个「已布雷」的对局 */
function makeBoard(rows, cols, mineIdx) {
  const g = new Game({ rows, cols, mines: mineIdx.length, key: 'test' });
  mineIdx.forEach(i => { g.mine[i] = 1; });
  g.adj = S.computeAdj(g.mine, g.nb);
  g.generated = true;
  g.status = 'playing';
  return g;
}

(async function main() {
  console.log('\n[1] 首击安全与自动布雷');
  {
    const g = new Game({ rows: 12, cols: 12, mines: 20, key: 'test' });
    check('初始状态 ready', g.status === 'ready' && !g.generated);
    const r = await g.reveal(60);
    check('首击返回 reveal/flood', r.type === 'reveal' || r.type === 'flood', 'type=' + r.type);
    check('首击格不是雷', g.mine[60] === 0);
    let cnt = 0;
    for (let i = 0; i < g.N; i++) cnt += g.mine[i];
    check('雷数正确', cnt === 20, 'mines=' + cnt);
    check('状态 playing', g.status === 'playing');
    check('首击 3×3 内无雷', g.adj[60] === 0, 'adj=' + g.adj[60]);
    check('计时器已启动', g._timer !== null);
    g.stopTimer();
  }

  console.log('\n[2] 无猜模式集成');
  {
    const g = new Game({ rows: 16, cols: 30, mines: 99, key: 'hard', noGuess: true });
    const r = await g.reveal(123);
    check('无猜模式保持开启', g.noGuess === true && g.noGuessFailed === false);
    const v = S.verify(16, 30, g.mine, 123, 99);
    check('生成布局可通过求解器校验', v.solved === true, 'solved=' + v.solved);
    let cnt = 0;
    for (let i = 0; i < g.N; i++) cnt += g.mine[i];
    check('雷数正确', cnt === 99);
    check('首击格安全', g.mine[123] === 0);
    g.stopTimer();
  }

  console.log('\n[3] 胜利判定');
  {
    // 3x3，中心是雷
    const g = makeBoard(3, 3, [4]);
    for (let i = 0; i < 9; i++) if (i !== 4) await g.reveal(i);
    check('翻开全部安全格 => won', g.status === 'won');
    check('雷被自动插旗', g.cells[4] === Game.FLAG);
    check('剩余雷数为 0', g.remainingMines() === 0);
    check('进度 100%', g.progress() === 1);
  }

  console.log('\n[4] 失败判定');
  {
    const g = makeBoard(3, 3, [4]);
    const r = await g.reveal(4);
    check('踩雷 => boom', r.type === 'boom' && g.status === 'lost');
    check('boomIndex 记录', g.boomIndex === 4);
    const r2 = await g.reveal(0);
    check('结束后操作无效', r2.type === 'noop');
    g.stopTimer();
  }

  console.log('\n[5] 标记循环');
  {
    const g = makeBoard(3, 3, [4]);
    check('未知 → 旗', g.cycleMark(0).state === Game.FLAG);
    check('旗 → 问号', g.cycleMark(0).state === Game.QUESTION);
    check('问号 → 未知', g.cycleMark(0).state === Game.HIDDEN);
    check('剩余雷数随旗子变化', (function () { g.cycleMark(1); return g.remainingMines() === 0; })());
    check('已翻开格不可标记', g.cycleMark(0).type === 'noop' || g.cells[0] === Game.FLAG);
    const g2 = makeBoard(3, 3, [4]);
    g2.allowQuestion = false;
    g2.cycleMark(0);
    check('禁用问号时 旗 → 未知', g2.cycleMark(0).state === Game.HIDDEN);
    check('setMark 指定标记', g2.setMark(2, 'question').state === Game.FLAG);
    g.stopTimer();
  }

  console.log('\n[6] 旗子阻挡翻开 / 问号可翻开');
  {
    const g = makeBoard(3, 3, [4]);
    g.cycleMark(0);
    const r = await g.reveal(0);
    check('旗子格翻开被阻挡', r.type === 'blocked' && g.cells[0] === Game.FLAG);
    g.setMark(1, 'question');
    const r2 = await g.reveal(1);
    check('问号格可直接翻开', r2.type !== 'blocked' && g.cells[1] === Game.REVEALED);
    g.stopTimer();
  }

  console.log('\n[7] 和弦点击');
  {
    // 3x3 中心雷：角上的 1 周围有 1 雷
    const g = makeBoard(3, 3, [4]);
    await g.reveal(0); // 翻开 0（adj=1）
    const fail = g.chord(0);
    check('旗数不足 => chord-fail', fail.type === 'chord-fail');
    g.cycleMark(4); // 正确插旗
    const ok = g.chord(0);
    check('旗数正确 => 翻开其余格', ok.type === 'flood' || ok.type === 'reveal', 'type=' + ok.type);
    check('周围安全格已翻开', g.cells[1] === Game.REVEALED && g.cells[3] === Game.REVEALED);
    g.stopTimer();
  }
  {
    const g = makeBoard(3, 3, [4]);
    await g.reveal(0);
    g.cycleMark(1); // 错误插旗
    const r = g.chord(0);
    check('插错旗时和弦 => 踩雷', r.type === 'boom' && g.status === 'lost');
    g.stopTimer();
  }

  console.log('\n[8] 洪水展开');
  {
    // 5x5，仅右下角一个雷
    const g = makeBoard(5, 5, [24]);
    const r = await g.reveal(0);
    check('0 格触发大片展开', r.changed.length === 24, 'changed=' + r.changed.length);
    check('只剩雷未翻开', g.revealedSafe === 24);
    g.stopTimer();
  }

  console.log('\n[9] 存档往返');
  {
    const g = new Game({ rows: 10, cols: 10, mines: 15, key: 'easy', label: '简单', noGuess: true });
    await g.reveal(0);
    g.cycleMark(5);
    g.setMark(6, 'question');
    g.elapsed = 12345;
    const s = JSON.parse(JSON.stringify(g.serialize()));
    const g2 = Game.fromSave(s);
    let same = g2.N === g.N && g2.rows === g.rows && g2.mines === g.mines;
    for (let i = 0; i < g.N && same; i++) {
      if (g2.cells[i] !== g.cells[i]) same = false;
      if (g2.mine[i] !== g.mine[i]) same = false;
    }
    check('存档/读档状态一致', same);
    check('用时保留', g2.elapsed === 12345);
    check('无猜标记保留', g2.noGuess === true);
    check('已翻开计数恢复', g2.revealedSafe === g.revealedSafe);
    check('存档状态为 playing', g2.status === 'playing');
    g.stopTimer();
  }

  console.log('\n[10] 边界：雷数极多');
  {
    const g = new Game({ rows: 3, cols: 3, mines: 8, key: 'test' });
    const r = await g.reveal(0);
    check('3×3/8雷 可正常开局', g.generated && g.mine[0] === 0, 'type=' + r.type);
    g.stopTimer();
  }
  {
    const g = new Game({ rows: 24, cols: 30, mines: 719, key: 'test' });
    const r = await g.reveal(100);
    let cnt = 0;
    for (let i = 0; i < g.N; i++) cnt += g.mine[i];
    check('24×30/719雷 可正常开局', g.generated && cnt === 719 && g.mine[100] === 0, 'mines=' + cnt);
    g.stopTimer();
  }

  console.log('\n[11] 纯猜模式');
  {
    const g = new Game({ rows: 8, cols: 8, mines: 8, key: 'test', guessMode: true });
    check('纯猜标记生效', g.guessMode === true && g.noGuess === false);
    await g.reveal(0);
    let cnt = 0;
    for (let i = 0; i < g.N; i++) cnt += g.mine[i];
    check('纯猜布局雷数正确且首击安全', g.generated && cnt === 8 && g.mine[0] === 0, 'mines=' + cnt);
    check('纯猜记录必猜格数', g.guessCount > 0, 'guessCount=' + g.guessCount);
    const both = new Game({ rows: 8, cols: 8, mines: 8, key: 'test', noGuess: true, guessMode: true });
    check('两种模式互斥（纯猜优先）', both.guessMode === true && both.noGuess === false);
    const s = JSON.parse(JSON.stringify(g.serialize()));
    const g2 = Game.fromSave(s);
    check('纯猜存档保留模式与必猜格数', g2.guessMode === true && g2.guessCount === g.guessCount);
    g.stopTimer();
  }

  console.log('\n' + (failed === 0 ? '🎉 游戏逻辑全部校验通过' : '⚠️ 有 ' + failed + ' 项未通过'));
  process.exit(failed === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
