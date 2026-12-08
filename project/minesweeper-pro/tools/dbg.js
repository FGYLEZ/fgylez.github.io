const S = require('../js/solver.js');
(async () => {
  const rows=8, cols=8, mines=8, N=rows*cols;
  const rng = S.mulberry32(1000);
  const start = Math.floor(rng()*N);
  console.log('start', start);
  const t0=Date.now();
  const res = await S.generateNoGuess({rows,cols,mines,start,rng,maxAttempts:600,repairs:10,budgetMs:8000});
  console.log('done', res.ok, res.attempts, Date.now()-t0+'ms', res.reason||'');
})().catch(e=>{console.error('ERR', e);});
