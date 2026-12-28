"use strict";
/* ============================================================================
   tools/investigacion/revision.js · ¿Algo que Detekta da por cierto se venció o cambió por fuera?
   ----------------------------------------------------------------------------
     node tools/investigacion/revision.js             lo que se vence, las fuentes y lo que lleva mucho sin medirse
     node tools/investigacion/revision.js --sin-red   solo lo que no necesita internet

   Nació de dos hallazgos del 27-dic-2026: el salario mínimo de 2026 iba a seguir decidiendo en 2027, y datos.gov.co
   se había llevado a otro conjunto los archivos de 2025 sin que nada avisara. Las dos cosas pasan FUERA del código:
   la suite no puede verlas. Solo lee (el catálogo y el conteo de columnas, nunca un NIT), tarda menos de un minuto
   y termina con código 1 si hay algo que atender. Una fuente que responde vacío NO es una fuente sana: si el conteo
   da cero, si el buscador no encuentra ni el conjunto que ya se usa o si el catálogo viene sin fecha, eso se dice.
   ============================================================================ */
const fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const RAIZ = path.join(__dirname, "..", "..");
const { archivosJs } = require("../../tests/routers.js");
const Anios = require("../../lib/conjuntos_por_anio.js"), { hoyColombia } = require("../../lib/habiles.js");
const { SOCRATA } = require("./datos.js"), { mediciones, PRUEBAS } = require("./medir.js"), tablero = require("./tablero.js");
const PROCESOS = "p6dx-8zbt", DIAS_SIN_CARGA = 30, DIAS_DE_UNA_MEDIDA = 180;

/* LO QUE SE VENCE. `mirar` es el día en que hay que volver a mirarlo, no el día en que deja de servir. Al atenderlo se
   cambia la fecha aquí, en el mismo commit; si todavía no ha salido lo nuevo, se corre un mes.
   Lo que trae su propia fecha no va en esta lista: el salario, los insumos y los dos precios de licitación se leen en `porVencer`. */
const VENCE = [
  { que: "cuántas evaluaciones completas hay para decidir si se da un porcentaje de ganar según el precio", donde: "docs/MEMORIA.md, la regla del 28-oct-2026", mirar: "2026-12-15", como: "Se decide el 31-ene-2027 con 200 procesos de 2026 por modalidad; la parada del 15-dic-2026 no quedó anotada. El número está en Precios («Evaluaciones leídas para saber quién cumplió los requisitos») y no crece si nadie lee documentos: mire si la tarea programada que los lee está encendida" },
  { que: "si los dos precios de licitación siguen acertando a un mes de publicados", donde: "la bitácora, s36", mirar: "2027-01-27", como: "En una carpeta nueva fuera del repositorio: node tools/investigacion/datos.js <carpeta> historico ofertas (cerca de media hora) y node tools/investigacion/medir.js <carpeta> referencia-de-precio --guardar. Solo entran las que cerraron hasta 60 días antes; las primeras de 2027 se ven al renovar la tabla" },
  { que: "umbral de mipyme, el piso de la capacidad de organización", donde: "lib/perfiles.js · UMBRAL_MIPYME_COP", mirar: "2027-01-12", como: "Colombia Compra lo fija por año («Umbrales»); el de 2026 lo anunció el 24-mar-2026" },
  { que: "ley de garantías de las elecciones territoriales de 2027", donde: "lib/dictamen.js · CONTEXTO_PUBLICO, ventana «estimada»", mirar: "2027-05-15", como: "buscar la circular de Colombia Compra con las fechas y poner la fuente" },
  { que: "documento tipo de licitación de transporte y guía de capacidad residual que cita el código", donde: "lib/capacidad.js y lib/salario_minimo.js", mirar: "2027-06-24", como: "leídos el 26-dic-2026 (versión 4, Resolución 465 de 2024; CCE-EICP-GI-22): confirmar que siguen vigentes" },
  { que: "cambio de alcaldes y gobernadores", donde: "lib/dictamen.js · CONTEXTO_PUBLICO", mirar: "2027-12-01", como: "poner el periodo nuevo y las elecciones siguientes" },
];
const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/* LOS DOS PRECIOS DE LICITACIÓN se renuevan a los tres meses del día en que se hizo la tabla (`generado`): lo que se ofrece va
   bajando y una tabla vieja se queda arriba. Ilegible o sin fecha se dice siempre: sin ella, la pantalla vuelve a la cifra única. */
const MESES_DE_LOS_PRECIOS = 3;
const ORDEN_DE_LOS_PRECIOS = "En una carpeta nueva fuera del repositorio: node tools/investigacion/datos.js <carpeta> ofertas historico (cerca de media hora) y node tools/investigacion/dos_precios.js <carpeta> --data, que dice cuánto cambiaron y no escribe si le faltan datos. Después la suite (node tests/e2e.js), y cuéntele al dueño cuánto cambiaron";
function losDosPrecios(t, hoy) {
  const q = "los dos precios de licitación"; if (!t || !tablero.esDia(t.generado)) return { toca: true, dice: `${q}: data/dos_precios_licitacion.json falta, no se puede leer o no dice de qué día es. ${ORDEN_DE_LOS_PRECIOS}` };
  const d = new Date(`${t.generado}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + MESES_DE_LOS_PRECIOS); const cuando = d.toISOString().slice(0, 10), toca = hoy >= cuando;
  return { toca, dice: toca ? `${q}: la tabla es del ${t.generado} y toca renovarla cada ${MESES_DE_LOS_PRECIOS} meses. ${ORDEN_DE_LOS_PRECIOS}` : `${q}: la tabla es del ${t.generado} y se renueva el ${cuando}` };
}

function porVencer({ hoy = hoyColombia(), TABLA = require("../../lib/salario_minimo.js").TABLA, filas = VENCE, base = JSON.parse(fs.readFileSync(path.join(RAIZ, "data/apu_catalogo.json"), "utf8"))._meta.base_precios, precios = require("../../lib/dos_precios_licitacion.js").tabla() } = {}) {
  const y = Number(hoy.slice(0, 4)), falta = !TABLA[y] ? y : hoy.slice(5) >= "12-26" && !TABLA[y + 1] ? y + 1 : null, mal = [], bien = [];
  (falta ? mal : bien).push(falta ? `salario mínimo de ${falta}: falta su fila en lib/salario_minimo.js, con el decreto del salario y el del auxilio leídos en la fuente` : `salario mínimo: hasta ${Math.max(...Object.keys(TABLA))} está en la tabla`);
  const meses = (y - Number(base.slice(0, 4))) * 12 + Number(hoy.slice(5, 7)) - Number(base.slice(5, 7));
  (meses > 6 ? mal : bien).push(`precios de los insumos: base ${base}, ${meses} meses${meses > 6 ? ". Toca actualizarlos (data/apu_catalogo.json)" : ""}`);
  const dos = losDosPrecios(precios, hoy); (dos.toca ? mal : bien).push(dos.dice);
  for (const f of filas) (hoy >= f.mirar ? mal : bien).push(`${f.que}: ${hoy >= f.mirar ? `toca mirarlo (${f.donde}). ${f.como}` : `se mira el ${f.mirar}`}`);
  return { mal, bien };
}

/* ── lo que el código le pide a datos.gov.co ─────────────────────────────── */
const codigo = () => ["lib", "api"].flatMap((d) => archivosJs(d, true)).map((f) => [f, fs.readFileSync(path.join(RAIZ, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1")]);
function conjuntosDelCodigo(C = codigo()) { const m = new Map(); for (const [f, s] of C) for (const x of s.matchAll(/["'`/]((?=[a-z-]*\d)[a-z0-9]{4}-[a-z0-9]{4})(?=["'`.?])/g)) if (!m.has(x[1])) m.set(x[1], f); return m; }
/* Nombres que el código prueba por si algún día existen (lib/proyeccion.js lo dice): hoy ningún conjunto los trae. */
const POR_SI_ACASO = /anticipo|^tipo_de_proceso$/;
/* Cada consulta escrita a mano (`$select`, `$group`) con las columnas que pide, más la del corpus, que va a los procesos. Una
   consulta armada con variables no se ve desde aquí: esas columnas quedan sin revisar. */
function consultasDelCodigo(C = codigo()) {
  const alias = new Set(), Q = C.flatMap(([f, s]) => [...s.matchAll(/["']?\$(?:select|group)["']?: *["`]([^"`]+)["`]|\bSEL = "([^"]+)"/g)].map((x) => ({ archivo: f, columnas: (x[1] || x[2]).split(",").flatMap((parte) => { const [expr, a] = parte.trim().split(/\s+as\s+/i); if (a) alias.add(a); const col = expr.replace(/^\w+\(\s*(?:distinct\s+)?/i, "").replace(/\)+$/, ""); return /^[a-z][a-z0-9_]+$/.test(col) ? [col] : []; }) })));
  for (const q of Q) q.columnas = q.columnas.filter((c) => !alias.has(c));
  return [{ archivo: "lib/proyeccion.js", conjunto: PROCESOS, columnas: require("../../lib/proyeccion.js").CAMPOS.filter((c) => !c.startsWith(":") && !POR_SI_ACASO.test(c)) }, ...Q.filter((q) => q.columnas.length)];
}
/* Una consulta va a UN conjunto: tiene que haber uno que traiga TODAS sus columnas. Buscar cada columna en cualquiera dejaba
   pasar que los procesos perdieran una porque otro conjunto trae otra con el mismo nombre. Si el conjunto está partido por
   años, las trae cada año. → [{ conjunto, columna, archivo }] */
function columnasPerdidas(Q, cat) {
  const por = new Map(cat.map((x) => [x.id, x])), pierde = (q, x) => q.columnas.filter((c) => !x.columnas.includes(c)), sale = new Map();
  for (const q of Q) {
    const mejor = q.conjunto ? por.get(q.conjunto) : [...cat].sort((a, b) => pierde(q, a).length - pierde(q, b).length)[0]; if (!mejor) continue;   // que falte el conjunto entero ya se dijo aparte
    const anios = PARTIDOS.map((P) => [P.C.vivo, ...Object.values(P.C.por_anio)]).find((F) => F.includes(mejor.id)) || [mejor.id];
    for (const id of new Set(anios)) if (por.has(id)) for (const c of pierde(q, por.get(id))) if (!sale.has(`${id} ${c}`)) sale.set(`${id} ${c}`, { conjunto: id, columna: c, archivo: q.archivo });
  }
  return [...sale.values()];
}

/* ── los conjuntos que datos.gov.co parte por años ───────────────────────── */
const PARTIDOS = [
  { que: "archivos de los procesos", C: Anios.ARCHIVOS, nombre: "ARCHIVOS", fecha: "fecha_carga", buscar: "SECOP II Archivos Descarga", es: /SECOP\s*II\b.*Archivos Descarga/i, vistos: ["f8va-cf4m"] },   // hasta 2021: la aplicación no mira tan atrás
  { que: "ofertas", C: Anios.OFERTAS, nombre: "OFERTAS", fecha: "fecha_de_registro", buscar: "SECOP II Ofertas Por Proceso", es: /SECOP\s*II\b.*Ofertas Por Proceso/i, vistos: [] },
];
/* `catalogo`: [{id, nombre}] de la búsqueda; `traen`: {id: {año: ¿hay filas de ese año?}}. */
function partidos(P, catalogo, traen) {
  const desde = Anios.vivoDesde(P.C), mal = [], conocidos = [P.C.vivo, ...Object.values(P.C.por_anio), ...P.vistos];
  if (!catalogo.some((x) => x.id === P.C.vivo)) mal.push(`${P.que}: el buscador de datos.gov.co no encuentra ni el conjunto que ya se usa (${P.C.vivo}); no se sabe si hay uno nuevo`);
  if (traen[P.C.vivo][desde] === false) mal.push(`${P.que}: ${P.C.vivo} ya no trae ${desde}. Falta ese año en lib/conjuntos_por_anio.js (${P.nombre})`);
  for (const [y, id] of Object.entries(P.C.por_anio)) if (traen[id][y] === false) mal.push(`${P.que}: ${id} no trae nada de ${y}; ¿lo movieron?`);
  for (const c of catalogo.filter((x) => P.es.test(x.nombre) && !conocidos.includes(x.id))) mal.push(`${P.que}: hay un conjunto que la aplicación no conoce, ${c.id} «${c.nombre}»`);
  return mal;
}

/* ── con internet ────────────────────────────────────────────────────────── */
const pedir = (url, pares) => new Promise((ok, no) => {
  const a = ["-sS", "-f", "-m", "50", "--retry", "2", "-G", url]; for (const [k, v] of Object.entries(pares)) a.push("--data-urlencode", `${k}=${v}`);
  const h = spawn("curl", a); let t = "", e = ""; h.stdout.on("data", (d) => (t += d)); h.stderr.on("data", (d) => (e += d)); h.on("error", no);
  h.on("close", (c) => { try { if (c) throw new Error(e.trim().slice(0, 160)); ok(JSON.parse(t)); } catch (x) { no(new Error(`${url.replace(/^https:\/\//, "")}: ${x.message}`)); } });
});
const enCatalogo = async (pares) => (await pedir("https://www.datos.gov.co/api/catalog/v1", { domains: "www.datos.gov.co", search_context: "www.datos.gov.co", limit: 100, ...pares })).results.map(({ resource: r }) => ({ id: r.id, nombre: r.name, carga: String(r.data_updated_at || "").slice(0, 10), columnas: r.columns_field_name || [], tipos: r.columns_datatype || [] }));

/* ¿Una columna dejó de llenarse, o dejaron de salir las obras? Dos conteos de las mismas fechas, el de ahora y el de hace un año:
   { n, de: { columna: cuántas filas la traen } }. Un conteo en cero no es «todo igual»: es que no hay con qué comparar. */
function llenado(ahora, antes) {
  const mal = [], pct = (t, c) => t.de[c] / t.n;
  if (!(antes.n > 0)) return [`${PROCESOS}: el conteo de hace un año dio ${antes.n}; no hay con qué comparar`];
  if (!(ahora.n >= antes.n / 2)) mal.push(`${PROCESOS}: ${ahora.n || 0} obras publicadas en dos meses, contra ${antes.n} hace un año`);
  if (ahora.n > 0) for (const c of Object.keys(antes.de)) if (pct(antes, c) >= 0.1 && pct(ahora, c) < pct(antes, c) / 2) mal.push(`${PROCESOS}: ${c} venía llena en el ${Math.round(100 * pct(antes, c))} % de las obras hace un año y hoy en el ${Math.round(100 * pct(ahora, c))} %`);
  return mal;
}
/* SECOP escribe «No Definido» donde no hay dato: contar solo lo que no es nulo daba por llena una columna que no decía nada. */
const HUECOS = ["No Definido", "No definido", "No Definida", "No definida", "No Aplica", "No aplica", "No Adjudicado", "Sin Definir", "ND", "N/A", ""];

async function fuentes({ hoy = hoyColombia() } = {}) {
  const mal = [], bien = [], ids = conjuntosDelCodigo(), Q = consultasDelCodigo(), viejos = new Set(PARTIDOS.flatMap((P) => Object.values(P.C.por_anio)));
  const cat = await enCatalogo({ ids: [...ids.keys()].join(",") }), por = new Map(cat.map((x) => [x.id, x]));
  for (const [id, f] of ids) if (!por.has(id)) mal.push(`${id} ya no está en datos.gov.co (lo usa ${f})`);
  const vivos = cat.filter((x) => !viejos.has(x.id)).sort((a, b) => (a.carga < b.carga ? -1 : 1));
  for (const x of vivos) if (!x.carga) mal.push(`«${x.nombre}» (${x.id}) no dice cuándo se actualizó`); else if (dias(x.carga, hoy) > DIAS_SIN_CARGA) mal.push(`«${x.nombre}» (${x.id}) no se actualiza desde el ${x.carga}`);
  if (vivos.length) bien.push(`${por.size} de ${ids.size} conjuntos responden; el más atrasado es «${vivos[0].nombre}», del ${vivos[0].carga || "(sin fecha)"}`);
  const faltan = columnasPerdidas(Q, cat); for (const x of faltan) mal.push(`${x.conjunto} ya no trae la columna ${x.columna} (la pide ${x.archivo})`);
  if (!faltan.length) bien.push(`las ${Q.length} consultas de la aplicación encuentran sus ${new Set(Q.flatMap((q) => q.columnas)).size} columnas en su conjunto`);
  try { await lasFilas({ hoy, mal, bien, Q, por }); } catch (e) { mal.push(`quedó sin revisar lo demás: ${e.message}`); }   // lo ya encontrado no se pierde
  return { mal, bien };
}
async function lasFilas({ hoy, mal, bien, Q, por }) {
  /* obras publicadas entre hace 75 y hace 15 días, contra las mismas fechas de hace un año */
  const enDia = (n) => new Date(Date.parse(hoy) - n * 864e5).toISOString().slice(0, 10), usadas = new Set(Q.flatMap((q) => q.columnas)), P6 = por.get(PROCESOS) || { columnas: [], tipos: [] }, cols = P6.columnas.map((c, i) => [c, P6.tipos[i]]).filter(([c]) => usadas.has(c) && c !== "tipo_de_contrato");
  const cuenta = ([c, tipo], i) => (tipo === "Text" ? `sum(case(${c} is null or ${c} in (${HUECOS.map((x) => `'${x}'`).join(",")}),0,true,1)) as c${i}` : `count(${c}) as c${i}`);
  const llenas = async (a, b) => { const [r] = await pedir(`${SOCRATA}${PROCESOS}.json`, { $select: ["count(*) as n", ...cols.map(cuenta)].join(","), $where: `tipo_de_contrato='Obra' and fecha_de_publicacion_del between '${a}T00:00:00' and '${b}T23:59:59'` }); return { n: Number(r.n), de: Object.fromEntries(cols.map(([c], i) => [c, Number(r[`c${i}`] || 0)])) }; };
  const tomas = await Promise.all([llenas(enDia(75), enDia(15)), llenas(enDia(440), enDia(380)), ...PARTIDOS.map((P) => enCatalogo({ q: P.buscar, only: "dataset" }))]), [ahora, antes, ...busquedas] = tomas;
  const caidas = llenado(ahora, antes); mal.push(...caidas);
  if (!caidas.length) bien.push(`${cols.length} columnas de los procesos se siguen llenando como hace un año (${ahora.n} obras publicadas contra ${antes.n})`);
  await Promise.all(PARTIDOS.map(async (P, k) => {
    const traen = {}, pregunta = async (id, y, a, b) => { (traen[id] = traen[id] || {})[y] = (await pedir(`${SOCRATA}${id}.json`, { $select: P.fecha, $where: `${P.fecha} between '${y}-${a}T00:00:00' and '${y}-${b}T00:00:00'`, $limit: 1 })).length > 0; };
    await Promise.all([pregunta(P.C.vivo, Anios.vivoDesde(P.C), "01-13", "01-23"), ...Object.entries(P.C.por_anio).map(([y, id]) => pregunta(id, y, "06-08", "06-13"))]);
    const m = partidos(P, busquedas[k], traen); mal.push(...m); if (!m.length) bien.push(`${P.que}: ${P.C.vivo} trae desde ${Anios.vivoDesde(P.C)} y cada año anterior está donde dice la tabla`);
  }));
}

/* ── lo que se midió hace mucho ──────────────────────────────────────────── */
function sinMedir({ hoy = hoyColombia(), M = mediciones(), T = tablero.leer() } = {}) {
  const mal = [], viejo = (f) => dias(f, hoy) > DIAS_DE_UNA_MEDIDA;
  for (const p of Object.keys(PRUEBAS)) { const u = M.filter((x) => x.prueba === p).pop(); if (!u) mal.push(`la prueba «${p}» nunca se guardó`); else if (viejo(u.fecha)) mal.push(`la prueba «${p}» es del ${u.fecha}: vuelva a medir`); }
  for (const h of T.herramientas) if (h.al && viejo(h.al) && !h.pruebas.length) mal.push(`«${h.nombre}» dice «${h.estado}» desde el ${h.al}: vuelva a mirarla`);
  return { mal, bien: mal.length ? [] : [`las ${Object.keys(PRUEBAS).length} pruebas y los estados del tablero tienen menos de ${DIAS_DE_UNA_MEDIDA} días`] };
}

module.exports = { VENCE, porVencer, conjuntosDelCodigo, consultasDelCodigo, columnasPerdidas, llenado, PARTIDOS, partidos, fuentes, sinMedir };

if (require.main === module) (async () => {
  const partes = [["LO QUE SE VENCE", porVencer()], ["LO QUE LLEVA MUCHO SIN MEDIRSE", sinMedir()]]; let sinRed = null;
  if (!process.argv.includes("--sin-red")) try { partes.splice(1, 0, ["LAS FUENTES", await fuentes()]); } catch (e) { sinRed = e.message; }
  for (const [t, { mal, bien }] of partes) console.log(`${t}\n${[...mal.map((x) => `  ✘ ${x}`), ...bien.map((x) => `  · ${x}`)].join("\n")}\n`);
  if (sinRed) console.log(`LAS FUENTES\n  ✘ sin revisar: ${sinRed}\n`);
  const n = partes.reduce((s, [, r]) => s + r.mal.length, 0) + (sinRed ? 1 : 0); console.log(n ? `${n} por atender.` : "Nada por atender."); process.exitCode = n ? 1 : 0;
})();
