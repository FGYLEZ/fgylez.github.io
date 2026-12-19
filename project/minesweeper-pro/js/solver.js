/*
 * 无猜（No-Guess）求解器 + 布局生成器
 * ------------------------------------------------------------
 * 判定标准：从「首次点击后的局面」出发，仅依靠逻辑推理（不猜）能否把
 * 所有安全格全部翻开。满足则该布局为「无猜布局」。
 *
 * 推理能力（由弱到强，逐轮迭代直到无进展）：
 *   1. 单约束规则（剩余雷数 = 0 / = 未知格数）
 *   2. 成对约束规则（两约束的交集/差集上下界）
 *   3. 全局规则（剩余总雷数 vs 剩余未知格数）
 *   4. 连通分量有界枚举：把前沿未知格按「共享约束」拆成若干连通分量，
 *      每个分量独立枚举全部可行解，再汇总出：
 *        a) 分量内「必然是雷 / 必然安全」的格
 *        b) 各分量雷数区间 [lo, hi]，据此反推外部未知格的必然结论
 *        c) 用其余分量的界二次收紧本分量的可行雷数区间，重跑得到更强结论
 *      （不拆分的话 60 个前沿变量要枚举 2^60，拆分后通常每分量只有 3~15 个）
 *
 * 性能要点：所有工作缓冲在 createCtx() 里一次性预分配并复用，
 * 标记类操作一律用「时间戳」代替 O(N) 清零。
 *
 * 浏览器中挂到 window.MSSolver；Node 中可直接 require 用于测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MSSolver = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 预计算每个格子的 8 邻域（越界已剔除）；同尺寸棋盘复用，减少重复分配 */
  const nbCache = new Map();
  function neighborsOf(rows, cols) {
    const key = rows + 'x' + cols;
    const cached = nbCache.get(key);
    if (cached) return cached;
    const N = rows * cols;
    const nb = new Array(N);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const list = [];
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const rr = r + dr;
            const cc = c + dc;
            if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
            list.push(rr * cols + cc);
          }
        }
        nb[r * cols + c] = Int32Array.from(list);
      }
    }
    nbCache.set(key, nb);
    return nb;
  }

  /** 计算每个安全格周围 8 格的雷数（雷格本身记 0） */
  function computeAdj(mine, nb, out) {
    const N = mine.length;
    const adj = out || new Uint8Array(N);
    adj.fill(0);
    for (let i = 0; i < N; i++) {
      if (mine[i]) continue;
      const list = nb[i];
      let s = 0;
      for (let k = 0; k < list.length; k++) s += mine[list[k]];
      adj[i] = s;
    }
    return adj;
  }

  /** 可复现随机数（mulberry32），仅测试/回放用；默认用 Math.random */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ============================================================
   * 求解上下文：一次性预分配全部工作缓冲
   * ============================================================ */
  function createCtx(rows, cols) {
    const N = rows * cols;
    return {
      rows: rows, cols: cols, N: N,
      state: new Uint8Array(N),          // 0 未知 / 1 确认安全 / 2 确认是雷
      stack: new Int32Array(N),
      // 约束（扁平存储，避免每轮分配对象与小数组）
      conStart: new Int32Array(N + 1),
      conCells: new Int32Array(N * 8),
      conNeed: new Int32Array(N),
      nCons: 0,
      // 格子 → 约束（一个格最多被 8 个已翻开格约束）
      ccList: new Int32Array(N * 8),
      ccLen: new Uint8Array(N),
      // 时间戳标记（代替每轮 fill(0)）
      stampA: new Int32Array(N),
      stampB: new Int32Array(N),
      stamp: 0,
      // 枚举：变量索引与并查集
      inFront: new Uint8Array(N),
      cellG: new Int32Array(N),          // 格子 → 全局变量序号
      gCell: new Int32Array(N),          // 全局变量序号 → 格子
      cellL: new Int32Array(N),          // 格子 → 分量内变量序号
      uf: new Int32Array(N),
      ufRank: new Uint8Array(N),
      rootComp: new Int32Array(N),
      compOf: new Int32Array(N),
      compVarStart: new Int32Array(N + 2),
      compVarList: new Int32Array(N),
      compConStart: new Int32Array(N + 2),
      compConList: new Int32Array(N),
      compLo: new Int32Array(N),
      compHi: new Int32Array(N),
      compSols: new Int32Array(N),
      compHitsOff: new Int32Array(N + 2),
      compAborted: new Uint8Array(N),
      cursor: new Int32Array(N),
      hitsBuf: new Int32Array(N),
      // 分量 DFS 局部缓冲
      lNeed: new Int32Array(N),
      lLen: new Int32Array(N),
      ccCount: new Int32Array(N),
      vcStart: new Int32Array(N + 2),
      vcList: new Int32Array(N * 8),
      assign: new Int8Array(N),
      nVc: 0,
      nCc: 0,
      // 变异用
      mInM: new Int32Array(N),
      mInS: new Int32Array(N),
      mOutM: new Int32Array(N),
      mOutS: new Int32Array(N),
      // 输出
      nodes: 0,
      nV: 0,
      nComp: 0,
      res: { solved: false, invalid: false, state: null, unknown: 0, rounds: 0 }
    };
  }

  /* ============================================================
   * 连通分量拆分
   * ============================================================ */

  /** 收集前沿未知格（出现在任意约束里的未知格） */
  function buildVars(ctx) {
    const conStart = ctx.conStart, conCells = ctx.conCells, nCons = ctx.nCons;
    const inFront = ctx.inFront, cellG = ctx.cellG, gCell = ctx.gCell;
    inFront.fill(0);
    let nV = 0;
    for (let ci = 0; ci < nCons; ci++) {
      const e = conStart[ci + 1];
      for (let k = conStart[ci]; k < e; k++) {
        const c = conCells[k];
        if (!inFront[c]) { inFront[c] = 1; cellG[c] = nV; gCell[nV] = c; nV++; }
      }
    }
    ctx.nV = nV;
    return nV;
  }

  /** 按「共享约束」把前沿变量并查集聚类，返回分量数 */
  function buildComponents(ctx, nV) {
    const uf = ctx.uf, ufRank = ctx.ufRank, rootComp = ctx.rootComp, compOf = ctx.compOf;
    const cellG = ctx.cellG;
    const conStart = ctx.conStart, conCells = ctx.conCells, nCons = ctx.nCons;
    const compVarStart = ctx.compVarStart, compVarList = ctx.compVarList;
    const compConStart = ctx.compConStart, compConList = ctx.compConList;
    const compHitsOff = ctx.compHitsOff;
    const cursor = ctx.cursor;

    for (let i = 0; i < nV; i++) { uf[i] = i; ufRank[i] = 0; rootComp[i] = -1; compOf[i] = -1; }

    for (let ci = 0; ci < nCons; ci++) {
      const s = conStart[ci], e = conStart[ci + 1];
      if (e - s < 2) continue;
      let r0 = cellG[conCells[s]];
      while (uf[r0] !== r0) { uf[r0] = uf[uf[r0]]; r0 = uf[r0]; }
      for (let k = s + 1; k < e; k++) {
        let r = cellG[conCells[k]];
        while (uf[r] !== r) { uf[r] = uf[uf[r]]; r = uf[r]; }
        if (r === r0) continue;
        if (ufRank[r0] < ufRank[r]) { const t = r0; r0 = r; r = t; }
        uf[r] = r0;
        if (ufRank[r0] === ufRank[r]) ufRank[r0]++;
      }
    }

    let nComp = 0;
    for (let c = 0; c <= nV; c++) compVarStart[c] = 0;
    for (let i = 0; i < nV; i++) {
      let r = i;
      while (uf[r] !== r) { uf[r] = uf[uf[r]]; r = uf[r]; }
      if (rootComp[r] === -1) rootComp[r] = nComp++;
      compVarStart[rootComp[r]]++;
    }
    let acc = 0;
    for (let c = 0; c < nComp; c++) { const n = compVarStart[c]; compVarStart[c] = acc; acc += n; }
    compVarStart[nComp] = acc;
    for (let c = 0; c < nComp; c++) cursor[c] = compVarStart[c];
    for (let i = 0; i < nV; i++) {
      let r = i;
      while (uf[r] !== r) { uf[r] = uf[uf[r]]; r = uf[r]; }
      compVarList[cursor[rootComp[r]]++] = i;
    }
    for (let c = 0; c < nComp; c++) {
      for (let k = compVarStart[c]; k < compVarStart[c + 1]; k++) compOf[compVarList[k]] = c;
    }

    // 约束归属：一条约束属于它第一个变量所在分量
    for (let c = 0; c <= nComp; c++) compConStart[c] = 0;
    for (let ci = 0; ci < nCons; ci++) {
      const s = conStart[ci];
      if (s === conStart[ci + 1]) continue;
      compConStart[compOf[cellG[conCells[s]]]]++;
    }
    acc = 0;
    for (let c = 0; c < nComp; c++) { const n = compConStart[c]; compConStart[c] = acc; acc += n; }
    compConStart[nComp] = acc;
    for (let c = 0; c < nComp; c++) cursor[c] = compConStart[c];
    for (let ci = 0; ci < nCons; ci++) {
      const s = conStart[ci];
      if (s === conStart[ci + 1]) continue;
      compConList[cursor[compOf[cellG[conCells[s]]]]++] = ci;
    }

    // 各分量在 hitsBuf 中的起始偏移
    let hoff = 0;
    for (let c = 0; c < nComp; c++) {
      compHitsOff[c] = hoff;
      hoff += compVarStart[c + 1] - compVarStart[c];
    }
    compHitsOff[nComp] = hoff;

    ctx.nComp = nComp;
    return nComp;
  }

  /** 为分量 c 构建 DFS 所需的局部索引（变量 → 约束 反向表） */
  function setupComponent(ctx, c) {
    const compVarStart = ctx.compVarStart, compVarList = ctx.compVarList;
    const compConStart = ctx.compConStart, compConList = ctx.compConList;
    const conStart = ctx.conStart, conCells = ctx.conCells, conNeed = ctx.conNeed;
    const gCell = ctx.gCell, cellL = ctx.cellL;
    const lNeed = ctx.lNeed, lLen = ctx.lLen;
    const ccCount = ctx.ccCount, vcStart = ctx.vcStart, vcList = ctx.vcList;

    const vs = compVarStart[c], nVc = compVarStart[c + 1] - vs;
    const cs = compConStart[c], nCc = compConStart[c + 1] - cs;

    for (let k = 0; k < nVc; k++) {
      cellL[gCell[compVarList[vs + k]]] = k;
      ccCount[k] = 0;
    }
    for (let j = 0; j < nCc; j++) {
      const ci = compConList[cs + j];
      const s = conStart[ci], e = conStart[ci + 1];
      lNeed[j] = conNeed[ci];
      lLen[j] = e - s;
      for (let q = s; q < e; q++) ccCount[cellL[conCells[q]]]++;
    }
    let acc = 0;
    for (let k = 0; k < nVc; k++) { const n = ccCount[k]; vcStart[k] = acc; acc += n; }
    vcStart[nVc] = acc;
    for (let k = 0; k < nVc; k++) ccCount[k] = vcStart[k];
    for (let j = 0; j < nCc; j++) {
      const ci = compConList[cs + j];
      const s = conStart[ci], e = conStart[ci + 1];
      for (let q = s; q < e; q++) vcList[ccCount[cellL[conCells[q]]]++] = j;
    }
    ctx.nVc = nVc;
    ctx.nCc = nCc;
  }

  /**
   * 枚举分量 c 在雷数区间 [mMin, mMax] 内的全部可行赋值
   * （mMin/mMax 必须包含真实解，否则会误判矛盾；传入越紧结论越强）
   * @returns 写入 ctx.compLo/compHi/compSols/compAborted 与 hitsBuf
   */
  function runComponent(ctx, c, mMin, mMax, nodeCap, globalCap) {
    const nVc = ctx.nVc;
    const lNeed = ctx.lNeed, lLen = ctx.lLen, assign = ctx.assign;
    const vcStart = ctx.vcStart, vcList = ctx.vcList;
    const hits = ctx.hitsBuf;
    const hOff = ctx.compHitsOff[c];
    for (let k = 0; k < nVc; k++) hits[hOff + k] = 0;

    let sols = 0, lo = 1e9, hi = -1, aborted = false;
    let nodes = ctx.nodes;

    function dfs(i, m) {
      if (aborted) return;
      if (++nodes > nodeCap || nodes > globalCap) { aborted = true; return; }
      if (i === nVc) {
        if (m < mMin || m > mMax) return;
        sols++;
        for (let k = 0; k < nVc; k++) if (assign[k] === 1) hits[hOff + k]++;
        if (m < lo) lo = m;
        if (m > hi) hi = m;
        return;
      }
      if (m + (nVc - i) < mMin) return;
      if (m > mMax) return;

      const s = vcStart[i], e = vcStart[i + 1];

      // 尝试置为雷：need-1 >= 0 且 need-1 <= len-1（后者由不变式 need<=len 保证）
      assign[i] = 1;
      let ok = true;
      for (let k = s; k < e; k++) { if (lNeed[vcList[k]] === 0) { ok = false; break; } }
      if (ok) {
        for (let k = s; k < e; k++) { const j = vcList[k]; lNeed[j]--; lLen[j]--; }
        dfs(i + 1, m + 1);
        for (let k = s; k < e; k++) { const j = vcList[k]; lNeed[j]++; lLen[j]++; }
      }
      if (aborted) { assign[i] = -1; return; }

      // 尝试置为安全：need <= len-1
      assign[i] = 0;
      ok = true;
      for (let k = s; k < e; k++) { const j = vcList[k]; if (lNeed[j] === lLen[j]) { ok = false; break; } }
      if (ok) {
        for (let k = s; k < e; k++) { lLen[vcList[k]]--; }
        dfs(i + 1, m);
        for (let k = s; k < e; k++) { lLen[vcList[k]]++; }
      }
      assign[i] = -1;
    }

    dfs(0, 0);
    ctx.nodes = nodes;

    if (aborted) {
      // 枚举不完：结论未知，退回最宽松的界（保持推理的可靠性）
      ctx.compAborted[c] = 1;
      ctx.compSols[c] = -1;
      ctx.compLo[c] = 0;
      ctx.compHi[c] = nVc;
    } else {
      ctx.compAborted[c] = 0;
      ctx.compSols[c] = sols;
      if (sols === 0) { ctx.compLo[c] = 0; ctx.compHi[c] = nVc; }
      else { ctx.compLo[c] = lo; ctx.compHi[c] = hi; }
    }
  }

  /* ============================================================
   * 求解器主循环
   * ============================================================ */
  /**
   * @returns {ctx.res} {solved, invalid, state, unknown, rounds}
   *   注意：state 是 ctx 内部缓冲，下一次 solveCtx 会覆盖它
   */
  function solveCtx(ctx, mine, adj, nb, start, totalMines, nodeCap, init, basicOnly) {
    const N = ctx.N;
    const state = ctx.state;
    const stack = ctx.stack;
    const res = ctx.res;
    const perCap = nodeCap || 60000;
    const globalCap = perCap * 4;

    res.solved = false; res.invalid = false; res.state = state; res.rounds = 0;
    res.unknown = N; res.knownMines = 0;
    state.fill(0);

    let knownMines = 0;
    let unknown = N;
    let sp = 0;
    let invalid = false;

    if (init && init.state) {
      // 从给定局面继续推理：1=已知安全，2=已知雷，-1 的 adj 表示该格数字未知
      for (let i = 0; i < N; i++) {
        const v = init.state[i];
        if (v !== 1 && v !== 2) continue;
        state[i] = v; unknown--;
        if (v === 2) knownMines++;
        else if (adj[i] === 0) stack[sp++] = i;
      }
    } else {
      if (mine[start]) { res.invalid = true; return res; }
      state[start] = 1; unknown--;
      if (adj[start] === 0) stack[sp++] = start;
    }

    function flush() {
      while (sp > 0) {
        const i = stack[--sp];
        const list = nb[i];
        for (let k = 0; k < list.length; k++) {
          const n = list[k];
          if (state[n] === 0) {
            if (mine[n]) { invalid = true; return; }
            state[n] = 1; unknown--;
            if (adj[n] === 0) stack[sp++] = n;
          }
        }
      }
    }
    function fail(rounds) {
      res.invalid = true; res.unknown = unknown; res.rounds = rounds;
      res.knownMines = knownMines;
      return res;
    }
    function done(rounds) {
      res.solved = true; res.unknown = 0; res.rounds = rounds;
      res.knownMines = knownMines;
      return res;
    }

    flush();
    if (invalid) return fail(0);

    const conStart = ctx.conStart, conCells = ctx.conCells, conNeed = ctx.conNeed;
    const ccList = ctx.ccList, ccLen = ctx.ccLen;
    const stA = ctx.stampA, stB = ctx.stampB;

    let rounds = 0;
    while (true) {
      if (invalid) return fail(rounds);
      if (unknown === 0) return done(rounds);
      rounds++;
      let progressed = false;

      /* ---- 1) 收集约束 ---- */
      ccLen.fill(0);
      let nCons = 0, pos = 0;
      for (let i = 0; i < N; i++) {
        if (state[i] !== 1 || adj[i] < 0) continue;
        const list = nb[i];
        let m = 0;
        const base = pos;
        for (let k = 0; k < list.length; k++) {
          const n = list[k];
          const s = state[n];
          if (s === 0) conCells[pos++] = n;
          else if (s === 2) m++;
        }
        if (pos === base) continue;
        const need = adj[i] - m;
        if (need < 0 || need > pos - base) return fail(rounds);
        conStart[nCons] = base;
        conNeed[nCons] = need;
        for (let k = base; k < pos; k++) {
          const c = conCells[k];
          ccList[c * 8 + ccLen[c]++] = nCons;
        }
        nCons++;
      }
      conStart[nCons] = pos;
      ctx.nCons = nCons;

      /* ---- 2) 单约束规则 ---- */
      for (let ci = 0; ci < nCons; ci++) {
        const s = conStart[ci], e = conStart[ci + 1];
        const need = conNeed[ci];
        if (need === 0) {
          for (let k = s; k < e; k++) {
            const c = conCells[k];
            if (state[c] === 0) {
              if (mine[c]) { invalid = true; break; }
              state[c] = 1; unknown--;
              if (adj[c] === 0) stack[sp++] = c;
              progressed = true;
            }
          }
        } else if (need === e - s) {
          for (let k = s; k < e; k++) {
            const c = conCells[k];
            if (state[c] === 0) { state[c] = 2; unknown--; knownMines++; progressed = true; }
          }
        }
        if (invalid) break;
      }
      if (invalid) return fail(rounds);
      if (progressed) { flush(); continue; }
      // basicOnly：只做玩家肉眼可直接推理的「零值展开 + 单约束」，
      // 遇到需要组合推理的局面即停，不再用成对约束/全局/枚举推出隐藏雷。
      if (basicOnly) break;

      /* ---- 3) 成对约束规则 ---- */
      if (ctx.stamp > 1e9) { stA.fill(0); stB.fill(0); ctx.stamp = 0; }
      pairLoop:
      for (let ci = 0; ci < nCons; ci++) {
        const aS = conStart[ci], aE = conStart[ci + 1];
        const aNeed = conNeed[ci];
        const sa = ++ctx.stamp;
        for (let k = aS; k < aE; k++) stA[conCells[k]] = sa;
        for (let k = aS; k < aE; k++) {
          const x = conCells[k];
          const cl = ccLen[x];
          const off = x * 8;
          for (let t = 0; t < cl; t++) {
            const cj = ccList[off + t];
            if (cj <= ci) continue;
            const bS = conStart[cj], bE = conStart[cj + 1];
            const bNeed = conNeed[cj];
            let inter = 0;
            for (let q = bS; q < bE; q++) if (stA[conCells[q]] === sa) inter++;
            if (inter === 0) continue;
            const sb = ++ctx.stamp;
            for (let q = bS; q < bE; q++) stB[conCells[q]] = sb;
            let a = 0;
            for (let q = aS; q < aE; q++) if (stB[conCells[q]] !== sb) a++;
            const b = (bE - bS) - inter;
            if (a === 0 && b === 0) continue;

            const L = Math.max(0, aNeed - a, bNeed - b);
            const U = Math.min(inter, aNeed, bNeed);
            if (L > U) { invalid = true; break pairLoop; }

            if (a > 0) {
              const lo = aNeed - U, hi = aNeed - L;
              if (hi === 0) {
                for (let q = aS; q < aE; q++) {
                  const c = conCells[q];
                  if (stB[c] !== sb && state[c] === 0) {
                    if (mine[c]) { invalid = true; break pairLoop; }
                    state[c] = 1; unknown--;
                    if (adj[c] === 0) stack[sp++] = c;
                    progressed = true;
                  }
                }
              } else if (lo === a) {
                for (let q = aS; q < aE; q++) {
                  const c = conCells[q];
                  if (stB[c] !== sb && state[c] === 0) { state[c] = 2; unknown--; knownMines++; progressed = true; }
                }
              }
            }
            if (b > 0) {
              const lo = bNeed - U, hi = bNeed - L;
              if (hi === 0) {
                for (let q = bS; q < bE; q++) {
                  const c = conCells[q];
                  if (stA[c] !== sa && state[c] === 0) {
                    if (mine[c]) { invalid = true; break pairLoop; }
                    state[c] = 1; unknown--;
                    if (adj[c] === 0) stack[sp++] = c;
                    progressed = true;
                  }
                }
              } else if (lo === b) {
                for (let q = bS; q < bE; q++) {
                  const c = conCells[q];
                  if (stA[c] !== sa && state[c] === 0) { state[c] = 2; unknown--; knownMines++; progressed = true; }
                }
              }
            }
            if (progressed) break pairLoop;
          }
        }
      }
      if (invalid) return fail(rounds);
      if (progressed) { flush(); continue; }

      /* ---- 4) 全局规则 ---- */
      const remaining = totalMines - knownMines;
      if (remaining < 0 || remaining > unknown) return fail(rounds);
      if (remaining === 0) {
        for (let i = 0; i < N; i++) {
          if (state[i] === 0) {
            if (mine[i]) { invalid = true; break; }
            state[i] = 1; unknown--;
            if (adj[i] === 0) stack[sp++] = i;
            progressed = true;
          }
        }
      } else if (remaining === unknown) {
        for (let i = 0; i < N; i++) {
          if (state[i] === 0) { state[i] = 2; unknown--; knownMines++; progressed = true; }
        }
      }
      if (invalid) return fail(rounds);
      if (progressed) { flush(); continue; }

      /* ---- 5) 连通分量有界枚举 ---- */
      const nV = buildVars(ctx);
      if (nV === 0) break;
      const outer = unknown - nV;
      const nComp = buildComponents(ctx, nV);
      ctx.nodes = 0;

      for (let c = 0; c < nComp; c++) {
        setupComponent(ctx, c);
        // 第一遍只用「必然成立」的最宽松界：其余分量最多还能放 (nV - nVc) 颗，
        // 外部最多放 outer 颗，因此本分量至少需要 remaining - outer - 其余上限
        const nVc = ctx.nVc;
        const others = nV - nVc;
        let mLo = remaining - outer - others; if (mLo < 0) mLo = 0;
        let mHi = remaining; if (mHi > nVc) mHi = nVc;
        runComponent(ctx, c, mLo, mHi, perCap, globalCap);
      }

      let sumLo = 0, sumHi = 0;
      for (let c = 0; c < nComp; c++) {
        if (ctx.compAborted[c] === 0 && ctx.compSols[c] === 0) return fail(rounds);
        sumLo += ctx.compLo[c];
        sumHi += ctx.compHi[c];
      }
      if (sumLo > remaining || sumHi + outer < remaining) return fail(rounds);

      // 外部未知格的必然结论
      if (outer > 0) {
        if (sumLo === remaining) {
          for (let i = 0; i < N; i++) {
            if (state[i] === 0 && !ctx.inFront[i]) {
              if (mine[i]) { invalid = true; break; }
              state[i] = 1; unknown--;
              if (adj[i] === 0) stack[sp++] = i;
              progressed = true;
            }
          }
          if (invalid) return fail(rounds);
        } else if (sumHi === remaining - outer) {
          for (let i = 0; i < N; i++) {
            if (state[i] === 0 && !ctx.inFront[i]) { state[i] = 2; unknown--; knownMines++; progressed = true; }
          }
        }
      }

      // 用其余分量的界二次收紧本分量，重跑得到更强结论
      let tightened = false;
      for (let c = 0; c < nComp; c++) {
        if (ctx.compAborted[c] === 1) continue;
        const otherLo = sumLo - ctx.compLo[c];
        const otherHi = sumHi - ctx.compHi[c];
        let eLo = remaining - otherHi - outer;
        if (eLo < ctx.compLo[c]) eLo = ctx.compLo[c];
        let eHi = remaining - otherLo;
        if (eHi > ctx.compHi[c]) eHi = ctx.compHi[c];
        if (eLo > eHi) return fail(rounds);
        if (eLo > ctx.compLo[c] || eHi < ctx.compHi[c]) {
          setupComponent(ctx, c);
          runComponent(ctx, c, eLo, eHi, perCap, globalCap);
          tightened = true;
          if (ctx.compAborted[c] === 0 && ctx.compSols[c] === 0) return fail(rounds);
        }
      }

      if (tightened) {
        sumLo = 0; sumHi = 0;
        for (let c = 0; c < nComp; c++) { sumLo += ctx.compLo[c]; sumHi += ctx.compHi[c]; }
        if (sumLo > remaining || sumHi + outer < remaining) return fail(rounds);
        if (outer > 0) {
          if (sumLo === remaining) {
            for (let i = 0; i < N; i++) {
              if (state[i] === 0 && !ctx.inFront[i]) {
                if (mine[i]) { invalid = true; break; }
                state[i] = 1; unknown--;
                if (adj[i] === 0) stack[sp++] = i;
                progressed = true;
              }
            }
            if (invalid) return fail(rounds);
          } else if (sumHi === remaining - outer) {
            for (let i = 0; i < N; i++) {
              if (state[i] === 0 && !ctx.inFront[i]) { state[i] = 2; unknown--; knownMines++; progressed = true; }
            }
          }
        }
      }

      // 分量内逐变量结论
      for (let c = 0; c < nComp; c++) {
        if (ctx.compAborted[c] === 1) continue;
        const sols = ctx.compSols[c];
        const hOff = ctx.compHitsOff[c];
        const vs = ctx.compVarStart[c], ve = ctx.compVarStart[c + 1];
        for (let k = 0; k < ve - vs; k++) {
          const cell = ctx.gCell[ctx.compVarList[vs + k]];
          if (state[cell] !== 0) continue;
          const h = ctx.hitsBuf[hOff + k];
          if (h === sols) {
            state[cell] = 2; unknown--; knownMines++; progressed = true;
          } else if (h === 0) {
            if (mine[cell]) { invalid = true; break; }
            state[cell] = 1; unknown--;
            if (adj[cell] === 0) stack[sp++] = cell;
            progressed = true;
          }
        }
        if (invalid) break;
      }
      if (invalid) return fail(rounds);
      if (progressed) { flush(); continue; }

      break; // 逻辑卡死：必须猜
    }

    res.solved = false; res.invalid = false; res.unknown = unknown; res.rounds = rounds;
    return res;
  }

  /* ============================================================
   * 对外求解接口（每次分配独立上下文，结果可长期持有）
   * ============================================================ */
  function solve(o) {
    const rows = o.rows, cols = o.cols;
    const ctx = createCtx(rows, cols);
    const nb = o.nb || neighborsOf(rows, cols);
    const r = solveCtx(ctx, o.mine, o.adj, nb, o.start, o.totalMines, o.nodeCap);
    // 拷贝一份，避免调用方持有被后续求解覆盖的缓冲
    return {
      solved: r.solved,
      invalid: r.invalid,
      state: ctx.state.slice(),
      unknown: r.unknown,
      rounds: r.rounds
    };
  }

  /**
   * 从玩家可见信息继续推理，供单局胜率估算使用。
   * state: 0=未知，1=已翻开/已确定安全，2=已插旗/已确定雷
   * adj:   完整邻接数字；求解器只在格子被推定为安全后才读取其数字
   */
  /** 可见信息推理只在当前尺寸上复用一套缓冲，避免每次 HUD 刷新重新分配 */
  const visibleCtxCache = new Map();
  function visibleCtx(rows, cols) {
    const key = rows + 'x' + cols;
    let ctx = visibleCtxCache.get(key);
    if (!ctx) { ctx = createCtx(rows, cols); visibleCtxCache.set(key, ctx); }
    return ctx;
  }

  function analyzeVisible(o) {
    const rows = o.rows, cols = o.cols;
    const ctx = visibleCtx(rows, cols);
    const nb = o.nb || neighborsOf(rows, cols);
    const r = solveCtx(ctx, o.mine, o.adj, nb, -1, o.totalMines, o.nodeCap || 12000,
      { state: o.state }, !!o.basicOnly);
    let knownSafe = 0;
    if (o.wantState) {
      for (let i = 0; i < ctx.N; i++) if (r.state[i] === 1) knownSafe++;
    }
    return {
      solved: r.solved,
      invalid: r.invalid,
      unknown: r.unknown,
      knownSafe: knownSafe,
      knownMines: r.knownMines,
      state: o.wantState ? r.state.slice() : null
    };
  }

  /* ============================================================
   * 生成器
   * ============================================================ */

  /** 随机布雷（排除 zone 中的格子） */
  function placeRandom(N, mines, zoneSet, rng) {
    const mine = new Uint8Array(N);
    const pool = [];
    for (let i = 0; i < N; i++) if (!zoneSet.has(i)) pool.push(i);
    if (mines > pool.length) return null;
    for (let k = 0; k < mines; k++) {
      const j = k + Math.floor(rng() * (pool.length - k));
      const tmp = pool[k]; pool[k] = pool[j]; pool[j] = tmp;
      mine[pool[k]] = 1;
    }
    return mine;
  }

  /** 无猜搜索内用：在预分配候选池上做部分洗牌，返回交换轨迹以便原样还原。
   *  swaps 可由调用方复用，避免每次尝试都分配一条交换轨迹。 */
  function placeRandomFast(pool, count, mine, rng, swaps) {
    if (!swaps || swaps.length < count) swaps = new Int32Array(count);
    mine.fill(0);
    // 必须从「整个候选池」中取 count 个：洗牌范围用 pool.length 而非 count。
    // 若误用 count，只会在 pool 固定的前 count 格（通常是首行）里洗牌，
    // 导致雷永远挤在第一行/一列（无猜模式一字排列的根因）。
    const len = pool.length;
    for (let k = 0; k < count; k++) {
      const j = k + Math.floor(rng() * (len - k));
      if (j !== k) {
        const t = pool[k]; pool[k] = pool[j]; pool[j] = t;
      }
      swaps[k] = j;
      mine[pool[k]] = 1;
    }
    return swaps;
  }

  function undoPoolSwaps(pool, swaps) {
    for (let k = swaps.length - 1; k >= 0; k--) {
      const j = swaps[k];
      if (j === k) continue;
      const t = pool[k]; pool[k] = pool[j]; pool[j] = t;
    }
  }

  /**
   * 纯猜模式专用种子布局：在首击安全区外围一圈（切比雪夫距离 2）布雷，
   * 阻断首击后零值区域的外扩，让其余棋盘保持未知。
   * 局部爬山无法从随机布局「一步到位」形成这种环形结构，因此直接作为初始解。
   */
  function placeRingSeed(rows, cols, mines, start, zoneSet, rng) {
    const N = rows * cols;
    const mine = new Uint8Array(N);
    const sr = Math.floor(start / cols), sc = start % cols;
    const ring = [];
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== 2) continue;
        const r = sr + dr, c = sc + dc;
        if (r < 0 || r >= rows || c < 0 || c >= cols) continue;
        const i = r * cols + c;
        if (!zoneSet.has(i)) ring.push(i);
      }
    }
    for (let i = ring.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = ring[i]; ring[i] = ring[j]; ring[j] = t;
    }
    let placed = 0;
    const limit = Math.min(ring.length, mines);
    for (let k = 0; k < limit; k++) { mine[ring[k]] = 1; placed++; }
    const pool = [];
    for (let i = 0; i < N; i++) if (!zoneSet.has(i) && !mine[i]) pool.push(i);
    for (let k = 0; k < mines - placed; k++) {
      if (k >= pool.length) return null;
      const j = k + Math.floor(rng() * (pool.length - k));
      const t = pool[k]; pool[k] = pool[j]; pool[j] = t;
      mine[pool[k]] = 1;
    }
    return mine;
  }

  /**
   * 局部变异修复：保持总雷数不变、保持首击安全区无雷。
   * 以「前沿」（邻接已翻开格的未知格）为目标区域：
   *   - 前沿上有雷 → 挪到远离前沿的空格（减少歧义）
   *   - 前沿上缺雷 → 从远处挪一颗进来（补足信息）
   * 实测（tools/tune.js）：用整个前沿作为目标区域，比只聚焦「歧义格邻域」
   * 成功率高得多 —— 目标区域过窄会让搜索卡在局部最优。
   * @returns 是否至少改动了一颗雷
   */
  /** 交换两颗雷的位置后，只重算受影响格子的邻接雷数，避免每次变异全盘重算。
   *  scratch 由生成器复用（最多 18 个下标：两格自身 + 各自 8 邻域）。 */
  function updateAdjAfterSwap(mine, adj, nb, from, to, scratch) {
    if (!adj || !nb) return;
    var touched = scratch || [];
    var t = 0;
    touched[t++] = from;
    touched[t++] = to;
    var a = nb[from];
    for (var i = 0; i < a.length; i++) touched[t++] = a[i];
    var b = nb[to];
    for (var j = 0; j < b.length; j++) touched[t++] = b[j];
    for (var m = 0; m < t; m++) {
      var c = touched[m];
      var list = nb[c];
      var n = 0;
      for (var k = 0; k < list.length; k++) if (mine[list[k]]) n++;
      adj[c] = n;
    }
  }

  function mutate(ctx, mine, zoneMask, rng, k, adj, nb, scratch) {
    const N = ctx.N;
    const state = ctx.state;
    const inFront = ctx.inFront;
    const inM = ctx.mInM, inS = ctx.mInS, outM = ctx.mOutM, outS = ctx.mOutS;

    let nInM = 0, nInS = 0, nOutM = 0, nOutS = 0;
    for (let i = 0; i < N; i++) {
      if (state[i] !== 0 || zoneMask[i]) continue;
      const isMine = mine[i] === 1;
      if (inFront[i] === 1) {
        if (isMine) inM[nInM++] = i; else inS[nInS++] = i;
      } else {
        if (isMine) outM[nOutM++] = i; else outS[nOutS++] = i;
      }
    }

    let moved = 0;
    for (let t = 0; t < k; t++) {
      const canRemove = nInM > 0 && nOutS > 0;   // 区域内的雷 → 区域外的空格
      const canAdd = nInS > 0 && nOutM > 0;      // 区域外的雷 → 区域内的空格
      if (!canRemove && !canAdd) break;
      const doRemove = canRemove && (!canAdd || rng() < 0.5);
      if (doRemove) {
        const a = Math.floor(rng() * nInM);
        const b = Math.floor(rng() * nOutS);
        const from = inM[a]; inM[a] = inM[--nInM];
        const to = outS[b]; outS[b] = outS[--nOutS];
        mine[from] = 0; mine[to] = 1;
        updateAdjAfterSwap(mine, adj, nb, from, to, scratch);
      } else {
        const a = Math.floor(rng() * nInS);
        const b = Math.floor(rng() * nOutM);
        const to = inS[a]; inS[a] = inS[--nInS];
        const from = outM[b]; outM[b] = outM[--nOutM];
        mine[to] = 1; mine[from] = 0;
        updateAdjAfterSwap(mine, adj, nb, from, to, scratch);
      }
      moved++;
    }

    if (moved === 0) {
      // 兜底：区域内/外任意互换一颗
      const nM = nInM + nOutM, nS = nInS + nOutS;
      if (nM === 0 || nS === 0) return false;
      const pi = Math.floor(rng() * nM);
      const pj = Math.floor(rng() * nS);
      const from = pi < nInM ? inM[pi] : outM[pi - nInM];
      const to = pj < nInS ? inS[pj] : outS[pj - nInS];
      if (from === to) return false;
      mine[from] = 0; mine[to] = 1;
      updateAdjAfterSwap(mine, adj, nb, from, to, scratch);
      return true;
    }
    return true;
  }

  /** 首击安全区：默认 3×3；格子不够时退化为「仅首击格」 */
  function buildZone(rows, cols, start, mines, nb) {
    const N = rows * cols;
    const zone = new Set();
    zone.add(start);
    if (N - mines >= 9) {
      const list = nb[start];
      for (let k = 0; k < list.length; k++) zone.add(list[k]);
    }
    return zone;
  }

  /**
   * 雷区聚集度评分（越大越聚集），用于拒绝「一字排列 / 全挤一团」的退化解。
   * 退化解虽然逻辑上无猜（数字连成一片极易推理），但观感极差。
   * 评分 = 最大单行雷占比 + 最大单列雷占比 + 相邻雷对占比，三项均在 0~1 附近。
   * 复用传入的 rowCount/colCount 缓冲，避免每次求解分配。
   */
  function clumpScore(mine, rows, cols, mines, rowCount, colCount, quadCount) {
    rowCount.fill(0); colCount.fill(0);
    const quad = quadCount || new Int32Array(4);
    quad.fill(0);
    const midRow = (rows / 2) | 0, midCol = (cols / 2) | 0;
    let adjPairs = 0;
    for (let i = 0; i < mine.length; i++) {
      if (!mine[i]) continue;
      const r = (i / cols) | 0, c = i % cols;
      rowCount[r]++; colCount[c]++;
      quad[(r >= midRow ? 2 : 0) + (c >= midCol ? 1 : 0)]++;
      const right = c + 1 < cols && mine[i + 1];
      const down = r + 1 < rows && mine[i + cols];
      const diagDR = r + 1 < rows && c + 1 < cols && mine[i + cols + 1];
      const diagDL = r + 1 < rows && c > 0 && mine[i + cols - 1];
      if (right) adjPairs++;
      if (down) adjPairs++;
      if (diagDR) adjPairs++;
      if (diagDL) adjPairs++;
    }
    let maxRow = 0, maxCol = 0;
    for (let r = 0; r < rows; r++) if (rowCount[r] > maxRow) maxRow = rowCount[r];
    for (let c = 0; c < cols; c++) if (colCount[c] > maxCol) maxCol = colCount[c];
    // 相邻雷对上限：8 邻域可能有 4 个方向重复计，正常随机布局远低于满值
    const pairRatio = mines > 1 ? adjPairs / (mines * 2) : 0;
    // 象限均衡：单象限超过 45% 的雷会显得「全挤一角」，轻惩罚即可自然打散
    let maxQuad = 0;
    for (let q = 0; q < 4; q++) if (quad[q] > maxQuad) maxQuad = quad[q];
    const quadPenalty = Math.max(0, maxQuad / mines - 0.45) * 0.5;
    return maxRow / mines + maxCol / mines + pairRatio + quadPenalty;
  }

  /** 无猜可生成密度上限（实测标定，见 tools/tune.js） */
  var MAX_NOGUESS_DENSITY = 0.36;

  /** 启发式判断：该配置是否「有可能」生成无猜布局 */
  function noGuessFeasible(rows, cols, mines) {
    const N = rows * cols;
    if (N < 2) return false;
    if (mines >= N) return false;              // 至少要有一个安全格
    return mines / N <= MAX_NOGUESS_DENSITY;
  }

  /**
   * 生成无猜布局
   * 策略：随机布雷 → 若卡死，以「剩余未知格数」为能量做定向局部搜索
   *       （围绕歧义区域挪雷，允许有限度变差以跳出局部最优）
   * @returns {Promise<{ok:boolean, mine:Uint8Array, attempts:number, ms:number, reason?:string}>}
   */
  async function generateNoGuess(opts) {
    const rows = opts.rows, cols = opts.cols, mines = opts.mines, start = opts.start;
    const rng = opts.rng || Math.random;
    const maxAttempts = opts.maxAttempts || 4000;
    const budgetMs = opts.budgetMs || 8000;
    const nodeCap = opts.nodeCap || 60000;
    const onProgress = opts.onProgress || null;
    const N = rows * cols;
    const nb = opts.nb || neighborsOf(rows, cols);
    const zoneSet = buildZone(rows, cols, start, mines, nb);
    const density = mines / N;
    // 修复步数随密度上升：密度越高，单次随机布局离可解越远，需要更深的局部搜索
    const repairs = opts.repairs != null ? opts.repairs
      : Math.max(40, Math.min(150, Math.round(40 + (density - 0.2) * 625)));

    const poolLen = N - zoneSet.size;
    if (mines > poolLen) {
      return { ok: false, mine: null, attempts: 0, ms: 0, reason: 'too-many-mines' };
    }
    // 候选池与搜索缓冲一次分配、跨尝试复用；每次尝试只做部分洗牌并原样还原
    const pool = new Int32Array(poolLen);
    let p = 0;
    for (let i = 0; i < N; i++) if (!zoneSet.has(i)) pool[p++] = i;
    const ctx = createCtx(rows, cols);
    const zoneMask = new Uint8Array(N);
    zoneSet.forEach(function (i) { zoneMask[i] = 1; });
    const mine = new Uint8Array(N);
    const adj = new Uint8Array(N);
    const bestMine = new Uint8Array(N);
    const bestAdj = new Uint8Array(N);
    const bestState = new Uint8Array(N);
    const bestFront = new Uint8Array(N);
    let haveBest = false;
    // 分散度：优先返回雷分布自然的无猜局，避免「一字排列」这种极易推理但观感极差的退化解
    const rowCount = new Int32Array(rows), colCount = new Int32Array(cols), quadCount = new Int32Array(4);
    // 交换轨迹与邻接重算缓冲跨尝试复用，避免高频搜索时产生大量短命数组
    const swaps = new Int32Array(mines), swapTouched = new Int32Array(24);
    // 分散度阈值：随机自然局约 0.8，一字排列约 1.5+；留出余量取 1.15
    const CLUMP_LIMIT = 1.15;
    // 首击洪水：展开过大（>棋盘 32%）会一遍通关、缺少可玩层次。
    // 用独立 seen 缓冲复用，避免每次尝试重新分配。
    const floodSeen = new Uint8Array(N);
    const floodStack = new Int32Array(N);
    let floodMark = 0;
    const FLOOD_LIMIT = Math.max(6, Math.floor(N * 0.32));
    function firstFloodTooBig(a) {
      ++floodMark;
      let sp = 0, count = 0;
      floodStack[sp++] = start; floodSeen[start] = floodMark;
      while (sp) {
        const cur = floodStack[--sp];
        count++;
        if (count > FLOOD_LIMIT) return true;
        if (a[cur] !== 0) continue;
        const list = nb[cur];
        for (let k = 0; k < list.length; k++) {
          const n = list[k];
          if (floodSeen[n] === floodMark || a[n] !== 0) continue;
          floodSeen[n] = floodMark;
          floodStack[sp++] = n;
        }
      }
      return false;
    }
    let bestSolvedMine = null;      // 已求解候选中分散度最好的布局
    let bestSolvedScore = Infinity;

    const t0 = Date.now();
    let attempts = 0;
    let lastMine = null;

    function attempt() {
      attempts++;
      placeRandomFast(pool, mines, mine, rng, swaps);
      function finish(out) { undoPoolSwaps(pool, swaps); return out; }

      computeAdj(mine, nb, adj);
      let res = solveCtx(ctx, mine, adj, nb, start, mines, nodeCap);
      if (res.solved) {
        const score = clumpScore(mine, rows, cols, mines, rowCount, colCount, quadCount);
        const floodBig = firstFloodTooBig(adj);
        if (score <= CLUMP_LIMIT && !floodBig) return finish({ ok: true, mine: mine, done: true });
        // 退化解（雷聚集 / 首击一遍通关）：记为候选，综合分越低越好
        const rank = score + (floodBig ? 1 : 0);
        if (rank < bestSolvedScore) {
          bestSolvedScore = rank;
          if (!bestSolvedMine) bestSolvedMine = new Uint8Array(N);
          bestSolvedMine.set(mine);
        }
      }
      if (res.invalid) return finish({ ok: false, mine: mine, done: false });

      let best = res.unknown;
      if (!haveBest) {
        bestMine.set(mine); bestAdj.set(adj);
        bestState.set(ctx.state); bestFront.set(ctx.inFront);
        haveBest = true;
      }
      let stagnant = 0;

      for (let step = 0; step < repairs; step++) {
        const k = stagnant >= 14 ? 3 : (stagnant >= 5 ? 2 : 1);
        if (!mutate(ctx, mine, zoneMask, rng, k, adj, nb, swapTouched)) break;
        res = solveCtx(ctx, mine, adj, nb, start, mines, nodeCap);
        if (res.solved) {
          const score = clumpScore(mine, rows, cols, mines, rowCount, colCount, quadCount);
          const floodBig = firstFloodTooBig(adj);
          if (score <= CLUMP_LIMIT && !floodBig) return finish({ ok: true, mine: mine, done: true });
          const rank = score + (floodBig ? 1 : 0);
          if (rank < bestSolvedScore) {
            bestSolvedScore = rank;
            if (!bestSolvedMine) bestSolvedMine = new Uint8Array(N);
            bestSolvedMine.set(mine);
          }
          // 不加 stagnant：继续搜索更合理的解，而非停留在这个退化解上
          continue;
        }
        if (res.invalid) {
          mine.set(bestMine);
          adj.set(bestAdj);
          ctx.state.set(bestState);
          ctx.inFront.set(bestFront);
          stagnant++;
          continue;
        }
        if (res.unknown < best) {
          best = res.unknown;
          bestMine.set(mine);
          bestAdj.set(adj);
          bestState.set(ctx.state);
          bestFront.set(ctx.inFront);
          stagnant = 0;
          continue;
        }
        // 允许有限度变差，避免陷入局部最优
        const slack = stagnant >= 12 ? 2 : (stagnant >= 5 ? 1 : 0);
        if (res.unknown <= best + slack) {
          stagnant++;
        } else {
          mine.set(bestMine);
          adj.set(bestAdj);
          ctx.state.set(bestState);
          ctx.inFront.set(bestFront);
          stagnant++;
        }
      }
      return finish({ ok: false, mine: bestMine, done: false });
    }

    function freeze(m) { return m ? m.slice() : null; }
    // 兜底：宁可返回一个略微聚集但确实无猜的布局，也不要返回未解完的棋盘
    function fallbackMine() { return bestSolvedMine || lastMine; }

    function run() {
      const slice = Date.now();
      while (attempts < maxAttempts) {
        const out = attempt();
        if (out.done) {
          return { ok: out.ok, mine: freeze(out.mine), attempts: attempts, ms: Date.now() - t0, reason: out.reason };
        }
        lastMine = out.mine;
        if (Date.now() - slice > 40) {
          if (Date.now() - t0 > budgetMs) {
            const used = !!bestSolvedMine;
            return { ok: used, mine: freeze(fallbackMine()), attempts: attempts, ms: Date.now() - t0,
              reason: used ? 'ok-dense' : 'timeout' };
          }
          if (onProgress) {
            try { onProgress({ attempts: attempts, ms: Date.now() - t0 }); } catch (e) { /* ignore */ }
          }
          return null; // 让出主线程
        }
      }
      const used = !!bestSolvedMine;
      return { ok: used, mine: freeze(fallbackMine()), attempts: attempts, ms: Date.now() - t0,
        reason: used ? 'ok-dense' : 'max-attempts' };
    }

    while (true) {
      const out = run();
      if (out) return out;
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }
  }

  /**
   * 生成「纯猜」布局：与无猜模式相反，在首击安全的前提下最大化
   * 「首击后经完整逻辑推理仍无法确定的格子数」——也就是玩家必须靠猜的格子。
   * 做法：随机布雷 → 以 unknown 为能量做局部爬山（挪雷，保持雷数与首击安全区）。
   * @returns {Promise<{ok:boolean, mine:Uint8Array, unknown:number, attempts:number, ms:number}>}
   */
  async function generateGuessHeavy(opts) {
    const rows = opts.rows, cols = opts.cols, mines = opts.mines, start = opts.start;
    const rng = opts.rng || Math.random;
    const budgetMs = opts.budgetMs || 1400;
    const nodeCap = opts.nodeCap || 60000;
    const maxAttempts = opts.maxAttempts || 200;
    const steps = opts.steps || 40;
    const ringRate = opts.ringRate != null ? opts.ringRate : 0.5;
    const onProgress = opts.onProgress || null;
    const N = rows * cols;
    const nb = opts.nb || neighborsOf(rows, cols);
    const zoneSet = buildZone(rows, cols, start, mines, nb);
    const ctx = createCtx(rows, cols);
    const zoneMask = new Uint8Array(N);
    zoneSet.forEach(function (i) { zoneMask[i] = 1; });
    const swapTouched = new Int32Array(24);

    const t0 = Date.now();
    let attempts = 0, bestScore = -1, bestMine = null;

    function attempt() {
      attempts++;
      // 每隔几轮从全局最优解附近重启，避免重复探索低质量区域
      let cur = null;
      if (bestMine && attempts % 5 === 0 && rng() < 0.75) {
        cur = bestMine.slice();
        mutate(ctx, cur, zoneMask, rng, 2 + Math.floor(rng() * 2), null, null, swapTouched);
      }
      if (!cur) cur = rng() < ringRate
        ? placeRingSeed(rows, cols, mines, start, zoneSet, rng)
        : placeRandom(N, mines, zoneSet, rng);
      if (!cur) cur = placeRandom(N, mines, zoneSet, rng);
      if (!cur) return;
      let adj = computeAdj(cur, nb);
      let res = solveCtx(ctx, cur, adj, nb, start, mines, nodeCap);
      if (res.invalid) return;
      let score = res.unknown;
      let attemptBest = score;
      let bestCur = cur.slice();
      let stagnant = 0;

      for (let s = 0; s < steps; s++) {
        const cand = cur.slice();
        const cadj = adj.slice();
        const k = stagnant >= 10 ? 3 : (stagnant >= 4 ? 2 : 1);
        if (!mutate(ctx, cand, zoneMask, rng, k, cadj, nb, swapTouched)) break;
        const cres = solveCtx(ctx, cand, cadj, nb, start, mines, nodeCap);
        if (cres.invalid) {
          // 恢复 ctx.state，供下一次 mutate 使用
          solveCtx(ctx, cur, adj, nb, start, mines, nodeCap);
          stagnant++;
          continue;
        }
        // 退火：前期允许小幅变差，后期只接受改进，兼顾跳出局部最优与稳定收敛
        const cool = 1 - s / steps;
        const tolerance = Math.ceil(3 * cool);
        const improved = cres.unknown > score;
        const accept = improved ||
          (cres.unknown >= score - tolerance && rng() < 0.32 * cool);
        if (accept) {
          cur = cand;
          adj = cadj;
          score = cres.unknown;
          stagnant = improved ? 0 : stagnant + 1;
          if (score > attemptBest) { attemptBest = score; bestCur = cand.slice(); }
        } else {
          solveCtx(ctx, cur, adj, nb, start, mines, nodeCap);
          stagnant++;
        }
      }
      if (attemptBest > bestScore) {
        bestScore = attemptBest;
        bestMine = bestCur.slice();
      }
    }

    function runSlice() {
      const slice = Date.now();
      while (attempts < maxAttempts) {
        attempt();
        if (Date.now() - slice > 35) {
          if (Date.now() - t0 > budgetMs) return true;
          if (onProgress) {
            try { onProgress({ attempts: attempts, ms: Date.now() - t0, guesses: Math.max(0, bestScore) }); } catch (e) { /* ignore */ }
          }
          return false; // 让出主线程
        }
      }
      return true;
    }

    while (!runSlice()) await new Promise(function (resolve) { setTimeout(resolve, 0); });

    // 用更高的节点上限复核最终分数，避免搜索时截断导致虚高
    if (bestMine) {
      const check = solve({
        rows: rows, cols: cols, mine: bestMine, adj: computeAdj(bestMine, nb),
        nb: nb, start: start, totalMines: mines, nodeCap: 200000
      });
      bestScore = check.unknown;
    }
    return {
      ok: !!bestMine,
      mine: bestMine,
      unknown: Math.max(0, bestScore),
      attempts: attempts,
      ms: Date.now() - t0
    };
  }

  /* ============================================================
   * 复雷模式（一格最多 3 雷）
   * ============================================================ */

  /** 把总雷数拆成单雷 / 双雷 / 三雷三种雷格数量，保持 1s+2d+3t = total */
  function splitMineMix(total) {
    var t = Math.max(0, Math.floor(total / 12));
    var d = Math.max(0, Math.floor((total - 3 * t) / 4));
    var s = Math.max(0, total - 3 * t - 2 * d);
    return { single: s, double: d, triple: t };
  }

  /** 复雷局的可用雷格数（与雷的总颗数不同） */
  function mixCells(mix) {
    return (mix.single || 0) + (mix.double || 0) + (mix.triple || 0);
  }

  function mixUnits(mix) {
    return (mix.single || 0) + 2 * (mix.double || 0) + 3 * (mix.triple || 0);
  }

  /** 首击 0 值连锁展开规模（只读模拟，不改动对局状态） */
  function floodSize(adj, start) {
    const N = adj.length;
    const seen = new Uint8Array(N);
    let count = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const cur = stack.pop();
      count++;
      if (adj[cur] !== 0) continue;
      const list = nbOfFlood[cur];
      for (let k = 0; k < list.length; k++) {
        const n = list[k];
        if (seen[n] || adj[n] !== 0) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    return count;
  }
  var nbOfFlood = null;

  /**
   * 可玩性评分：
   * - 首击展开控制在棋盘的一小部分（太小没手感，太大一遍通关）
   * - 保留足够的前沿数字格，且让 9 以上的「大数字」出现在可见区域
   * - 惩罚三雷扎堆与过高的雷格密度，保证局中有可推理空间
   */
  function playabilityScore(mine, adj, start, N) {
    const R = floodSize(adj, start);
    const ratio = R / N;
    let sc = 0;
    if (ratio < 0.05) sc -= (0.05 - ratio) * 260;
    else if (ratio > 0.30) sc -= (ratio - 0.30) * 220;
    else sc += 14;

    let frontier = 0, high = 0, seenVal = new Uint8Array(25), distinct = 0;
    for (let i = 0; i < N; i++) {
      const v = adj[i];
      if (!seenVal[v]) { seenVal[v] = 1; distinct++; }
      if (v > 0) {
        frontier++;
        if (v >= 9) high++;
      }
    }
    sc += Math.min(frontier, 48) * 0.32;
    sc += Math.min(high, 18) * 1.8;
    sc += distinct * 0.7;

    // 三雷相邻会形成几乎无从下手的死角，轻度惩罚即可，不做硬性禁止
    let triples = 0;
    for (let i = 0; i < N; i++) {
      if (mine[i] !== 3) continue;
      const list = neighborsOfCache[i];
      for (let k = 0; k < list.length; k++) if (mine[list[k]] === 3) triples++;
    }
    sc -= triples * 0.9;
    sc -= Math.max(0, mixCellsCount / N - 0.30) * 90;
    return sc;
  }
  var neighborsOfCache = null;
  var mixCellsCount = 0;

  /** 交换两格的雷层数（含 0），总雷数与三档数量均保持不变 */
  function swapMineValues(mine, adj, nb, a, b, scratch) {
    if (a === b || mine[a] === mine[b]) return false;
    var va = mine[a];
    mine[a] = mine[b];
    mine[b] = va;
    updateAdjAfterSwap(mine, adj, nb, a, b, scratch);
    return true;
  }

  /**
   * 生成复雷布局：按三档雷格数量随机撒点，再以可玩性为能量做局部搜索。
   * 变异只交换两格取值，因此总雷数与三档分布始终精确不变。
   */
  async function generateMultiMine(opts) {
    const rows = opts.rows, cols = opts.cols, start = opts.start;
    const total = opts.mines;
    const mix = opts.mix || splitMineMix(total);
    const rng = opts.rng || Math.random;
    const budgetMs = opts.budgetMs || 1100;
    const maxAttempts = opts.maxAttempts || 120;
    const steps = opts.steps || 32;
    const onProgress = opts.onProgress || null;
    const N = rows * cols;
    const nb = opts.nb || neighborsOf(rows, cols);
    nbOfFlood = nb;
    neighborsOfCache = nb;
    mixCellsCount = mixCells(mix);
    const zoneSet = buildZone(rows, cols, start, mixCellsCount, nb);
    const pool = [];
    for (let i = 0; i < N; i++) if (!zoneSet.has(i)) pool.push(i);
    if (pool.length < mixCellsCount) {
      return { ok: false, mine: null, score: -Infinity, reason: 'too-many-mines', attempts: 0, ms: 0 };
    }
    // 变异选点与邻接重算全部复用缓冲，避免高频局部搜索反复分配临时数组
    const heavyBuf = new Int32Array(pool.length), nearBuf = new Int32Array(8);
    const pairBuf = new Int32Array(2), swapTouched = new Int32Array(24);

    const t0 = Date.now();
    let attempts = 0, bestScore = -Infinity, bestMine = null, bestFlood = 0;

    function seed() {
      const mine = new Uint8Array(N);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
      let k = 0;
      for (let t = 0; t < mix.triple; t++) mine[pool[k++]] = 3;
      for (let d = 0; d < mix.double; d++) mine[pool[k++]] = 2;
      for (let s = 0; s < mix.single; s++) mine[pool[k++]] = 1;
      return mine;
    }

    /** 变异选点：偏向把多层雷格挪到一起，让 8 以上的大数字自然出现 */
    function pickPair(cur) {
      pairBuf[0] = pairBuf[1] = -1;
      if (rng() < 0.4) {
        let hn = 0;
        for (let i = 0; i < pool.length; i++) {
          const idx = pool[i];
          if (cur[idx] >= 2) heavyBuf[hn++] = idx;
        }
        if (hn) {
          const a = heavyBuf[Math.floor(rng() * hn)];
          const list = nb[a];
          let nn = 0;
          for (let k = 0; k < list.length; k++) {
            const n = list[k];
            if (!zoneSet.has(n) && cur[n] < cur[a]) nearBuf[nn++] = n;
          }
          if (nn) {
            pairBuf[0] = a;
            pairBuf[1] = nearBuf[Math.floor(rng() * nn)];
            return pairBuf;
          }
        }
      }
      pairBuf[0] = pool[Math.floor(rng() * pool.length)];
      pairBuf[1] = pool[Math.floor(rng() * pool.length)];
      return pairBuf;
    }

    function attempt() {
      attempts++;
      let cur;
      if (bestMine && attempts % 6 === 0 && rng() < 0.7) {
        cur = bestMine.slice();
        const a = pool[Math.floor(rng() * pool.length)];
        const b = pool[Math.floor(rng() * pool.length)];
        swapMineValues(cur, computeAdj(cur, nb), nb, a, b, swapTouched);
      } else {
        cur = seed();
      }
      let adj = computeAdj(cur, nb);
      let sc = playabilityScore(cur, adj, start, N);
      let localBest = sc, localMine = cur.slice();

      for (let s = 0; s < steps; s++) {
        const cand = cur.slice();
        const cadj = adj.slice();
        const pair = pickPair(cur);
        if (!swapMineValues(cand, cadj, nb, pair[0], pair[1], swapTouched)) continue;
        const cs = playabilityScore(cand, cadj, start, N);
        const cool = 1 - s / steps;
        const accept = cs > sc || (cs >= sc - Math.ceil(2 * cool) && rng() < 0.26 * cool);
        if (accept) {
          cur = cand; adj = cadj; sc = cs;
          if (cs > localBest) { localBest = cs; localMine = cand.slice(); }
        }
      }
      if (localBest > bestScore) {
        bestScore = localBest;
        bestMine = localMine;
        bestFlood = floodSize(computeAdj(bestMine, nb), start);
      }
    }

    const slice = Date.now();
    while (attempts < maxAttempts) {
      attempt();
      if (Date.now() - slice > 35) {
        if (Date.now() - t0 > budgetMs) break;
        if (onProgress) {
          try { onProgress({ attempts: attempts, ms: Date.now() - t0 }); } catch (e) { /* ignore */ }
        }
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
    }
    if (!bestMine) bestMine = seed();
    return {
      ok: true,
      mine: bestMine,
      mix: mix,
      score: bestScore,
      firstFlood: bestFlood,
      attempts: attempts,
      ms: Date.now() - t0
    };
  }

  /** 校验：给定布局从 start 出发是否无猜可解（供存档/调试使用） */
  function verify(rows, cols, mine, start, totalMines) {
    return solve({ rows: rows, cols: cols, mine: mine, adj: computeAdj(mine, neighborsOf(rows, cols)), start: start, totalMines: totalMines });
  }

  return {
    neighborsOf: neighborsOf,
    computeAdj: computeAdj,
    mulberry32: mulberry32,
    createCtx: createCtx,
    solve: solve,
    analyzeVisible: analyzeVisible,
    placeRandom: placeRandom,
    buildZone: buildZone,
    noGuessFeasible: noGuessFeasible,
    generateNoGuess: generateNoGuess,
    generateGuessHeavy: generateGuessHeavy,
    splitMineMix: splitMineMix,
    mixCells: mixCells,
    mixUnits: mixUnits,
    generateMultiMine: generateMultiMine,
    verify: verify
  };
});
