// Nonogram solver for make.fun's nonogram-solver-01-run-20261202 ($150, 50 paid places).
// One program answers 10 instances in one run: node /bot/main.ts, Node 22, no network.
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt ('#' filled, '.' empty).
//
// Method (own implementation of standard algorithms, deterministic throughout):
//   1. Exact line solving (forward/backward DP) propagated to a fixpoint.
//   2. Full cell probing: every unknown cell tried both ways; contradictions rule values out.
//   3. Depth-first search over single cells, probing at every node, work counted in line
//      solves (never the wall clock, so two runs agree byte for byte).
//   4. Puzzles the search cannot finish get simulated annealing (min-flips cost, seeded
//      PRNG, fixed iteration counts) as a second attempt; its best grid is always a
//      valid answer, so every instance is answered in the stated format.
// Budgets are fixed per puzzle by size, so the whole set fits the 60s wall budget.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

/* ------------------------------------------------------------------ */
/* Line solving: one line solved exactly by forward/backward DP.       */
/* Writes the cells every consistent arrangement agrees on into `out` */
/* and answers true, or false on contradiction.                        */
/* ------------------------------------------------------------------ */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const emptyBefore = new Int32Array(L + 1);
  const filledBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const W1 = L + 1;
  const fwd = new Uint8Array((k + 1) * W1);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = fwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1;
      }
      fwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  const bwd = new Uint8Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[j * W2 + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      }
      bwd[j * W2 + i] = ok ? 1 : 0;
    }
  }
  const canEmpty = new Uint8Array(L);
  const fillMark = new Int32Array(L + 1);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++; fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Minimum flips to make a line match its clue (DP with prefix sums).  */
/* ------------------------------------------------------------------ */
function makeDist() {
  let f = null, pref = null, capL = 0, capK = 0;
  return (line, clue) => {
    const L = line.length, k = clue.length;
    if (!f || L > capL || k > capK) {
      capL = Math.max(capL, L); capK = Math.max(capK, k);
      f = new Int32Array((capK + 1) * (capL + 1)); pref = new Int32Array(capL + 1);
    }
    const w = L + 1;
    pref[0] = 0;
    for (let i = 0; i < L; i++) pref[i + 1] = pref[i] + (line[i] === 0 ? 1 : 0);
    for (let i = 0; i <= L; i++) f[i] = i - pref[i];
    const INF = 1e9;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * w, prev = (j - 1) * w;
      f[base] = INF;
      for (let i = 1; i <= L; i++) {
        let best = f[base + i - 1] + line[i - 1];
        const s = i - len;
        if (s >= 0) {
          const c = pref[i] - pref[s];
          let pre;
          if (j === 1) pre = f[s];
          else pre = s >= 1 ? f[prev + s - 1] + (line[s - 1] === 1 ? 1 : 0) : INF;
          if (pre < INF) { const v = pre + c; if (v < best) best = v; }
        }
        f[base + i] = best;
      }
    }
    return f[k * w + L];
  };
}

/* Seeded PRNG (mulberry32): deterministic across runs. */
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Exact solver: propagation + probing + DFS, work counted in line     */
/* solves.                                                             */
/* ------------------------------------------------------------------ */
class Solver {
  constructor(puzzle) {
    this.p = puzzle;
    this.W = puzzle.width;
    this.H = puzzle.height;
    this.work = 0;
    this.budget = Infinity;
    this.out = false;
    this.rowBuf = new Int8Array(this.W);
    this.rowOut = new Int8Array(this.W);
    this.colBuf = new Int8Array(this.H);
    this.colOut = new Int8Array(this.H);
  }

  propagate(grid, dirtyRows, dirtyCols) {
    const { W, H, p } = this;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) { this.rowBuf[x] = grid[y * W + x]; if (this.rowBuf[x] === UNKNOWN) unk++; }
        if (unk === 0) continue;
        if (++this.work > this.budget) { this.out = true; return 'stuck'; }
        if (!solveLine(this.rowBuf, p.rows[y], this.rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) { grid[y * W + x] = this.rowOut[x]; colDirty[x] = 1; more = true; }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) { this.colBuf[y] = grid[y * W + x]; if (this.colBuf[y] === UNKNOWN) unk++; }
        if (unk === 0) continue;
        if (++this.work > this.budget) { this.out = true; return 'stuck'; }
        if (!solveLine(this.colBuf, p.cols[x], this.colOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) { grid[y * W + x] = this.colOut[y]; rowDirty[y] = 1; more = true; }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  verify(grid) {
    const { W, H, p } = this;
    const clueOf = (cells) => {
      const out = []; let run = 0;
      for (const c of cells) {
        if (c === FILLED) run++;
        else if (run > 0) { out.push(run); run = 0; }
      }
      if (run > 0) out.push(run);
      return out;
    };
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    for (let y = 0; y < H; y++) if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), p.rows[y])) return false;
    for (let x = 0; x < W; x++) {
      const col = new Int8Array(H);
      for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
      if (!same(clueOf(col), p.cols[x])) return false;
    }
    return true;
  }

  trial(grid, cell, value) {
    const { W, H } = this;
    const g = grid.slice();
    g[cell] = value;
    const dr = new Uint8Array(H); const dc = new Uint8Array(W);
    dr[(cell / W) | 0] = 1; dc[cell % W] = 1;
    return { grid: g, status: this.propagate(g, dr, dc) };
  }

  probeCells(grid) {
    for (let moved = true; moved;) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        const a = this.trial(grid, cell, FILLED);
        if (this.out) return 'stuck';
        if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
        const b = this.trial(grid, cell, EMPTY);
        if (this.out) return 'stuck';
        if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return 'solved'; }
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        let changed = false;
        if (a.status === 'contradiction') { grid.set(b.grid); changed = true; }
        else if (b.status === 'contradiction') { grid.set(a.grid); changed = true; }
        else {
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) { grid[i] = a.grid[i]; changed = true; }
          }
          if (changed) {
            const st = this.propagate(grid);
            if (this.out) return 'stuck';
            if (st !== 'stuck') return st;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  settle(grid) {
    const st = this.propagate(grid);
    if (st !== 'stuck' || this.out) return st;
    return this.probeCells(grid);
  }

  branchCell(grid) {
    const { W, H } = this;
    let best = -1, bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0, first = -1;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0, first = -1;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    return best;
  }

  dfs(grid) {
    if (this.out) return null;
    const st = this.settle(grid);
    if (this.out) return null;
    if (st === 'contradiction') return null;
    if (st === 'solved') return grid;
    const cell = this.branchCell(grid);
    if (cell < 0) return this.verify(grid) ? grid : null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice(); g[cell] = v;
      const r = this.dfs(g);
      if (r) return r;
      if (this.out) return null;
    }
    return null;
  }

  solve(budget) {
    this.budget = budget;
    this.work = 0;
    this.out = false;
    const grid = new Int8Array(this.W * this.H);
    const r = this.dfs(grid);
    if (r) return { grid: r, solved: true, work: this.work };
    return { grid, solved: false, work: this.work };
  }
}

/* ------------------------------------------------------------------ */
/* Simulated annealing (second attempt for puzzles the search cannot   */
/* finish): cost = total min-flips over all lines; single-cell flips   */
/* biased to violated rows; seeded PRNG; fixed iteration counts.       */
/* ------------------------------------------------------------------ */
function annealSolve(puzzle, iters, seed, t0, t1) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rand = makeRng(seed);
  const grid = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const total = rows[y].reduce((a, b) => a + b, 0);
    for (let x = 0; x < W; x++) grid[y * W + x] = rand() < 0.5 ? 1 : 0;
    let cur = 0; for (let x = 0; x < W; x++) cur += grid[y * W + x];
    while (cur > total) { const x = (rand() * W) | 0; if (grid[y * W + x]) { grid[y * W + x] = 0; cur--; } }
    while (cur < total) { const x = (rand() * W) | 0; if (!grid[y * W + x]) { grid[y * W + x] = 1; cur++; } }
  }
  const dist = makeDist();
  const rowD = new Int32Array(H), colD = new Int32Array(W);
  const rowBuf = new Uint8Array(W), colBuf = new Uint8Array(H);
  const getRowD = (y) => { for (let xx = 0; xx < W; xx++) rowBuf[xx] = grid[y * W + xx]; return dist(rowBuf, rows[y]); };
  const getColD = (x) => { for (let yy = 0; yy < H; yy++) colBuf[yy] = grid[yy * W + x]; return dist(colBuf, cols[x]); };
  let cost = 0;
  for (let y = 0; y < H; y++) { rowD[y] = getRowD(y); cost += rowD[y]; }
  for (let x = 0; x < W; x++) { colD[x] = getColD(x); cost += colD[x]; }
  let bestCost = cost;
  const bestGrid = grid.slice();
  for (let it = 0; it < iters; it++) {
    if (cost === 0) break;
    const T = t0 * Math.pow(t1 / t0, it / iters);
    let y, x;
    if (rand() < 0.7) {
      let ry = -1;
      for (let t = 0; t < 8; t++) { const c = (rand() * H) | 0; if (rowD[c] > 0) { ry = c; break; } }
      if (ry >= 0) { y = ry; x = (rand() * W) | 0; }
      else { y = (rand() * H) | 0; x = (rand() * W) | 0; }
    } else { y = (rand() * H) | 0; x = (rand() * W) | 0; }
    const idx = y * W + x;
    const old = grid[idx];
    grid[idx] = old ^ 1;
    const nr = getRowD(y), nc = getColD(x);
    const delta = (nr + nc) - (rowD[y] + colD[x]);
    if (delta <= 0 || rand() < Math.exp(-delta / T)) {
      rowD[y] = nr; colD[x] = nc; cost += delta;
      if (cost < bestCost) { bestCost = cost; bestGrid.set(grid); }
    } else {
      grid[idx] = old;
    }
  }
  grid.set(bestGrid);
  return { grid, solved: bestCost === 0, cost: bestCost };
}

/* ------------------------------------------------------------------ */
/* Driver                                                              */
/* ------------------------------------------------------------------ */
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

function toSolvedGrid(puzzle, raw) {
  // raw: Uint8Array 0/1 (annealing) -> Int8Array FILLED/EMPTY
  const g = new Int8Array(puzzle.width * puzzle.height);
  for (let i = 0; i < g.length; i++) g[i] = raw[i] ? FILLED : EMPTY;
  return g;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
for (let n = 0; n < ids.length; n++) {
  const id = ids[n];
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const maxDim = Math.max(puzzle.width, puzzle.height);
  const solver = new Solver(puzzle);
  const dfsBudget = maxDim <= 30 ? 40000 : maxDim <= 50 ? 250000 : 20000;
  const exact = solver.solve(dfsBudget);
  let outGrid;
  if (exact.solved) {
    outGrid = exact.grid;
  } else {
    // Second attempt: simulated annealing with a fixed iteration budget. Its grid
    // is used only if it actually solves the puzzle; otherwise the exact partial
    // grid (unknowns written as '.') is the answer.
    const iters = maxDim <= 30 ? 25000 : maxDim <= 50 ? 50000 : 100000;
    const a = annealSolve(puzzle, iters, 987654321 + n * 7919, 0.5, 0.01);
    outGrid = a.solved ? toSolvedGrid(puzzle, a.grid) : exact.grid;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, outGrid));
}
