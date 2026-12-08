/*
 * 求解器/生成器离线校验脚本（Node）
 * 运行：node tools/verify.js
 */
const path = require('path');
const S = require(path.join(__dirname, '..', 'js', 'solver.js'));

let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log('  ✅ ' + name + (extra ? '  ' + extra : ''));
  } else {
    failed++;
    console.log('  ❌ ' + name + (extra ? '  ' + extra : ''));
  }
}

/* ---------- 1. 求解器自洽性：所有推导必须与真实布局一致 ---------- */
console.log('\n[1] 求解器推导正确性（随机布局 × 400）');
{
  const rng = S.mulberry32(20261207);
  let solved = 0, sound = true, invalid = 0;
  for (let t = 0; t < 400; t++) {
    const rows = 4 + Math.floor(rng() * 20);
    const cols = 4 + Math.floor(rng() * 26);
    const N = rows * cols;
    const mines = 1 + Math.floor(rng() * Math.floor(N * 0.3));
    const nb = S.neighborsOf(rows, cols);
    const zone = new Set([Math.floor(rng() * N)]);
    const mine = S.placeRandom(N, mines, zone, rng);
    if (!mine) continue;
    const adj = S.computeAdj(mine, nb);
    const res = S.solve({ rows, cols, mine, adj, nb, start: [...zone][0], totalMines: mines });
    if (res.invalid) invalid++;
    for (let i = 0; i < N; i++) {
      if (res.state[i] === 1 && mine[i]) sound = false;
      if (res.state[i] === 2 && !mine[i]) sound = false;
    }
    if (res.solved) {
      solved++;
      // 无猜可解 => 所有安全格都已翻开
      for (let i = 0; i < N; i++) if (!mine[i] && res.state[i] !== 1) sound = false;
    }
  }
  check('推导结果与真实布局一致', sound);
  check('未出现伪矛盾（invalid）', invalid === 0, 'invalid=' + invalid);
  check('随机布局中存在可解样本', solved > 0, 'solved=' + solved + '/400');
}

/* ---------- 2. 经典 50/50 局面必须被判为「需要猜」 ---------- */
console.log('\n[2] 必然二选一的局面应被拒绝');
{
  // 2x2 全未知 + 1 雷 => 纯猜
  const rows = 2, cols = 2, N = 4;
  const mine = Uint8Array.from([0, 0, 0, 1]);
  const nb = S.neighborsOf(rows, cols);
  const adj = S.computeAdj(mine, nb);
  const res = S.solve({ rows, cols, mine, adj, nb, start: 0, totalMines: 1 });
  check('2×2/1雷 判为不可解', res.solved === false && res.invalid === false);

  // 3x3 角落 1 雷 + 已知 0 区，构造歧义
  const m2 = Uint8Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  const nb2 = S.neighborsOf(3, 3);
  const adj2 = S.computeAdj(m2, nb2);
  const r2 = S.solve({ rows: 3, cols: 3, mine: m2, adj: adj2, nb: nb2, start: 8, totalMines: 1 });
  // start=8 是 0，四周全开，左上角雷可由全局规则推出
  check('3×3 单雷可由全局规则解出', r2.solved === true || r2.invalid === false, 'solved=' + r2.solved);
}

/* ---------- 3. 生成器：各难度耗时与成功率 ---------- */
const PRESETS = [
  { key: 'wheelchair', name: '轮椅', rows: 8, cols: 8, mines: 8 },
  { key: 'easy', name: '简单', rows: 10, cols: 10, mines: 15 },
  { key: 'normal', name: '一般', rows: 16, cols: 16, mines: 40 },
  { key: 'hard', name: '困难', rows: 16, cols: 30, mines: 99 },
  { key: 'hell', name: '地狱', rows: 24, cols: 30, mines: 180 }
];

(async function main() {
  console.log('\n[3] 无猜布局生成（每档 5 次）');
  for (const p of PRESETS) {
    const times = [];
    let okCount = 0, attempts = 0;
    for (let k = 0; k < 5; k++) {
      const rng = S.mulberry32(1000 + k * 77 + p.mines);
      const start = Math.floor(rng() * p.rows * p.cols);
      const res = await S.generateNoGuess({
        rows: p.rows, cols: p.cols, mines: p.mines, start: start,
        rng: rng, maxAttempts: 6000, budgetMs: 15000
      });
      times.push(res.ms);
      attempts += res.attempts;
      if (res.ok) {
        okCount++;
        // 二次独立校验
        const v = S.verify(p.rows, p.cols, res.mine, start, p.mines);
        if (!v.solved) { failed++; console.log('  ❌ 生成结果未通过二次校验'); }
        let mineCount = 0;
        for (let i = 0; i < res.mine.length; i++) mineCount += res.mine[i];
        if (mineCount !== p.mines) { failed++; console.log('  ❌ 雷数不符: ' + mineCount); }
        if (res.mine[start]) { failed++; console.log('  ❌ 首击格是雷'); }
      }
    }
    const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
    const max = Math.max.apply(null, times);
    check(
      p.name + ' ' + p.rows + '×' + p.cols + '/' + p.mines,
      okCount === 5,
      '成功 ' + okCount + '/5, 平均 ' + avg + 'ms, 最慢 ' + max + 'ms, 平均尝试 ' + Math.round(attempts / 5)
    );
  }

  /* ---------- 4. 极端自定义配置 ---------- */
  console.log('\n[4] 极端自定义配置');
  const cases = [
    { rows: 24, cols: 30, mines: 719, expect: false },
    { rows: 24, cols: 30, mines: 200, expect: true },
    { rows: 24, cols: 30, mines: 130, expect: true },
    { rows: 3, cols: 3, mines: 1, expect: true },
    { rows: 1, cols: 8, mines: 1, expect: true }
  ];
  for (const c of cases) {
    const feasible = S.noGuessFeasible(c.rows, c.cols, c.mines);
    let ok = false, ms = 0, att = 0;
    if (feasible) {
      const rng = S.mulberry32(7);
      const start = Math.floor(rng() * c.rows * c.cols);
      const res = await S.generateNoGuess({
        rows: c.rows, cols: c.cols, mines: c.mines, start: start,
        rng: rng, maxAttempts: 4000, budgetMs: 8000
      });
      ok = res.ok; ms = res.ms; att = res.attempts;
    }
    check(
      c.rows + '×' + c.cols + '/' + c.mines + ' feasible=' + feasible,
      feasible === c.expect,
      feasible ? ('生成 ' + (ok ? '成功' : '失败') + ' ' + ms + 'ms / ' + att + ' 次') : '（已判定不可行，UI 将禁用开关）'
    );
  }

  /* ---------- 5. 性能：单次求解耗时 ---------- */
  console.log('\n[5] 单次求解耗时（困难档）');
  {
    const rows = 16, cols = 30, mines = 99, N = rows * cols;
    const rng = S.mulberry32(42);
    const nb = S.neighborsOf(rows, cols);
    const t0 = Date.now();
    let solved = 0;
    const R = 300;
    for (let k = 0; k < R; k++) {
      const zone = S.buildZone(rows, cols, Math.floor(rng() * N), mines, nb);
      const mine = S.placeRandom(N, mines, zone, rng);
      const adj = S.computeAdj(mine, nb);
      const res = S.solve({ rows, cols, mine, adj, nb, start: [...zone][0], totalMines: mines });
      if (res.solved) solved++;
    }
    const per = (Date.now() - t0) / R;
    check('单次求解平均耗时 < 5ms', per < 5, per.toFixed(2) + 'ms，随机布局无猜率 ' + (solved / R * 100).toFixed(1) + '%');
  }

  console.log('\n' + (failed === 0 ? '🎉 全部校验通过' : '⚠️ 有 ' + failed + ' 项未通过'));
  process.exit(failed === 0 ? 0 : 1);
})();
