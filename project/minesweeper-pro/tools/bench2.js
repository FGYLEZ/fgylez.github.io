const S = require('../js/solver.js');
(async () => {
  const rows = 24, cols = 30, N = rows*cols;
  for (const mines of [200,220,240,260,280,300]) {
    let ok=0, totalMs=0, maxMs=0, att=0;
    const R = 6;
    for (let k=0;k<R;k++){
      const rng = S.mulberry32(900+k*31+mines);
      const start = Math.floor(rng()*N);
      const res = await S.generateNoGuess({rows,cols,mines,start,rng,maxAttempts:3000,repairs:40,budgetMs:10000});
      if (res.ok) ok++;
      totalMs += res.ms; maxMs = Math.max(maxMs, res.ms); att += res.attempts;
    }
    console.log(`mines=${mines} (${(mines/N*100).toFixed(1)}%) ok=${ok}/${R} avg=${Math.round(totalMs/R)}ms max=${maxMs}ms att=${Math.round(att/R)}`);
  }
})();
