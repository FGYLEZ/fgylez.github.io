/*
 * 无猜算法基准测试（Node）
 * 运行：node tools/bench.js
 * 输出：单次求解耗时、各密度生成成功率 / 耗时
 */
const path = require('path');
const S = require(path.join(__dirname, '..', 'js', 'solver.js'));

function pct(x) { return (x * 100).toFixed(0) + '%'; }

async function main() {
  /* ---------- A. 单次求解耗时 ---------- */
  console.log('=== A. 单次求解耗时（随机布局，每档 200 次）===');
  const perf = [
    { name: '一般 16×16/40', rows: 16, cols: 16, mines: 40 },
    { name: '困难 16×30/99', rows: 16, cols: 30, mines: 99 },
    { name: '地狱 24×30/180', rows: 24, cols: 30, mines: 180 }
  ];
  let perfOk = true;
  for (const p of perf) {
    const N = p.rows * p.cols;
    const rng = S.mulberry32(42);
    const nb = S.neighborsOf(p.rows, p.cols);
    const R = 200;
    for (let k = 0; k < 20; k++) {
      const zone = S.buildZone(p.rows, p.cols, Math.floor(rng() * N), p.mines, nb);
      const mine = S.placeRandom(N, p.mines, zone, rng);
      S.solve({ rows: p.rows, cols: p.cols, mine, adj: S.computeAdj(mine, nb), nb, start: [...zone][0], totalMines: p.mines });
    }
    const t0 = process.hrtime.bigint();
    let solved = 0;
    for (let k = 0; k < R; k++) {
      const zone = S.buildZone(p.rows, p.cols, Math.floor(rng() * N), p.mines, nb);
      const mine = S.placeRandom(N, p.mines, zone, rng);
      const adj = S.computeAdj(mine, nb);
      const res = S.solve({ rows: p.rows, cols: p.cols, mine, adj, nb, start: [...zone][0], totalMines: p.mines });
      if (res.solved) solved++;
    }
    const per = Number(process.hrtime.bigint() - t0) / 1e6 / R;
    if (per > 5) perfOk = false;
    console.log(`  ${p.name.padEnd(18)} ${per.toFixed(3)} ms/次   随机布局无猜率 ${pct(solved / R)}`);
  }

  /* ---------- B. 各密度生成成功率 ---------- */
  console.log('\n=== B. 无猜生成：密度扫描（24×30，每档 6 次，预算 6s）===');
  const rows = 24, cols = 30, N = rows * cols;
  const densities = [0.15, 0.20, 0.25, 0.28, 0.30, 0.32, 0.34, 0.36, 0.38, 0.40, 0.42];
  let maxOkDensity = 0;
  for (const d of densities) {
    const mines = Math.round(N * d);
    let ok = 0, totalMs = 0, maxMs = 0;
    const R = 6;
    for (let k = 0; k < R; k++) {
      const rng = S.mulberry32(900 + k * 31 + mines);
      const start = Math.floor(rng() * N);
      const res = await S.generateNoGuess({
        rows, cols, mines, start, rng, maxAttempts: 5000, budgetMs: 6000
      });
      if (res.ok) { ok++; if (d > maxOkDensity) maxOkDensity = d; }
      totalMs += res.ms; if (res.ms > maxMs) maxMs = res.ms;
    }
    const feasible = S.noGuessFeasible(rows, cols, mines);
    console.log(`  密度 ${(d * 100).toFixed(0).padStart(2)}% (${String(mines).padStart(3)}雷)  成功 ${ok}/${R}  平均 ${String(Math.round(totalMs / R)).padStart(5)}ms  最慢 ${String(maxMs).padStart(5)}ms  feasible=${feasible}`);
  }

  /* ---------- C. 预设难度 ---------- */
  console.log('\n=== C. 预设难度生成（每档 6 次，预算 6s）===');
  const presets = [
    { name: '轮椅', rows: 8, cols: 8, mines: 8 },
    { name: '简单', rows: 10, cols: 10, mines: 15 },
    { name: '一般', rows: 16, cols: 16, mines: 40 },
    { name: '困难', rows: 16, cols: 30, mines: 99 },
    { name: '地狱', rows: 24, cols: 30, mines: 180 }
  ];
  let presetOk = true;
  for (const p of presets) {
    let ok = 0, totalMs = 0, maxMs = 0;
    const R = 6;
    for (let k = 0; k < R; k++) {
      const rng = S.mulberry32(1000 + k * 77 + p.mines);
      const start = Math.floor(rng() * p.rows * p.cols);
      const res = await S.generateNoGuess({ rows: p.rows, cols: p.cols, mines: p.mines, start, rng, budgetMs: 6000 });
      if (res.ok) ok++;
      totalMs += res.ms; if (res.ms > maxMs) maxMs = res.ms;
    }
    if (ok !== R) presetOk = false;
    console.log(`  ${p.name} ${p.rows}×${p.cols}/${p.mines}  成功 ${ok}/${R}  平均 ${Math.round(totalMs / R)}ms  最慢 ${maxMs}ms`);
  }

  console.log('\n--- 汇总 ---');
  console.log(`单次求解 < 5ms: ${perfOk ? 'PASS' : 'FAIL'}`);
  console.log(`预设难度全部成功: ${presetOk ? 'PASS' : 'FAIL'}`);
  console.log(`可稳定生成的最高密度: ${(maxOkDensity * 100).toFixed(0)}%`);
}

main().catch(e => { console.error('ERR', e); process.exit(1); });
