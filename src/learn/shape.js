/* Reconnaissance de la forme tracée, par un petit réseau convolutif exécuté ici même :
   aucun serveur, aucune bibliothèque. Entraîné par ml/train.py sur de vrais traits.

   Fonctions pures, testables en Node : le modèle est passé en argument. */

import { cleanPath, resample } from '../validators/geometry.js';

/* Sous ce seuil, mieux vaut se taire : la forme peut ne pas être une des six connues. */
export const SURE = 0.8;

/* Poids stockés sur 8 bits, avec une échelle par tenseur. */
export function decodeModel(json) {
  const tensors = {};
  for (const [name, { shape, scale, data }] of Object.entries(json.tensors)) {
    const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    tensors[name] = { shape, values: Float32Array.from(new Int8Array(raw.buffer), v => v * scale) };
  }
  return { shapes: json.shapes, tensors };
}

/* 64 points régulièrement espacés, centrés, plus grand côté ramené à 1 -> [x[], y[]] ou null. */
export function normalise(points) {
  const path = cleanPath(points);
  if (path.length < 4) return null;
  const { rs } = resample(path);
  const xs = rs.map(p => p.x), ys = rs.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const size = Math.max(x1 - x0, y1 - y0, 1e-9);
  return [xs.map(x => (x - (x0 + x1) / 2) / size), ys.map(y => (y - (y0 + y1) / 2) / size)];
}

/* Convolution 1D de pas 2, suivie d'un ReLU. */
function conv(input, weight, bias) {
  const [outs, ins, size] = weight.shape;
  const pad = size >> 1, n = input[0].length, m = Math.floor((n + 2 * pad - size) / 2) + 1;
  const out = [];
  for (let o = 0; o < outs; o++) {
    const row = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      let sum = bias.values[o];
      for (let c = 0; c < ins; c++) {
        for (let k = 0; k < size; k++) {
          const at = i * 2 - pad + k;
          if (at >= 0 && at < n) sum += weight.values[(o * ins + c) * size + k] * input[c][at];
        }
      }
      row[i] = Math.max(0, sum);
    }
    out.push(row);
  }
  return out;
}

export function logits(model, points) {
  let x = normalise(points);
  if (!x) return null;
  const t = model.tensors;
  for (const layer of ['c1', 'c2', 'c3']) x = conv(x, t[`${layer}.weight`], t[`${layer}.bias`]);
  const flat = x.flatMap(row => [...row]);
  const { shape: [outs, ins], values } = t['out.weight'];
  return Array.from({ length: outs }, (_, o) =>
    flat.reduce((sum, v, i) => sum + v * values[o * ins + i], t['out.bias'].values[o]));
}

/* -> { shape, confidence } ; shape vaut null quand le modèle n'est pas assez sûr. */
export function recognise(model, points) {
  const raw = logits(model, points);
  if (!raw) return null;
  const top = Math.max(...raw);
  const exp = raw.map(v => Math.exp(v - top));
  const confidence = 1 / exp.reduce((a, b) => a + b, 0);
  return { shape: confidence >= SURE ? model.shapes[raw.indexOf(top)] : null, confidence };
}
