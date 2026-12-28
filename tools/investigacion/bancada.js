"use strict";
/* ============================================================================
   tools/investigacion/bancada.js · Los índices REALES de Detekta, corriendo sobre datos bajados
   ----------------------------------------------------------------------------
   Una medición sirve si llama la función que usa la pantalla, no una copia. Aquí se arma un Redis en
   memoria, se le cargan procesos de SECOP II como los guarda la aplicación y se construyen el índice de
   competencia y el de baja con el código de `lib/`. No toca la red ni la base de datos de producción.

     const B = require("./bancada.js");
     const filas = B.leer(carpeta, "historico");                       // lo bajado con datos.js
     const { antes, despues } = B.partir(filas, "2026-01-01", 24, "2026-10-01");  // aprende con lo anterior, prueba con lo posterior
     const x = await B.construir(antes);                               // { indice, meta, indiceBaja, metaBaja }
     B.IC.competenciaDe(x.indice, fila)                                // la misma función de la tarjeta

   DOS REGLAS QUE NO SE NEGOCIAN:
   1 · `construir` solo recibe filas ANTERIORES al corte. Una sola fila del período de prueba dentro del índice y la
       medición se copia la respuesta.
   2 · El índice aprende con TODOS los contratos, porque así lo arma la aplicación, y se prueba SOLO EN OBRA (`esObra`),
       que es a lo que se presenta quien la usa. Las dos mitades se aprendieron midiendo mal, el 26 y el 27-dic-2026:
       probando con todo, la aplicación «anunciaba» 7 puntos de menos en la opción de ganar (nueve de cada diez casos no
       eran obra); aprendiendo solo con obra, 3 de menos. Bien medido, anuncia unos 3 de más por oferta y 5 de menos por proceso.
   ============================================================================ */
const fs = require("fs"), path = require("path");
const A = require("../../lib/almacen.js");
const IC = require("../../lib/indice_competencia.js");
const IB = require("../../lib/indice_baja.js");

const patron = (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
/* Lo que los índices le piden a Redis, en memoria. */
function redisEnMemoria() {
  const kv = new Map(), h = new Map(), texto = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  return {
    kv, h,
    async scan(p) { const r = patron(p); return [...kv.keys(), ...h.keys()].filter((k) => r.test(k)); },
    async get(k) { return kv.has(k) ? kv.get(k) : null; },
    async set(k, v, o = {}) { if (o.nx && kv.has(k)) return null; kv.set(k, texto(v)); return "OK"; },
    async mget(ks) { return ks.map((k) => (kv.has(k) ? kv.get(k) : null)); },
    async del(...ks) { let n = 0; for (const k of ks.flat()) { if (kv.delete(k)) n++; if (h.delete(k)) n++; } return n; },
    async hset(k, o) { const m = h.get(k) || {}; for (const [c, v] of Object.entries(o)) m[c] = texto(v); h.set(k, m); return 1; },
    async hgetall(k) { return h.get(k) || null; },
    async hgetallPorPartes(k) { return h.get(k) || null; },
    async hget(k, c) { const m = h.get(k); return m && c in m ? m[c] : null; },
    async hlen(k) { return Object.keys(h.get(k) || {}).length; },
    async rename(a, b) { for (const M of [kv, h]) if (M.has(a)) { M.set(b, M.get(a)); M.delete(a); return "OK"; } throw new Error("no such key"); },
    async expire() { return 1; },
  };
}

/* Las filas de un conjunto bajado con datos.js, sin repetidas (lo que empieza por «_» es el recibo, no datos). El
   `historico` pasa además por los filtros de ingreso REALES de la aplicación: sin ellos se mediría otra población.
   Límite declarado: la descripción del proceso no se baja, así que la lista negra del objeto solo mira el nombre. */
function leer(carpeta, conjunto) {
  const d = path.join(carpeta, conjunto); if (!fs.existsSync(d)) throw new Error(`Falta «${conjunto}» en ${carpeta}. Bájelo: node tools/investigacion/datos.js ${carpeta} ${conjunto}`);
  const filas = [], vistas = new Set(), F = conjunto === "historico" ? require("../../lib/filtros.js") : null;
  for (const f of fs.readdirSync(d).filter((x) => x.endsWith(".json") && !x.startsWith("_")).sort()) for (const r of JSON.parse(fs.readFileSync(path.join(d, f), "utf8"))) {
    if (F && !(F.modalidad_competitiva(r) && F.admisibleParaIngesta(r))) continue;
    const k = r.id_del_proceso; if (k) { if (vistas.has(k)) continue; vistas.add(k); r._k = k; } filas.push(r);
  }
  return filas;
}

/* Se aprende con lo RECIBIDO en los `meses` anteriores al corte y se prueba con lo recibido desde el corte y antes de `hasta`. */
const recibida = (r) => (/^\d{4}-\d{2}-\d{2}/.test(String(r.fecha_de_recepcion_de || "")) ? String(r.fecha_de_recepcion_de).slice(0, 10) : null);
function partir(filas, corte, meses = 24, hasta = null) {
  const d = new Date(`${corte}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - meses); const desde = d.toISOString().slice(0, 10), F = filas.map((r) => [recibida(r), r]).filter(([f]) => f);
  return { desde, antes: F.filter(([f]) => f >= desde && f < corte).map(([, r]) => r), despues: F.filter(([f]) => f >= corte && (!hasta || f < hasta)).map(([, r]) => r) };
}
const esObra = (r) => String((r && r.tipo_de_contrato) || "").trim().toLowerCase() === "obra";
/* Lo que cerró hace poco y ya está adjudicado es lo que se adjudicó RÁPIDO, y no se parece al resto. En obra, 96 de cada 100
   están adjudicadas a los 60 días de cerrar (4.603 obras cerradas entre jun-2024 y may-2025; en licitación, 86): hasta ahí se prueba. */
const MADURAN_DIAS = 60;

async function construir(filas, { baja = true } = {}) {
  const redis = redisEnMemoria(), porMes = new Map();
  for (const r of filas) { const m = String(r.fecha_de_publicacion_del || r.fecha_de_recepcion_de || "").slice(0, 7), k = /^\d{4}-\d{2}$/.test(m) ? m : "2020-01"; if (!porMes.has(k)) porMes.set(k, []); porMes.get(k).push(r); }
  for (const [m, rs] of porMes) await redis.set(`licitaciones:historico:mes:${m}:chunk:0`, A.comprimir(rs));
  await IC.construirIndice(redis, { presupuestoMs: 6e5, reiniciar: true });
  const x = { redis, indice: await IC.leerIndice(redis), meta: await IC.leerIndiceMeta(redis), indiceBaja: null, metaBaja: null };
  if (baja) { await IB.construirIndiceBaja(redis, { presupuestoMs: 6e5, reiniciar: true }); x.indiceBaja = await IB.leerIndiceBaja(redis); x.metaBaja = await IB.leerIndiceBajaMeta(redis); }
  return x;
}

module.exports = { IC, IB, A, redisEnMemoria, leer, partir, construir, esObra, MADURAN_DIAS };
