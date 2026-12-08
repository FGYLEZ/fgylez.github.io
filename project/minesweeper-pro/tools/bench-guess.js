/* 纯猜模式效果校验：对比随机布局与优化布局的「必须猜格子数」 */
const path = require('path');
const S = require(path.join(__dirname, '..', 'js', 'solver.js'));

const CASES = [
  { name: '轮椅', rows: 8, cols: 8, mines: 8 },
  { name: '简单', rows: 10, cols: 10, mines: 15 },
  { name: '一般', rows: 16, cols: 16, mines: 40 },
  { name: '困难', rows: 16, cols: 30, mines: 99 },
  { name: '地狱', rows: 24, cols: 30, mines: 180 }
];
const R = 12;

function unknownOf(rows, cols, mines, start, mine) {
  const nb = S.neighborsOf(rows, cols);
  return S.verify(rows, cols, mine, start, mines).unknown;
}

(async () => {
  let allOk = true;
  for (const c of CASES) {
    const N = c.rows * c.cols;
    const rng = S.mulberry32(20261207 + N);
    const start = Math.floor(rng() * N);
    const zone = S.buildZone(c.rows, c.cols, start, c.mines, S.neighborsOf(c.rows, c.cols));

    let randSum = 0, randMin = 1e9, randMax = 0;
    for (let k = 0; k < R; k++) {
      const mine = S.placeRandom(N, c.mines, zone, S.mulberry32(1000 + k * 97 + N));
      if (!mine) throw new Error('布雷失败');
      const u = unknownOf(c.rows, c.cols, c.mines, start, mine);
      randSum += u; randMin = Math.min(randMin, u); randMax = Math.max(randMax, u);
    }
    const randAvg = randSum / R;

    const res = await S.generateGuessHeavy({
      rows: c.rows, cols: c.cols, mines: c.mines, start: start,
      rng: S.mulberry32(777 + N), budgetMs: 1400
    });
    const opt = res.unknown;
    const ratio = randAvg > 0 ? (opt / randAvg).toFixed(2) : '—';
    // 随机布局偶尔会碰运气出现很高的值，只要求优化结果显著高于均值、且不比最好随机差太多
    const ok = res.ok && opt > randAvg * 1.3 && opt >= randMax * 0.85;
    allOk = allOk && ok;
    console.log(`${c.name.padEnd(3)} ${c.rows}×${c.cols}/${c.mines}  随机均值 ${randAvg.toFixed(1)}（${randMin}~${randMax}）  ` +
      `纯猜 ${opt}（${ratio}×）  ${res.ms}ms / ${res.attempts}次  ${ok ? '✅' : '❌'}`);
  }
  console.log(allOk ? '\n🎉 纯猜模式全部优于随机布局' : '\n⚠️ 存在未达标项');
  process.exit(allOk ? 0 : 1);
})().catch(e => { console.error('ERR', e); process.exit(1); });
