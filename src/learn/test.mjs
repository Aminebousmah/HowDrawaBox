/* Tests de la reconnaissance et de la comparaison.   node src/learn/test.mjs */

import { readFileSync } from 'node:fs';
import { decodeModel, logits, recognise } from './shape.js';
import { betterThan, compare } from './compare.js';
import { makeEllipse, makeStroke } from '../validators/fixtures.js';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}  ${detail}`); }
}

const model = decodeModel(read('./shape-model.json'));
const reference = read('./reference.json');

console.log('\n# même réponse que PyTorch, sur de vrais traits');
let worst = 0;
const samples = read('./parity-samples.json');
for (const { x, y, logits: expected } of samples) {
  const got = logits(model, x.map((v, i) => ({ x: v, y: y[i] })));
  worst = Math.max(worst, ...got.map((v, i) => Math.abs(v - expected[i])));
}
check(`${samples.length} traits, écart maximal sous 0,01`, worst < 0.01, `écart=${worst}`);

console.log('\n# formes');
const names = {
  line: makeStroke(u => ({ x: 100 + 500 * u, y: 300 - 90 * u })),
  circle: makeEllipse({ a: 150, b: 145, theta: 0, loops: 1 }),
  square: makeStroke(u => {
    const s = u * 4, k = Math.min(3, Math.floor(s)), f = (s - k) * 200;
    return [{ x: f, y: 0 }, { x: 200, y: f }, { x: 200 - f, y: 200 }, { x: 0, y: 200 - f }][k];
  }, 80),
  zigzag: makeStroke(u => ({ x: 500 * u, y: 120 * Math.abs(((u * 4) % 1) * 2 - 1) }), 120),
};
for (const [shape, stroke] of Object.entries(names)) {
  const found = recognise(model, stroke);
  // un zigzag et un trait libre se ressemblent : le modèle a le droit de se taire
  const allowed = shape === 'zigzag' ? [shape, null] : [shape];
  check(`${shape} : bonne réponse`, allowed.includes(found.shape), JSON.stringify(found));
}
check('trop peu de points : pas de réponse', recognise(model, makeStroke(() => ({ x: 5, y: 5 }))) === null);

console.log('\n# comparaison à de vrais traits');
const levels = Array.from({ length: 101 }, (_, i) => i);
check('le meilleur trait bat tout le monde', betterThan(levels, -1) === 100);
check('le pire ne bat personne', betterThan(levels, 1e9) === 0);
check('un trait médian en bat la moitié', betterThan(levels, 50) === 50);
for (const [shape, measures] of Object.entries(reference.shapes)) {
  for (const [key, v] of Object.entries(measures)) {
    check(`${shape}.${key} : 101 centiles croissants`, v.length === 101 && v.every((x, i) => !i || x >= v[i - 1]));
  }
}
const steady = compare(reference, 'line', names.line);
const shaky = compare(reference, 'line', makeStroke(u => ({ x: 100 + 500 * u, y: 300 + 14 * Math.sin(u * 40) }), 80));
check('une ligne nette dépasse une ligne tremblée', steady[0].percent > 90 && shaky[0].percent < 10, JSON.stringify([steady, shaky]));
check('un carré ne se compare pas', compare(reference, 'square', names.square).length === 0);

console.log(`\n${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
