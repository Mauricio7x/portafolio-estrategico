"use strict";
/* ============================================================================
   tools/investigacion/metricas.js · Las cuentas con que se juzga una mejora (sin datos ni red)
   ----------------------------------------------------------------------------
   Una sola copia para todas las pruebas: si dos pruebas calculan distinto el mismo intervalo, no se
   pueden comparar. La mediana es la de la aplicación (lib/estadistica). El sorteo lleva semilla fija:
   la misma prueba con los mismos datos da la misma cifra.

   POR QUÉ SE REMUESTREA POR ENTIDAD (`intervalo`): los procesos de una misma entidad se parecen entre
   sí. Contarlos como independientes da intervalos demasiado estrechos y «mejoras» que son azar.
   ============================================================================ */
const { mediana } = require("../../lib/estadistica.js");

const suma = (a) => a.reduce((x, y) => x + y, 0);
const media = (a) => (a.length ? suma(a) / a.length : null);

/* Sorteo repetible entre 0 y 1. */
function azar(semilla = 7) {
  let s = semilla >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/* Percentil con interpolación lineal entre los dos vecinos (la definición de Excel PERCENTIL.INC). */
function cuantil(valores, q) {
  const v = [...valores].filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return null;
  const h = (v.length - 1) * q, i = Math.floor(h);
  return i + 1 < v.length ? v[i] + (h - i) * (v[i + 1] - v[i]) : v[i];
}

/* Intervalo de una proporción (Wilson, 95 %): sirve con pocos casos, donde «± error» se sale de 0 a 100. */
function wilson(k, n, z = 1.959964) {
  if (!(n > 0)) return null;
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

/* Notas de un pronóstico: mientras más baja, mejor.
   · `perdida`: la de una probabilidad. Castiga mucho decir 1 % y que pase.
   · `brier`: la distancia al cuadrado entre lo dicho y lo que pasó (0 o 1).
   · `perdidaCuantil`: la de una referencia que dice «la mitad queda por debajo de aquí» (q = 0,5) o cualquier otra fracción. */
const perdida = (p, paso) => { const x = Math.min(1 - 1e-6, Math.max(1e-6, p)); return -Math.log(paso ? x : 1 - x); };
const brier = (p, paso) => (p - (paso ? 1 : 0)) ** 2;
const perdidaCuantil = (real, dicho, q) => (real >= dicho ? q * (real - dicho) : (1 - q) * (dicho - real));

/* Intervalo del 95 % remuestreando GRUPOS enteros (por defecto, la entidad).
     filas     lo medido
     clave     (fila) → a qué grupo pertenece
     sumandos  (fila) → [números que se suman]
     cifra     ([sumas]) → la cifra que se publica (una razón, una diferencia…)
   Devuelve { valor, bajo, alto, grupos }. Con menos de MIN_GRUPOS no hay intervalo: { bajo: null }. Eran 10 y la revisión
   adversaria lo midió: con diez entidades sale estrecho y adopta por azar de 6 a 8 ideas de cada 100, no las 2 o 3 que promete.
   Un sumando que falta no se suma como cero: es un error de la prueba y se dice. */
const MIN_GRUPOS = 30;
function intervalo({ filas, clave, sumandos, cifra, veces = 1000, semilla = 7, nivel = 0.95 }) {
  const g = new Map(); let ancho = 0;
  for (const f of filas) { const s = sumandos(f), k = clave(f); if (!s.every(Number.isFinite)) throw new Error(`un dato que falta no se suma como cero: ${JSON.stringify(s)}`); ancho = s.length; const a = g.get(k); if (a) for (let i = 0; i < ancho; i++) a[i] += s[i]; else g.set(k, [...s]); }
  const G = [...g.values()], total = new Array(ancho).fill(0); for (const a of G) for (let i = 0; i < ancho; i++) total[i] += a[i];
  const valor = G.length ? cifra(total) : null; if (G.length < MIN_GRUPOS) return { valor, bajo: null, alto: null, grupos: G.length };
  const r = azar(semilla), v = [];
  for (let b = 0; b < veces; b++) { const t = new Array(ancho).fill(0); for (let j = 0; j < G.length; j++) { const a = G[Math.floor(r() * G.length)]; for (let i = 0; i < ancho; i++) t[i] += a[i]; } const x = cifra(t); if (Number.isFinite(x)) v.push(x); }
  return { valor, bajo: cuantil(v, (1 - nivel) / 2), alto: cuantil(v, (1 + nivel) / 2), grupos: G.length };
}

/* Lo mismo para «el caso típico» (la mediana), que no sale de una suma: en cada sorteo se juntan los casos de las entidades
   que salieron y se busca el del medio. Los valores se ordenan una vez y se cuentan, para no ordenar en cada sorteo. */
function intervaloMediana({ filas, clave, valor, veces = 500, semilla = 7, nivel = 0.95 }) {
  const D = filas.map((f) => ({ k: clave(f), v: valor(f) })); if (!D.every((x) => Number.isFinite(x.v))) throw new Error("un dato que falta no entra a la mediana");
  D.sort((a, b) => a.v - b.v); const claves = [...new Set(D.map((x) => x.k))], pos = new Map(claves.map((k, i) => [k, i])), de = D.map((x) => pos.get(x.k)), tipica = mediana(D.map((x) => x.v));
  if (claves.length < MIN_GRUPOS) return { valor: tipica, bajo: null, alto: null, grupos: claves.length };
  const r = azar(semilla), salio = [];
  for (let b = 0; b < veces; b++) {
    const c = new Array(claves.length).fill(0); for (let j = 0; j < claves.length; j++) c[Math.floor(r() * claves.length)]++;
    let n = 0; for (const i of de) n += c[i];
    let va = 0, m = null; for (let i = 0; i < D.length; i++) { va += c[de[i]]; if (va * 2 >= n && va > 0) { m = D[i].v; break; } }
    if (m != null) salio.push(m);
  }
  return { valor: tipica, bajo: cuantil(salio, (1 - nivel) / 2), alto: cuantil(salio, (1 + nivel) / 2), grupos: claves.length };
}

/* ¿Lo anunciado se cumple? Parte los pronósticos en grupos iguales, del más bajo al más alto. */
function calibracion(pares, grupos = 5) {
  const o = [...pares].sort((a, b) => a.dijo - b.dijo);
  return Array.from({ length: grupos }, (_, i) => o.slice(Math.floor((i * o.length) / grupos), Math.floor(((i + 1) * o.length) / grupos)))
    .filter((q) => q.length).map((q) => ({ n: q.length, dijo: media(q.map((x) => x.dijo)), paso: media(q.map((x) => (x.paso ? 1 : 0))) }));
}

/* Cuando se prueban MUCHAS ideas a la vez, alguna sale bien por azar. Con las probabilidades de azar de
   todas (no solo de la ganadora), dice cuáles aguantan dejando pasar como mucho `q` de falsas (Benjamini y Hochberg). */
function aguantan(pvalores, q = 0.05) {
  const o = pvalores.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]); let corte = -1;
  o.forEach(([p], k) => { if (p <= (q * (k + 1)) / o.length) corte = k; });
  const si = new Array(pvalores.length).fill(false); for (let k = 0; k <= corte; k++) si[o[k][1]] = true; return si;
}

/* La decisión, escrita ANTES de mirar: una mejora se adopta solo si su intervalo entero queda por encima de lo
   mínimo que vale la pena. Un empate no se adopta: se queda lo que hay, que ya está probado y es más simple. */
function decidir({ bajo, alto }, minimo = 0) {
  if (bajo == null || alto == null) return "no concluye";
  if (bajo > minimo) return "se adopta";
  if (alto < -minimo) return "empeora";
  return "no concluye";
}

module.exports = { suma, media, mediana, azar, cuantil, wilson, perdida, brier, perdidaCuantil, intervalo, intervaloMediana, calibracion, aguantan, decidir, MIN_GRUPOS };
