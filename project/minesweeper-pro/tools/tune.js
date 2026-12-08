const path = require('path');
const S = require(path.join(__dirname, '..', 'js', 'solver.js'));
const rows = 24, cols = 30, N = rows * cols;
const R = 5;
const configs = [
  { repairs: 80, globalRate: 0.6 },
  { repairs: 80, globalRate: 1.0 },
  { repairs: 140, globalRate: 0.6 },
  { repairs: 140, globalRate: 1.0 },
  { repairs: 220, globalRate: 1.0 }
];
(async () => {
  for (const d of [0.32, 0.34, 0.36, 0.38, 0.40]) {
    const mines = Math.round(N * d);
    console.log(`\n密度 ${(d*100).toFixed(0)}% (${mines}雷)，每组 ${R} 次，预算 5s`);
    for (const c of configs) {
      let ok = 0, total = 0, worst = 0;
      for (let k = 0; k < R; k++) {
        const rng = S.mulberry32(900 + k * 31 + mines);
        const start = Math.floor(rng() * N);
        const res = await S.generateNoGuess({ rows, cols, mines, start, rng, budgetMs: 5000, maxAttempts: 20000, spread: 1, ...c });
        if (res.ok) ok++;
        total += res.ms; if (res.ms > worst) worst = res.ms;
      }
      console.log(`  repairs=${String(c.repairs).padStart(3)} global=${c.globalRate.toFixed(1)}  成功 ${ok}/${R}  平均 ${String(Math.round(total / R)).padStart(5)}ms  最慢 ${String(worst).padStart(5)}ms`);
    }
  }
})().catch(e => { console.error('ERR', e); process.exit(1); });
