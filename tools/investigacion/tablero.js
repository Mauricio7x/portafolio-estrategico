"use strict";
/* ============================================================================
   tools/investigacion/tablero.js · Qué le ofrece Detekta a quien licita, qué tan bien está y qué sigue
   ----------------------------------------------------------------------------
     node tools/investigacion/tablero.js              todo, por producto, con la última cifra medida y lo que sigue
     node tools/investigacion/tablero.js <id>         una herramienta: su estado, sus mediciones y lo que ya se probó
     node tools/investigacion/tablero.js --validar    ¿está completo? (termina con código 1 si no)

   Tres archivos, y cada dato en uno solo:
     tablero.json         qué hay, qué decide, cómo está y qué sigue (con lo que se gana y lo que cuesta). Se edita cuando
                          cambia el estado de algo.
     mediciones.jsonl     las cifras (las escribe medir.js --guardar). Solo se agrega.
     bitacora.jsonl       cada experimento con su veredicto, INCLUIDOS los que no sirvieron: es lo que evita repetirlos.
                          Solo se agrega: si un resultado estaba mal, la línea nueva lleva «corrige»: "<id>" (o una lista) y
                          la ficha avisa que la vieja ya no vale. El tablero no puede citar como fuente una corregida.

   «bien» no es una opinión: si la herramienta tiene una prueba con vara (`acepta`, en pruebas.js), la última medición tiene
   que pasarla, y la fuente que cita tiene que ser una línea que diga que está bien (`confirmado` o `hecho`), no una que
   encontró un defecto. Decía «bien, lo que anuncia es lo que pasa» de una cifra que en obra se iba nueve puntos.
   ============================================================================ */
const fs = require("fs"), path = require("path");
const RAIZ = path.join(__dirname, "..", "..");
const { operacionesDeRouter } = require("../../tests/routers.js");
const { PRUEBAS, mediciones, ultima, leerLineas } = require("./medir.js"), { co } = require("./pruebas.js");
const ESTADOS = ["bien", "a medias", "mal", "sin medir"];
const VEREDICTOS = { confirmado: "lo que hay está bien", defecto: "lo que hay falla, y se midió cuánto", mejora: "otra forma gana en datos que no vio; espera aprobación", descartado: "se probó y no vale la pena", "no concluyente": "los datos no alcanzan para decidir", hecho: "ya está en la aplicación" };

const leer = () => JSON.parse(fs.readFileSync(path.join(__dirname, "tablero.json"), "utf8"));
const bitacora = () => leerLineas(path.join(__dirname, "bitacora.jsonl"));
const operaciones = () => fs.readdirSync(path.join(RAIZ, "api")).filter((f) => f.endsWith(".js")).sort().flatMap((f) => (operacionesDeRouter(`api/${f}`).operaciones || []).map((o) => `${path.basename(f, ".js")}/${o}`));
/* Un día que existe: `Date.parse` acepta el 31 de febrero y lo corre a marzo. */
const esDia = (s) => { if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const t = Date.parse(s); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s; };
const corregidas = (x) => [].concat(x.corrige || []);
/* Lo que cita un texto: líneas de la bitácora («bitácora e25, s3 y e2b») y archivos del repositorio. */
const citas = (t) => ({ lineas: /bitácora/i.test(t || "") ? String(t).slice(String(t).search(/bitácora/i)).match(/\b[a-z]\d+[a-z]?\b/g) || [] : [], archivos: String(t || "").match(/\b(?:docs|lib|tools|tests|scripts|api|public)\/[\w./-]*\.(?:md|js|json|jsonl|sh)\b/g) || [] });
/* Las cifras de una medición que se pasan de su vara. Una vacía también: «sin dato» no es «cero de diferencia». */
const pasadas = (p, m) => (m && PRUEBAS[p] && PRUEBAS[p].acepta ? m.cifras.filter((c) => c.ideal != null && Object.entries(PRUEBAS[p].acepta).some(([k, max]) => c.id.startsWith(k) && (!Number.isFinite(c.valor) || Math.abs(c.valor - c.ideal) > max))) : []);

/* Una vara que no nombra ninguna cifra medida no juzga nada: la prueba «pasa» sin mirar. */
const varasSueltas = (p, m) => (m && PRUEBAS[p] && PRUEBAS[p].acepta ? Object.keys(PRUEBAS[p].acepta).filter((k) => !m.cifras.some((c) => c.id.startsWith(k) && c.ideal != null)) : []);

/* Lo que está mal en el tablero o en la bitácora, como frases. Lista vacía = completo. */
function validar({ T = leer(), L = bitacora(), ops = operaciones(), M = mediciones(), hoy = new Date().toISOString().slice(0, 10) } = {}) {
  const mal = [], ids = new Set(), duenos = new Map(), ordenes = new Map(), lineas = new Map(L.map((x) => [x.id, x])), malas = new Map(L.flatMap((x) => corregidas(x).map((v) => [v, x.id])));
  for (const h of T.herramientas) {
    const q = `«${h.id}»`; if (ids.has(h.id)) mal.push(`${q} está dos veces`); ids.add(h.id);
    if (!T.productos[h.producto]) mal.push(`${q}: el producto ${h.producto} no existe`);
    for (const k of ["nombre", "decide"]) if (!h[k]) mal.push(`${q}: falta «${k}»`);
    if (!ESTADOS.includes(h.estado)) mal.push(`${q}: estado «${h.estado}» desconocido`);
    for (const f of h.codigo) if (!fs.existsSync(path.join(RAIZ, f))) mal.push(`${q}: ${f} ya no existe`);
    for (const p of h.pruebas) { if (!PRUEBAS[p]) mal.push(`${q}: la prueba «${p}» no está en pruebas.js`); else if (!M.some((x) => x.prueba === p)) mal.push(`${q}: la prueba «${p}» no tiene ninguna medición guardada`); }
    if (!h.pruebas.length && !h.por_que_no) mal.push(`${q}: sin prueba y sin decir por qué`);
    if (h.estado === "sin medir" ? h.al || h.dice : !esDia(h.al) || h.al > hoy || !h.dice || !h.fuente) mal.push(`${q}: un estado medido lleva fecha, conclusión y fuente; uno «sin medir», ninguna`);
    if (h.estado !== "sin medir" && h.fuente) {
      const c = citas(h.fuente); if (!c.lineas.length && !c.archivos.length) mal.push(`${q}: la fuente «${h.fuente}» no nombra una línea de la bitácora ni un archivo`);
      if (h.estado === "bien") { const v = c.lineas.map((l) => lineas.get(l)).filter(Boolean), malo = v.find((x) => ["defecto", "mejora"].includes(x.veredicto)); if (malo) mal.push(`${q} dice «bien» y cita «${malo.id}», que dice «${malo.veredicto}»`); else if (!v.some((x) => ["confirmado", "hecho"].includes(x.veredicto))) mal.push(`${q} dice «bien» sin citar una línea de la bitácora que lo confirme`); }
      for (const l of c.lineas) { if (!lineas.has(l)) mal.push(`${q}: la fuente cita «${l}», que no está en la bitácora`); if (malas.has(l)) mal.push(`${q}: la fuente cita «${l}», que «${malas.get(l)}» corrigió`); }
    }
    for (const t of [h.dice, h.fuente, h.siguiente, h.por_que_no, h.gana, h.cuesta]) for (const f of citas(t).archivos) if (!fs.existsSync(path.join(RAIZ, f))) mal.push(`${q}: cita ${f}, que no existe`);
    if (h.estado === "bien") for (const p of h.pruebas) for (const c of pasadas(p, ultima(p, M))) mal.push(`${q} dice «bien», pero en la última medición de «${p}» «${c.que}» dio ${c.valor} y debería ser ${c.ideal}`);
    const van = ["siguiente", "orden", "gana", "cuesta"].filter((k) => h[k] != null && h[k] !== ""); if (van.length && van.length < 4) mal.push(`${q}: lo que sigue, su orden, lo que se gana y lo que cuesta van juntos`);
    if (h.orden != null) { if (ordenes.has(h.orden)) mal.push(`${q}: el orden ${h.orden} ya lo tiene «${ordenes.get(h.orden)}»`); ordenes.set(h.orden, h.id); }
    for (const o of h.ops) { if (!ops.includes(o)) mal.push(`${q}: la operación ${o} no existe`); if (duenos.has(o)) mal.push(`${o} está en «${duenos.get(o)}» y en ${q}`); duenos.set(o, h.id); }
  }
  for (const [o, motivo] of Object.entries(T.internas)) { if (!ops.includes(o)) mal.push(`internas: la operación ${o} no existe`); if (!motivo) mal.push(`internas: ${o} sin motivo`); if (duenos.has(o)) mal.push(`${o} es interna y también de «${duenos.get(o)}»`); duenos.set(o, "internas"); }
  for (const o of ops) if (!duenos.has(o)) mal.push(`la operación ${o} no está en el tablero: ¿a qué herramienta sirve, o por qué es interna?`);
  for (const p of Object.keys(PRUEBAS)) { if (!T.herramientas.some((h) => h.pruebas.includes(p))) mal.push(`la prueba «${p}» no la usa ninguna herramienta`); for (const k of varasSueltas(p, ultima(p, M))) mal.push(`la prueba «${p}» tiene una vara para «${k}», y la última medición no trae una cifra que empiece así con su ideal`); }
  M.forEach((x, i) => { const q = `mediciones, línea ${i + 1}`; if (!PRUEBAS[x.prueba]) mal.push(`${q}: no hay una prueba «${x.prueba}»`); if (!esDia(x.fecha) || x.fecha > hoy) mal.push(`${q}: fecha «${x.fecha}»`); if (!Array.isArray(x.cifras) || !x.cifras.some((c) => Number.isFinite(c.valor))) mal.push(`${q}: no trae ni una cifra`); });
  const vistos = new Set();
  L.forEach((x, i) => { const q = `bitácora, línea ${i + 1}`; if (!x.id || vistos.has(x.id)) mal.push(`${q}: id «${x.id}» vacío o repetido`); for (const v of corregidas(x)) if (!vistos.has(v)) mal.push(`${q}: corrige «${v}», que no está antes`); vistos.add(x.id);
    if (!ids.has(x.herramienta)) mal.push(`${q}: no hay una herramienta «${x.herramienta}»`); if (!VEREDICTOS[x.veredicto]) mal.push(`${q}: veredicto «${x.veredicto}» desconocido`); if (!esDia(x.fecha) || x.fecha > hoy) mal.push(`${q}: fecha «${x.fecha}»`); for (const k of ["pregunta", "resultado", "donde"]) if (!x[k]) mal.push(`${q}: falta «${k}»`); });
  return mal;
}

function enTexto(T = leer(), M = mediciones()) {
  const L = [];
  for (const [n, nombre] of Object.entries(T.productos)) {
    const H = T.herramientas.filter((h) => String(h.producto) === n); if (!H.length) continue; L.push(`\n${n} · ${nombre.toUpperCase()}`);
    for (const h of H) { L.push(`  [${h.estado}] ${h.id} · ${h.nombre}`); if (h.dice) L.push(`      ${h.dice}`); for (const p of h.pruebas) { const u = ultima(p, M); if (u) L.push(`      medido el ${u.fecha} (${p}): ${u.titular}`); } if (!h.pruebas.length) L.push(`      ${h.por_que_no}`); }
  }
  L.push("\nLO QUE SIGUE, EN ORDEN"); for (const h of T.herramientas.filter((x) => x.orden != null).sort((a, b) => a.orden - b.orden)) L.push(`  ${String(h.orden).padStart(2)}. ${h.id} [${h.estado}]: ${h.siguiente}\n      Se gana: ${h.gana}\n      Cuesta: ${h.cuesta}`);
  const c = (e) => T.herramientas.filter((h) => h.estado === e).length; L.unshift(`${T.herramientas.length} herramientas: ${ESTADOS.map((e) => `${c(e)} ${e}`).join(" · ")}`);
  return L.join("\n");
}
function fichaDe(id, T = leer(), M = mediciones(), L = bitacora()) {
  const h = T.herramientas.find((x) => x.id === id); if (!h) throw new Error(`no hay una herramienta «${id}»: ${T.herramientas.map((x) => x.id).join(", ")}`);
  const s = [`${h.nombre}  [${h.estado}${h.al ? `, ${h.al}` : ""}]`, `Decide: ${h.decide}`, `Código: ${h.codigo.join(" · ")}${h.ops.length ? `\nOperaciones: ${h.ops.join(" · ")}` : ""}`,
    `Lo ya decidido sobre ese código: node tests/mapa.js <término>, con ${[...new Set(h.codigo.map((f) => path.basename(f, path.extname(f))))].join(" · ")}`];
  if (h.dice) s.push(`Cómo está: ${h.dice} (${h.fuente})`); if (h.siguiente) s.push(`Lo que sigue (${h.orden}): ${h.siguiente}\n  Se gana: ${h.gana}\n  Cuesta: ${h.cuesta}`); if (h.por_que_no) s.push(`Sin prueba fija: ${h.por_que_no}`);
  for (const p of h.pruebas) { s.push(`\nPrueba «${p}»: ${PRUEBAS[p].pregunta}`); for (const m of M.filter((x) => x.prueba === p).slice(-4)) s.push(`  ${m.fecha}${m.poblacion ? ` · ${m.poblacion}` : ""}${m.corte ? ` · desde ${m.corte}` : ""}: ${m.titular}`);
    /* lo que se sale de la vara, una por una: el total de la opción de ganar tapaba que en menor cuantía se quedaba corta por proceso */
    const fuera = pasadas(p, ultima(p, M)); if (fuera.length) s.push(`  Se sale de lo que se acepta en ${fuera.length} de sus cifras:`, ...fuera.map((c) => `    · ${c.que}: ${co(c.valor, 1)} ${c.unidad}${c.bajo != null ? ` [${co(c.bajo, 1)} a ${co(c.alto, 1)}]` : ""}, y debería ser ${co(c.ideal, 0)}`)); }
  const B = L.filter((x) => x.herramienta === id); s.push(`\nLo que ya se probó (${B.length}):`); for (const x of B) { const c = L.filter((y) => corregidas(y).includes(x.id)).map((y) => y.id); s.push(`  ${x.id} · ${x.fecha} · ${c.length ? `NO USE ESTA CIFRA, la corrigió ${c.join(" y ")}` : x.veredicto}: ${x.pregunta}\n      ${x.resultado} (${x.donde})`); }
  return s.join("\n");
}
module.exports = { leer, bitacora, validar, enTexto, fichaDe, operaciones, pasadas, varasSueltas, citas, esDia, ESTADOS, VEREDICTOS };

if (require.main === module) {
  try {
    const a = process.argv[2];
    if (a === "--validar") { const mal = validar(); console.log(mal.length ? mal.map((x) => `✘ ${x}`).join("\n") : "El tablero está completo."); process.exitCode = mal.length ? 1 : 0; }
    else console.log(a ? fichaDe(a) : enTexto());
  } catch (e) { console.error(e.message); process.exit(2); }
}
