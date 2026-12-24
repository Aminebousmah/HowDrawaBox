/* Situe un trait parmi des milliers de vrais traits (src/learn/reference.json,
   calculé par ml/reference.mjs avec les mêmes fonctions que l'application). */

import { analyzeStroke } from '../validators/geometry.js';
import { analyzeEllipse } from '../validators/ellipse-geometry.js';

/* Ce qui se compare, forme par forme. Plus la mesure est basse, meilleur est le trait. */
export const MEASURES = {
  line: {
    steadiness: { label: 'Sans tremblement', of: p => analyzeStroke(p)?.wobble },
    straightness: { label: 'Droiture', of: p => analyzeStroke(p)?.arc },
  },
  circle: {
    evenness: { label: 'Régularité du cercle', of: p => analyzeEllipse(p)?.regularity },
    // 0 : aussi large que haut
    roundness: { label: 'Rondeur', of: p => { const e = analyzeEllipse(p); return e ? 1 - Math.min(e.degree, 1 / e.degree) : undefined; } },
  },
};

/* Part des vrais traits moins bons que `value`, de 0 à 100. `levels` = centiles 0 à 100. */
export function betterThan(levels, value) {
  let low = 0;
  while (low < levels.length && levels[low] < value) low++;
  return Math.max(0, Math.min(100, 100 - low));
}

/* -> [{ label, percent }] ; vide si la forme ne se compare pas. */
export function compare(reference, shape, points) {
  const rows = [];
  for (const [key, { label, of }] of Object.entries(MEASURES[shape] || {})) {
    const value = of(points), levels = reference.shapes[shape]?.[key];
    if (levels && Number.isFinite(value)) rows.push({ label, percent: betterThan(levels, value) });
  }
  return rows;
}
