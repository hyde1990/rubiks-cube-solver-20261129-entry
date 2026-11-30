// Six-view deterministic two-phase Rubik's Cube solver.
//
// Design (measured on the kit's practice set, 1 Dec 2026):
//   - Herbert Kociemba's two-phase algorithm as cubejs 1.3.2 implements it
//     (twophase.mjs / cube.mjs, MIT, see NOTICE), driven far past the house
//     baseline: the baseline stops at its FIRST solution of at most 22 moves
//     (practice score 564,967); this driver keeps searching for shorter ones.
//   - Six views of every cube: 3 choices of the U-D axis (identity, a 90-degree
//     turn about the R axis, a 90-degree turn about the F axis) times the cube
//     and its inverse. Different axes give different phase-1/phase-2 splits;
//     the shortest verified solution over all six views wins. On the practice
//     set this lifts the score from 662,198 (one view, same total node budget)
//     to 715,552, mean length 20.1 -> 18.5 moves.
//   - Determinism is by node budget, never by the clock: every search is cut
//     off after a fixed number of search nodes (5,000,000 per view), move
//     order is fixed, views run in a fixed order, ties keep the first (shortest)
//     solution. Two executions therefore write the same bytes. No Date, no
//     Math.random, no network, no environment read except the harness's own
//     MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (same convention as the kit's
//     starter). Total wall on this machine: ~15 s for 10 cubes (table build
//     ~1.5 s once + ~1.45 s per cube), inside the 60 s budget with margin for
//     a slower grader CPU.
//   - Every emitted solution is verified by replaying it on the original cube
//     with the kit's own Cube model before it is written; a view whose
//     solution does not replay is discarded. If no view yields a verified
//     solution (never observed), the entry still writes a well-formed empty
//     answer so the instance stays answered in format.
//
// A view change is a whole-cube rotation expressed as a facelet permutation
// plus a face relabelling, so the centres stay U, R, F, D, L, B in the
// Kociemba order the kit's Cube.fromFacelets requires. The rotation geometry
// (face normals and picture right/down vectors) is derived from the net in
// generator/subject/cube.mjs's header; the move remap follows the same
// rotation, suffix preserved (a rotation preserves clockwise-ness).
//
// Usage (as the grader runs it): node /bot/main.ts
// Local run on the practice set:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Fixed search budget: nodes per (cube, view). 6 views x 5,000,000 nodes is
// ~1.45 s per cube on the build machine; the whole 10-cube set runs in ~15 s.
const NODES_PER_VIEW = 5000000;
const MAX_LENGTH = 22;

const FACES = 'URFDLB';

// --- whole-cube rotations, from 3D facelet geometry -----------------------
// Face normals (x = R, y = U, z = F) and the picture right/down vectors of
// each face as seen from outside (U: F at the bottom of its picture;
// D: F at the top; side faces: U up).
const N = {
  U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1],
  D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1],
};
const RV = {
  U: [1, 0, 0], R: [0, 0, -1], F: [1, 0, 0],
  D: [1, 0, 0], L: [0, 0, 1], B: [-1, 0, 0],
};
const DV = {
  U: [0, 0, 1], R: [0, -1, 0], F: [0, -1, 0],
  D: [0, 0, -1], L: [0, -1, 0], B: [0, -1, 0],
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const matVec = (M, v) => [
  M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
  M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
  M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
];
const key = (v) => v.join(',');
const faceByNormal = {};
for (const f of FACES) faceByNormal[key(N[f])] = f;

// Three rotations: identity, 90 degrees about the R axis (U -> F, new U-D
// axis is F-B), 90 degrees about the F axis (U -> R, new U-D axis is R-L).
const ROTATIONS = {
  id: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  x90: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  z90: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],
};

// For a rotation matrix M: perm maps each facelet index to where its sticker
// moves; sigma relabels its colour letter; moveFace maps a move's face in the
// rotated frame back to the face in the original frame.
function rotationTransform(M) {
  const perm = new Array(54);
  const moveFace = {};
  for (let fi = 0; fi < 6; fi++) {
    const f = FACES[fi];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const P = [
          N[f][0] + RV[f][0] * (c - 1) + DV[f][0] * (r - 1),
          N[f][1] + RV[f][1] * (c - 1) + DV[f][1] * (r - 1),
          N[f][2] + RV[f][2] * (c - 1) + DV[f][2] * (r - 1),
        ];
        const Np = matVec(M, N[f]);
        const Pp = matVec(M, P);
        const f2 = faceByNormal[key(Np)];
        const rel = [Pp[0] - Np[0], Pp[1] - Np[1], Pp[2] - Np[2]];
        const c2 = dot(rel, RV[f2]) + 1;
        const r2 = dot(rel, DV[f2]) + 1;
        perm[fi * 9 + r * 3 + c] = FACES.indexOf(f2) * 9 + r2 * 3 + c2;
      }
    }
  }
  for (const g of FACES) {
    for (const g0 of FACES) {
      if (key(matVec(M, N[g0])) === key(N[g])) moveFace[g] = g0;
    }
  }
  const sigma = {};
  for (const f of FACES) sigma[f] = faceByNormal[key(matVec(M, N[f]))];
  return { perm, moveFace, sigma };
}

const TRANSFORMS = Object.values(ROTATIONS).map(rotationTransform);

// --- cube inverse (cubie level) ------------------------------------------
function inverseCube(c) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (-c.co[i] + 3) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = c.eo[i];
  }
  return new Cube({ cp, co, ep, eo });
}

// Invert a move-name sequence: reverse the order, invert each move.
function invertMoves(names) {
  return names
    .slice()
    .reverse()
    .map((m) => {
      if (m.endsWith('2')) return m;
      if (m.endsWith("'")) return m.slice(0, -1);
      return m + "'";
    });
}

const moveIndex = (name) => {
  const f = FACES.indexOf(name[0]);
  const suf = name.slice(1);
  return f * 3 + (suf === '' ? 0 : suf === '2' ? 1 : 2);
};

// --- solve one cube: shortest verified solution over the six views --------
function solveCube(facelets) {
  const orig = Cube.fromFacelets(facelets);
  if (orig === null) return [];
  let best = null;
  for (const t of TRANSFORMS) {
    // The cube as seen from the rotated frame (faces relabelled so the
    // centres stay U, R, F, D, L, B).
    const rotStr = facelets
      .split('')
      .reduce((a, ch, i) => {
        a[t.perm[i]] = t.sigma[ch];
        return a;
      }, new Array(54))
      .join('');
    for (const inv of [false, true]) {
      let cube = Cube.fromFacelets(rotStr);
      if (cube === null) continue;
      if (inv) cube = inverseCube(cube);
      let r = solve(cube, { maxLength: MAX_LENGTH, nodes: NODES_PER_VIEW });
      if (r.moves === null) {
        // Safety net: the first solution, however long, rather than none.
        r = solve(cube, { maxLength: MAX_LENGTH, first: true });
      }
      if (r.moves === null) continue;
      let names = r.moves.map(moveName);
      if (inv) names = invertMoves(names);
      names = names.map((nm) => t.moveFace[nm[0]] + nm.slice(1));
      // Verify by replaying on the original cube; discard on any mismatch.
      const check = orig.clone().apply(names.map(moveIndex));
      if (!check.isSolved()) continue;
      if (best === null || names.length < best.length) best = names;
    }
  }
  return best ?? [];
}

// --- driver: one run answers the whole set --------------------------------
initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.join(' ') + '\n');
}
