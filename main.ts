// Rubik's Cube solver for make.fun (rubiks-cube-solver-01-run-20261206).
//
// One run answers all 10 instances of a set: it reads /input/<id>/cube.txt and
// writes /output/<id>/solution.txt for each. A Kociemba two-phase solver
// (solver.mjs) searches, inside a fixed node budget, for the shortest solution
// it can find, across the cube, its inverse, and the two other phase-1 axes.
// The search counts nodes, never the clock, so two executions write the same
// bytes. Local run on the practice set:
//   mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cubeFromFacelets, initTables, movesToString, solveCube } from './solver.mjs';

// Total search nodes per cube, shared across the six variants (cube, inverse,
// and the two other phase-1 axes, each also inverted). 12M is the point the
// search converges on the practice set (20M finds nothing shorter); a set of
// ten then stays well inside the 60 s wall budget (see BUILD_LOG.md).
const NODES_PER_CUBE = 12000000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves } = solveCube(cube, { nodes: NODES_PER_CUBE });
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ? movesToString(moves) : '') + '\n');
}
