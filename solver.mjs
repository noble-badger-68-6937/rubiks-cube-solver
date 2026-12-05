// solver.mjs — a Kociemba two-phase 3x3x3 solver for the make.fun Rubik's Cube bounty.
//
// Written for this entry from the standard description of the algorithm (Herbert
// Kociemba's two-phase method): cubie model, the twist / flip / slice / corner and
// edge permutation coordinates, their move and pruning tables, and an IDA* search
// that keeps improving on its first solution inside a fixed node budget (so the
// output is a pure function of the input: no clock, no randomness).
//
// Search design (what makes this stronger than the house baseline's "first solution
// of at most 22 moves"):
//   * the phase-1 depth is capped at 12 — the largest phase-1 distance there is —
//     so no node budget is burned enumerating longer paths into the subgroup;
//   * the search does not stop at its first solution: it keeps enumerating
//     phase-1 solutions and shorter phase-2 completions until the node budget is
//     spent, and returns the shortest solution it found;
//   * each cube is also solved from its inverse (the inverse of that solution
//     solves the cube) and, where it helps, from the two other choices of the
//     phase-1 axis; the shortest solution over all variants wins.
//
// Coordinates follow the usual scheme: phase 1 works on corner twist, edge flip
// and the middle-slice combination; phase 2 works inside <U,D,R2,F2,L2,B2> on the
// corner permutation URF..DLF, the edge permutation UR..DF (reached through the
// URtoUL / UBtoDF merge) and the slice permutation, with corner parity.

export const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF,
// DL, DB, FR, FL, BL, BR. A move number is face * 3 + power (0 quarter, 1 half,
// 2 counter-quarter).
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six face turns as cubie permutations and orientation deltas.
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export const movesToString = (moves) => Array.from(moves, moveName).join(' ');

/** A cube in cubie form: plain arrays cp/co (8 corners) and ep/eo (12 edges). */
export function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
export function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function cornerMultiply(c, m) {
  const cp = new Array(8), co = new Array(8);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
  c.cp = cp; c.co = co;
}
function edgeMultiply(c, m) {
  const ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) % 2; }
  c.ep = ep; c.eo = eo;
}
/** Applies move number m in place. */
export function applyMove(c, m) {
  const face = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) { cornerMultiply(c, face); edgeMultiply(c, face); }
  return c;
}
export function applyMoves(c, moves) { for (const m of moves) applyMove(c, m); return c; }
export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
/** The inverse cube: the state that undoes c. */
export function inverseCube(c) {
  const out = solvedCube();
  for (let i = 0; i < 8; i++) { out.cp[c.cp[i]] = i; out.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { out.ep[c.ep[i]] = i; out.eo[c.ep[i]] = c.eo[i]; }
  return out;
}
/** Inverts a move list: reverse order, invert each move's power. */
export function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = (m / 3 | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1);
  }
  return out;
}

// ---------------------------------------------------------------- facelets
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

/** The cube a 54-letter facelet string names, or null when it names none. */
export function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
/** Combinadic rank of sorted positions p[0..k-1] chosen from n: sum C(p[i], i+1). */
function combRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) r += cnk(p[i], i + 1);
  return r;
}
/** Inverse: positions of rank r, k chosen from n, ascending. */
function combUnrank(r, k, n) {
  const p = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let v = n - 1;
    while (cnk(v, i + 1) > r) v--;
    p[i] = v;
    r -= cnk(v, i + 1);
  }
  return p;
}
/** Lehmer rank of `order` (a permutation of k distinct values, in position order). */
function permRank(order) {
  const pool = order.slice().sort((a, b) => a - b);
  let r = 0;
  for (let i = 0; i < order.length; i++) {
    const idx = pool.indexOf(order[i]);
    r = r * (order.length - i) + idx;
    pool.splice(idx, 1);
  }
  return r;
}
/** Inverse Lehmer rank: the order of the values lo..hi with rank r. */
function permUnrank(r, lo, hi) {
  const pool = [];
  for (let v = lo; v <= hi; v++) pool.push(v);
  const k = hi - lo + 1, out = new Array(k);
  for (let i = 0; i < k; i++) {
    const fac = FACT[k - 1 - i];
    const idx = (r / fac) | 0;
    r %= fac;
    out[i] = pool[idx];
    pool.splice(idx, 1);
  }
  return out;
}

/**
 * A permutation coordinate over the cubies start..end of the corners or edges.
 * index = combRank(positions) * k! + permRank(values in position order).
 * With fromEnd, the combination is ranked on the positions counted from the far
 * end (so the middle-slice positions 8..11 rank 0: a cube in the phase-1 subgroup
 * then has a slice coordinate of just its permutation).
 */
function makePermCoord(corners, start, end, fromEnd = false) {
  const n = corners ? 8 : 12;
  const k = end - start + 1;
  const name = corners ? 'cp' : 'ep';
  return {
    size: cnk(n, k) * FACT[k],
    get(cube) {
      const perm = cube[name];
      const pos = [], order = [];
      for (let j = 0; j < n; j++) {
        if (perm[j] >= start && perm[j] <= end) { pos.push(j); order.push(perm[j]); }
      }
      let comb;
      if (!fromEnd) comb = combRank(pos);
      else {
        const q = new Array(k);
        for (let i = 0; i < k; i++) q[i] = (n - 1) - pos[k - 1 - i];
        comb = combRank(q);
      }
      return comb * FACT[k] + permRank(order);
    },
    set(cube, index) {
      const perm = cube[name];
      for (let i = 0; i < n; i++) perm[i] = -1;
      const comb = (index / FACT[k]) | 0;
      const order = permUnrank(index % FACT[k], start, end);
      let pos;
      if (!fromEnd) pos = combUnrank(comb, k, n);
      else {
        const q = combUnrank(comb, k, n);
        pos = new Array(k);
        for (let i = 0; i < k; i++) pos[k - 1 - i] = (n - 1) - q[i];
      }
      for (let i = 0; i < k; i++) perm[pos[i]] = order[i];
      return cube;
    },
  };
}

const COORD = {
  twist: {
    size: 2187,
    get(c) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; },
    set(c, v) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; parity += o; }
      c.co[7] = (3 - (parity % 3)) % 3;
      return c;
    },
  },
  flip: {
    size: 2048,
    get(c) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; },
    set(c, v) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; parity += o; }
      c.eo[11] = (2 - (parity % 2)) % 2;
      return c;
    },
  },
  URFtoDLF: makePermCoord(true, 0, 5),
  URtoUL: makePermCoord(false, 0, 2),
  UBtoDF: makePermCoord(false, 3, 5),
  URtoDF: makePermCoord(false, 0, 5),
  FRtoBR: makePermCoord(false, 8, 11, true),
};

function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FRTOBR = 11880;
const N_URFTODLF = 20160, N_URTODF = 20160, N_URTOUL = 1320, N_UBTODF = 1320;
const N_SLICE2 = 24, N_PARITY = 2;

/** Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
/** Moves allowed after a move of face f: no face twice running, opposite faces only in the order U D, R L, F B. */
function nextMoves(moves, last) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(Array.from({ length: 18 }, (_, m) => m), last));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(MOVES2, last));

const T = {};
let tablesReady = false;

function moveTable(corners, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = solvedCube();
  const apply = corners ? cornerMultiply : edgeMultiply;
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        apply(cube, BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      apply(cube, BASIC[j]);
    }
  }
  return table;
}

export function initTables() {
  if (tablesReady) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRTOBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFTODLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URTODF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URTOUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBTODF);
  // Merge URtoUL (336 values inside the subgroup) and UBtoDF (336) into URtoDF.
  T.merge = new Int32Array(336 * 336);
  const a = solvedCube(), b = solvedCube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { v = -1; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = bfsPrune(N_SLICE * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = bfsPrune(N_SLICE * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = bfsPrune(N_SLICE2 * N_URFTODLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = bfsPrune(N_SLICE2 * N_URTODF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  tablesReady = true;
}

/** Breadth-first pruning table with a frontier queue (no full rescan per depth). */
function bfsPrune(size, moves, nextFn) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let cur = new Int32Array(size);
  let nxt = new Int32Array(size);
  cur[0] = 0;
  let curLen = 1, done = 1;
  for (let depth = 0; done < size; depth++) {
    let nxtLen = 0;
    for (let fi = 0; fi < curLen; fi++) {
      const i = cur[fi];
      for (let mi = 0; mi < moves.length; mi++) {
        const j = nextFn(i, moves[mi]);
        if (table[j] === 255) {
          table[j] = depth + 1;
          nxt[nxtLen++] = j;
          done++;
        }
      }
    }
    const tmp = cur; cur = nxt; nxt = tmp;
    curLen = nxtLen;
  }
  return table;
}

// ---------------------------------------------------------------- search
/**
 * Solves one cube (one orientation) with an anytime two-phase search inside a
 * node budget. Returns { moves: number[] | null, nodes } — the shortest solution
 * found, or null when the budget ran out before any solution.
 */
export function solveOne(cube, { nodes = 5000000, maxLength = 22, maxD1 = 12 } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return urtodf === 0 && urftodlf === 0 && frtobr === 0 && parity === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  const d1cap = Math.min(maxD1, bestLen - 1);
  for (let d1 = 0; d1 <= d1cap && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- whole-cube rotations
// A rotation is a permutation of the 54 facelets, built from 3D coordinates:
// x: L=-1..R=+1, y: D=-1..U=+1, z: B=-1..F=+1. Facelet (face, index) positions
// follow the kit's net (row-major as seen from outside, U up for the side faces).
function faceletCoords() {
  const coords = new Array(54);
  for (let face = 0; face < 6; face++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const n = 3 * r + c;
        let x, y, z;
        if (face === 0) { x = -1 + c; y = 1; z = -1 + r; }       // U, rows B->F
        else if (face === 3) { x = -1 + c; y = -1; z = 1 - r; }  // D, rows F->B
        else if (face === 1) { x = 1; y = 1 - r; z = 1 - c; }    // R
        else if (face === 4) { x = -1; y = 1 - r; z = -1 + c; }  // L
        else if (face === 2) { x = -1 + c; y = 1 - r; z = 1; }   // F
        else { x = 1 - c; y = 1 - r; z = -1; }                   // B
        coords[9 * face + n] = [x, y, z];
      }
    }
  }
  return coords;
}
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
/** Rotation as [axis permutation, signs]: maps (x,y,z) -> new coords. det must be +1. */
function makeRotation(perm, signs) {
  const coords = faceletCoords();
  const key = (p, n) => p.join(',') + '|' + n.join(',');
  const lookup = new Map();
  for (let i = 0; i < 54; i++) lookup.set(key(coords[i], FACE_NORMAL[(i / 9) | 0]), i);
  const rot = (v) => [signs[0] * v[perm[0]], signs[1] * v[perm[1]], signs[2] * v[perm[2]]];
  const faceletPerm = new Array(54); // faceletPerm[newIndex] = oldIndex
  const faceMap = new Array(6); // faceMap[newFace] = oldFace
  for (let i = 0; i < 54; i++) {
    const np = rot(coords[i]);
    const nn = rot(FACE_NORMAL[(i / 9) | 0]);
    const j = lookup.get(key(np, nn));
    faceletPerm[j] = i;
    faceMap[(j / 9) | 0] = (i / 9) | 0;
  }
  return { faceletPerm, faceMap };
}
// Rotations that make each axis pair the U/D axis: identity (U/D), z+90 (R/L),
// x+90 (F/B). A 90-degree turn about +z sends (x,y,z)->(-y,x,z); about +x,
// (x,y,z)->(x,-z,y).
export const ROTATIONS = [
  { name: 'UD', rot: makeRotation([0, 1, 2], [1, 1, 1]) },
  { name: 'RL', rot: makeRotation([1, 0, 2], [-1, 1, 1]) },
  { name: 'FB', rot: makeRotation([0, 2, 1], [1, -1, 1]) },
];

/** The cube relabelled by `rot`: facelets move as the rotation moves them, and
 * their colours are renamed by the same rotation. That is the operation that
 * changes the phase-1 axis: it fixes the solved cube (a physical rotation alone
 * would move the centres and leave the fixed-centre model), and the standard
 * two-phase search on the relabelled cube is the search with the rotated axis
 * on the original. Moves map back through faceMap (see unrotateMoves). */
export function rotateCube(cube, rot) {
  const s = toFacelets(cube);
  // rotFace[c] = the face colour c rotates to: faceMap[nf] is the old face now
  // at nf, so rotFace[faceMap[nf]] = nf.
  const rotFace = new Array(6);
  for (let nf = 0; nf < 6; nf++) rotFace[rot.faceMap[nf]] = nf;
  const out = new Array(54);
  for (let j = 0; j < 54; j++) {
    const c = FACES.indexOf(s[rot.faceletPerm[j]]);
    out[j] = FACES[rotFace[c]];
  }
  return cubeFromFacelets(out.join(''));
}
/** Maps a move list from the rotated frame back to the original frame. */
export function unrotateMoves(moves, rot) {
  return moves.map((m) => {
    const face = (m / 3) | 0;
    // A move on face f of the rotated cube turns the face that R moved there:
    // the original face is faceMap[f] (faceMap = R^-1 on faces), same power.
    return rot.faceMap[face] * 3 + (m % 3);
  });
}

// ---------------------------------------------------------------- top-level solve
/**
 * Solves a cube with every variant, inside a total node budget shared across
 * them. Variants: the cube itself, its inverse, and the two other phase-1 axes.
 * `earlyExit` stops once a solution this short is found (deterministic: it is a
 * function of the solutions found, never of the clock).
 */
export function solveCube(cube, { nodes = 20000000, maxLength = 22, maxD1 = 12, earlyExit = 18, variants = ['id', 'inv', 'RL', 'FB', 'RLinv', 'FBinv'] } = {}) {
  initTables();
  const per = Math.floor(nodes / variants.length);
  let best = null, bestLen = maxLength + 1, spentTotal = 0;
  const tryVariant = (c, mapBack) => {
    if (bestLen <= earlyExit) return;
    const r = solveOne(c, { nodes: per, maxLength, maxD1 });
    spentTotal += r.nodes;
    if (r.moves && r.moves.length < bestLen) {
      best = mapBack ? mapBack(r.moves) : r.moves;
      bestLen = r.moves.length;
    }
  };
  const rotRL = ROTATIONS[1].rot, rotFB = ROTATIONS[2].rot;
  for (const v of variants) {
    if (bestLen <= earlyExit) break;
    if (v === 'id') tryVariant(cube, null);
    else if (v === 'inv') tryVariant(inverseCube(cube), (m) => invertMoves(m));
    else if (v === 'RL') { const rc = rotateCube(cube, rotRL); if (rc) tryVariant(rc, (m) => unrotateMoves(m, rotRL)); }
    else if (v === 'FB') { const rc = rotateCube(cube, rotFB); if (rc) tryVariant(rc, (m) => unrotateMoves(m, rotFB)); }
    else if (v === 'RLinv') { const rc = rotateCube(cube, rotRL); if (rc) tryVariant(inverseCube(rc), (m) => unrotateMoves(invertMoves(m), rotRL)); }
    else if (v === 'FBinv') { const rc = rotateCube(cube, rotFB); if (rc) tryVariant(inverseCube(rc), (m) => unrotateMoves(invertMoves(m), rotFB)); }
  }
  return { moves: best, nodes: spentTotal };
}
