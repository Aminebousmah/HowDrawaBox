/* Mesure de vrais traits avec les fonctions de l'application, et en garde les centiles.

   node ml/reference.mjs     (après ml/train.py, qui télécharge les traits) */

import { readFileSync, writeFileSync } from 'node:fs';
import { analyzeStroke } from '../src/validators/geometry.js';
import { validate as validateGhosted } from '../src/validators/ghosted-lines.js';
import { MEASURES } from '../src/learn/compare.js';

const root = new URL('..', import.meta.url);
const read = shape => readFileSync(new URL(`ml/data/${shape}.ndjson`, root), 'utf8').split('\n')
  .flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } })   // dernière ligne coupée
  .filter(d => d.recognized && d.drawing.length === 1)
  .map(({ drawing: [[xs, ys, ts]] }) => xs.map((x, i) => ({ x, y: ys[i], t: ts[i] })))
  // trop court, ou capté par trop peu de points, pour être mesuré
  .filter(p => p.length >= 12 && Math.hypot(...['x', 'y'].map(k =>
    Math.max(...p.map(q => q[k])) - Math.min(...p.map(q => q[k])))) >= 100);

const centiles = values => {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return Array.from({ length: 101 }, (_, i) => +v[Math.round(i / 100 * (v.length - 1))].toPrecision(4));
};

const out = { source: 'Quick, Draw! (Google, CC BY 4.0)', counts: {}, shapes: {} };
for (const [shape, measures] of Object.entries(MEASURES)) {
  const strokes = read(shape);
  out.counts[shape] = strokes.length;
  out.shapes[shape] = Object.fromEntries(
    Object.entries(measures).map(([key, { of }]) => [key, centiles(strokes.map(of))]));
}
writeFileSync(new URL('src/learn/reference.json', root), JSON.stringify(out) + '\n');

/* Que disent les règles actuelles de l'application sur de vraies lignes ? La cible va du premier
   au dernier point : seule la qualité du geste est jugée, pas la visée. */
const lines = read('line');
const results = lines.map(p => validateGhosted(p, { start: p[0], end: p.at(-1) })).filter(Boolean);
const share = test => +(results.filter(test).length / results.length).toFixed(4);
const report = {
  lines: results.length,
  duration_ms: { p10: 0, p50: 0, p90: 0 },
  score: {},
  flagged_stall: share(r => r.metrics.stallCount > 0),
  flagged_retrace: share(r => r.metrics.retrace > 0.06),
  flagged_hesitant: share(r => r.feedback.some(f => f.m.startsWith('Trait hésitant'))),
  flagged_bowed: share(r => r.metrics.qArc < 0.6 && r.metrics.qWob > 0.6),
  no_remark: share(r => r.feedback.every(f => f.t === 'good')),
  slow_vs_fast: {},
};
const at = (v, p) => v.sort((a, b) => a - b)[Math.round(p * (v.length - 1))];
for (const [k, p] of [['p10', .1], ['p50', .5], ['p90', .9]]) {
  report.duration_ms[k] = at(results.map(r => r.metrics.duration), p);
  report.score[k] = Math.round(100 * at(results.map(r => r.score), p));
}
/* Le principe de Drawabox sur de vrais gestes : le quart le plus rapide contre le plus lent */
const bySpeed = lines.map(analyzeStroke).filter(Boolean).sort((a, b) => a.meanSpeed - b.meanSpeed);
const quarter = Math.floor(bySpeed.length / 4);
for (const [name, group] of [['slowest_quarter', bySpeed.slice(0, quarter)], ['fastest_quarter', bySpeed.slice(-quarter)]]) {
  report.slow_vs_fast[name] = {
    median_wobble: +at(group.map(s => s.wobble), .5).toPrecision(3),
    median_arc: +at(group.map(s => s.arc), .5).toPrecision(3),
    corrected: +(group.filter(s => s.reversals > 2).length / quarter).toFixed(4),
    stalled: +(group.filter(s => s.stallCount > 0).length / quarter).toFixed(4),
  };
}
writeFileSync(new URL('ml/rules_on_real_lines.json', root), JSON.stringify(report, null, 2) + '\n');
console.log(out.counts, report);
