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

  /** 计算每个安全格周围 8 格的有符号雷数（雷格本身记 0；反雷为 -1） */
  function computeAdj(mine, nb, out) {
    const N = mine.length;
    // 复雷上限 3×8=24，正反雷下限 -8，Int8 足够且避免负数被 Uint8 回绕。
    const adj = out || new Int8Array(N);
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
      clueList: new Int32Array(N),
      iCC: new Int32Array(N * 8),
      iCCLen: new Uint8Array(N),
      iNeed: new Int32Array(N),
      iRem: new Int32Array(N),
      iQue: new Int32Array(N),
      iInQ: new Uint8Array(N),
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
    const clueList = ctx.clueList;
    let clueCount = 0;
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
        if (v === 1 && adj[i] > 0) clueList[clueCount++] = i;
      }
    } else {
      if (mine[start]) { res.invalid = true; return res; }
      state[start] = 1; unknown--;
      if (adj[start] > 0) clueList[clueCount++] = start;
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
            if (adj[n] > 0) clueList[clueCount++] = n;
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

    /**
     * 单约束增量传播：状态变化只更新受影响的约束并入队，
     * 新翻开的数字格即时建立约束，零值连锁展开也在队内完成。
     * 与逐轮全量重收集约束的闭包结果一致。
     */
    function incPropagate() {
      const iCC = ctx.iCC, iCCLen = ctx.iCCLen, iNeed = ctx.iNeed, iRem = ctx.iRem;
      const iQue = ctx.iQue, iInQ = ctx.iInQ;
      iCCLen.fill(0);
      iInQ.fill(0);
      let qh = 0, qt = 0, qn = 0;
      let sp2 = 0;
      function enq(ci) {
        if (iInQ[ci]) return;
        iInQ[ci] = 1;
        iQue[qt++] = ci;
        if (qt === N) qt = 0;
        qn++;
      }
      function addCons(ci) {
        let need = adj[ci], rem = 0;
        const list = nb[ci];
        for (let k = 0; k < list.length; k++) {
          const n = list[k], st = state[n];
          if (st === 0) {
            iCC[n * 8 + iCCLen[n]++] = ci;
            rem++;
          } else if (st === 2) need--;
        }
        iNeed[ci] = need;
        iRem[ci] = rem;
        if (need < 0 || need > rem) return false;
        if (rem > 0) enq(ci);
        return true;
      }
      for (let qi = 0; qi < clueCount; qi++) {
        if (!addCons(clueList[qi])) return false;
      }
      while (qn > 0 || sp2 > 0) {
        if (sp2 > 0) {
          // 零值格连锁展开：翻开其相邻未知格（数字格随即建立约束）
          const cur = stack[--sp2];
          const list = nb[cur];
          for (let k = 0; k < list.length; k++) {
            const n = list[k];
            if (state[n] !== 0) continue;
            if (mine[n]) return false;
            state[n] = 1;
            unknown--;
            if (adj[n] > 0) clueList[clueCount++] = n;
            const base = n * 8, len = iCCLen[n];
            for (let t = 0; t < len; t++) {
              const cid = iCC[base + t];
              iRem[cid]--;
              enq(cid);
            }
            if (adj[n] === 0) stack[sp2++] = n;
            else if (adj[n] > 0) { if (!addCons(n)) return false; }
          }
          continue;
        }
        const ci = iQue[qh++];
        if (qh === N) qh = 0;
        qn--;
        iInQ[ci] = 0;
        const rem = iRem[ci], need = iNeed[ci];
        if (rem === 0) {
          if (need !== 0) return false;
          continue;
        }
        if (need < 0 || need > rem) return false;
        if (need !== 0 && need !== rem) continue;
        const isMineRule = need === rem;
        const list = nb[ci];
        for (let k = 0; k < list.length; k++) {
          const n = list[k];
          if (state[n] !== 0) continue;
          if (!isMineRule) {
            if (mine[n]) return false;
            state[n] = 1;
            unknown--;
            if (adj[n] > 0) clueList[clueCount++] = n;
            const base = n * 8, len = iCCLen[n];
            for (let t = 0; t < len; t++) {
              const cid = iCC[base + t];
              iRem[cid]--;
              enq(cid);
            }
            if (adj[n] === 0) stack[sp2++] = n;
            else if (adj[n] > 0) { if (!addCons(n)) return false; }
          } else {
            state[n] = 2;
            unknown--;
            knownMines++;
            const base = n * 8, len = iCCLen[n];
            for (let t = 0; t < len; t++) {
              const cid = iCC[base + t];
              iRem[cid]--;
              iNeed[cid]--;
              enq(cid);
            }
          }
        }
      }
      return true;
    }

    let rounds = 0;
    while (true) {
      if (invalid) return fail(rounds);
      if (unknown === 0) return done(rounds);
      rounds++;
      let progressed = false;

      // 单约束增量闭包（含零值展开）；随后仍保留原逐轮逻辑处理成对/全局/枚举推理
      if (!incPropagate()) { invalid = true; return fail(rounds); }
      if (unknown === 0) return done(rounds);
      if (basicOnly) break;

      /* ---- 1) 收集约束 ---- */
      ccLen.fill(0);
      let nCons = 0, pos = 0;
      for (let qi = 0; qi < clueCount; qi++) {
        const i = clueList[qi];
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
              if (adj[c] > 0) clueList[clueCount++] = c;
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
                    if (adj[c] > 0) clueList[clueCount++] = c;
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
                    if (adj[c] > 0) clueList[clueCount++] = c;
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
            if (adj[i] > 0) clueList[clueCount++] = i;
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
              if (adj[i] > 0) clueList[clueCount++] = i;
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
                if (adj[i] > 0) clueList[clueCount++] = i;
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
            if (adj[cell] > 0) clueList[clueCount++] = cell;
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
   * 局面概率分析：仅依据玩家可见信息精确枚举所有可能雷区
   * ------------------------------------------------------------
   * 可见信息 = 已翻开格的数字 + 已确认的旗 + 剩余雷数。
   * 1) 把每个已翻开数字写成「周围未知格含雷数 = 数字 - 周围旗数」的约束；
   * 2) 先做约束传播：need=0 的格子必安全、need=剩余格数 的格子必为雷，
   *    把确定格从约束中消去，剩下的「未定核心」往往小很多；
   * 3) 按共享约束把未定核心拆成连通分量，小分量直接 DFS 枚举全部可行解，
   *    大分量（前沿很长、树宽很小）用最小度消元 + 团树正反向消息传递精确
   *    求出每格含雷概率的雷数分布；
   * 4) 再与不受约束的外部未知格按组合数 C(outer, m) 汇总，得到每格精确后验。
   * 全过程不读取任何隐藏格的雷或数字。
   * ============================================================ */

  const probWsCache = new Map();
  function probWorkspace(rows, cols) {
    const key = rows + 'x' + cols;
    let ws = probWsCache.get(key);
    if (ws) return ws;
    const N = rows * cols;
    ws = {
      N: N,
      probs: new Float64Array(N),      // 输出：每格含雷概率（非未知格为 -1）
      varIdx: new Int32Array(N),       // 格子 → 前沿变量序号（-1 表示不在约束中）
      varCell: new Int32Array(N),      // 前沿变量序号 → 格子
      conStart: new Int32Array(N + 1),
      conVars: new Int32Array(N * 8),  // 约束内变量（先存格子，再原位换成变量序号）
      conNeed: new Int32Array(N),
      conRem: new Int32Array(N),
      vcStart: new Int32Array(N + 1),  // 变量 → 约束 反向表
      vcList: new Int32Array(N * 8),
      fixed: new Int32Array(N),        // 约束传播后：-1 未定 / 0 必安全 / 1 必为雷
      coreMap: new Int32Array(N),      // 前沿变量 → 未定核心变量序号
      coreVarCell: new Int32Array(N),  // 未定核心变量序号 → 格子
      uf: new Int32Array(N),
      ufRank: new Uint8Array(N),
      rootId: new Int32Array(N),
      compOf: new Int32Array(N),
      compStart: new Int32Array(N + 1),
      compVars: new Int32Array(N),
      compConStart: new Int32Array(N + 1),
      compConList: new Int32Array(N),
      order: new Int32Array(N),
      localOf: new Int32Array(N),
      spOfLocal: new Int32Array(N),
      degBuf: new Int32Array(N),
      lcStart: new Int32Array(N + 1),  // 分量内：搜索位置 → 局部约束
      lcList: new Int32Array(N * 8),
      lConStart: new Int32Array(N + 1),
      lConVars: new Int32Array(N * 8),
      lConNeed: new Int32Array(N),
      lConLen: new Int32Array(N),
      assign: new Int8Array(N),
      heurSum: new Float64Array(N),
      heurCnt: new Int32Array(N),
      cursor: new Int32Array(N)
    };
    probWsCache.set(key, ws);
    return ws;
  }

  /** 二项式系数行 C(n, 0..n)，double 足够覆盖 720 格棋盘的组合数 */
  const chooseRowCache = new Map();
  function chooseRow(n) {
    let C = chooseRowCache.get(n);
    if (C) return C;
    C = new Float64Array(n + 1);
    C[0] = 1;
    for (let k = 1; k <= n; k++) C[k] = C[k - 1] * (n - k + 1) / k;
    chooseRowCache.set(n, C);
    return C;
  }

  function convolveDP(a, b, limit) {
    const la = a.length, lb = b.length;
    const maxDeg = Math.min(la + lb - 2, limit);
    const out = new Float64Array(maxDeg + 1);
    for (let i = 0; i < la && i <= maxDeg; i++) {
      const ai = a[i];
      if (ai === 0) continue;
      const jmax = Math.min(lb - 1, maxDeg - i);
      for (let j = 0; j <= jmax; j++) {
        const bj = b[j];
        if (bj !== 0) out[i + j] += ai * bj;
      }
    }
    return out;
  }

  function summarizeProb(ws, st, out, N) {
    const P = ws.probs;
    let minP = Infinity, bestCell = -1, unc = 0, safe = 0, minesC = 0;
    for (let i = 0; i < N; i++) {
      if (st[i] !== 0) continue;
      const p = P[i];
      if (p <= 0) safe++;
      else if (p >= 1) minesC++;
      else unc++;
      if (p < minP) { minP = p; bestCell = i; }
    }
    out.bestProb = minP === Infinity ? 0 : Math.max(0, Math.min(1, minP));
    out.bestCell = bestCell;
    out.uncertain = unc;
    out.safeCells = safe;
    out.certainMines = minesC;
  }

  /**
   * 大分量精确求解器：最小度消元（桶消元）+ 团树正反向消息，得到
   *   ways[k]     = 该分量恰有 k 颗雷的可行赋值数（多项式 Z(y) 的系数）
   *   hits[v][k]  = 该分量恰有 k 颗雷且变量 v 为雷的可行赋值数
   * 变量按 0..nVc-1 编号，cons: [{vars: number[], need}]，多项式截断到 K 次。
   * 树宽过大或内存超限时返回 null，由调用方退回近似估计。
   */
  function solveComponentTree(nVc, cons, K) {
    const MAX_SCOPE = 16;
    const MAX_CELLS = 3000000;
    const stride = K + 1;

    /* ---- 1) 最小度消元序 ---- */
    const adj = new Array(nVc);
    for (let i = 0; i < nVc; i++) adj[i] = new Set();
    for (let ci = 0; ci < cons.length; ci++) {
      const vs = cons[ci].vars, L = vs.length;
      for (let a = 0; a < L; a++) {
        for (let b = a + 1; b < L; b++) {
          if (vs[a] !== vs[b]) { adj[vs[a]].add(vs[b]); adj[vs[b]].add(vs[a]); }
        }
      }
    }
    const alive = new Uint8Array(nVc);
    alive.fill(1);
    const deg = new Int32Array(nVc);
    for (let i = 0; i < nVc; i++) deg[i] = adj[i].size;
    const order = new Int32Array(nVc);
    const posOf = new Int32Array(nVc);
    const nbTmp = new Int32Array(nVc);
    for (let step = 0; step < nVc; step++) {
      let best = -1, bestDeg = 1e9;
      for (let v = 0; v < nVc; v++) {
        if (alive[v] && deg[v] < bestDeg) { bestDeg = deg[v]; best = v; }
      }
      if (best < 0) return null;
      order[step] = best;
      posOf[best] = step;
      alive[best] = 0;
      let nn = 0;
      for (const x of adj[best]) if (alive[x]) nbTmp[nn++] = x;
      if (nn + 1 > MAX_SCOPE) return null;
      for (let a = 0; a < nn; a++) {
        const x = nbTmp[a];
        for (let b = a + 1; b < nn; b++) {
          const y = nbTmp[b];
          if (!adj[x].has(y)) { adj[x].add(y); adj[y].add(x); }
        }
      }
      for (let a = 0; a < nn; a++) {
        const x = nbTmp[a];
        adj[x].delete(best);
        let d = 0;
        for (const y of adj[x]) if (alive[y]) d++;
        deg[x] = d;
      }
      deg[best] = 0;
    }

    /* ---- 2) 约束分桶 + 正向消元 ---- */
    const bucketCons = new Array(nVc);
    const bucketMsgs = new Array(nVc);
    for (let i = 0; i < nVc; i++) { bucketCons[i] = []; bucketMsgs[i] = []; }
    for (let ci = 0; ci < cons.length; ci++) {
      const vs = cons[ci].vars;
      let earliest = posOf[vs[0]];
      for (let t = 1; t < vs.length; t++) { const q = posOf[vs[t]]; if (q < earliest) earliest = q; }
      bucketCons[earliest].push(ci);
    }

    let totalCells = 0;
    let rootIdx = -1;
    const nodes = new Array(nVc);
    const accBuf = new Float64Array(stride);
    const nxtBuf = new Float64Array(stride);

    for (let i = 0; i < nVc; i++) {
      const v = order[i];
      const childNodes = bucketMsgs[i];
      const uSet = new Set();
      uSet.add(v);
      const cis = bucketCons[i];
      for (let t = 0; t < cis.length; t++) {
        const vs = cons[cis[t]].vars;
        for (let q = 0; q < vs.length; q++) uSet.add(vs[q]);
      }
      for (let t = 0; t < childNodes.length; t++) {
        const S2 = nodes[childNodes[t]].S;
        for (let q = 0; q < S2.length; q++) uSet.add(S2[q]);
      }
      const U = Array.from(uSet).sort(function (a, b) { return a - b; });
      const m = U.length;
      if (m > MAX_SCOPE) return null;
      const sizeU = 1 << m;
      const idxOf = new Int32Array(nVc).fill(-1);
      for (let k = 0; k < m; k++) idxOf[U[k]] = k;
      const p = idxOf[v];
      const vBit = 1 << p;
      const S = U.filter(function (x) { return x !== v; });
      const sLen = S.length;
      const sizeS = 1 << sLen;

      // 掩码表：所有落在本桶的原始约束
      const maskOK = new Uint8Array(sizeU);
      maskOK.fill(1);
      for (let t = 0; t < cis.length; t++) {
        const cc = cons[cis[t]];
        const need = cc.need;
        const bits = new Int32Array(cc.vars.length);
        for (let q = 0; q < cc.vars.length; q++) bits[q] = 1 << idxOf[cc.vars[q]];
        for (let a = 0; a < sizeU; a++) {
          if (!maskOK[a]) continue;
          let cnt = 0;
          for (let q = 0; q < bits.length; q++) if (a & bits[q]) cnt++;
          if (cnt !== need) maskOK[a] = 0;
        }
      }

      // 子消息投影表
      const childProj = new Array(childNodes.length);
      for (let t = 0; t < childNodes.length; t++) {
        const cs = nodes[childNodes[t]].S;
        const bitPos = new Int32Array(cs.length);
        for (let q = 0; q < cs.length; q++) bitPos[q] = 1 << idxOf[cs[q]];
        const proj = new Int32Array(sizeU);
        for (let a = 0; a < sizeU; a++) {
          let sub = 0;
          for (let q = 0; q < bitPos.length; q++) if (a & bitPos[q]) sub |= 1 << q;
          proj[a] = sub;
        }
        childProj[t] = proj;
      }

      totalCells += sizeU * stride;
      if (totalCells > MAX_CELLS) return null;
      const G = new Float64Array(sizeU * stride);
      const nCh = childNodes.length;
      if (nCh === 0) {
        for (let a = 0; a < sizeU; a++) if (maskOK[a]) G[a * stride] = 1;
      } else if (nCh === 1) {
        const msg = nodes[childNodes[0]].msg, proj = childProj[0];
        for (let a = 0; a < sizeU; a++) {
          if (!maskOK[a]) continue;
          const sb = proj[a] * stride, db = a * stride;
          for (let k = 0; k < stride; k++) G[db + k] = msg[sb + k];
        }
      } else {
        for (let a = 0; a < sizeU; a++) {
          if (!maskOK[a]) continue;
          let first = true;
          for (let t = 0; t < nCh; t++) {
            const msg = nodes[childNodes[t]].msg;
            const sb = childProj[t][a] * stride;
            if (first) {
              for (let k = 0; k < stride; k++) accBuf[k] = msg[sb + k];
              first = false;
            } else {
              nxtBuf.fill(0);
              for (let x = 0; x < stride; x++) {
                const av = accBuf[x];
                if (av === 0) continue;
                for (let y = 0; x + y < stride; y++) {
                  const bv = msg[sb + y];
                  if (bv !== 0) nxtBuf[x + y] += av * bv;
                }
              }
              accBuf.set(nxtBuf);
            }
          }
          const db = a * stride;
          for (let k = 0; k < stride; k++) G[db + k] = accBuf[k];
        }
      }

      // 消去 v：M(s) = G(s, v=0) + y * G(s, v=1)
      totalCells += sizeS * stride;
      if (totalCells > MAX_CELLS) return null;
      const M = new Float64Array(sizeS * stride);
      for (let s = 0; s < sizeS; s++) {
        const low = s & (vBit - 1);
        const high = s >> p;
        const a0 = low | (high << (p + 1));
        const a1 = a0 | vBit;
        const mb = s * stride, b0 = a0 * stride, b1 = a1 * stride;
        for (let k = 0; k < stride; k++) M[mb + k] = G[b0 + k];
        for (let k = 0; k + 1 < stride; k++) M[mb + k + 1] += G[b1 + k];
      }

      // U 赋值 → S 赋值（去掉 v 位）
      const selfProj = new Int32Array(sizeU);
      for (let a = 0; a < sizeU; a++) {
        const low = a & (vBit - 1);
        const high = a >> (p + 1);
        selfProj[a] = low | (high << p);
      }

      const node = {
        v: v, S: S, sizeU: sizeU, sizeS: sizeS, size: sizeS,
        p: p, vBit: vBit, G: G, msg: M, maskOK: maskOK,
        selfProj: selfProj, childNodes: childNodes, childProj: childProj,
        parentStep: -1
      };
      nodes[i] = node;
      if (sLen > 0) {
        let minPos = 1e9;
        for (let t = 0; t < sLen; t++) {
          const q = posOf[S[t]];
          if (q < minPos) minPos = q;
        }
        node.parentStep = minPos;
        bucketMsgs[minPos].push(i);
      } else {
        rootIdx = i;
      }
    }
    if (rootIdx < 0) return null;

    /* ---- 3) 反向消息传递 + 各变量边际 ---- */
    const downs = new Array(nVc);
    const downRoot = new Float64Array(stride);
    downRoot[0] = 1;
    downs[rootIdx] = downRoot;
    const hits = new Array(nVc);
    const work = new Float64Array(stride);
    const work2 = new Float64Array(stride);

    for (let i = nVc - 1; i >= 0; i--) {
      const node = nodes[i];
      const G = node.G, down = downs[i];
      if (!down) return null;
      const sizeS = node.sizeS, p = node.p, vBit = node.vBit;

      // v 的边际：h = Σ_s y * G(s, v=1) * down(s)
      const h = new Float64Array(stride);
      for (let s = 0; s < sizeS; s++) {
        const low = s & (vBit - 1);
        const high = s >> p;
        const a1 = (low | (high << (p + 1))) | vBit;
        const gb = a1 * stride, db = s * stride;
        for (let x = 0; x < stride; x++) {
          const gv = G[gb + x];
          if (gv === 0) continue;
          const lim = stride - 1 - x;
          for (let y = 0; y < lim; y++) {
            const dv = down[db + y];
            if (dv !== 0) h[x + y + 1] += gv * dv;
          }
        }
      }
      hits[node.v] = h;

      // 向子节点传下行消息
      const cNodes = node.childNodes;
      for (let ci = 0; ci < cNodes.length; ci++) {
        const j = cNodes[ci];
        const child = nodes[j];
        const cSizeS = child.sizeS;
        totalCells += cSizeS * stride;
        if (totalCells > MAX_CELLS) return null;
        const downC = new Float64Array(cSizeS * stride);
        const cProj = node.childProj[ci];
        for (let a = 0; a < node.sizeU; a++) {
          if (!node.maskOK[a]) continue;
          const sIdx = node.selfProj[a];
          const shifted = (a & vBit) !== 0;
          const cb = cProj[a] * stride;
          if (cNodes.length === 1) {
            const db = sIdx * stride;
            if (!shifted) {
              for (let k = 0; k < stride; k++) downC[cb + k] += down[db + k];
            } else {
              for (let k = 0; k + 1 < stride; k++) downC[cb + k + 1] += down[db + k];
            }
            continue;
          }
          // 多个子节点：排除当前子节点后相乘
          let first = true;
          for (let t = 0; t < cNodes.length; t++) {
            if (t === ci) continue;
            const msg = nodes[cNodes[t]].msg;
            const sb = node.childProj[t][a] * stride;
            if (first) {
              for (let k = 0; k < stride; k++) work[k] = msg[sb + k];
              first = false;
            } else {
              work2.fill(0);
              for (let x = 0; x < stride; x++) {
                const av = work[x];
                if (av === 0) continue;
                for (let y = 0; x + y < stride; y++) {
                  const bv = msg[sb + y];
                  if (bv !== 0) work2[x + y] += av * bv;
                }
              }
              work.set(work2);
            }
          }
          // 再乘 down(sIdx)，带移位
          const db = sIdx * stride;
          work2.fill(0);
          for (let x = 0; x < stride; x++) {
            const av = work[x];
            if (av === 0) continue;
            for (let y = 0; x + y < stride; y++) {
              const bv = down[db + y];
              if (bv !== 0) work2[x + y] += av * bv;
            }
          }
          if (!shifted) {
            for (let k = 0; k < stride; k++) downC[cb + k] += work2[k];
          } else {
            for (let k = 0; k + 1 < stride; k++) downC[cb + k + 1] += work2[k];
          }
        }
        downs[j] = downC;
      }
    }

    const ways = new Float64Array(nVc + 1);
    const rootMsg = nodes[rootIdx].msg;
    for (let k = 0; k < stride && k <= nVc; k++) ways[k] = rootMsg[k];
    const hitsFull = new Array(nVc);
    for (let v = 0; v < nVc; v++) {
      const src = hits[v];
      const dst = new Float64Array(nVc + 1);
      if (src) for (let k = 0; k < stride && k <= nVc; k++) dst[k] = src[k];
      hitsFull[v] = dst;
    }
    return { ways: ways, hits: hitsFull };
  }

  /**
   * 精确/近似后验含雷概率。
   * @param o {rows, cols, state, adj, totalMines, nb?, nodeCap?}
   *   state: 0 未知 / 1 已翻开（adj 有效）/ 2 确认为雷（有效旗）
   * @returns {valid, exact, unknown, minesLeft, flagged, frontier, outer,
   *           probs, bestProb, bestCell, uncertain, safeCells, certainMines}
   *   probs 为内部复用的 Float64Array，下一次调用会覆盖，调用方需立即读取。
   */
  function analyzeProbabilities(o) {
    const rows = o.rows, cols = o.cols, N = rows * cols;
    const nb = o.nb || neighborsOf(rows, cols);
    const st = o.state, adj = o.adj;
    const totalMines = o.totalMines;
    const ws = probWorkspace(rows, cols);
    const P = ws.probs;
    P.fill(-1);

    let flagged = 0, unknown = 0;
    for (let i = 0; i < N; i++) {
      const s = st[i];
      if (s === 2) flagged++;
      else if (s === 0) unknown++;
    }
    const R = totalMines - flagged;
    const out = {
      valid: false, exact: false, unknown: unknown, minesLeft: R, flagged: flagged,
      frontier: 0, outer: 0, probs: P,
      bestProb: 1, bestCell: -1, uncertain: 0, safeCells: 0, certainMines: 0
    };
    if (R < 0 || R > unknown) return out;

    const varIdx = ws.varIdx, varCell = ws.varCell;
    const conStart = ws.conStart, conVars = ws.conVars, conNeed = ws.conNeed;
    varIdx.fill(-1);

    /* ---- 1) 从已翻开数字建立约束，并编号前沿变量 ---- */
    let nV = 0, nCons = 0, pos = 0;
    for (let i = 0; i < N; i++) {
      if (st[i] !== 1) continue;
      const num = adj[i];
      if (num < 0) continue;               // 没有可见数字（例如仅被逻辑推定为安全）
      const list = nb[i];
      let need = num;
      const base = pos;
      for (let k = 0; k < list.length; k++) {
        const n = list[k];
        const s = st[n];
        if (s === 2) need--;
        else if (s === 0) conVars[pos++] = n;
      }
      const cnt = pos - base;
      if (cnt === 0) {
        if (need !== 0) return out;        // 可见信息自相矛盾
        continue;
      }
      if (need < 0 || need > cnt) return out;
      conStart[nCons] = base;
      conNeed[nCons] = need;
      for (let q = base; q < pos; q++) {
        const c = conVars[q];
        let vi = varIdx[c];
        if (vi === -1) { vi = nV; varIdx[c] = nV; varCell[nV] = c; nV++; }
        conVars[q] = vi;
      }
      nCons++;
    }
    conStart[nCons] = pos;
    out.frontier = nV;
    out.outer = unknown - nV;

    if (nCons === 0) {
      // 没有任何数字约束：所有未知格地位相同，含雷概率均为 R / unknown
      out.valid = true;
      out.exact = true;
      const p = unknown > 0 ? R / unknown : 0;
      for (let i = 0; i < N; i++) if (st[i] === 0) P[i] = p;
      summarizeProb(ws, st, out, N);
      return out;
    }

    /* ---- 2) 变量 → 约束 反向表（初始变量） ---- */
    const vcStart = ws.vcStart, vcList = ws.vcList;
    for (let v = 0; v <= nV; v++) vcStart[v] = 0;
    for (let ci = 0; ci < nCons; ci++) {
      for (let q = conStart[ci]; q < conStart[ci + 1]; q++) vcStart[conVars[q] + 1]++;
    }
    for (let v = 0; v < nV; v++) vcStart[v + 1] += vcStart[v];
    const cursor = ws.cursor;
    for (let v = 0; v < nV; v++) cursor[v] = vcStart[v];
    for (let ci = 0; ci < nCons; ci++) {
      for (let q = conStart[ci]; q < conStart[ci + 1]; q++) vcList[cursor[conVars[q]]++] = ci;
    }

    /* ---- 3) 约束传播：先消去必安全 / 必为雷的格 ---- */
    const fixed = ws.fixed, conRem = ws.conRem;
    for (let v = 0; v < nV; v++) fixed[v] = -1;
    for (let ci = 0; ci < nCons; ci++) conRem[ci] = conStart[ci + 1] - conStart[ci];
    let fixedMines = 0;
    let changed = true;
    while (changed) {
      changed = false;
      for (let ci = 0; ci < nCons; ci++) {
        const rm = conRem[ci], nd = conNeed[ci];
        if (rm === 0) {
          if (nd !== 0) return out;
          continue;
        }
        if (nd !== 0 && nd !== rm) continue;
        const val = nd === 0 ? 0 : 1;
        const s0 = conStart[ci], e0 = conStart[ci + 1];
        for (let q = s0; q < e0; q++) {
          const v = conVars[q];
          if (fixed[v] !== -1) continue;
          fixed[v] = val;
          if (val === 1) fixedMines++;
          changed = true;
          const vs = vcStart[v], ve = vcStart[v + 1];
          for (let t = vs; t < ve; t++) {
            const cj = vcList[t];
            conRem[cj]--;
            conNeed[cj] -= val;
            if (conNeed[cj] < 0 || conNeed[cj] > conRem[cj]) return out;
          }
        }
      }
    }
    const Rcore = R - fixedMines;
    for (let v = 0; v < nV; v++) if (fixed[v] !== -1) P[varCell[v]] = fixed[v];

    /* ---- 4) 构建未定核心：重映射变量并压缩约束 ---- */
    const coreMap = ws.coreMap, coreVarCell = ws.coreVarCell;
    for (let v = 0; v < nV; v++) coreMap[v] = -1;
    let nCore = 0;
    for (let v = 0; v < nV; v++) {
      if (fixed[v] === -1) { coreMap[v] = nCore; coreVarCell[nCore] = varCell[v]; nCore++; }
    }
    let newCons = 0, wpos = 0;
    for (let ci = 0; ci < nCons; ci++) {
      const s0 = conStart[ci], e0 = conStart[ci + 1], nd = conNeed[ci];
      const base = wpos;
      for (let q = s0; q < e0; q++) {
        const v = conVars[q];
        if (fixed[v] === -1) conVars[wpos++] = coreMap[v];
      }
      const cnt = wpos - base;
      if (cnt === 0) {
        if (nd !== 0) return out;
        continue;
      }
      if (nd < 0 || nd > cnt) return out;
      conStart[newCons] = base;
      conNeed[newCons] = nd;
      newCons++;
    }
    conStart[newCons] = wpos;
    nCons = newCons;

    const outer = unknown - nV;
    if (Rcore < 0 || Rcore > nCore + outer) return out;

    if (nCore === 0) {
      // 前沿全部被约束传播确定，只剩外部未约束格
      out.valid = true;
      out.exact = true;
      if (outer > 0) {
        const po = Math.max(0, Math.min(1, Rcore / outer));
        for (let i = 0; i < N; i++) if (st[i] === 0 && varIdx[i] === -1) P[i] = po;
      }
      summarizeProb(ws, st, out, N);
      return out;
    }

    /* ---- 5) 未定核心的 变量→约束 反向表 ---- */
    for (let v = 0; v <= nCore; v++) vcStart[v] = 0;
    for (let ci = 0; ci < nCons; ci++) {
      for (let q = conStart[ci]; q < conStart[ci + 1]; q++) vcStart[conVars[q] + 1]++;
    }
    for (let v = 0; v < nCore; v++) vcStart[v + 1] += vcStart[v];
    for (let v = 0; v < nCore; v++) cursor[v] = vcStart[v];
    for (let ci = 0; ci < nCons; ci++) {
      for (let q = conStart[ci]; q < conStart[ci + 1]; q++) vcList[cursor[conVars[q]]++] = ci;
    }
    // 中断兜底用的约束密度启发值
    ws.heurSum.fill(0);
    ws.heurCnt.fill(0);
    for (let ci = 0; ci < nCons; ci++) {
      const s0 = conStart[ci], e0 = conStart[ci + 1];
      const ratio = conNeed[ci] / (e0 - s0);
      for (let q = s0; q < e0; q++) {
        const v = conVars[q];
        ws.heurSum[v] += ratio;
        ws.heurCnt[v]++;
      }
    }

    /* ---- 6) 并查集：按共享约束拆分连通分量 ---- */
    const uf = ws.uf, ufRank = ws.ufRank, rootId = ws.rootId, compOf = ws.compOf;
    for (let v = 0; v < nCore; v++) { uf[v] = v; ufRank[v] = 0; rootId[v] = -1; }
    function find(x) {
      while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; }
      return x;
    }
    for (let ci = 0; ci < nCons; ci++) {
      const s = conStart[ci], e = conStart[ci + 1];
      if (e - s < 2) continue;
      let r0 = find(conVars[s]);
      for (let q = s + 1; q < e; q++) {
        let r = find(conVars[q]);
        if (r === r0) continue;
        if (ufRank[r0] < ufRank[r]) { const t = r0; r0 = r; r = t; }
        uf[r] = r0;
        if (ufRank[r0] === ufRank[r]) ufRank[r0]++;
      }
    }
    let nComp = 0;
    for (let v = 0; v < nCore; v++) {
      const r = find(v);
      if (rootId[r] === -1) rootId[r] = nComp++;
      compOf[v] = rootId[r];
    }
    const compStart = ws.compStart, compVars = ws.compVars;
    for (let c = 0; c <= nComp; c++) compStart[c] = 0;
    for (let v = 0; v < nCore; v++) compStart[compOf[v] + 1]++;
    for (let c = 0; c < nComp; c++) compStart[c + 1] += compStart[c];
    for (let c = 0; c < nComp; c++) cursor[c] = compStart[c];
    for (let v = 0; v < nCore; v++) compVars[cursor[compOf[v]]++] = v;

    const compConStart = ws.compConStart, compConList = ws.compConList;
    for (let c = 0; c <= nComp; c++) compConStart[c] = 0;
    for (let ci = 0; ci < nCons; ci++) compConStart[compOf[conVars[conStart[ci]]] + 1]++;
    for (let c = 0; c < nComp; c++) compConStart[c + 1] += compConStart[c];
    for (let c = 0; c < nComp; c++) cursor[c] = compConStart[c];
    for (let ci = 0; ci < nCons; ci++) {
      compConList[cursor[compOf[conVars[conStart[ci]]]]++] = ci;
    }

    /* ---- 7) 逐分量求 ways 与 hits ---- */
    const compWays = new Array(nComp);
    const compHits = new Array(nComp);
    const compOrder = new Array(nComp);   // 搜索位置 → 未定核心变量序号
    const compSols = new Int32Array(nComp);
    const compAborted = new Uint8Array(nComp);
    let abortedAny = false;
    let nodesUsed = 0;
    const nodeCap = o.nodeCap || 60000;
    const globalCap = nodeCap * 4;
    const order = ws.order, localOf = ws.localOf, spOfLocal = ws.spOfLocal, degBuf = ws.degBuf;
    const lcStart = ws.lcStart, lcList = ws.lcList;
    const lConStart = ws.lConStart, lConVars = ws.lConVars;
    const lConNeed = ws.lConNeed, lConLen = ws.lConLen, assign = ws.assign;

    for (let c = 0; c < nComp; c++) {
      const vs = compStart[c], ve = compStart[c + 1];
      const nVc = ve - vs;
      const cs = compConStart[c], ce = compConStart[c + 1];
      const nCc = ce - cs;

      for (let k = 0; k < nVc; k++) localOf[compVars[vs + k]] = k;
      for (let k = 0; k < nVc; k++) {
        order[k] = k;
        const gv = compVars[vs + k];
        degBuf[k] = vcStart[gv + 1] - vcStart[gv];
      }
      // 约束数多的变量先搜索，剪枝更早生效（分量很小，插入排序足够）
      for (let k = 1; k < nVc; k++) {
        const key = order[k], dk = degBuf[key];
        let j = k - 1;
        while (j >= 0 && degBuf[order[j]] < dk) { order[j + 1] = order[j]; j--; }
        order[j + 1] = key;
      }
      for (let sp = 0; sp < nVc; sp++) spOfLocal[order[sp]] = sp;

      // 局部约束（变量已换成搜索位置）
      let lp = 0;
      for (let j = 0; j < nCc; j++) {
        const ci = compConList[cs + j];
        lConStart[j] = lp;
        lConNeed[j] = conNeed[ci];
        for (let q = conStart[ci]; q < conStart[ci + 1]; q++) {
          lConVars[lp++] = spOfLocal[localOf[conVars[q]]];
        }
        lConLen[j] = lp - lConStart[j];
      }
      lConStart[nCc] = lp;

      const waysLen = nVc + 1;
      let ways = null, hits = null, sols = 0, aborted = false;

      // 小分量直接用 DFS 枚举；大分量直接走消元树
      if (nVc <= 40) {
        for (let sp = 0; sp <= nVc; sp++) lcStart[sp] = 0;
        for (let j = 0; j < nCc; j++) {
          for (let q = lConStart[j]; q < lConStart[j + 1]; q++) lcStart[lConVars[q] + 1]++;
        }
        for (let sp = 0; sp < nVc; sp++) lcStart[sp + 1] += lcStart[sp];
        for (let sp = 0; sp < nVc; sp++) cursor[sp] = lcStart[sp];
        for (let j = 0; j < nCc; j++) {
          for (let q = lConStart[j]; q < lConStart[j + 1]; q++) lcList[cursor[lConVars[q]]++] = j;
        }
        ways = new Float64Array(waysLen);
        hits = new Float64Array(nVc * waysLen);
        for (let sp = 0; sp < nVc; sp++) assign[sp] = -1;
        let nodes = 0;
        const wLoc = ways, hLoc = hits;
        function dfs(sp, m) {
          if (aborted) return;
          if (++nodes > nodeCap || ++nodesUsed > globalCap) { aborted = true; return; }
          if (sp === nVc) {
            sols++;
            wLoc[m]++;
            for (let s2 = 0; s2 < nVc; s2++) if (assign[s2] === 1) hLoc[s2 * waysLen + m]++;
            return;
          }
          const bs = lcStart[sp], be = lcStart[sp + 1];
          assign[sp] = 1;
          let ok = true;
          for (let t = bs; t < be; t++) {
            const j = lcList[t];
            const nd = --lConNeed[j];
            const lf = --lConLen[j];
            if (nd < 0 || nd > lf) ok = false;
          }
          if (ok) dfs(sp + 1, m + 1);
          for (let t = bs; t < be; t++) { const j = lcList[t]; lConNeed[j]++; lConLen[j]++; }
          if (aborted) { assign[sp] = -1; return; }
          assign[sp] = 0;
          ok = true;
          for (let t = bs; t < be; t++) {
            const j = lcList[t];
            const nd = lConNeed[j];
            const lf = --lConLen[j];
            if (nd > lf) ok = false;
          }
          if (ok) dfs(sp + 1, m);
          for (let t = bs; t < be; t++) { const j = lcList[t]; lConLen[j]++; }
          assign[sp] = -1;
        }
        dfs(0, 0);
      } else {
        aborted = true; // 跳过 DFS，直接用消元树
      }

      if (aborted) {
        // 消元树：多项式截断到 min(nVc, Rcore)
        const K = Math.min(nVc, Rcore);
        const consLocal = new Array(nCc);
        for (let j = 0; j < nCc; j++) {
          const len = lConStart[j + 1] - lConStart[j];
          const vars = new Array(len);
          for (let q = 0; q < len; q++) vars[q] = lConVars[lConStart[j] + q];
          consLocal[j] = { vars: vars, need: lConNeed[j] };
        }
        const tree = solveComponentTree(nVc, consLocal, K);
        if (tree) {
          aborted = false;
          ways = tree.ways;
          hits = new Float64Array(nVc * waysLen);
          for (let sp = 0; sp < nVc; sp++) {
            const src = tree.hits[sp];
            for (let k = 0; k <= nVc && k < src.length; k++) hits[sp * waysLen + k] = src[k];
          }
          sols = 1; // 标记已求得（非 DFS 解数）
        }
      }

      if (aborted || !ways) {
        compAborted[c] = 1;
        abortedAny = true;
      } else {
        compWays[c] = ways;
        compHits[c] = hits;
      }
      compSols[c] = sols;
      const ord = new Int32Array(nVc);
      for (let sp = 0; sp < nVc; sp++) ord[sp] = compVars[vs + order[sp]];
      compOrder[c] = ord;
    }

    /* ---- 8a) 有分量无法精确求解：分量局部边际 + 约束密度启发 ---- */
    if (abortedAny) {
      out.valid = true;
      out.exact = false;
      let expInner = 0;
      for (let c = 0; c < nComp; c++) {
        const ord = compOrder[c];
        const nVc = ord.length;
        if (compAborted[c]) {
          for (let sp = 0; sp < nVc; sp++) {
            const gv = ord[sp];
            const cnt = ws.heurCnt[gv];
            let p = cnt > 0 ? ws.heurSum[gv] / cnt : (nCore + outer > 0 ? Rcore / (nCore + outer) : 0);
            if (p < 0) p = 0; else if (p > 1) p = 1;
            P[coreVarCell[gv]] = p;
            expInner += p;
          }
        } else {
          const ways = compWays[c], hits = compHits[c];
          const waysLen = nVc + 1;
          let tot = 0;
          for (let k = 0; k < waysLen; k++) tot += ways[k];
          for (let sp = 0; sp < nVc; sp++) {
            let h = 0;
            for (let k = 0; k < waysLen; k++) h += hits[sp * waysLen + k];
            const p = tot > 0 ? h / tot : 0;
            P[coreVarCell[ord[sp]]] = p;
            expInner += p;
          }
        }
      }
      if (outer > 0) {
        let po = (Rcore - expInner) / outer;
        if (po < 0) po = 0; else if (po > 1) po = 1;
        for (let i = 0; i < N; i++) if (st[i] === 0 && varIdx[i] === -1) P[i] = po;
      }
      summarizeProb(ws, st, out, N);
      return out;
    }

    /* ---- 8b) 全局汇总：分量雷数分布与外部组合数卷积 ---- */
    const binom = chooseRow(outer);
    const prefix = new Array(nComp + 1);
    prefix[0] = Float64Array.of(1);
    for (let c = 0; c < nComp; c++) prefix[c + 1] = convolveDP(prefix[c], compWays[c], Rcore);
    const suffix = new Array(nComp + 1);
    suffix[nComp] = Float64Array.of(1);
    for (let c = nComp - 1; c >= 0; c--) suffix[c] = convolveDP(suffix[c + 1], compWays[c], Rcore);
    const innerDP = prefix[nComp];

    let W = 0, minOuter = Infinity, maxOuter = -Infinity, expInnerNum = 0;
    for (let k = 0; k < innerDP.length; k++) {
      const v = innerDP[k];
      if (v === 0) continue;
      const j = Rcore - k;
      if (j < 0 || j > outer) continue;
      const term = v * binom[j];
      if (!(term > 0)) continue;
      W += term;
      expInnerNum += k * term;
      if (j < minOuter) minOuter = j;
      if (j > maxOuter) maxOuter = j;
    }
    if (!(W > 0) || !isFinite(W)) return out;   // 可见信息与总雷数矛盾

    for (let c = 0; c < nComp; c++) {
      const ways = compWays[c], hits = compHits[c];
      const nVc = ways.length - 1;
      const restComps = convolveDP(prefix[c], suffix[c + 1], Rcore);
      const restVal = new Float64Array(nVc + 1);
      for (let k = 0; k <= nVc; k++) {
        if (ways[k] === 0) continue;
        const needRest = Rcore - k;
        if (needRest < 0) continue;
        const lo = Math.max(0, needRest - outer);
        const hi = Math.min(restComps.length - 1, needRest);
        let sVal = 0;
        for (let j = lo; j <= hi; j++) {
          const rc = restComps[j];
          if (rc !== 0) sVal += rc * binom[needRest - j];
        }
        restVal[k] = sVal;
      }
      const ord = compOrder[c];
      const waysLen = nVc + 1;
      for (let sp = 0; sp < nVc; sp++) {
        let num = 0, allMine = true, allSafe = true, haveAny = false;
        for (let k = 0; k < waysLen; k++) {
          const rv = restVal[k];
          if (rv === 0 || ways[k] === 0) continue;
          haveAny = true;
          const h = hits[sp * waysLen + k];
          num += h * rv;
          if (h !== 0) allSafe = false;
          if (h !== ways[k]) allMine = false;
        }
        let p;
        if (!haveAny || allSafe) p = 0;
        else if (allMine) p = 1;
        else { p = num / W; if (p < 0) p = 0; else if (p > 1) p = 1; }
        P[coreVarCell[ord[sp]]] = p;
      }
    }

    if (outer > 0) {
      let pOuter;
      if (maxOuter === 0) pOuter = 0;
      else if (minOuter === outer) pOuter = 1;
      else {
        pOuter = (Rcore - expInnerNum / W) / outer;
        if (pOuter < 0) pOuter = 0; else if (pOuter > 1) pOuter = 1;
      }
      for (let i = 0; i < N; i++) if (st[i] === 0 && varIdx[i] === -1) P[i] = pOuter;
    }

    out.valid = true;
    out.exact = true;
    summarizeProb(ws, st, out, N);
    return out;
  }

  /* ============================================================
   * 局内胜率估算：从玩家可见信息出发估算「通关概率」
   *   1) 只用可见数字约束 + 约束传播化简；
   *   2) 未定核心按连通分量枚举可行雷布局（带上限）；
   *   3) 以「分量雷数分布 × 外部组合数」为精确后验，均匀采样与可见信息
   *      完全一致的完整雷区；
   *   4) 在每个采样雷区上模拟「能推理先推理、被迫时点含雷概率最低的格子」
   *      直到通关或踩雷，统计通关比例。
   * 采样、枚举与模拟都只依赖可见信息，不读取任何隐藏格。
   * ============================================================ */

  /**
   * 枚举 nVc 个布尔变量的全部合法赋值。
   * cons: [{ vars: number[], need: number }]（变量编号 0..nVc-1，need 为其中为雷的个数）
   * 返回：
   *   ok          是否在 maxSols / nodeLimit 内完成
   *   counts[k]   恰有 k 颗雷的解数
   *   data[k]     该雷数下所有解的位图（每解 words 个 32 位字，按解序铺平）
   *   anyMineK[k] 该雷数下「曾为雷」的变量位图；allMineK[k] 为「恒为雷」位图
   *   hits[lv*(nVc+1)+k] 变量 lv 在 k 雷解中为雷的解数
   */
  function enumAssignments(nVc, cons, maxSols, nodeLimit, wantData) {
    const words = (nVc + 31) >> 5;
    const nC = cons.length;
    const deg = new Int32Array(nVc);
    for (let i = 0; i < nC; i++) {
      const vs = cons[i].vars;
      for (let k = 0; k < vs.length; k++) deg[vs[k]]++;
    }
    const order = new Int32Array(nVc);
    for (let i = 0; i < nVc; i++) order[i] = i;
    for (let i = 1; i < nVc; i++) {
      const key = order[i], dk = deg[key];
      let j = i - 1;
      while (j >= 0 && deg[order[j]] < dk) { order[j + 1] = order[j]; j--; }
      order[j + 1] = key;
    }
    const posOf = new Int32Array(nVc);
    for (let p = 0; p < nVc; p++) posOf[order[p]] = p;
    const cStart = new Int32Array(nC + 1);
    let tot = 0;
    for (let i = 0; i < nC; i++) { cStart[i] = tot; tot += cons[i].vars.length; }
    cStart[nC] = tot;
    const cVars = new Int32Array(tot);
    const cNeed = new Int32Array(nC);
    const cRem = new Int32Array(nC);
    for (let i = 0; i < nC; i++) {
      cNeed[i] = cons[i].need;
      cRem[i] = cons[i].vars.length;
      const vs = cons[i].vars;
      for (let k = 0; k < vs.length; k++) cVars[cStart[i] + k] = posOf[vs[k]];
    }
    const pStart = new Int32Array(nVc + 1);
    for (let q = 0; q < tot; q++) pStart[cVars[q] + 1]++;
    for (let p = 0; p < nVc; p++) pStart[p + 1] += pStart[p];
    const pCons = new Int32Array(tot);
    const cursor = new Int32Array(nVc);
    for (let p = 0; p < nVc; p++) cursor[p] = pStart[p];
    for (let i = 0; i < nC; i++) {
      for (let q = cStart[i]; q < cStart[i + 1]; q++) pCons[cursor[cVars[q]]++] = i;
    }

    const counts = [];
    const data = [];
    const anyMineK = [];
    const allMineK = [];
    const rowH = nVc + 1;
    const hits = new Float64Array(nVc * rowH);
    const cur = new Int32Array(words);
    let sols = 0, nodes = 0, aborted = false;

    function leaf(m) {
      sols++;
      if (sols > maxSols) { aborted = true; return; }
      counts[m] = (counts[m] || 0) + 1;
      if (wantData !== false) {
        let arr = data[m];
        if (!arr) { arr = []; data[m] = arr; }
        for (let w = 0; w < words; w++) arr.push(cur[w]);
      }
      let am = anyMineK[m], lm = allMineK[m];
      if (!am) {
        am = new Int32Array(words);
        lm = new Int32Array(words);
        lm.fill(-1);
        anyMineK[m] = am;
        allMineK[m] = lm;
      }
      for (let w = 0; w < words; w++) {
        const v = cur[w];
        am[w] |= v;
        lm[w] &= v;
        if (v !== 0) {
          let bits = v;
          while (bits) {
            const low = bits & -bits;
            const bit = 31 - Math.clz32(low);
            bits ^= low;
            const lv = (w << 5) + bit;
            if (lv < nVc) hits[lv * rowH + m]++;
          }
        }
      }
    }

    function dfs(p, m) {
      if (aborted) return;
      if (++nodes > nodeLimit) { aborted = true; return; }
      if (p === nVc) { leaf(m); return; }
      const lv = order[p];
      const ps = pStart[p], pe = pStart[p + 1];
      let ok = true;
      for (let t = ps; t < pe; t++) {
        const ci = pCons[t];
        const nd = --cNeed[ci], rm = --cRem[ci];
        if (nd < 0 || nd > rm) ok = false;
      }
      if (ok) {
        cur[lv >> 5] |= 1 << (lv & 31);
        dfs(p + 1, m + 1);
        cur[lv >> 5] &= ~(1 << (lv & 31));
      }
      for (let t = ps; t < pe; t++) { const ci = pCons[t]; cNeed[ci]++; cRem[ci]++; }
      if (aborted) return;
      ok = true;
      for (let t = ps; t < pe; t++) {
        const ci = pCons[t];
        const rm = --cRem[ci];
        if (cNeed[ci] < 0 || cNeed[ci] > rm) ok = false;
      }
      if (ok) dfs(p + 1, m);
      for (let t = ps; t < pe; t++) { const ci = pCons[t]; cRem[ci]++; }
    }
    dfs(0, 0);
    return {
      ok: !aborted, nVc: nVc, words: words,
      counts: counts, data: data, anyMineK: anyMineK, allMineK: allMineK,
      hits: hits, total: sols
    };
  }

  /**
   * 创建一个「通关概率」蒙特卡洛估算任务。
   * 输入与 analyzeProbabilities 一致（state: 0 未知 / 1 已翻开 / 2 有效旗；adj 仅已翻开格有数字）。
   * 返回 { ok, unknown, minesLeft, run(count) → {samples, wins, winRate} }。
   * 创建阶段完成约束化简、分量枚举与精确后验权重；run() 每调用一次模拟 count 个采样雷区，
   * 可分批调用以保持界面流畅。估算器只用可见信息，不可行/过于复杂时 ok=false。
   */
  function createWinProbJob(o) {
    const rows = o.rows, cols = o.cols, N = rows * cols;
    const nb = o.nb || neighborsOf(rows, cols);
    const st = o.state, adj = o.adj, totalMines = o.totalMines;
    const rng = o.rng || mulberry32((o.seed != null ? o.seed : 1) >>> 0);
    const maxSols = o.maxSolutions != null ? o.maxSolutions : 20000;
    const nodeLimit = o.nodeLimit != null ? o.nodeLimit : 1600000;

    let flagged = 0, unknown = 0;
    for (let i = 0; i < N; i++) {
      if (st[i] === 2) flagged++;
      else if (st[i] === 0) unknown++;
    }
    const R = totalMines - flagged;
    const minesLeftOut = Math.max(0, R);
    function fail(reason) {
      return { ok: false, reason: reason, unknown: unknown, minesLeft: minesLeftOut };
    }
    if (R < 0 || R > unknown) return fail('inconsistent');
    const trivial = function (rate) {
      return {
        ok: true, trivial: true, unknown: unknown, minesLeft: minesLeftOut,
        frontier: 0, outer: 0, totalLayouts: 1, samples: 0, wins: 0,
        run: function () { return { samples: 0, wins: 0, winRate: rate }; }
      };
    };
    if (unknown === 0 || R === 0 || R === unknown) return trivial(1);

    /* ---- 1) 可见数字 → 约束（未知邻格 + 需求雷数） ---- */
    const rawStart = [];
    const rawVars = [];
    const rawNeed = [];
    const inFrontier = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (st[i] !== 1) continue;
      const num = adj[i];
      if (num < 0) continue;
      let need = num;
      const base = rawVars.length;
      const list = nb[i];
      for (let k = 0; k < list.length; k++) {
        const n = list[k];
        if (st[n] === 2) need--;
        else if (st[n] === 0) { rawVars.push(n); inFrontier[n] = 1; }
      }
      const cnt = rawVars.length - base;
      if (cnt === 0) {
        if (need !== 0) return fail('inconsistent');
        continue;
      }
      if (need < 0 || need > cnt) return fail('inconsistent');
      rawStart.push(base);
      rawNeed.push(need);
    }
    rawStart.push(rawVars.length);
    const nRaw = rawNeed.length;

    /* ---- 2) 约束传播：先消去必安全 / 必为雷的格 ---- */
    const fixed = new Int8Array(N);   // 0 未定，-1 必安全，1 必为雷
    let fixedMines = 0;
    let changed = true;
    while (changed) {
      changed = false;
      for (let ci = 0; ci < nRaw; ci++) {
        const s0 = rawStart[ci], e0 = rawStart[ci + 1];
        let need = rawNeed[ci], rem = 0;
        for (let q = s0; q < e0; q++) {
          const f = fixed[rawVars[q]];
          if (f === 1) need--;
          else if (f === 0) rem++;
        }
        if (need < 0 || need > rem) return fail('inconsistent');
        if (rem === 0 || (need !== 0 && need !== rem)) continue;
        const mark = need === 0 ? -1 : 1;
        for (let q = s0; q < e0; q++) {
          const v = rawVars[q];
          if (fixed[v] === 0) {
            fixed[v] = mark;
            changed = true;
            if (mark === 1) fixedMines++;
          }
        }
      }
    }

    /* ---- 3) 未定核心：映射到变量 + 压缩约束 ---- */
    const varMap = new Int32Array(N).fill(-1);
    const coreCells = [];
    const coreStart = [];
    const coreVars = [];
    const coreNeed = [];
    for (let ci = 0; ci < nRaw; ci++) {
      let need = rawNeed[ci];
      const base = coreVars.length;
      for (let q = rawStart[ci]; q < rawStart[ci + 1]; q++) {
        const c = rawVars[q];
        const f = fixed[c];
        if (f === 1) need--;
        else if (f === -1) continue;
        else {
          let vi = varMap[c];
          if (vi === -1) { vi = coreCells.length; varMap[c] = vi; coreCells.push(c); }
          coreVars.push(vi);
        }
      }
      const cnt = coreVars.length - base;
      if (cnt === 0) {
        if (need !== 0) return fail('inconsistent');
        continue;
      }
      if (need < 0 || need > cnt) return fail('inconsistent');
      coreStart.push(base);
      coreNeed.push(need);
    }
    coreStart.push(coreVars.length);
    const nCore = coreCells.length;
    const nCoreCons = coreNeed.length;
    const outerCells = [];
    for (let i = 0; i < N; i++) if (st[i] === 0 && !inFrontier[i]) outerCells.push(i);
    const outerN = outerCells.length;
    const Rcore = R - fixedMines;
    if (Rcore < 0 || Rcore > nCore + outerN) return fail('inconsistent');

    /* ---- 4) 核心按共享约束拆连通分量，枚举每个分量的全部可行布局 ---- */
    const uf = new Int32Array(nCore);
    for (let i = 0; i < nCore; i++) uf[i] = i;
    function findUF(x) {
      while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; }
      return x;
    }
    for (let ci = 0; ci < nCoreCons; ci++) {
      const s0 = coreStart[ci], e0 = coreStart[ci + 1];
      if (e0 - s0 < 2) continue;
      const r0 = findUF(coreVars[s0]);
      for (let q = s0 + 1; q < e0; q++) {
        const r = findUF(coreVars[q]);
        if (r !== r0) uf[r] = r0;
      }
    }
    const rootCid = new Int32Array(nCore).fill(-1);
    const varCid = new Int32Array(nCore);
    const compGroups = [];
    for (let v = 0; v < nCore; v++) {
      const r = findUF(v);
      let cid = rootCid[r];
      if (cid === -1) { cid = compGroups.length; rootCid[r] = cid; compGroups.push({ vars: [], cons: [] }); }
      varCid[v] = cid;
      compGroups[cid].vars.push(v);
    }
    for (let ci = 0; ci < nCoreCons; ci++) {
      compGroups[varCid[coreVars[coreStart[ci]]]].cons.push(ci);
    }

    const localIdx = new Int32Array(nCore).fill(-1);
    const comps = [];
    for (let cid = 0; cid < compGroups.length; cid++) {
      const grp = compGroups[cid];
      const nVc = grp.vars.length;
      const cells = new Int32Array(nVc);
      for (let lv = 0; lv < nVc; lv++) {
        localIdx[grp.vars[lv]] = lv;
        cells[lv] = coreCells[grp.vars[lv]];
      }
      const localCons = [];
      for (let t = 0; t < grp.cons.length; t++) {
        const ci = grp.cons[t];
        const vars = [];
        for (let q = coreStart[ci]; q < coreStart[ci + 1]; q++) vars.push(localIdx[coreVars[q]]);
        localCons.push({ vars: vars, need: coreNeed[ci] });
      }
      for (let lv = 0; lv < nVc; lv++) localIdx[grp.vars[lv]] = -1;
      const en = enumAssignments(nVc, localCons, maxSols, nodeLimit);
      if (!en.ok) return fail('complex');
      const ways = new Float64Array(nVc + 1);
      for (let k = 0; k <= nVc; k++) ways[k] = en.counts[k] || 0;
      comps.push({
        cells: cells, nVc: nVc, words: en.words,
        counts: en.counts, data: en.data, ways: ways
      });
    }
    const nComp = comps.length;

    /* ---- 5) 精确后验：分量雷数分布 × 外部组合数 ---- */
    const binom = chooseRow(outerN);
    const suffix = new Array(nComp + 1);
    suffix[nComp] = binom;
    for (let c = nComp - 1; c >= 0; c--) {
      suffix[c] = convolveDP(comps[c].ways, suffix[c + 1], Rcore);
    }
    const totalLayouts = Rcore < suffix[0].length ? suffix[0][Rcore] : 0;
    if (!(totalLayouts > 0) || !isFinite(totalLayouts)) return fail('inconsistent');

    /* ---- 6) 采样：从全部一致雷区中按精确后验均匀抽一个完整雷区 ---- */
    const baseMine = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (st[i] === 2) baseMine[i] = 1;        // 有效旗本身就是雷
      else if (fixed[i] === 1) baseMine[i] = 1; // 传播确定的雷
    }
    const layoutMine = new Uint8Array(N);
    const layoutAdj = new Uint8Array(N);

    function sampleLayout() {
      layoutMine.set(baseMine);
      let rem = Rcore;
      for (let c = 0; c < nComp; c++) {
        const comp = comps[c];
        const ways = comp.ways;
        const suf = suffix[c + 1];
        let sum = 0, lastK = -1;
        for (let k = 0; k < ways.length; k++) {
          const wk = ways[k];
          if (!(wk > 0)) continue;
          const rest = rem - k;
          if (rest < 0 || rest >= suf.length) continue;
          const w = wk * suf[rest];
          if (w > 0) { sum += w; lastK = k; }
        }
        let chosenK = -1;
        if (sum > 0) {
          let pick = rng() * sum;
          for (let k = 0; k < ways.length; k++) {
            const wk = ways[k];
            if (!(wk > 0)) continue;
            const rest = rem - k;
            if (rest < 0 || rest >= suf.length) continue;
            const w = wk * suf[rest];
            if (!(w > 0)) continue;
            pick -= w;
            if (pick < 0) { chosenK = k; break; }
          }
        }
        if (chosenK < 0) chosenK = lastK;
        if (chosenK < 0) continue; // 理论上不会发生（上一步已保证可行性）
        const cnt = comp.counts[chosenK];
        const idx = cnt > 1 ? Math.floor(rng() * cnt) : 0;
        const arr = comp.data[chosenK];
        const base = idx * comp.words;
        for (let w = 0; w < comp.words; w++) {
          let bits = arr[base + w];
          while (bits !== 0) {
            const low = bits & -bits;
            const bit = 31 - Math.clz32(low);
            bits ^= low;
            const lv = (w << 5) + bit;
            if (lv < comp.nVc) layoutMine[comp.cells[lv]] = 1;
          }
        }
        rem -= chosenK;
      }
      // 外部未约束格：均匀选 rem 个
      let need = rem;
      for (let t = 0; t < outerN && need > 0; t++) {
        if (rng() * (outerN - t) < need) {
          layoutMine[outerCells[t]] = 1;
          need--;
        }
      }
      layoutAdj.fill(0);
      for (let i = 0; i < N; i++) {
        if (!layoutMine[i]) continue;
        const list = nb[i];
        for (let k = 0; k < list.length; k++) layoutAdj[list[k]]++;
      }
    }

    /* ---- 7) 在采样雷区上模拟玩家策略：先推理，受阻时踩含雷概率最低的格 ---- */
    const totalSafe = N - totalMines;
    const baseSimSt = new Uint8Array(N); // 0 未知 / 1 已翻开 / 2 已知雷 / 3 推定为安全待翻开
    const basePendingSafe = new Int32Array(N);
    let baseRevealed = 0, baseKnownMines = 0, baseUnknown = 0, basePendingCount = 0;
    for (let i = 0; i < N; i++) {
      if (st[i] === 1) { baseSimSt[i] = 1; baseRevealed++; }
      else if (st[i] === 2) { baseSimSt[i] = 2; baseKnownMines++; }
      else if (st[i] === 0) baseUnknown++;
    }
    for (let i = 0; i < N; i++) {
      if (baseSimSt[i] !== 0) continue;
      if (fixed[i] === 1) {
        baseSimSt[i] = 2;
        baseKnownMines++;
        baseUnknown--;
      } else if (fixed[i] === -1) {
        // 可见数字已逻辑推出的必安全格：模拟玩家实际翻开它们，其数字也要进入后续约束
        baseSimSt[i] = 3;
        basePendingSafe[basePendingCount++] = i;
        baseUnknown--;
      }
    }
    // 初始可见数字格（数字为 0 的格必然已连锁翻开周围，不产生约束）
    const baseClueList = new Int32Array(N);
    let baseClueCount = 0;
    for (let i = 0; i < N; i++) {
      if (st[i] === 1 && adj[i] > 0) baseClueList[baseClueCount++] = i;
    }
    const simSt = new Uint8Array(N);
    const revealStack = new Int32Array(N);
    const pendingSafe = new Int32Array(N);
    const simClueList = new Int32Array(N);
    let revealedCount = 0, knownMineCount = 0, unknownRem = 0, pendingCount = 0, simClueCount = 0;

    function markSafe(v) {
      if (simSt[v] === 0) { simSt[v] = 3; pendingSafe[pendingCount++] = v; unknownRem--; }
    }
    function setMine(v) {
      if (simSt[v] === 0) { simSt[v] = 2; knownMineCount++; unknownRem--; }
    }

    function revealCellSim(c) {
      const s0 = simSt[c];
      if (s0 !== 0 && s0 !== 3) return;
      if (s0 === 0) unknownRem--;
      simSt[c] = 1;
      revealedCount++;
      let sp = 0;
      if (layoutAdj[c] > 0) simClueList[simClueCount++] = c;
      else revealStack[sp++] = c;
      while (sp > 0) {
        const cur = revealStack[--sp];
        const list = nb[cur];
        for (let k = 0; k < list.length; k++) {
          const n = list[k];
          if (simSt[n] !== 0) continue;
          simSt[n] = 1;
          unknownRem--;
          revealedCount++;
          if (layoutAdj[n] > 0) simClueList[simClueCount++] = n;
          else revealStack[sp++] = n;
        }
      }
    }

    const simConVars = new Int32Array(N * 8);
    const simConStart = new Int32Array(N + 1);
    const simConNeed = new Int32Array(N);
    let simNC = 0;

    function buildSimCons() {
      let nC = 0, pos = 0, wClue = 0;
      for (let idx = 0; idx < simClueCount; idx++) {
        const i = simClueList[idx];
        let need = layoutAdj[i];
        const base = pos;
        const list = nb[i];
        for (let k = 0; k < list.length; k++) {
          const n = list[k];
          const s = simSt[n];
          if (s === 2) need--;
          else if (s === 0) simConVars[pos++] = n;
        }
        if (pos === base) continue; // 该数字周围已全部确定，移出活跃列表
        simClueList[wClue++] = i;
        simConStart[nC] = base;
        simConNeed[nC] = need;
        nC++;
      }
      simClueCount = wClue;
      simConStart[nC] = pos;
      simNC = nC;
    }

    const subHead = new Int32Array(N);
    const subNext = new Int32Array(N * 8);
    const subCons = new Int32Array(N * 8);
    const subMark = new Int32Array(N);
    let subStamp = 0;

    function subsetRuleSim() {
      const nC = simNC;
      if (nC < 2) return 0;
      subHead.fill(-1);
      let pos = 0;
      for (let ci = 0; ci < nC; ci++) {
        for (let q = simConStart[ci]; q < simConStart[ci + 1]; q++) {
          const v = simConVars[q];
          subCons[pos] = ci;
          subNext[pos] = subHead[v];
          subHead[v] = pos;
          pos++;
        }
      }
      let progress = 0;
      for (let ci = 0; ci < nC; ci++) {
        const sA = simConStart[ci], eA = simConStart[ci + 1], lenA = eA - sA;
        subStamp++;
        for (let q = sA; q < eA; q++) subMark[simConVars[q]] = subStamp;
        for (let qa = sA; qa < eA; qa++) {
          const v = simConVars[qa];
          for (let link = subHead[v]; link !== -1; link = subNext[link]) {
            const ci2 = subCons[link];
            if (ci2 === ci) continue;
            const sB = simConStart[ci2], eB = simConStart[ci2 + 1], lenB = eB - sB;
            if (lenB <= lenA) continue;
            let inCnt = 0;
            for (let b = sB; b < eB; b++) if (subMark[simConVars[b]] === subStamp) inCnt++;
            if (inCnt !== lenA) continue;
            const diffNeed = simConNeed[ci2] - simConNeed[ci];
            const diffCnt = lenB - lenA;
            if (diffNeed < 0 || diffNeed > diffCnt) return -1;
            if (diffNeed === 0 || diffNeed === diffCnt) {
              for (let b = sB; b < eB; b++) {
                const x = simConVars[b];
                if (subMark[x] === subStamp || simSt[x] !== 0) continue;
                if (diffNeed === 0) markSafe(x); else setMine(x);
                progress = 1;
              }
            }
          }
        }
      }
      return progress;
    }

    function propagateSim() {
      // 进入时约束刚由 buildSimCons 生成（只含未定格、need 已修正），首轮无需再压缩
      let compactNeeded = false;
      let progress = true;
      while (progress) {
        progress = false;
        if (compactNeeded) {
          let nC2 = 0, wpos = 0;
          for (let ci = 0; ci < simNC; ci++) {
            let need = simConNeed[ci];
            const base = wpos;
            for (let q = simConStart[ci]; q < simConStart[ci + 1]; q++) {
              const v = simConVars[q];
              const s = simSt[v];
              if (s === 2) need--;
              else if (s === 0) simConVars[wpos++] = v;
            }
            const rem = wpos - base;
            if (rem === 0) {
              if (need !== 0) return false;
              continue;
            }
            if (need < 0 || need > rem) return false;
            simConStart[nC2] = base;
            simConNeed[nC2] = need;
            nC2++;
          }
          simConStart[nC2] = wpos;
          simNC = nC2;
          compactNeeded = false;
        }
        for (let ci = 0; ci < simNC; ci++) {
          const nd = simConNeed[ci];
          const len = simConStart[ci + 1] - simConStart[ci];
          if (nd === 0 || nd === len) {
            for (let q = simConStart[ci]; q < simConStart[ci + 1]; q++) {
              const v = simConVars[q];
              if (simSt[v] !== 0) continue;
              if (nd === 0) markSafe(v); else setMine(v);
              progress = true;
            }
          }
        }
        if (progress) { compactNeeded = true; continue; }
        const sr = subsetRuleSim();
        if (sr < 0) return false;
        if (sr > 0) { progress = true; compactNeeded = true; continue; }
      }
      return true;
    }

    /* 枚举/推理用工作区（避免每次猜测都分配整盘数组） */
    const eVarIdx = new Int32Array(N);
    const eVarCells = new Int32Array(N);
    const eUF = new Int32Array(N);
    const eRootCid = new Int32Array(N);
    const eVarCid = new Int32Array(N);
    const eCursor = new Int32Array(N);
    const eCompVars = new Int32Array(N);
    const eCompStart = new Int32Array(N + 2);
    const eCompCons = new Int32Array(N + 2);
    const eCompConStart = new Int32Array(N + 2);
    const eConCid = new Int32Array(N + 2);
    const eLocal = new Int32Array(N);
    const eOuter = new Int32Array(N);
    const eComps = [];
    const eRest = [];
    const eOR = new Int32Array((N + 31) >> 5);
    const eAND = new Int32Array((N + 31) >> 5);
    const hSum = new Float64Array(N);
    const hCnt = new Int32Array(N);

    function heuristicGuessSim(knownMines, oN) {
      hSum.fill(0);
      hCnt.fill(0);
      for (let ci = 0; ci < simNC; ci++) {
        const len = simConStart[ci + 1] - simConStart[ci];
        if (len <= 0) continue;
        const ratio = simConNeed[ci] / len;
        for (let q = simConStart[ci]; q < simConStart[ci + 1]; q++) {
          const c = simConVars[q];
          hSum[c] += ratio;
          hCnt[c]++;
        }
      }
      let bestCell = -1, bestP = Infinity, inner = 0;
      for (let i = 0; i < N; i++) {
        if (simSt[i] !== 0 || eVarIdx[i] === -1) continue;
        let p = hCnt[i] > 0 ? hSum[i] / hCnt[i] : 0.5;
        if (p < 0) p = 0; else if (p > 1) p = 1;
        inner += p;
        if (p < bestP - 1e-15 || (Math.abs(p - bestP) <= 1e-15 && (bestCell === -1 || i < bestCell))) { bestP = p; bestCell = i; }
      }
      if (oN > 0) {
        let po = (totalMines - knownMines - inner) / oN;
        if (po < 0) po = 0; else if (po > 1) po = 1;
        if (po < bestP - 1e-15 || (Math.abs(po - bestP) <= 1e-15 && (bestCell === -1 || eOuter[0] < bestCell))) { bestP = po; bestCell = eOuter[0]; }
      }
      if (bestCell === -1) {
        for (let i = 0; i < N; i++) if (simSt[i] === 0) { bestCell = i; break; }
      }
      return bestCell;
    }

    /**
     * 逻辑推理闭包：构造约束 → 传播 → 枚举各连通分量判断「必然安全 / 必然为雷」。
     * 有必然格时写入 simSt（3 安全 / 2 雷）并返回 {entailed:true}；
     * 否则返回 {entailed:false, guessCell}，guessCell 为当前精确后验下含雷概率最低的未知格。
     */
    function ensureCompBuf(comp, nVc, words, rowH) {
      const nK = nVc + 1;
      if (!comp.counts || comp.counts.length < nK) comp.counts = new Int32Array(nK);
      if (!comp.hits || comp.hits.length < nK * rowH) comp.hits = new Float64Array(nK * rowH);
      if (!comp.anyFlat || comp.anyFlat.length < nK * words) comp.anyFlat = new Int32Array(nK * words);
      if (!comp.allFlat || comp.allFlat.length < nK * words) comp.allFlat = new Int32Array(nK * words);
      comp.nVc = nVc;
      comp.words = words;
      comp.rowH = rowH;
    }

    const fConMask = new Int32Array(N);
    const fConNeed = new Int32Array(N);

    /**
     * 逻辑推理闭包：构造约束 → 传播 → 枚举各连通分量判断「必然安全 / 必然为雷」。
     * 有必然格时写入 simSt（3 安全 / 2 雷）并返回 {entailed:true}；
     * 否则返回 {entailed:false, guessCell}，guessCell 为当前精确后验下含雷概率最低的未知格。
     */
    function enumerateSim() {
      const knownMines = knownMineCount;
      const unknownCount = unknownRem;
      const Rrem = totalMines - knownMines;
      if (Rrem < 0 || Rrem > unknownCount) return { entailed: false, guessCell: -1, bestP: 1 };
      if (Rrem === 0 || Rrem === unknownCount) {
        if (Rrem === 0) { for (let i = 0; i < N; i++) if (simSt[i] === 0) markSafe(i); }
        else { for (let i = 0; i < N; i++) if (simSt[i] === 0) setMine(i); }
        return { entailed: true, guessCell: -1, bestP: 0 };
      }
      eVarIdx.fill(-1);
      let nV = 0;
      for (let ci = 0; ci < simNC; ci++) {
        for (let q = simConStart[ci]; q < simConStart[ci + 1]; q++) {
          const c = simConVars[q];
          if (eVarIdx[c] === -1) { eVarIdx[c] = nV; eVarCells[nV] = c; nV++; }
        }
      }
      let oN = 0;
      for (let i = 0; i < N; i++) if (simSt[i] === 0 && eVarIdx[i] === -1) eOuter[oN++] = i;
      if (nV === 0) {
        return { entailed: false, guessCell: oN > 0 ? eOuter[0] : -1, bestP: Rrem / Math.max(1, unknownCount) };
      }
      if (simNC === 1) {
        // 单约束：约束内未知格完全对称，含雷概率均为 need/len
        const len = simConStart[1] - simConStart[0];
        const need = simConNeed[0];
        const pIn = need / len;
        let pOut = Infinity;
        if (oN > 0) {
          pOut = (Rrem - need) / oN;
          if (pOut < 0) pOut = 0; else if (pOut > 1) pOut = 1;
        } else if (need === 0 || need === len) {
          return { entailed: true, guessCell: -1, bestP: 0 };
        }
        let cellIn = simConVars[0];
        for (let q = 1; q < len; q++) if (simConVars[q] < cellIn) cellIn = simConVars[q];
        if (need === 0) {
          for (let q = 0; q < len; q++) markSafe(simConVars[q]);
          return { entailed: true, guessCell: -1, bestP: 0 };
        }
        if (need === len) {
          for (let q = 0; q < len; q++) setMine(simConVars[q]);
          return { entailed: true, guessCell: -1, bestP: 0 };
        }
        let guessCell, bestP;
        if (oN > 0 && (pOut < pIn - 1e-15 || (Math.abs(pOut - pIn) <= 1e-15 && eOuter[0] < cellIn))) {
          guessCell = eOuter[0]; bestP = pOut;
        } else {
          guessCell = cellIn; bestP = pIn;
        }
        return { entailed: false, guessCell: guessCell, bestP: bestP };
      }
      for (let i = 0; i < nV; i++) eUF[i] = i;
      for (let ci = 0; ci < simNC; ci++) {
        const s0 = simConStart[ci], e0 = simConStart[ci + 1];
        if (e0 - s0 < 2) continue;
        let r0 = eVarIdx[simConVars[s0]];
        while (eUF[r0] !== r0) { eUF[r0] = eUF[eUF[r0]]; r0 = eUF[r0]; }
        for (let q = s0 + 1; q < e0; q++) {
          let r = eVarIdx[simConVars[q]];
          while (eUF[r] !== r) { eUF[r] = eUF[eUF[r]]; r = eUF[r]; }
          if (r !== r0) eUF[r] = r0;
        }
      }
      eRootCid.fill(-1, 0, nV);
      let nC = 0;
      for (let v = 0; v < nV; v++) {
        let r = v;
        while (eUF[r] !== r) { eUF[r] = eUF[eUF[r]]; r = eUF[r]; }
        let cid = eRootCid[r];
        if (cid === -1) { cid = nC++; eRootCid[r] = cid; }
        eVarCid[v] = cid;
      }
      for (let c = 0; c <= nC; c++) { eCompStart[c] = 0; eCompConStart[c] = 0; }
      for (let v = 0; v < nV; v++) eCompStart[eVarCid[v] + 1]++;
      for (let c = 0; c < nC; c++) eCompStart[c + 1] += eCompStart[c];
      for (let c = 0; c < nC; c++) eCursor[c] = eCompStart[c];
      for (let v = 0; v < nV; v++) { const cid = eVarCid[v]; eCompVars[eCursor[cid]++] = v; }
      for (let ci = 0; ci < simNC; ci++) {
        const cid = eVarCid[eVarIdx[simConVars[simConStart[ci]]]];
        eConCid[ci] = cid;
        eCompConStart[cid + 1]++;
      }
      for (let c = 0; c < nC; c++) eCompConStart[c + 1] += eCompConStart[c];
      for (let c = 0; c < nC; c++) eCursor[c] = eCompConStart[c];
      for (let ci = 0; ci < simNC; ci++) eCompCons[eCursor[eConCid[ci]]++] = ci;

      for (let c = 0; c < nC; c++) {
        const off = eCompStart[c], nVc = eCompStart[c + 1] - off;
        const nK = nVc + 1;
        for (let lv = 0; lv < nVc; lv++) eLocal[eVarCells[eCompVars[off + lv]]] = lv;
        const cs = eCompConStart[c], ce = eCompConStart[c + 1];
        let comp = eComps[c];
        if (!comp) { comp = {}; eComps[c] = comp; }
        comp.off = off;
        if (nVc <= 8) {
          /* 小分量快速枚举：位掩码穷举 + 工作区复用，无额外分配 */
          ensureCompBuf(comp, nVc, 1, nK);
          const nCc = ce - cs;
          for (let t = 0; t < nCc; t++) {
            const ci = eCompCons[cs + t];
            let mask = 0;
            for (let q = simConStart[ci]; q < simConStart[ci + 1]; q++) mask |= 1 << eLocal[simConVars[q]];
            fConMask[t] = mask;
            fConNeed[t] = simConNeed[ci];
          }
          for (let k = 0; k < nK; k++) {
            comp.counts[k] = 0;
            comp.anyFlat[k] = 0;
            comp.allFlat[k] = (1 << nVc) - 1;
          }
          const hLen = nK * nK;
          for (let i = 0; i < hLen; i++) comp.hits[i] = 0;
          const total = 1 << nVc;
          for (let m = 0; m < total; m++) {
            let ok = true;
            for (let t = 0; t < nCc; t++) {
              let x = m & fConMask[t], cnt = 0;
              while (x) { x &= x - 1; cnt++; }
              if (cnt !== fConNeed[t]) { ok = false; break; }
            }
            if (!ok) continue;
            let k = 0, vv = m;
            while (vv) { vv &= vv - 1; k++; }
            comp.counts[k]++;
            comp.anyFlat[k] |= m;
            comp.allFlat[k] &= m;
            let bits = m;
            while (bits) {
              const low = bits & -bits;
              const lv = 31 - Math.clz32(low);
              bits ^= low;
              comp.hits[lv * nK + k]++;
            }
          }
        } else {
          /* 大分量退回通用枚举 */
          const localCons = new Array(ce - cs);
          for (let t = cs; t < ce; t++) {
            const ci = eCompCons[t];
            const s0 = simConStart[ci], e0 = simConStart[ci + 1];
            const vars = new Array(e0 - s0);
            for (let q = s0; q < e0; q++) vars[q - s0] = eLocal[simConVars[q]];
            localCons[t - cs] = { vars: vars, need: simConNeed[ci] };
          }
          for (let lv = 0; lv < nVc; lv++) eLocal[eVarCells[eCompVars[off + lv]]] = -1;
          const en = enumAssignments(nVc, localCons, 4000, 40000, false);
          if (!en.ok) {
            return { entailed: false, guessCell: heuristicGuessSim(knownMines, oN), bestP: 0 };
          }
          ensureCompBuf(comp, nVc, en.words, nK);
          for (let k = 0; k < nK; k++) comp.counts[k] = en.counts[k] || 0;
          comp.hits.set(en.hits);
          const wds = en.words;
          for (let k = 0; k < nK; k++) {
            const am = en.anyMineK[k], lm = en.allMineK[k];
            for (let w = 0; w < wds; w++) {
              comp.anyFlat[k * wds + w] = am ? am[w] : 0;
              comp.allFlat[k * wds + w] = lm ? lm[w] : 0;
            }
          }
          // 跳过下方统一清 eLocal
          const ways = new Float64Array(nK);
          for (let k = 0; k < nK; k++) ways[k] = comp.counts[k];
          comp.ways = ways;
          continue;
        }
        for (let lv = 0; lv < nVc; lv++) eLocal[eVarCells[eCompVars[off + lv]]] = -1;
        const ways = new Float64Array(nK);
        for (let k = 0; k < nK; k++) ways[k] = comp.counts[k];
        comp.ways = ways;
      }

      /* 全局雷数耦合：各分量雷数分布 × 外部组合数 */
      const oBinom = chooseRow(oN);
      let W = 0;
      if (nC === 1) {
        const comp0 = eComps[0];
        const ways = comp0.ways;
        for (let k = 0; k <= comp0.nVc; k++) {
          const v = ways[k];
          if (v === 0) continue;
          const j = Rrem - k;
          if (j < 0 || j > oN) continue;
          W += v * oBinom[j];
        }
        eRest[0] = oBinom;
      } else {
        const prefix = new Array(nC + 1);
        prefix[0] = Float64Array.of(1);
        for (let c = 0; c < nC; c++) prefix[c + 1] = convolveDP(prefix[c], eComps[c].ways, Rrem);
        const psuffix = new Array(nC + 1);
        psuffix[nC] = Float64Array.of(1);
        for (let c = nC - 1; c >= 0; c--) psuffix[c] = convolveDP(psuffix[c + 1], eComps[c].ways, Rrem);
        const innerDP = prefix[nC];
        for (let k = 0; k < innerDP.length; k++) {
          const v = innerDP[k];
          if (v === 0) continue;
          const j = Rrem - k;
          if (j < 0 || j > oN) continue;
          W += v * oBinom[j];
        }
        for (let c = 0; c < nC; c++) {
          const restComps = convolveDP(prefix[c], psuffix[c + 1], Rrem);
          const maxD = Math.min(Rrem, restComps.length - 1 + oN);
          const rd = new Float64Array(maxD + 1);
          for (let a = 0; a < restComps.length; a++) {
            const va = restComps[a];
            if (va === 0) continue;
            const bmax = Math.min(oN, Rrem - a);
            for (let b = 0; b <= bmax; b++) {
              const vb = oBinom[b];
              if (vb !== 0) rd[a + b] += va * vb;
            }
          }
          eRest[c] = rd;
        }
      }
      if (!(W > 0)) {
        return { entailed: false, guessCell: heuristicGuessSim(knownMines, oN), bestP: 0 };
      }

      /* 必然格：跨所有全局可行的雷数，恒为雷 / 恒不为雷 */
      let entailedAny = false;
      for (let c = 0; c < nC; c++) {
        const comp = eComps[c];
        const rd = eRest[c];
        const nVc = comp.nVc, words = comp.words, nK = nVc + 1;
        for (let w = 0; w < words; w++) { eOR[w] = 0; eAND[w] = -1; }
        let anyFeasible = false;
        for (let k = 0; k < nK; k++) {
          if (!(comp.counts[k] > 0)) continue;
          const rest = Rrem - k;
          if (rest < 0 || rest >= rd.length || !(rd[rest] > 0)) continue;
          anyFeasible = true;
          const base = k * words;
          for (let w = 0; w < words; w++) { eOR[w] |= comp.anyFlat[base + w]; eAND[w] &= comp.allFlat[base + w]; }
        }
        if (!anyFeasible) continue;
        const off = comp.off;
        for (let lv = 0; lv < nVc; lv++) {
          const w = lv >> 5, bit = 1 << (lv & 31);
          const cell = eVarCells[eCompVars[off + lv]];
          if (simSt[cell] !== 0) continue;
          if ((eAND[w] & bit) !== 0) { setMine(cell); entailedAny = true; }
          else if ((eOR[w] & bit) === 0) { markSafe(cell); entailedAny = true; }
        }
      }
      if (entailedAny) return { entailed: true, guessCell: -1, bestP: 0 };

      /* 无必然格：算精确边际含雷概率，挑最低的落点 */
      let bestCell = -1, bestP = Infinity, expInnerNum = 0;
      for (let c = 0; c < nC; c++) {
        const comp = eComps[c];
        const rd = eRest[c];
        const nVc = comp.nVc, nK = nVc + 1, off = comp.off;
        for (let k = 0; k < nK; k++) {
          const wc = comp.counts[k];
          if (!(wc > 0)) continue;
          const rest = Rrem - k;
          if (rest < 0 || rest >= rd.length || !(rd[rest] > 0)) continue;
          expInnerNum += k * wc * rd[rest];
        }
        for (let lv = 0; lv < nVc; lv++) {
          let num = 0;
          const hb = lv * nK;
          for (let k = 0; k < nK; k++) {
            if (!(comp.counts[k] > 0)) continue;
            const rest = Rrem - k;
            if (rest < 0 || rest >= rd.length || !(rd[rest] > 0)) continue;
            const h = comp.hits[hb + k];
            if (h !== 0) num += h * rd[rest];
          }
          const p = num / W;
          const cellP = eVarCells[eCompVars[off + lv]];
          if (p < bestP - 1e-15 || (Math.abs(p - bestP) <= 1e-15 && (bestCell === -1 || cellP < bestCell))) { bestP = p; bestCell = cellP; }
        }
      }
      if (oN > 0) {
        let po = (Rrem - expInnerNum / W) / oN;
        if (po < 0) po = 0; else if (po > 1) po = 1;
        if (po < bestP - 1e-15 || (Math.abs(po - bestP) <= 1e-15 && (bestCell === -1 || eOuter[0] < bestCell))) { bestP = po; bestCell = eOuter[0]; }
      }
      return { entailed: false, guessCell: bestCell, bestP: bestP };
    }

    function simulate() {
      simSt.set(baseSimSt);
      revealedCount = baseRevealed;
      knownMineCount = baseKnownMines;
      unknownRem = baseUnknown;
      pendingCount = basePendingCount;
      for (let k = 0; k < basePendingCount; k++) pendingSafe[k] = basePendingSafe[k];
      simClueCount = baseClueCount;
      for (let k = 0; k < baseClueCount; k++) simClueList[k] = baseClueList[k];
      if (revealedCount >= totalSafe) return true;
      let guard = 0;
      while (revealedCount < totalSafe) {
        if (++guard > N + 16) return false;
        let guessed = false;
        let inner = 0;
        let progressed = true;
        while (progressed) {
          if (++inner > N + 16) return false;
          progressed = false;
          buildSimCons();
          if (!propagateSim()) return false;
          while (pendingCount > 0) {
            const c = pendingSafe[--pendingCount];
            if (simSt[c] === 3) { revealCellSim(c); progressed = true; }
          }
          if (revealedCount >= totalSafe) return true;
          if (progressed) continue;
          const d = enumerateSim();
          if (d.entailed) { progressed = true; continue; }
          const g = d.guessCell;
          if (g < 0) return false;
          if (layoutMine[g]) return false;
          revealCellSim(g);
          guessed = true;
          break;
        }
        if (revealedCount >= totalSafe) return true;
        if (!guessed) return false;
      }
      return true;
    }

    const job = {
      ok: true,
      unknown: unknown,
      minesLeft: minesLeftOut,
      frontier: nCore,
      outer: outerN,
      totalLayouts: totalLayouts,
      samples: 0,
      wins: 0,
      run: function (count) {
        const target = this.samples + (count > 0 ? count : 1);
        while (this.samples < target) {
          sampleLayout();
          if (simulate()) this.wins++;
          this.samples++;
        }
        return { samples: this.samples, wins: this.wins, winRate: this.wins / this.samples };
      }
    };
    return job;
  }

  /* ============================================================
   * 布雷生成器
   * ============================================================ */

  /** 首击安全区：3×3 核心 + 随机外沿凸起；安全格不够 9 个时退化为「仅首击格」 */
  function buildZone(rows, cols, start, mines, nb, rng) {
    const N = rows * cols;
    const zone = new Set();
    zone.add(start);
    const slack = N - mines - 9;
    if (slack < 0) return zone;
    const list = nb[start];
    for (let k = 0; k < list.length; k++) zone.add(list[k]);
    if (slack === 0) return zone;
    const rnd = rng || Math.random;
    // 在 3×3 核心外沿（Chebyshev 距离 2）随机凸起 1~3 格，
    // 既保证首击 8 邻域无雷、首击必为 0，又打破正方形安全轮廓
    const sr = (start / cols) | 0, sc = start % cols;
    const rim = [];
    for (let dr = -2; dr <= 2; dr++) {
      const r = sr + dr;
      if (r < 0 || r >= rows) continue;
      for (let dc = -2; dc <= 2; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== 2) continue;
        const c = sc + dc;
        if (c < 0 || c >= cols) continue;
        rim.push(r * cols + c);
      }
    }
    const extra = Math.min(rim.length, slack, 1 + Math.floor(rnd() * 3));
    for (let k = 0; k < extra; k++) {
      const j = k + Math.floor(rnd() * (rim.length - k));
      const t = rim[k]; rim[k] = rim[j]; rim[j] = t;
      zone.add(rim[k]);
    }
    return zone;
  }

  /**
   * 首击展开区域的矩形度惩罚：纯矩形 / 四边平直 / 高填充率会被扣分。
   * open[val] 为首击可达集合（0 格连锁 + 边界数字格），由 floodReach 或 signedFlood 填充。
   */
  function floodRectPenalty(rows, cols, open, val) {
    let minR = rows, maxR = -1, minC = cols, maxC = -1, cnt = 0;
    for (let r = 0; r < rows; r++) {
      const base = r * cols;
      for (let c = 0; c < cols; c++) {
        if (open[base + c] !== val) continue;
        cnt++;
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
    if (cnt <= 4) return 0;
    const h = maxR - minR + 1, w = maxC - minC + 1;
    const area = h * w;
    const fill = cnt / area;
    let pen = 0;
    if (fill >= 0.92) pen += 6;
    else if (fill >= 0.78) pen += (fill - 0.78) * 28;
    // 统计「非棋盘边缘」的平直边：贴棋盘边的直线是自然边界，不应惩罚
    let edges = 0;
    if (minR > 0) {
      let full = true;
      for (let c = minC; c <= maxC; c++) if (open[minR * cols + c] !== val) { full = false; break; }
      if (full) edges++;
    }
    if (maxR < rows - 1) {
      let full = true;
      for (let c = minC; c <= maxC; c++) if (open[maxR * cols + c] !== val) { full = false; break; }
      if (full) edges++;
    }
    if (minC > 0) {
      let full = true;
      for (let r = minR; r <= maxR; r++) if (open[r * cols + minC] !== val) { full = false; break; }
      if (full) edges++;
    }
    if (maxC < cols - 1) {
      let full = true;
      for (let r = minR; r <= maxR; r++) if (open[r * cols + maxC] !== val) { full = false; break; }
      if (full) edges++;
    }
    pen += edges * 1.8;
    if (cnt === area) pen += 6; // 完全实心矩形，额外重罚
    return pen;
  }

  /** 均匀随机布雷（排除 zone 中的格子）：对候选池做前 mines 位部分洗牌 */
  function placeRandom(N, mines, zoneSet, rng) {
    if (!(mines >= 0)) return null;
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

  /* ==================== 正反雷专用推理、均匀后验采样与胜率估算 ==================== */
  /* 值域位掩码：bit0=-1(反雷), bit1=0(空), bit2=+1(正雷) */
  const SN_NEG = 1, SN_ZERO = 2, SN_POS = 4, SN_ALL = 7;
  const SN_DOM_BIT = [SN_NEG, SN_ZERO, SN_POS];

  function snPop3(d) { return ((d & 1) ? 1 : 0) + ((d & 2) ? 1 : 0) + ((d & 4) ? 1 : 0); }
  function snMin3(d) { return (d & 1) ? -1 : ((d & 2) ? 0 : 1); }
  function snMax3(d) { return (d & 4) ? 1 : ((d & 2) ? 0 : -1); }

  /** 构造可见约束：state 0未知 / 1已翻开 / 2已插正雷旗 / 3已封印反雷 */
  function signedBuildCons(N, st, adj, nb, P, Q) {
    const varIdx = new Int32Array(N).fill(-1);
    const varCells = [];
    const conVars = [];
    const conStart = [0];
    const conNeed = [];
    let U = 0;
    for (let i = 0; i < N; i++) if (st[i] === 0) U++;
    if (P < 0 || Q < 0 || P + Q > U) return null;
    for (let i = 0; i < N; i++) {
      if (st[i] !== 1) continue;
      let need = adj[i];
      const base = conVars.length;
      const list = nb[i];
      for (let k = 0; k < list.length; k++) {
        const n = list[k];
        if (st[n] === 2) need--;
        else if (st[n] === 3) need++;
        else if (st[n] === 0) {
          let vi = varIdx[n];
          if (vi === -1) { vi = varCells.length; varIdx[n] = vi; varCells.push(n); }
          conVars.push(n);
        }
      }
      const len = conVars.length - base;
      if (len === 0) { if (need !== 0) return null; continue; }
      if (need < -len || need > len) return null;
      conNeed.push(need);
      conStart.push(conVars.length);
    }
    return {
      U: U, nV: varCells.length, nC: conNeed.length,
      varIdx: varIdx,
      varCells: Int32Array.from(varCells),
      conVars: Int32Array.from(conVars),
      conStart: Int32Array.from(conStart),
      conNeed: Int32Array.from(conNeed)
    };
  }

  /** 三值域弧一致 + 全局正/反雷计数传播 + 子集差；false 表示可见信息矛盾 */
  function signedPropagate(dom, P, Q, C, N, assigned) {
    const conVars = C.conVars, conStart = C.conStart, conNeed = C.conNeed, nC = C.nC;
    const head = new Int32Array(N).fill(-1);
    const next = new Int32Array(conVars.length);
    const owner = new Int32Array(conVars.length);
    const mark = new Int32Array(N);
    let stamp = 0, ep = 0;
    for (let ci = 0; ci < nC; ci++) {
      for (let q = conStart[ci]; q < conStart[ci + 1]; q++) {
        const v = conVars[q];
        owner[ep] = ci; next[ep] = head[v]; head[v] = ep++;
      }
    }
    let changed = true, rounds = 0;
    while (changed) {
      changed = false;
      if (++rounds > 40) return true;
      let aliveAll = 0;
      for (let i = 0; i < N; i++) if (dom[i] && !(assigned && assigned[i])) aliveAll++;
      for (let ci = 0; ci < nC; ci++) {
        const s0 = conStart[ci], e0 = conStart[ci + 1], len = e0 - s0;
        let totalMin = 0, totalMax = 0;
        for (let q = s0; q < e0; q++) {
          const d = dom[conVars[q]];
          if (!d) return false;
          totalMin += snMin3(d); totalMax += snMax3(d);
        }
        const need = conNeed[ci];
        if (need < totalMin || need > totalMax) return false;
        for (let q = s0; q < e0; q++) {
          const v = conVars[q], d = dom[v];
          if (snPop3(d) === 1 || (assigned && assigned[v])) continue;
          const oMin = totalMin - snMin3(d), oMax = totalMax - snMax3(d);
          let nd = 0;
          for (let vi = 0; vi < 3; vi++) {
            const bit = SN_DOM_BIT[vi];
            if (!(d & bit)) continue;
            const val = vi - 1;
            if (need >= oMin + val && need <= oMax + val) nd |= bit;
          }
          if (!nd) return false;
          if (nd !== d) { dom[v] = nd; changed = true; }
        }
        let lenUn = 0, needUn = need;
        for (let q = s0; q < e0; q++) {
          const v = conVars[q];
          if (assigned && assigned[v]) {
            const d = dom[v];
            needUn -= (d === SN_POS) ? 1 : ((d === SN_NEG) ? -1 : 0);
          } else lenUn++;
        }
        const outer = aliveAll - lenUn;
        const pMin = Math.max(0, needUn, P - outer, needUn + Q - outer,
          Math.ceil((P + Q + needUn - outer) / 2));
        const pMax = Math.min(lenUn, P, Q + needUn, (lenUn + needUn) >> 1);
        const qMin = pMin - needUn, qMax = pMax - needUn;
        if (pMin > pMax || qMin < 0 || qMax > Q) return false;
        if (pMax === 0 || qMin === lenUn) {
          for (let q = s0; q < e0; q++) {
            const v = conVars[q], d = dom[v], nd = d & (SN_NEG | SN_ZERO);
            if (assigned && assigned[v]) continue;
            if (nd !== d) { dom[v] = nd; changed = true; }
          }
        }
        if (qMax === 0 || pMin === lenUn) {
          for (let q = s0; q < e0; q++) {
            const v = conVars[q], d = dom[v], nd = d & (SN_ZERO | SN_POS);
            if (assigned && assigned[v]) continue;
            if (nd !== d) { dom[v] = nd; changed = true; }
          }
        }
        if (pMax === 0 && qMax === 0) {
          for (let q = s0; q < e0; q++) {
            const v = conVars[q];
            if (assigned && assigned[v]) continue;
            if (dom[v] !== SN_ZERO) { dom[v] = SN_ZERO; changed = true; }
          }
        }
      }
      let canPos = 0, canNeg = 0, mustPos = 0, mustNeg = 0, alive = 0;
      for (let i = 0; i < N; i++) {
        const d = dom[i];
        if (!d || (assigned && assigned[i])) continue;
        alive++;
        if (d & SN_POS) canPos++;
        if (d & SN_NEG) canNeg++;
        if (d === SN_POS) mustPos++;
        if (d === SN_NEG) mustNeg++;
      }
      if (P + Q > alive) return false;
      if (mustPos > P || mustNeg > Q || canPos < P || canNeg < Q) return false;
      if (changed) continue;
      if (P === 0 || Q === 0 || P + Q === alive || canPos === P || canNeg === Q || P === alive || Q === alive) {
        for (let i = 0; i < N; i++) {
          const d = dom[i];
          if (!d || (assigned && assigned[i])) continue;
          let nd = d;
          if (P === 0) nd &= ~SN_POS;
          else if (canPos === P && (d & SN_POS)) nd = SN_POS;
          if (Q === 0) nd &= ~SN_NEG;
          else if (canNeg === Q && (d & SN_NEG)) nd = SN_NEG;
          if (P + Q === alive) nd &= ~SN_ZERO;
          if (P === alive) nd = SN_POS;
          if (Q === alive) nd = SN_NEG;
          if (nd !== d) {
            if (!nd) return false;
            dom[i] = nd; changed = true;
          }
        }
      }
      if (changed) continue;
      for (let ci = 0; ci < nC; ci++) {
        const sA = conStart[ci], eA = conStart[ci + 1], lenA = eA - sA;
        stamp++;
        for (let q = sA; q < eA; q++) mark[conVars[q]] = stamp;
        for (let qa = sA; qa < eA; qa++) {
          const v = conVars[qa];
          for (let link = head[v]; link !== -1; link = next[link]) {
            const ci2 = owner[link];
            if (ci2 === ci) continue;
            const sB = conStart[ci2], eB = conStart[ci2 + 1], lenB = eB - sB;
            if (lenB <= lenA) continue;
            let inCnt = 0;
            for (let q = sB; q < eB; q++) if (mark[conVars[q]] === stamp) inCnt++;
            if (inCnt !== lenA) continue;
            const diff = conNeed[ci2] - conNeed[ci], k = lenB - lenA;
            if (diff < -k || diff > k) return false;
            if (diff === k || diff === -k) {
              const bit = diff === k ? SN_POS : SN_NEG;
              for (let q = sB; q < eB; q++) {
                const x = conVars[q];
                if (mark[x] === stamp) continue;
                if (assigned && assigned[x]) continue;
                const d = dom[x], nd = d & bit;
                if (!nd) return false;
                if (nd !== d) { dom[x] = nd; changed = true; }
              }
            } else if (k === 1 && diff === 0) {
              for (let q = sB; q < eB; q++) {
                const x = conVars[q];
                if (mark[x] === stamp) continue;
                if (!(assigned && assigned[x]) && dom[x] !== SN_ZERO) { dom[x] = SN_ZERO; changed = true; }
              }
            }
          }
        }
      }
    }
    return true;
  }

  /** 随机 DFS 采样一个与可见信息一致的完整雷区（用于初始化 MCMC 链） */
  function sampleSignedLayout(N, st, adj, nb, P, Q, rng, nodeCap, C0) {
    const C = C0 || signedBuildCons(N, st, adj, nb, P, Q);
    if (!C) return null;
    if (C.U === 0) return new Int8Array(N);
    const conVars = C.conVars, conStart = C.conStart, nC = C.nC;
    const deg = new Int32Array(N);
    for (let ci = 0; ci < nC; ci++) {
      for (let q = conStart[ci]; q < conStart[ci + 1]; q++) deg[conVars[q]]++;
    }
    const inCon = new Uint8Array(N);
    for (let v = 0; v < C.nV; v++) inCon[C.varCells[v]] = 1;
    const outer = [];
    for (let i = 0; i < N; i++) if (st[i] === 0 && !inCon[i]) outer.push(i);
    const dom0 = new Uint8Array(N);
    const assigned0 = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (st[i] === 0) dom0[i] = SN_ALL;
    let nodes = 0;
    const cap = nodeCap || 30000;
    const vals = [0, 1, 2];

    function dfs(dom, assigned) {
      if (++nodes > cap) return null;
      let posA = 0, negA = 0;
      for (let i = 0; i < N; i++) {
        if (!assigned[i]) continue;
        if (dom[i] === SN_POS) posA++;
        else if (dom[i] === SN_NEG) negA++;
      }
      const Pl = P - posA, Ql = Q - negA;
      if (Pl < 0 || Ql < 0) return null;
      if (!signedPropagate(dom, Pl, Ql, C, N, assigned)) return null;
      let pick = -1, bestScore = 1e9;
      for (let v = 0; v < C.nV; v++) {
        const d = dom[C.varCells[v]];
        const n = snPop3(d);
        if (n <= 1) continue;
        const score = n * 1000 - deg[v];
        if (score < bestScore) { bestScore = score; pick = C.varCells[v]; }
      }
      if (pick === -1) {
        const chosenPos = new Set(), chosenNeg = new Set();
        for (let i = 0; i < N; i++) {
          if (st[i] !== 0) continue;
          const d = dom[i];
          if (!d || (inCon[i] && snPop3(d) > 1)) return null;
          if (d === SN_POS) chosenPos.add(i);
          else if (d === SN_NEG) chosenNeg.add(i);
        }
        const poolPos = [], poolNeg = [];
        for (let t = 0; t < outer.length; t++) {
          const c = outer[t], d = dom[c];
          if (assigned[c] || d === SN_POS || d === SN_NEG) continue;
          if (d & SN_POS) poolPos.push(c);
          if (d & SN_NEG) poolNeg.push(c);
        }
        const needP = P - chosenPos.size, needQ = Q - chosenNeg.size;
        if (needP < 0 || needQ < 0 || needP > poolPos.length || needQ > poolNeg.length) return null;
        for (let k = 0; k < needP; k++) {
          const j = k + Math.floor(rng() * (poolPos.length - k));
          const t = poolPos[k]; poolPos[k] = poolPos[j]; poolPos[j] = t;
          chosenPos.add(poolPos[k]);
        }
        const availNeg = poolNeg.filter(c => !chosenPos.has(c));
        if (needQ > availNeg.length) return null;
        for (let k = 0; k < needQ; k++) {
          const j = k + Math.floor(rng() * (availNeg.length - k));
          const t = availNeg[k]; availNeg[k] = availNeg[j]; availNeg[j] = t;
          chosenNeg.add(availNeg[k]);
        }
        const mine = new Int8Array(N);
        for (let i = 0; i < N; i++) {
          if (st[i] === 2) mine[i] = 1;
          else if (st[i] === 3) mine[i] = -1;
          else if (chosenPos.has(i)) mine[i] = 1;
          else if (chosenNeg.has(i)) mine[i] = -1;
        }
        return mine;
      }
      for (let k = 2; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); const t = vals[k]; vals[k] = vals[j]; vals[j] = t; }
      for (let k = 0; k < 3; k++) {
        const vi = vals[k];
        if (!(dom[pick] & SN_DOM_BIT[vi])) continue;
        const d2 = dom.slice();
        const a2 = assigned.slice();
        d2[pick] = SN_DOM_BIT[vi];
        a2[pick] = 1;
        const res = dfs(d2, a2);
        if (res) return res;
      }
      return null;
    }
    return dfs(dom0, assigned0);
  }

  /** 小解空间精确枚举：超过 cap 即放弃，返回 null 交由 MCMC 处理 */
  function enumerateSignedSolutions(N, st, adj, nb, P, Q, cap, C0) {
    const C = C0 || signedBuildCons(N, st, adj, nb, P, Q);
    if (!C) return null;
    if (C.U === 0) return [new Int8Array(N)];
    if (C.U > 22) return null;
    const dom0 = new Uint8Array(N), assigned0 = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (st[i] === 0) dom0[i] = SN_ALL;
    const out = [];
    function dfs(dom, assigned) {
      if (out.length > cap) return;
      let posA = 0, negA = 0;
      for (let i = 0; i < N; i++) {
        if (!assigned[i]) continue;
        if (dom[i] === SN_POS) posA++;
        else if (dom[i] === SN_NEG) negA++;
      }
      const Pl = P - posA, Ql = Q - negA;
      if (Pl < 0 || Ql < 0) return;
      if (!signedPropagate(dom, Pl, Ql, C, N, assigned)) return;
      let pick = -1, bestPop = 9;
      for (let v = 0; v < C.nV; v++) {
        const d = dom[C.varCells[v]], p = snPop3(d);
        if (p <= 1) continue;
        if (p < bestPop) { bestPop = p; pick = C.varCells[v]; }
      }
      if (pick === -1) {
        let mustP = 0, mustQ = 0;
        const outer = [];
        for (let i = 0; i < N; i++) {
          if (st[i] !== 0) continue;
          if (C.varIdx[i] >= 0) {
            if (dom[i] !== SN_POS && dom[i] !== SN_NEG && dom[i] !== SN_ZERO) return;
            if (dom[i] === SN_POS) mustP++;
            else if (dom[i] === SN_NEG) mustQ++;
          } else outer.push(i);
        }
        const mine = new Int8Array(N);
        for (let i = 0; i < N; i++) {
          if (st[i] === 2) mine[i] = 1;
          else if (st[i] === 3) mine[i] = -1;
          else if (dom[i] === SN_POS) mine[i] = 1;
          else if (dom[i] === SN_NEG) mine[i] = -1;
        }
        const remP = P - mustP, remQ = Q - mustQ;
        if (remP < 0 || remQ < 0 || remP + remQ > outer.length) return;
        (function fillOuter(idx, lp, lq) {
          if (out.length > cap || lp < 0 || lq < 0 || lp + lq > outer.length - idx) return;
          if (idx === outer.length) { if (lp === 0 && lq === 0) out.push(mine.slice()); return; }
          const c = outer[idx];
          mine[c] = 0; fillOuter(idx + 1, lp, lq);
          if (lp > 0) { mine[c] = 1; fillOuter(idx + 1, lp - 1, lq); }
          if (lq > 0) { mine[c] = -1; fillOuter(idx + 1, lp, lq - 1); }
          mine[c] = 0;
        })(0, remP, remQ);
        return;
      }
      for (let vi = 0; vi < 3; vi++) {
        if (!(dom[pick] & SN_DOM_BIT[vi])) continue;
        const d2 = dom.slice(), a2 = assigned.slice();
        d2[pick] = SN_DOM_BIT[vi]; a2[pick] = 1;
        dfs(d2, a2);
        if (out.length > cap) return;
      }
    }
    dfs(dom0, assigned0);
    return out.length > cap ? null : out;
  }

  function signedAdj(mine, nb) {
    const N = mine.length, adj = new Int8Array(N);
    for (let i = 0; i < N; i++) {
      if (!mine[i]) continue;
      const list = nb[i];
      for (let k = 0; k < list.length; k++) adj[list[k]] += mine[i];
    }
    return adj;
  }

  /** 与 Game._flood 一致：反雷抵消出的 0 不是真正空格，不连锁；返回展开格数 */
  function signedFlood(mine, adj, nb, open, c) {
    if (open[c] || mine[c]) return 0;
    open[c] = 1;
    const st = [c];
    let flood = 0;
    while (st.length) {
      const cur = st.pop();
      flood++;
      if (adj[cur] !== 0) continue;
      let blank = true;
      for (const n of nb[cur]) if (mine[n]) { blank = false; break; }
      if (!blank) continue;
      for (const n of nb[cur]) {
        if (open[n] || mine[n]) continue;
        open[n] = 1;
        st.push(n);
      }
    }
    return flood;
  }

  /** 对称交换 MCMC：平稳分布为一致雷区上的均匀分布，避免 DFS 首解采样偏差 */
  function createSignedSampler(N, st, adj, nb, P, Q, rng, C0) {
    const C = C0 || signedBuildCons(N, st, adj, nb, P, Q);
    if (!C) return null;
    const sig = new Array(N);
    const groups = new Map();
    const clueCells = [], varsByCell = new Array(N);
    for (let i = 0; i < N; i++) {
      if (st[i] !== 1) continue;
      const vars = [];
      for (const n of nb[i]) if (st[n] === 0) vars.push(n);
      if (vars.length) { clueCells.push(i); varsByCell[i] = vars; }
    }
    for (let i = 0; i < N; i++) {
      if (st[i] !== 0) { sig[i] = null; continue; }
      const list = [];
      for (const c of clueCells) {
        for (const n of varsByCell[c]) if (n === i) { list.push(c); break; }
      }
      sig[i] = list;
      const key = list.join(',');
      let grp = groups.get(key);
      if (!grp) { grp = []; groups.set(key, grp); }
      grp.push(i);
    }
    const multiGroups = [];
    for (const grp of groups.values()) if (grp.length > 1) multiGroups.push(grp);
    const unknownCells = [], constrainedCells = [];
    for (let i = 0; i < N; i++) {
      if (st[i] !== 0) continue;
      unknownCells.push(i);
      if (sig[i].length) constrainedCells.push(i);
    }
    function checkAffected(mine, affected) {
      for (const c of affected) {
        let s = 0;
        for (const n of nb[c]) {
          if (st[n] === 2) s += 1;
          else if (st[n] === 3) s -= 1;
          else if (st[n] === 0) s += mine[n];
        }
        if (s !== adj[c]) return false;
      }
      return true;
    }
    function validSwap(mine, i, j) {
      if (mine[i] === mine[j]) return false;
      const affected = sig[i].concat(sig[j]);
      const vi = mine[i], vj = mine[j];
      mine[i] = vj; mine[j] = vi;
      if (!checkAffected(mine, affected)) { mine[i] = vi; mine[j] = vj; return false; }
      return true;
    }
    function validCycle(mine, i, j, k) {
      const affected = sig[i].concat(sig[j], sig[k]);
      const vi = mine[i], vj = mine[j], vk = mine[k];
      mine[i] = vj; mine[j] = vk; mine[k] = vi;
      if (!checkAffected(mine, affected)) { mine[i] = vi; mine[j] = vj; mine[k] = vk; return false; }
      return true;
    }
    function validDoubleSwap(mine, a, b, c, d) {
      const affected = sig[a].concat(sig[b], sig[c], sig[d]);
      const va = mine[a], vb = mine[b], vc = mine[c], vd = mine[d];
      mine[a] = vb; mine[b] = va; mine[c] = vd; mine[d] = vc;
      if (!checkAffected(mine, affected)) {
        mine[a] = va; mine[b] = vb; mine[c] = vc; mine[d] = vd; return false;
      }
      return true;
    }
    function move(mine) {
      const r = rng();
      if (r < 0.25 && multiGroups.length) {
        const g = multiGroups[Math.floor(rng() * multiGroups.length)];
        const i = g[Math.floor(rng() * g.length)], j = g[Math.floor(rng() * g.length)];
        validSwap(mine, i, j);
      } else if (r < 0.55 && constrainedCells.length >= 2 && unknownCells.length >= 3) {
        const i = constrainedCells[Math.floor(rng() * constrainedCells.length)];
        const j = constrainedCells[Math.floor(rng() * constrainedCells.length)];
        if (j === i) return;
        const k = unknownCells[Math.floor(rng() * unknownCells.length)];
        if (k === i || k === j) return;
        if (rng() < 0.5) validCycle(mine, i, j, k); else validCycle(mine, i, k, j);
      } else if (r < 0.80 && unknownCells.length >= 4) {
        const pick = [];
        while (pick.length < 4) {
          const c = unknownCells[Math.floor(rng() * unknownCells.length)];
          if (pick.indexOf(c) === -1) pick.push(c);
        }
        const p = rng();
        if (p < 1 / 3) validDoubleSwap(mine, pick[0], pick[1], pick[2], pick[3]);
        else if (p < 2 / 3) validDoubleSwap(mine, pick[0], pick[2], pick[1], pick[3]);
        else validDoubleSwap(mine, pick[0], pick[3], pick[1], pick[2]);
      } else if (clueCells.length) {
        const c = clueCells[Math.floor(rng() * clueCells.length)];
        const vars = varsByCell[c];
        if (vars.length < 2) return;
        const i = vars[Math.floor(rng() * vars.length)], j = vars[Math.floor(rng() * vars.length)];
        validSwap(mine, i, j);
      }
    }
    function init() {
      for (let t = 0; t < 100; t++) {
        const m = sampleSignedLayout(N, st, adj, nb, P, Q, rng, 60000, C);
        if (m) return m;
      }
      return null;
    }
    function sample(opts) {
      const mine = (opts && opts.init) ? opts.init.slice() : init();
      if (!mine) return null;
      const burn = opts && opts.burn != null ? opts.burn : 250;
      const thin = opts && opts.thin != null ? opts.thin : 60;
      for (let t = 0; t < burn; t++) move(mine);
      return {
        mine: mine,
        step: function () { for (let t = 0; t < thin; t++) move(mine); return mine; }
      };
    }
    return { sample: sample };
  }

  /** 粒子耗尽时的后备正雷风险估计 */
  function heuristicPosRisk(N, simSt, adj0, nb, simP, simQ, C, risk) {
    let U = 0;
    for (let i = 0; i < N; i++) if (simSt[i] === 0) U++;
    if (U === 0) return;
    const p0 = simP / U, q0 = simQ / U, s0 = p0 - q0;
    risk.fill(-1);
    for (let ci = 0; ci < C.nC; ci++) {
      const len = C.conStart[ci + 1] - C.conStart[ci];
      const s = C.conNeed[ci];
      let p = p0 + (s - len * s0) / (2 * len);
      if (p < 0) p = 0; else if (p > 1) p = 1;
      for (let q = C.conStart[ci]; q < C.conStart[ci + 1]; q++) {
        const c = C.conVars[q];
        if (risk[c] < 0) risk[c] = p; else risk[c] = (risk[c] + p) * 0.5;
      }
    }
    for (let i = 0; i < N; i++) if (simSt[i] === 0 && risk[i] < 0) risk[i] = p0;
  }

  /**
   * 正反雷通关概率估算：均匀采样一致雷区，模拟「先逻辑推理、受阻猜正雷概率最低格」。
   * run(n) 接口与 createWinProbJob 一致，供 UI 同步/分块异步调用。
   */
  function createSignedWinProbJob(o) {
    const rows = o.rows, cols = o.cols, N = rows * cols;
    const nb = o.nb || neighborsOf(rows, cols);
    const st0 = o.state, adj0 = o.adj;
    const P0 = o.posMines | 0, Q0 = o.negMines | 0;
    const rng = o.rng || mulberry32((o.seed != null ? o.seed : 1) >>> 0);
    let U = 0;
    for (let i = 0; i < N; i++) if (st0[i] === 0) U++;
    const fail = (reason) => ({ ok: false, reason: reason, unknown: U, posLeft: P0, negLeft: Q0 });
    if (P0 < 0 || Q0 < 0 || P0 + Q0 > U) return fail('inconsistent');
    const trivial = (rate) => ({
      ok: true, trivial: true, unknown: U, posLeft: P0, negLeft: Q0,
      layouts: 1, samples: 0, wins: 0,
      run: function () { return { samples: 0, wins: 0, winRate: rate }; }
    });
    if (P0 === 0 || U === 0) return trivial(1);

    const C0 = signedBuildCons(N, st0, adj0, nb, P0, Q0);
    if (!C0) return fail('inconsistent');
    const domInit = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (st0[i] === 0) domInit[i] = SN_ALL;
    if (!signedPropagate(domInit, P0, Q0, C0, N)) return fail('inconsistent');
    if (domInit.every((d, i) => !d || !(d & SN_POS))) return trivial(1);

    const maxLayouts = o.maxLayouts != null ? o.maxLayouts : (N <= 100 ? 96 : (N <= 500 ? 64 : 32));
    const layouts = [], layoutAdjs = [];
    const tSample = Date.now();
    let chain = null;
    const exactSmall = enumerateSignedSolutions(N, st0, adj0, nb, P0, Q0, maxLayouts, C0);
    if (exactSmall && exactSmall.length) {
      for (const m of exactSmall) { layouts.push(m); layoutAdjs.push(signedAdj(m, nb)); }
    } else {
      if (o.useMcmc !== false) {
        const smp = createSignedSampler(N, st0, adj0, nb, P0, Q0, rng, C0);
        if (smp) chain = smp.sample({
          burn: o.mcmcBurn != null ? o.mcmcBurn : 250,
          thin: o.mcmcThin != null ? o.mcmcThin : 60
        });
      }
      for (let k = 0; k < maxLayouts; k++) {
        const m = chain ? chain.step() : sampleSignedLayout(N, st0, adj0, nb, P0, Q0, rng, 60000, C0);
        if (!m) break;
        layouts.push(m.slice());
        layoutAdjs.push(signedAdj(m, nb));
        if (k >= 7 && Date.now() - tSample > (o.sampleMs || 15)) break;
      }
    }
    if (layouts.length === 0) return fail('complex');
    const M = layouts.length;

    const baseSafe = (() => { let c = 0; for (let i = 0; i < N; i++) if (st0[i] === 1) c++; return c; })();
    const totalSafe = baseSafe + U - P0 - Q0;
    const simSt = new Uint8Array(N);
    const openBuf = new Uint8Array(N);
    const dom = new Uint8Array(N);
    const risk = new Float64Array(N);
    const hRisk = new Float64Array(N);
    const active = new Int32Array(M);
    const activeNew = new Int32Array(M);
    const particles = new Array(M);
    const particleAdjs = new Array(M);
    let activeCount = M;
    let samples = 0, wins = 0, simP = P0, simQ = Q0, revealedSafe = baseSafe;
    const tJobStart = Date.now();
    let replenishCount = 0;

    function replenish(simAdj) {
      if (o.noReplenish) return false;
      if (++replenishCount > 6 || Date.now() - tJobStart > (o.simMs || 25)) return false;
      const C = signedBuildCons(N, simSt, simAdj, nb, simP, simQ);
      if (!C) return false;
      const smp = createSignedSampler(N, simSt, simAdj, nb, simP, simQ, rng, C);
      if (!smp) return false;
      const chain2 = smp.sample({ burn: 20, thin: 5, init: activeCount > 0 ? particles[active[0]] : null });
      if (!chain2) return false;
      for (let k = 0; k < M; k++) {
        particles[k] = chain2.step().slice();
        particleAdjs[k] = signedAdj(particles[k], nb);
      }
      activeCount = M;
      for (let k = 0; k < M; k++) active[k] = k;
      return true;
    }

    function filterActive(i, clue) {
      let n = 0;
      for (let t = 0; t < activeCount; t++) {
        const k = active[t];
        if (particles[k][i] === 0 && particleAdjs[k][i] === clue) activeNew[n++] = k;
      }
      activeCount = n;
      for (let t = 0; t < n; t++) active[t] = activeNew[t];
    }

    function revealSafeCell(layout, layoutAdj, c) {
      if (simSt[c] === 1) return;
      simSt[c] = 1; revealedSafe++;
      filterActive(c, layoutAdj[c]);
      signedFlood(layout, layoutAdj, nb, openBuf, c);
      for (let q = 0; q < N; q++) {
        if (openBuf[q] && simSt[q] === 0) {
          simSt[q] = 1; revealedSafe++;
          filterActive(q, layoutAdj[q]);
        }
      }
    }

    function simulateOne(layout, layoutAdj) {
      simSt.set(st0);
      simP = P0; simQ = Q0; revealedSafe = baseSafe;
      openBuf.fill(0);
      for (let i = 0; i < N; i++) if (simSt[i] === 1) openBuf[i] = 1;
      activeCount = M;
      for (let k = 0; k < M; k++) {
        active[k] = k;
        particles[k] = layouts[k];
        particleAdjs[k] = layoutAdjs[k];
      }
      const maxSteps = N * 2 + 20;
      for (let step = 0; step < maxSteps; step++) {
        if (revealedSafe >= totalSafe) return true;
        const C = signedBuildCons(N, simSt, layoutAdj, nb, simP, simQ);
        if (!C) return false;
        for (let i = 0; i < N; i++) dom[i] = simSt[i] === 0 ? SN_ALL : 0;
        if (!signedPropagate(dom, simP, simQ, C, N)) return false;
        let acted = false;
        for (let i = 0; i < N; i++) {
          if (simSt[i] === 0 && dom[i] === SN_POS) { simSt[i] = 2; simP--; acted = true; }
        }
        for (let i = 0; i < N; i++) {
          if (simSt[i] !== 0 || (dom[i] & SN_POS)) continue;
          const v = layout[i];
          if (v === 1) return false;
          if (v === -1) { simSt[i] = 3; simQ--; }
          else revealSafeCell(layout, layoutAdj, i);
          acted = true;
          break;
        }
        if (acted) continue;
        if (activeCount < 8) replenish(layoutAdj);
        if (activeCount > 0) {
          risk.fill(0);
          for (let t = 0; t < activeCount; t++) {
            const m = particles[active[t]];
            for (let i = 0; i < N; i++) if (simSt[i] === 0 && m[i] === 1) risk[i] += 1;
          }
          for (let i = 0; i < N; i++) if (simSt[i] === 0) risk[i] /= activeCount;
        } else {
          heuristicPosRisk(N, simSt, layoutAdj, nb, simP, simQ, C, hRisk);
          risk.set(hRisk);
        }
        let guess = -1, best = Infinity;
        for (let i = 0; i < N; i++) {
          if (simSt[i] !== 0) continue;
          const r = risk[i];
          if (r < best - 1e-12 || (Math.abs(r - best) <= 1e-12 && (guess === -1 || i < guess))) {
            best = r; guess = i;
          }
        }
        if (guess < 0) return revealedSafe >= totalSafe;
        const v = layout[guess];
        if (v === 1) return false;
        if (v === -1) { simSt[guess] = 3; simQ--; }
        else revealSafeCell(layout, layoutAdj, guess);
      }
      return revealedSafe >= totalSafe;
    }

    return {
      ok: true, trivial: false, unknown: U, posLeft: P0, negLeft: Q0,
      layouts: M, samples: 0, wins: 0,
      run: function (n) {
        const cnt = n || 1;
        for (let t = 0; t < cnt; t++) {
          const k = samples % M;
          if (simulateOne(layouts[k], layoutAdjs[k])) wins++;
          samples++;
        }
        return { samples: samples, wins: wins, winRate: samples > 0 ? wins / samples : 1 };
      }
    };
  }

  /** 正反雷局面的观感评分：越少抵消 0（假空白）、越自然的首击展开与负数字分布越好 */
  /**
   * 直线雷带惩罚：同号连续 3 格以上，以及相邻两条平行线上正/反雷各连续 3~4 格的「双色条带」。
   * 覆盖水平、垂直与两种对角线方向。
   */
  function signedLinePenalty(mine, rows, cols, hot) {
    let pen = 0;
    const dirs = [
      [0, 1, rows],
      [1, 0, cols],
      [1, 1, rows + cols - 1],
      [1, -1, rows + cols - 1]
    ];
    for (let d = 0; d < dirs.length; d++) {
      const dr = dirs[d][0], dc = dirs[d][1], lines = dirs[d][2];
      const posRuns = [], negRuns = [];
      for (let ln = 0; ln < lines; ln++) {
        let r0, c0;
        if (dr === 0) { r0 = ln; c0 = 0; }
        else if (ln < cols) { r0 = 0; c0 = dc === 1 ? ln : cols - 1 - ln; }
        else { r0 = ln - cols + 1; c0 = dc === 1 ? 0 : cols - 1; }
        let b = 0;
        while (true) {
          const r = r0 + dr * b, c = c0 + dc * b;
          if (r < 0 || r >= rows || c < 0 || c >= cols) break;
          const v = mine[r * cols + c];
          if (v !== 1 && v !== -1) { b++; continue; }
          let e = b + 1;
          while (true) {
            const rr = r0 + dr * e, cc = c0 + dc * e;
            if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) break;
            if (mine[rr * cols + cc] !== v) break;
            e++;
          }
          const len = e - b;
          if (len >= 3) {
            pen += (len - 2) * (len - 2) * 1.5;
            (v === 1 ? posRuns : negRuns).push({ line: ln, from: b, to: e - 1 });
            if (hot) for (let k = b; k < e; k++) {
              const rr = r0 + dr * k, cc = c0 + dc * k;
              hot.push(rr * cols + cc);
            }
          }
          b = e;
        }
      }
      // 相邻平行线上的异号长条（双色平行雷带）额外重罚
      for (let a = 0; a < posRuns.length; a++) {
        const A = posRuns[a];
        for (let b = 0; b < negRuns.length; b++) {
          const B = negRuns[b];
          const dist = Math.abs(A.line - B.line);
          if (dist > 2) continue;
          const overlap = Math.min(A.to, B.to) - Math.max(A.from, B.from) + 1;
          if (overlap >= 2) pen += (overlap - 1) * (dist === 1 ? 9.0 : 4.0);
        }
      }
    }
    return pen;
  }

  function signedBoardScore(mine, rows, cols, start, nb, N, pos, neg, pool, buf) {
    const adj = buf.adj, hasAdj = buf.hasAdj, open = buf.open;
    adj.fill(0); hasAdj.fill(0); open.fill(0);
    for (let i = 0; i < N; i++) {
      if (!mine[i]) continue;
      const list = nb[i];
      for (let k = 0; k < list.length; k++) {
        adj[list[k]] += mine[i];
        hasAdj[list[k]] = 1;
      }
    }
    const flood = signedFlood(mine, adj, nb, open, start);
    const rectPen = N <= 300 ? floodRectPenalty(rows, cols, open, 1) * 1.1 : 0;
    const linePen = signedLinePenalty(mine, rows, cols) * Math.max(0.4, 1 - (pos + neg) / N * 1.4);
    let fakeZero = 0, negClues = 0, extreme = 0;
    for (let i = 0; i < N; i++) {
      if (adj[i] === 0 && hasAdj[i]) fakeZero++;
      if (adj[i] < 0) negClues++;
      if (adj[i] >= 5 || adj[i] <= -4) extreme++;
    }
    let pairs = 0;
    for (let t = 0; t < pool.length; t++) {
      const i = pool[t];
      if (!mine[i]) continue;
      const r = (i / cols) | 0, c = i % cols;
      if (c + 1 < cols && mine[i + 1]) pairs++;
      if (r + 1 < rows && mine[i + cols]) pairs++;
      if (r + 1 < rows && c + 1 < cols && mine[i + cols + 1]) pairs++;
      if (r + 1 < rows && c > 0 && mine[i + cols - 1]) pairs++;
    }
    const density = (pos + neg) / N;
    const targetFlood = Math.max(8, Math.min(40, N * (0.30 - density * 0.45)));
    const minFlood = Math.max(4, N * 0.04);
    let s = fakeZero * 3.2;
    s += Math.abs(flood - targetFlood) / Math.max(1, targetFlood) * 14;
    if (flood < minFlood) s += (minFlood - flood) * 2.0;
    const negTarget = Math.max(2, Math.min(neg * 1.6, N * 0.12));
    s += Math.max(0, negTarget - negClues);
    s += pairs * 0.45 + extreme * 0.8 + rectPen + linePen;
    return s;
  }

  /** 在候选池上随机布设 pos 个正雷、neg 个反雷 */
  function signedRandomLayout(pool, cells, neg, rng, mine) {
    mine.fill(0);
    const p = pool.slice();
    for (let k = 0; k < cells; k++) {
      const j = k + Math.floor(rng() * (p.length - k));
      const tmp = p[k]; p[k] = p[j]; p[j] = tmp;
      mine[p[k]] = 1;
    }
    for (let k = 0; k < neg; k++) {
      const j = k + Math.floor(rng() * (cells - k));
      const tmp = p[k]; p[k] = p[j]; p[j] = tmp;
      mine[p[k]] = -1;
    }
  }

  /**
   * 正反雷布局：正雷记 +1，反雷记 -1；总雷数按净值计算（正雷数 - 反雷数）。
   * 反雷数量约为配置雷数的 28%，并保证在首击安全区外放得下；
   * 通过多候选 + 保号局部搜索压制「抵消 0」假空白、控制首击展开与雷格聚集。
   * @returns {{ok:boolean, mine:Int8Array|null, pos:number, neg:number, mines:number, mineCells:number}}
   */
  function generateSignedMine(opts) {
    const rows = opts.rows, cols = opts.cols, start = opts.start;
    const N = rows * cols, net = Math.max(1, opts.mines | 0);
    const nb = opts.nb || neighborsOf(rows, cols);
    const rng = opts.rng || Math.random;
    let pos, neg, cells;
    if (opts.posMines > 0 && opts.negMines > 0) {
      // 自定义正/反雷数量：净值 = 正雷 − 反雷，雷格数 = 正雷 + 反雷
      pos = opts.posMines | 0;
      neg = opts.negMines | 0;
      cells = pos + neg;
    } else {
      // 总雷格数 = 正雷 + 反雷 = net + 2*neg，必须留出首击安全区
      const negMax = Math.max(0, Math.floor((N - 1 - net) / 2));
      neg = Math.min(negMax, Math.max(1, Math.round(net * 0.28)));
      pos = net + neg;
      cells = pos + neg;
    }
    if (cells > N - 1 || neg < 1 || pos <= neg) {
      return { ok: false, mine: null, pos: 0, neg: 0, mines: net, mineCells: 0 };
    }
    let zone = buildZone(rows, cols, start, cells, nb, rng);
    let pool = [];
    for (let i = 0; i < N; i++) if (!zone.has(i)) pool.push(i);
    if (pool.length < cells) {
      zone = new Set([start]);
      pool = [];
      for (let i = 0; i < N; i++) if (!zone.has(i)) pool.push(i);
    }
    if (pool.length < cells) {
      return { ok: false, mine: null, pos: 0, neg: 0, mines: net, mineCells: 0 };
    }
    const buf = { adj: new Int8Array(N), hasAdj: new Uint8Array(N), open: new Uint8Array(N) };
    const best = new Int8Array(N), cand = new Int8Array(N);
    const posCells = [], negCells = [], emptyCells = [];
    let bestScore = Infinity;
    const tries = N <= 100 ? 16 : (N <= 500 ? 10 : 6);
    for (let t = 0; t < tries; t++) {
      signedRandomLayout(pool, cells, neg, rng, cand);
      const sc = signedBoardScore(cand, rows, cols, start, nb, N, pos, neg, pool, buf);
      if (sc < bestScore) { best.set(cand); bestScore = sc; }
    }
    const steps = N <= 100 ? 140 : (N <= 500 ? 120 : 120);
    for (let s = 0; s < steps; s++) {
      cand.set(best);
      posCells.length = 0; negCells.length = 0; emptyCells.length = 0;
      for (let t = 0; t < pool.length; t++) {
        const c = pool[t];
        if (cand[c] === 1) posCells.push(c);
        else if (cand[c] === -1) negCells.push(c);
        else emptyCells.push(c);
      }
      const lineHot = [];
      if (rng() < 0.32) signedLinePenalty(cand, rows, cols, lineHot);
      const r = rng();
      if (lineHot.length && rng() < 0.75) {
        // 定向破线：从连续 3 格以上的雷带中挑一格搬走或对调符号
        const a = lineHot[Math.floor(rng() * lineHot.length)];
        if (emptyCells.length && rng() < 0.55) {
          const b = emptyCells[Math.floor(rng() * emptyCells.length)];
          cand[b] = cand[a]; cand[a] = 0;
        } else if (cand[a] === 1 && negCells.length) {
          const b = negCells[Math.floor(rng() * negCells.length)];
          cand[a] = -1; cand[b] = 1;
        } else if (cand[a] === -1 && posCells.length) {
          const b = posCells[Math.floor(rng() * posCells.length)];
          cand[a] = 1; cand[b] = -1;
        } else if (emptyCells.length) {
          const b = emptyCells[Math.floor(rng() * emptyCells.length)];
          cand[b] = cand[a]; cand[a] = 0;
        }
      } else if (r < 0.40 && posCells.length && negCells.length) {
        const a = posCells[Math.floor(rng() * posCells.length)];
        const b = negCells[Math.floor(rng() * negCells.length)];
        cand[a] = -1; cand[b] = 1;
      } else if (r < 0.80 && emptyCells.length && (posCells.length || negCells.length)) {
        const src = rng() < 0.5 ? posCells : negCells;
        const a = src[Math.floor(rng() * src.length)];
        const b = emptyCells[Math.floor(rng() * emptyCells.length)];
        cand[b] = cand[a]; cand[a] = 0;
      } else {
        const a = pool[Math.floor(rng() * pool.length)];
        const b = pool[Math.floor(rng() * pool.length)];
        const tmp = cand[a]; cand[a] = cand[b]; cand[b] = tmp;
      }
      const sc = signedBoardScore(cand, rows, cols, start, nb, N, pos, neg, pool, buf);
      if (sc < bestScore) { best.set(cand); bestScore = sc; }
    }
    return { ok: true, mine: best, pos: pos, neg: neg, mines: net, mineCells: cells };
  }

  /** 无猜/纯猜搜索内用：在预分配候选池上从整个池中取 count 个，记录交换轨迹 */
  function placeRandomFast(pool, count, mine, rng, swaps) {
    mine.fill(0);
    const len = pool.length;
    for (let k = 0; k < count; k++) {
      const j = k + Math.floor(rng() * (len - k));
      if (j !== k) {
        const t = pool[k]; pool[k] = pool[j]; pool[j] = t;
      }
      swaps[k] = j;
      mine[pool[k]] = 1;
    }
  }

  function undoPoolSwaps(pool, swaps, count) {
    for (let k = count - 1; k >= 0; k--) {
      const j = swaps[k];
      if (j === k) continue;
      const t = pool[k]; pool[k] = pool[j]; pool[j] = t;
    }
  }

  /** 交换两颗雷后，只重算受影响格子的邻接雷数（雷格本身保持 0） */
  function updateAdjAfterSwap(mine, adj, nb, from, to, scratch) {
    if (!adj || !nb) return;
    const touched = scratch || new Int32Array(24);
    let t = 0;
    touched[t++] = from;
    touched[t++] = to;
    let a = nb[from];
    for (let i = 0; i < a.length; i++) touched[t++] = a[i];
    let b = nb[to];
    for (let j = 0; j < b.length; j++) touched[t++] = b[j];
    for (let m = 0; m < t; m++) {
      const c = touched[m];
      if (mine[c]) { adj[c] = 0; continue; }
      const list = nb[c];
      let n = 0;
      for (let k = 0; k < list.length; k++) n += mine[list[k]];
      adj[c] = n;
    }
  }

  /**
   * 局部变异：保持总雷数不变、保持安全区无雷。
   * 以「前沿未知格」（仍出现在约束里的未确定格）为目标区域：
   *   - 前沿上的雷 → 挪到远处未约束安全格（减少歧义）
   *   - 远处的雷 → 挪进前沿安全格（补足信息）
   * 需要 ctx.state / ctx.inFront 反映当前 mine 的推理结果。
   * @returns 是否至少改动了一颗雷
   */
  function mutate(ctx, mine, zoneMask, rng, k, adj, nb, scratch) {
    const N = ctx.N;
    const state = ctx.state;
    const inFront = ctx.inFront;
    const inM = ctx.mInM, inS = ctx.mInS, outM = ctx.mOutM, outS = ctx.mOutS;
    const rows = ctx.rows, cols = ctx.cols;

    let nInM = 0, nInS = 0, nOutM = 0, nOutS = 0;
    function collect() {
      nInM = nInS = nOutM = nOutS = 0;
      for (let i = 0; i < N; i++) {
        if (state[i] !== 0 || zoneMask[i]) continue;
        const isMine = mine[i] === 1;
        if (inFront[i] === 1) {
          if (isMine) inM[nInM++] = i; else inS[nInS++] = i;
        } else {
          if (isMine) outM[nOutM++] = i; else outS[nOutS++] = i;
        }
      }
    }
    collect();

    // 局部破局：从残余未定格出发，与附近待定格交换一颗雷，
    // 改变周围线索以打破「同签名」对称歧义；不改变总雷数或已确定区域
    function tryLocalSwap() {
      const nUnknown = nInM + nInS + nOutM + nOutS;
      if (nUnknown === 0) return false;
      const idx = Math.floor(rng() * nUnknown);
      let anchor;
      if (idx < nInM) anchor = inM[idx];
      else if (idx < nInM + nOutM) anchor = outM[idx - nInM];
      else if (idx < nInM + nOutM + nInS) anchor = inS[idx - nInM - nOutM];
      else anchor = outS[idx - nInM - nOutM - nInS];
      const ar = (anchor / cols) | 0, ac = anchor % cols;
      const R = 2 + (rng() < 0.35 ? 1 : 0);
      const anchorMine = mine[anchor] === 1;
      for (let tries = 0; tries < 14; tries++) {
        const dr = Math.floor(rng() * (2 * R + 1)) - R;
        const dc = Math.floor(rng() * (2 * R + 1)) - R;
        if (dr === 0 && dc === 0) continue;
        const r = ar + dr, c = ac + dc;
        if (r < 0 || r >= rows || c < 0 || c >= cols) continue;
        const q = r * cols + c;
        if (zoneMask[q] || state[q] !== 0) continue;
        if (anchorMine) {
          if (mine[q] === 1) continue;
          mine[anchor] = 0; mine[q] = 1;
          updateAdjAfterSwap(mine, adj, nb, anchor, q, scratch);
          return true;
        } else {
          if (mine[q] !== 1) continue;
          mine[q] = 0; mine[anchor] = 1;
          updateAdjAfterSwap(mine, adj, nb, q, anchor, scratch);
          return true;
        }
      }
      return false;
    }

    const nUnknown = nInM + nInS + nOutM + nOutS;
    const pLocal = nUnknown <= 48 ? 0.45 : 0.12;
    let moved = 0;
    for (let t = 0; t < k; t++) {
      if (rng() < pLocal && tryLocalSwap()) { collect(); moved++; continue; }
      const canRemove = nInM > 0 && nOutS > 0;
      const canAdd = nInS > 0 && nOutM > 0;
      if (!canRemove && !canAdd) break;
      const doRemove = canRemove && (!canAdd || rng() < 0.5);
      let from, to;
      if (doRemove) {
        const a = Math.floor(rng() * nInM);
        const b = Math.floor(rng() * nOutS);
        from = inM[a]; inM[a] = inM[--nInM];
        to = outS[b]; outS[b] = outS[--nOutS];
      } else {
        const a = Math.floor(rng() * nOutM);
        const b = Math.floor(rng() * nInS);
        from = outM[a]; outM[a] = outM[--nOutM];
        to = inS[b]; inS[b] = inS[--nInS];
      }
      mine[from] = 0; mine[to] = 1;
      updateAdjAfterSwap(mine, adj, nb, from, to, scratch);
      moved++;
    }

    if (moved === 0) {
      if (tryLocalSwap()) return true;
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

  /**
   * 雷区聚集度评分（越小越自然），用于拒绝「一字排列 / 全挤一团」的退化解。
   * 三项均在 0~1 附近：最大单行占比 + 最大单列占比 + 相邻雷对占比，再加象限惩罚。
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
      if (c + 1 < cols && mine[i + 1]) adjPairs++;
      if (r + 1 < rows && mine[i + cols]) adjPairs++;
      if (r + 1 < rows && c + 1 < cols && mine[i + cols + 1]) adjPairs++;
      if (r + 1 < rows && c > 0 && mine[i + cols - 1]) adjPairs++;
    }
    let maxRow = 0, maxCol = 0;
    for (let r = 0; r < rows; r++) if (rowCount[r] > maxRow) maxRow = rowCount[r];
    for (let c = 0; c < cols; c++) if (colCount[c] > maxCol) maxCol = colCount[c];
    const pairRatio = mines > 1 ? adjPairs / (mines * 2) : 0;
    let maxQuad = 0;
    for (let q = 0; q < 4; q++) if (quad[q] > maxQuad) maxQuad = quad[q];
    const quadPenalty = Math.max(0, maxQuad / mines - 0.45) * 0.5;
    return maxRow / mines + maxCol / mines + pairRatio + quadPenalty;
  }

  /** 与游戏 _flood 一致的连锁展开计数（含起点与边界数字格）；超过 limit 提前返回 true */
  function floodTooBig(adj, start, nb, seen, stack, mark, limit) {
    let sp = 0, count = 0;
    seen[start] = mark;
    stack[sp++] = start;
    while (sp > 0) {
      const cur = stack[--sp];
      count++;
      if (count > limit) return true;
      if (adj[cur] !== 0) continue;
      const list = nb[cur];
      for (let k = 0; k < list.length; k++) {
        const n = list[k];
        if (seen[n] === mark) continue;
        seen[n] = mark;
        stack[sp++] = n;
      }
    }
    return false;
  }

  /** 与游戏 _flood 一致的连锁展开格数（含起点与边界数字格） */
  function floodReach(adj, start, nb, seen, stack, mark) {
    let sp = 0, count = 0;
    seen[start] = mark;
    stack[sp++] = start;
    while (sp > 0) {
      const cur = stack[--sp];
      count++;
      if (adj[cur] !== 0) continue;
      const list = nb[cur];
      for (let k = 0; k < list.length; k++) {
        const n = list[k];
        if (seen[n] === mark) continue;
        seen[n] = mark;
        stack[sp++] = n;
      }
    }
    return count;
  }

  /** 无猜可生成密度上限（实测标定，见 tools/tune.js） */
  var MAX_NOGUESS_DENSITY = 0.38;

  /** 启发式判断：该配置是否「有可能」生成无猜布局 */
  function noGuessFeasible(rows, cols, mines) {
    const N = rows * cols;
    if (N < 2) return false;
    if (mines >= N) return false;
    return mines / N <= MAX_NOGUESS_DENSITY;
  }

  /**
   * 生成无猜布局（重写版）
   * 判定：从首击后的局面出发，只靠逻辑推理就能翻开所有安全格（solveCtx().solved）。
   *
   * 策略：随机布雷 → 用完整逻辑求解器验证；若卡死，则以「剩余未知格数」为能量
   * 做定向局部搜索（在前沿未知格与外部未约束格之间挪雷，允许有限度变差以跳出
   * 局部最优）。搜索过程中：
   *   - 每次尝试独立维护「本次尝试最佳解」快照，不再跨尝试复用过期状态；
   *   - 局部搜索得到退化解（聚集 / 首击一遍通关）时记录为兜底候选并换新随机布局；
   *   - 邻接雷数随每次交换增量维护，雷格邻接恒为 0；
   *   - 高密度时自动加深修复步数。
   * 预算内找不到完全符合审美的解时，返回已找到的无猜布局（reason='ok-dense'）。
   *
   * @returns {Promise<{ok:boolean, mine:Uint8Array|null, attempts:number, ms:number, reason:string}>}
   */
  async function generateNoGuess(opts) {
    const rows = opts.rows, cols = opts.cols, mines = opts.mines, start = opts.start;
    const rng = opts.rng || Math.random;
    const maxAttempts = opts.maxAttempts != null ? opts.maxAttempts : 5000;
    const budgetMs = opts.budgetMs != null ? opts.budgetMs : 10000;
    const nodeCap = opts.nodeCap != null ? opts.nodeCap : 60000;
    const onProgress = opts.onProgress || null;
    const N = rows * cols;
    const nb = opts.nb || neighborsOf(rows, cols);
    const t0 = Date.now();

    if (mines <= 0) {
      return { ok: true, mine: new Uint8Array(N), attempts: 0, ms: 0, reason: 'empty' };
    }

    // 密度超上限，或首击邻域覆盖整盘且首击区无法容纳 3×3 核心时，
    // 首击数字只等于总雷数、无法定位任何雷，数学上不可能无猜可解，直接快速失败
    if (mines / N > MAX_NOGUESS_DENSITY || (N <= 9 && nb[start].length === N - 1 && N - mines - 9 < 0)) {
      return { ok: false, mine: null, attempts: 0, ms: 0, reason: 'infeasible' };
    }

    const zoneSet = buildZone(rows, cols, start, mines, nb, rng);
    const zoneMask = new Uint8Array(N);
    zoneSet.forEach(function (i) { zoneMask[i] = 1; });
    const poolLen = N - zoneSet.size;
    if (mines > poolLen) {
      return { ok: false, mine: null, attempts: 0, ms: 0, reason: 'too-many-mines' };
    }
    const density = mines / N;
    // 修复步数随密度上升：密度越高，单次随机布局离可解越远，需要更深的局部搜索
    const repairs = opts.repairs != null ? opts.repairs
      : Math.max(40, Math.min(220, Math.round(40 + (density - 0.2) * 800)));

    const pool = new Int32Array(poolLen);
    let pp = 0;
    for (let i = 0; i < N; i++) if (!zoneMask[i]) pool[pp++] = i;

    const ctx = createCtx(rows, cols);
    const mine = new Uint8Array(N);
    const adj = new Uint8Array(N);
    // 本次尝试的最佳解快照
    const bestMine = new Uint8Array(N);
    const bestAdj = new Uint8Array(N);
    const bestState = new Uint8Array(N);
    const bestFront = new Uint8Array(N);
    const swaps = new Int32Array(mines);
    const swapTouched = new Int32Array(24);
    const rowCount = new Int32Array(rows), colCount = new Int32Array(cols), quadCount = new Int32Array(4);
    const floodSeen = new Int32Array(N), floodStack = new Int32Array(N);
    let floodMark = 0;
    const CLUMP_LIMIT = 1.05 + Math.max(0, density - 0.30) * 1.0;
    const FLOOD_LIMIT = Math.max(6, Math.floor(N * 0.32));
    // 所有尺寸均约束首击展开形状；密度越高首击越窄，阈值相应放宽以保证可解率与耗时
    const RECT_LIMIT = 4.5 + Math.max(0, density - 0.20) * 10 +
      Math.max(0, density - 0.30) * 40;
    const shapeDeadline = t0 + Math.min(800, Math.max(150, Math.round(budgetMs * 0.08)));

    let bestSolvedMine = null;      // 已求解候选中综合质量最好的布局
    let bestSolvedScore = Infinity;
    let attempts = 0;

    /** 当前 mine/adj 已可解：检查观感质量，不合格则记为候选 */
    function solvedQualityOK() {
      // 前期严格筛选观感；极限密度或超过时限后直接接受任何可解布局，避免耗尽预算
      if (density > 0.36 || Date.now() > shapeDeadline) return true;
      const score = clumpScore(mine, rows, cols, mines, rowCount, colCount, quadCount);
      const floodBig = floodTooBig(adj, start, nb, floodSeen, floodStack, ++floodMark, FLOOD_LIMIT);
      const rectPen = !floodBig ? floodRectPenalty(rows, cols, floodSeen, floodMark) : 0;
      if (score <= CLUMP_LIMIT && !floodBig && rectPen <= RECT_LIMIT) return true;
      const rank = score + (floodBig ? 1 : 0) + rectPen * 0.08;
      if (rank < bestSolvedScore) {
        bestSolvedScore = rank;
        if (!bestSolvedMine) bestSolvedMine = new Uint8Array(N);
        bestSolvedMine.set(mine);
      }
      return false;
    }

    /** 一次随机尝试 + 局部修复；返回是否得到合格的无猜布局 */
    function attempt() {
      attempts++;
      placeRandomFast(pool, mines, mine, rng, swaps);
      computeAdj(mine, nb, adj);
      let res = solveCtx(ctx, mine, adj, nb, start, mines, nodeCap);
      if (res.invalid) { undoPoolSwaps(pool, swaps, mines); return false; }
      if (res.solved) {
        const good = solvedQualityOK();
        undoPoolSwaps(pool, swaps, mines);
        return good;
      }
      let bestU = res.unknown;
      bestMine.set(mine);
      bestAdj.set(adj);
      bestState.set(ctx.state);
      bestFront.set(ctx.inFront);
      let stagnant = 0;

      for (let step = 0; step < repairs; step++) {
        const k = stagnant >= 14 ? 3 : (stagnant >= 5 ? 2 : 1);
        if (!mutate(ctx, mine, zoneMask, rng, k, adj, nb, swapTouched)) break;
        res = solveCtx(ctx, mine, adj, nb, start, mines, nodeCap);
        if (res.invalid) {
          mine.set(bestMine); adj.set(bestAdj);
          ctx.state.set(bestState); ctx.inFront.set(bestFront);
          stagnant++;
          continue;
        }
        if (res.solved) {
          const good = solvedQualityOK();
          undoPoolSwaps(pool, swaps, mines);
          return good;
        }
        if (res.unknown < bestU) {
          bestU = res.unknown;
          bestMine.set(mine);
          bestAdj.set(adj);
          bestState.set(ctx.state);
          bestFront.set(ctx.inFront);
          stagnant = 0;
          continue;
        }
        // 允许有限度变差，避免陷入局部最优
        const slack = stagnant >= 12 ? 2 : (stagnant >= 5 ? 1 : 0);
        if (res.unknown <= bestU + slack) {
          stagnant++;
        } else {
          mine.set(bestMine); adj.set(bestAdj);
          ctx.state.set(bestState); ctx.inFront.set(bestFront);
          stagnant++;
        }
      }
      undoPoolSwaps(pool, swaps, mines);
      return false;
    }

    function finish(reason) {
      const used = !!bestSolvedMine;
      if (used) bestSolvedMine = bestSolvedMine.slice();
      return {
        ok: used || reason === 'empty',
        mine: used ? bestSolvedMine : null,
        attempts: attempts,
        ms: Date.now() - t0,
        reason: used ? 'ok-dense' : reason
      };
    }

    function runSlice() {
      const slice = Date.now();
      while (attempts < maxAttempts) {
        if (attempt()) {
          return { ok: true, mine: mine.slice(), attempts: attempts, ms: Date.now() - t0, reason: 'ok' };
        }
        if (Date.now() - slice > 40) {
          if (Date.now() - t0 > budgetMs) return finish('timeout');
          if (onProgress) {
            try { onProgress({ attempts: attempts, ms: Date.now() - t0 }); } catch (e) { /* ignore */ }
          }
          return null; // 让出主线程
        }
      }
      return finish('max-attempts');
    }

    while (true) {
      const out = runSlice();
      if (out) return out;
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }
  }

  /**
   * 纯猜模式种子布局：在首击安全区外围一圈（切比雪夫距离 2）布雷，
   * 阻断首击后零值区域的外扩，让其余棋盘保持未知。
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
   * 生成「纯猜」布局（重写版）：与无猜相反，在首击安全的前提下最大化
   * 「首击后经完整逻辑推理仍无法确定的格子数」（玩家必须靠猜的格子）。
   * 随机初始（环形种子或均匀随机）→ 以 unknown 为能量做局部爬山/退火挪雷。
   * 每次尝试独立求解当前布局再变异，状态不会跨尝试串用。
   * @returns {Promise<{ok:boolean, mine:Uint8Array|null, unknown:number, attempts:number, ms:number}>}
   */
  async function generateGuessHeavy(opts) {
    const rows = opts.rows, cols = opts.cols, mines = opts.mines, start = opts.start;
    const rng = opts.rng || Math.random;
    const budgetMs = opts.budgetMs != null ? opts.budgetMs : 1400;
    const nodeCap = opts.nodeCap != null ? opts.nodeCap : 60000;
    const maxAttempts = opts.maxAttempts != null ? opts.maxAttempts : 200;
    const steps = opts.steps != null ? opts.steps : 40;
    const ringRate = opts.ringRate != null ? opts.ringRate : 0.5;
    const onProgress = opts.onProgress || null;
    const N = rows * cols;
    const nb = opts.nb || neighborsOf(rows, cols);
    if (mines <= 0) return { ok: true, mine: new Uint8Array(N), unknown: 0, attempts: 0, ms: 0 };

    const zoneSet = buildZone(rows, cols, start, mines, nb, rng);
    const zoneMask = new Uint8Array(N);
    zoneSet.forEach(function (i) { zoneMask[i] = 1; });
    if (mines > N - zoneSet.size) return { ok: false, mine: null, unknown: 0, attempts: 0, ms: 0 };
    const ctx = createCtx(rows, cols);
    const swapTouched = new Int32Array(24);
    const grSeen = new Int32Array(N), grStack = new Int32Array(N);
    let grMark = 0;
    /** 首击展开形状与最小规模扣分：全尺寸生效，避免首击只开一个小矩形方块 */
    function shapePenalty(a) {
      const mark = ++grMark;
      const cnt = floodReach(a, start, nb, grSeen, grStack, mark);
      const target = Math.max(10, Math.min(28, N * 0.20));
      const sizePen = Math.max(0, target - cnt) * 1.2;
      const rectW = N > 300 ? 1.4 : 2.2;
      return floodRectPenalty(rows, cols, grSeen, mark) * rectW + sizePen;
    }

    const t0 = Date.now();
    let attempts = 0, bestScore = -1, bestMine = null;

    function attempt() {
      attempts++;
      let cur = null;
      let adj = null;
      if (bestMine && attempts % 5 === 0 && rng() < 0.75) {
        // 从全局最优解附近重启：先求解最优解本身，让 ctx 状态与它对应，再扰动
        cur = bestMine.slice();
        adj = computeAdj(cur, nb);
        solveCtx(ctx, cur, adj, nb, start, mines, nodeCap);
        mutate(ctx, cur, zoneMask, rng, 2 + Math.floor(rng() * 2), adj, nb, swapTouched);
      } else if (rng() < ringRate) {
        cur = placeRingSeed(rows, cols, mines, start, zoneSet, rng);
      }
      if (!cur) cur = placeRandom(N, mines, zoneSet, rng);
      if (!cur) return;
      if (!adj) adj = computeAdj(cur, nb);

      let res = solveCtx(ctx, cur, adj, nb, start, mines, nodeCap);
      if (res.invalid) return;
      let score = res.unknown - shapePenalty(adj);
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
          // 恢复 ctx.state 供下一次 mutate 使用
          solveCtx(ctx, cur, adj, nb, start, mines, nodeCap);
          stagnant++;
          continue;
        }
        // 退火：前期允许小幅变差，后期只接受改进
        const cool = 1 - s / steps;
        const tolerance = Math.ceil(3 * cool);
        const candScore = cres.unknown - shapePenalty(cadj);
        const improved = candScore > score;
        const accept = improved ||
          (candScore >= score - tolerance && rng() < 0.32 * cool);
        if (accept) {
          cur = cand;
          adj = cadj;
          score = candScore;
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
            try {
              onProgress({ attempts: attempts, ms: Date.now() - t0, guesses: Math.max(0, bestScore) });
            } catch (e) { /* ignore */ }
          }
          return false;
        }
      }
      return true;
    }

    while (!runSlice()) await new Promise(function (resolve) { setTimeout(resolve, 0); });

    // 用更高节点上限复核最终分数，避免搜索截断导致虚高
    if (bestMine) {
      const check = solve({
        rows: rows, cols: cols, mine: bestMine, adj: computeAdj(bestMine, nb),
        nb: nb, start: start, totalMines: mines, nodeCap: 200000
      });
      bestScore = check.invalid ? 0 : check.unknown;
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

  /** 交换两格的雷层数（含 0），总雷数与三档数量均保持不变 */
  function swapMineValues(mine, adj, nb, a, b, scratch) {
    if (a === b || mine[a] === mine[b]) return false;
    const va = mine[a];
    mine[a] = mine[b];
    mine[b] = va;
    updateAdjAfterSwap(mine, adj, nb, a, b, scratch);
    return true;
  }

  /**
   * 生成复雷布局（重写版）：按三档雷格数量随机撒点，再以可玩性为能量做局部搜索。
   * 所有评分缓冲都限定在一次调用内（不再使用模块级可变状态），
   * 变异只交换两格取值，因此总雷数与三档分布始终精确不变。
   * @returns {Promise<{ok:boolean, mine:Uint8Array|null, mix:object, score:number, firstFlood:number, attempts:number, ms:number, reason?:string}>}
   */
  async function generateMultiMine(opts) {
    const rows = opts.rows, cols = opts.cols, start = opts.start;
    const total = opts.mines;
    const mix = opts.mix || splitMineMix(total);
    const rng = opts.rng || Math.random;
    const budgetMs = opts.budgetMs != null ? opts.budgetMs : 1100;
    const maxAttempts = opts.maxAttempts != null ? opts.maxAttempts : 120;
    const steps = opts.steps != null ? opts.steps : 32;
    const onProgress = opts.onProgress || null;
    const N = rows * cols;
    const nb = opts.nb || neighborsOf(rows, cols);
    const cells = mixCells(mix);
    const t0 = Date.now();

    if (cells <= 0) {
      return { ok: true, mine: new Uint8Array(N), mix: mix, score: 0, firstFlood: 0, attempts: 0, ms: 0 };
    }

    const zoneSet = buildZone(rows, cols, start, cells, nb, rng);
    const zoneMask = new Uint8Array(N);
    zoneSet.forEach(function (i) { zoneMask[i] = 1; });
    const pool = [];
    for (let i = 0; i < N; i++) if (!zoneMask[i]) pool.push(i);
    if (pool.length < cells) {
      return { ok: false, mine: null, mix: mix, score: -Infinity, firstFlood: 0, reason: 'too-many-mines', attempts: 0, ms: 0 };
    }

    const heavyBuf = new Int32Array(pool.length);
    const nearBuf = new Int32Array(8);
    const pairBuf = new Int32Array(2);
    const swapTouched = new Int32Array(24);
    const floodSeen = new Int32Array(N);
    const floodStack = new Int32Array(N);
    let floodMark = 0;
    const seenVal = new Uint8Array(25);

    function floodCount(adj) {
      return floodReach(adj, start, nb, floodSeen, floodStack, ++floodMark);
    }

    /**
     * 可玩性评分：
     * - 首击连锁展开控制在棋盘的一小部分（太小没手感，太大一遍通关）
     * - 保留足够的前沿数字格，让 9 以上的「大数字」有机会出现在可见区域
     * - 惩罚三雷扎堆与过高的雷格密度
     */
    function playabilityScore(mine, adj) {
      const R = floodCount(adj);
      const ratio = R / N;
      const rectPen = N <= 300 ? floodRectPenalty(rows, cols, floodSeen, floodMark) * 0.7 : 0;
      let sc = 0;
      if (ratio < 0.05) sc -= (0.05 - ratio) * 260;
      else if (ratio > 0.30) sc -= (ratio - 0.30) * 220;
      else sc += 14;

      seenVal.fill(0);
      let frontier = 0, high = 0, distinct = 0;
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

      let triples = 0;
      for (let i = 0; i < N; i++) {
        if (mine[i] !== 3) continue;
        const list = nb[i];
        for (let k = 0; k < list.length; k++) if (mine[list[k]] === 3) triples++;
      }
      sc -= triples * 0.9;
      sc -= Math.max(0, cells / N - 0.30) * 90;
      sc -= rectPen;
      return sc;
    }

    /** 按三档数量在候选池中随机撒点 */
    function seed() {
      const mine = new Uint8Array(N);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
      let k = 0;
      for (let t = 0; t < (mix.triple || 0); t++) mine[pool[k++]] = 3;
      for (let d = 0; d < (mix.double || 0); d++) mine[pool[k++]] = 2;
      for (let s = 0; s < (mix.single || 0); s++) mine[pool[k++]] = 1;
      return mine;
    }

    /** 变异选点：四成概率把多层雷格挪到相邻更轻的格子，让 8 以上大数字自然出现 */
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
            if (!zoneMask[n] && cur[n] < cur[a]) nearBuf[nn++] = n;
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

    let attempts = 0, bestScore = -Infinity, bestMine = null, bestFlood = 0;

    function attempt() {
      attempts++;
      let cur;
      if (bestMine && attempts % 6 === 0 && rng() < 0.7) {
        cur = bestMine.slice();
        const a = pool[Math.floor(rng() * pool.length)];
        const b = pool[Math.floor(rng() * pool.length)];
        if (a !== b) { const va = cur[a]; cur[a] = cur[b]; cur[b] = va; }
      } else {
        cur = seed();
      }
      let adj = computeAdj(cur, nb);
      let sc = playabilityScore(cur, adj);
      let localBest = sc, localBestFlood = floodCount(adj), localMine = cur.slice();

      for (let s = 0; s < steps; s++) {
        const cand = cur.slice();
        const cadj = adj.slice();
        const pair = pickPair(cur);
        if (!swapMineValues(cand, cadj, nb, pair[0], pair[1], swapTouched)) continue;
        const cs = playabilityScore(cand, cadj);
        const cool = 1 - s / steps;
        const accept = cs > sc || (cs >= sc - Math.ceil(2 * cool) && rng() < 0.26 * cool);
        if (accept) {
          cur = cand; adj = cadj; sc = cs;
          if (cs > localBest) {
            localBest = cs;
            localBestFlood = floodCount(cadj);
            localMine = cand.slice();
          }
        }
      }
      if (localBest > bestScore) {
        bestScore = localBest;
        bestMine = localMine;
        bestFlood = localBestFlood;
      }
    }

    const tStart = Date.now();
    while (attempts < maxAttempts) {
      attempt();
      if (Date.now() - tStart > 35) {
        if (Date.now() - t0 > budgetMs) break;
        if (onProgress) {
          try { onProgress({ attempts: attempts, ms: Date.now() - t0 }); } catch (e) { /* ignore */ }
        }
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
    }
    if (!bestMine) {
      bestMine = seed();
      let adj = computeAdj(bestMine, nb);
      bestScore = playabilityScore(bestMine, adj);
      bestFlood = floodCount(adj);
    }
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

  /**
   * 统一布雷入口：按模式调度生成器并处理降级回退。
   * @param o {rows, cols, mines, start, nb, mode: 'classic'|'noGuess'|'guessHeavy'|'multiMine',
   *           mix?, rng?, onProgress?, budgetMs?, maxAttempts?, steps?}
   * @returns {ok, mode, fallback, mine, mix, mineCells, mines, guessCount, firstFlood, attempts, ms, error?}
   *   fallback 非空表示对应模式生成失败并已退回普通随机布雷（ok=false）。
   */
  async function generateBoard(o) {
    const rows = o.rows, cols = o.cols, N = rows * cols;
    const mines = o.mines, start = o.start;
    const nb = o.nb || neighborsOf(rows, cols);
    const rng = o.rng || Math.random;
    const mode = o.mode || 'classic';
    const t0 = Date.now();
    let effMines = mines;
    const res = {
      ok: false, mode: mode, fallback: null, mine: null,
      mix: null, signed: null, mineCells: 0, mines: mines, guessCount: 0, firstFlood: 0,
      attempts: 0, ms: 0
    };

    if (mode === 'signedMine') {
      const sr = generateSignedMine({ rows: rows, cols: cols, mines: mines, start: start, nb: nb, rng: rng,
        posMines: o.posMines, negMines: o.negMines });
      if (sr.ok) {
        res.ok = true;
        res.mine = sr.mine;
        res.signed = { pos: sr.pos, neg: sr.neg };
        res.mix = { single: sr.pos, double: sr.neg, triple: 0 };
        res.mines = sr.mines;
        res.mineCells = sr.mineCells;
        res.ms = Date.now() - t0;
        return res;
      }
      res.error = '雷数过多，无法放置反雷';
      res.ms = Date.now() - t0;
      return res;
    }

    if (mode === 'multiMine') {
      const mix = o.mix || splitMineMix(mines);
      const mr = await generateMultiMine({
        rows: rows, cols: cols, mines: mines, start: start, mix: mix, nb: nb, rng: rng,
        onProgress: o.onProgress, budgetMs: o.budgetMs, maxAttempts: o.maxAttempts, steps: o.steps
      });
      res.attempts = mr.attempts || 0;
      if (mr && mr.ok && mr.mine) {
        res.ok = true;
        res.mine = mr.mine;
        res.mix = mr.mix || mix;
        res.mineCells = mixCells(res.mix);
        res.firstFlood = mr.firstFlood || 0;
        res.ms = Date.now() - t0;
        return res;
      }
      // 降级：按总雷数落入公共随机布雷段（同样享受首击形状优化）
      res.fallback = 'multiMine';
      effMines = Math.max(0, Math.min(mixUnits(mix) || mines, N - 1));
    }

    if (mode === 'noGuess') {
      const nr = await generateNoGuess({
        rows: rows, cols: cols, mines: mines, start: start, nb: nb, rng: rng,
        onProgress: o.onProgress,
        // 极限密度（>36%）无猜收敛慢，缩短预算以免用户等待过久
        budgetMs: o.budgetMs != null ? o.budgetMs : (mines / N > 0.36 ? 2500 : 10000),
        maxAttempts: o.maxAttempts
      });
      res.attempts = nr.attempts || 0;
      if (nr.ok && nr.mine) {
        res.ok = true;
        res.mine = nr.mine;
        res.mix = { single: mines, double: 0, triple: 0 };
        res.mineCells = mines;
        res.ms = Date.now() - t0;
        return res;
      }
      res.fallback = 'noGuess';
    } else if (mode === 'guessHeavy') {
      const gr = await generateGuessHeavy({
        rows: rows, cols: cols, mines: mines, start: start, nb: nb, rng: rng,
        onProgress: o.onProgress, budgetMs: o.budgetMs, maxAttempts: o.maxAttempts, steps: o.steps
      });
      res.attempts = gr.attempts || 0;
      if (gr.ok && gr.mine) {
        res.ok = true;
        res.mine = gr.mine;
        res.mix = { single: mines, double: 0, triple: 0 };
        res.mineCells = mines;
        res.guessCount = gr.unknown;
        res.ms = Date.now() - t0;
        return res;
      }
      res.fallback = 'guessHeavy';
    }

    /* 普通模式或降级回退：多候选随机布雷，择优打散首击纯矩形安全区 */
    const zoneSet = buildZone(rows, cols, start, effMines, nb, rng);
    let fm = placeRandom(N, effMines, zoneSet, rng);
    if (!fm) fm = placeRandom(N, effMines, new Set([start]), rng);
    if (!fm) {
      res.error = '雷数超过可用格子数';
      res.ms = Date.now() - t0;
      return res;
    }
    const candN = N <= 200 ? 16 : (N <= 400 ? 6 : 2);
    const cSeen = new Int32Array(N), cStack = new Int32Array(N);
    const targetFlood = Math.max(8, Math.min(36, N * 0.28));
    let bestMine = fm, bestPen = Infinity, bestFlood = 0;
    for (let c = 0; c < candN; c++) {
      const m = c === 0 ? fm
        : (placeRandom(N, effMines, zoneSet, rng) || placeRandom(N, effMines, new Set([start]), rng));
      if (!m) break;
      const a = computeAdj(m, nb);
      const mark = c + 1;
      const cnt = floodReach(a, start, nb, cSeen, cStack, mark);
      const pen = floodRectPenalty(rows, cols, cSeen, mark) +
        Math.abs(cnt - targetFlood) / targetFlood * 4;
      if (pen < bestPen) { bestPen = pen; bestMine = m; bestFlood = cnt; }
    }
    fm = bestMine;
    res.firstFlood = bestFlood || floodReach(computeAdj(fm, nb), start, nb, cSeen, cStack, candN + 2);
    res.ok = mode === 'classic';
    res.mine = fm;
    res.mix = { single: effMines, double: 0, triple: 0 };
    res.mineCells = effMines;
    res.mines = effMines;
    res.ms = Date.now() - t0;
    return res;
  }

  /** 校验：给定布局从 start 出发是否无猜可解（供存档/调试使用） */
  function verify(rows, cols, mine, start, totalMines) {
    return solve({
      rows: rows, cols: cols, mine: mine,
      adj: computeAdj(mine, neighborsOf(rows, cols)),
      start: start, totalMines: totalMines
    });
  }

  return {
    neighborsOf: neighborsOf,
    computeAdj: computeAdj,
    mulberry32: mulberry32,
    createCtx: createCtx,
    solve: solve,
    analyzeVisible: analyzeVisible,
    analyzeProbabilities: analyzeProbabilities,
    createWinProbJob: createWinProbJob,
    createSignedWinProbJob: createSignedWinProbJob,
    enumerateSignedSolutions: enumerateSignedSolutions,
    placeRandom: placeRandom,
    buildZone: buildZone,
    floodRectPenalty: floodRectPenalty,
    noGuessFeasible: noGuessFeasible,
    generateNoGuess: generateNoGuess,
    generateGuessHeavy: generateGuessHeavy,
    splitMineMix: splitMineMix,
    mixCells: mixCells,
    mixUnits: mixUnits,
    generateMultiMine: generateMultiMine,
    generateSignedMine: generateSignedMine,
    generateBoard: generateBoard,
    verify: verify
  };
});
