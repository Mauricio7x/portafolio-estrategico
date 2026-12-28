"use strict";
/* ============================================================================
   tools/investigacion/medir.js · Una orden para saber si lo que Detekta afirma sigue siendo cierto
   ----------------------------------------------------------------------------
     node tools/investigacion/medir.js                        las pruebas que hay y su última cifra guardada
     node tools/investigacion/medir.js -                      solo las que no necesitan datos (segundos)
     node tools/investigacion/medir.js <carpeta>              todas las que se puedan con lo bajado en esa carpeta
     node tools/investigacion/medir.js <carpeta> calendario   solo esa (o esas)
     … --corte 2026-01-01        aprende con lo anterior y prueba con lo posterior (sin decirlo, el de la última guardada)
     … --meses 24                con cuántos meses aprende (sin decirlo, los de la última guardada)
     … --guardar                 agrega las cifras a mediciones.jsonl (solo se agrega, nunca se corrige una línea)

   Compara siempre con la última medición guardada de la misma prueba, y solo si se midió igual: con otro corte, otros meses u
   otro período bajado no se dice «mejoró» ni «empeoró», se dice que no es comparable (con otro corte salían tres «empeoró» falsos).
   Con LA MISMA descarga, los casos tienen que ser los mismos: si una cifra pasa a mirar más o menos casos, lo que cambió es a
   quién mide, y una que «mejora» por dejar de mirar los difíciles es la peor de todas. Sale «ya no mira los mismos casos», en rojo.
   «Mejoró» y «empeoró» se dicen solo si cada valor queda por fuera del rango del otro: lo demás es ruido y se dice
   «igual». Una cifra que antes salía y ahora no, tampoco es «igual»: «se perdió».
   Código 1: algo empeoró o se perdió. Código 2: no se pudo medir lo que se pidió. No escribe en ningún servicio.
   ============================================================================ */
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const B = require("./bancada.js"), D = require("./datos.js"), { PRUEBAS, co } = require("./pruebas.js");
const DIA = 864e5;
const ARCHIVO = path.join(__dirname, "mediciones.jsonl");

const leerLineas = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const mediciones = () => leerLineas(ARCHIVO);
const ultima = (prueba, M = mediciones()) => M.filter((x) => x.prueba === prueba).pop() || null;
const hace12Meses = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 12); return d.toISOString().slice(0, 10); };
const versionDelArbol = () => { try { const g = (...a) => execFileSync("git", ["-C", __dirname, ...a], { encoding: "utf8" }).trim(); return g("rev-parse", "--short", "HEAD") + (g("status", "--porcelain", "--", "../../lib", "../../public", "../../api") ? " con cambios sin guardar" : ""); } catch { return null; } };

/* Una cifra nueva frente a la guardada. Cada una trae cómo se juzga: su rango; una `tolerancia`, si no puede tenerlo; o es un
   conteo exacto (casos, días, pesos). Una sin nada de eso salía siempre «igual», aunque la cobertura cayera de 93 a 35. */
const EXACTA = /^(casos|días|pesos)$/;
function comparar(antes, ahora) {
  const hay = (c) => !!c && Number.isFinite(c.valor); if (!hay(antes)) return hay(ahora) ? "nueva" : "sin dato"; if (!hay(ahora)) return "se perdió";
  const lejos = (c) => c.valor - (ahora.ideal ?? 0), rango = (c) => c.bajo != null && c.alto != null, d = Math.abs(ahora.valor - antes.valor);
  if (ahora.pocas) return "muy pocos casos para juzgarla";
  const distinta = EXACTA.test(ahora.unidad) ? d > 0.01 : rango(antes) && rango(ahora) ? (ahora.valor < antes.bajo || ahora.valor > antes.alto) && (antes.valor < ahora.bajo || antes.valor > ahora.alto) : ahora.tolerancia != null ? d > ahora.tolerancia : null;
  if (distinta == null) return "sin rango para juzgarla"; if (!distinta) return "igual"; if (ahora.ideal == null) return "cambió";
  // de anunciar de menos a anunciar de más no es «mejoró» aunque quede un poco más cerca: es otro error
  if (lejos(antes) * lejos(ahora) < 0 && rango(ahora) && (ahora.bajo > ahora.ideal || ahora.alto < ahora.ideal)) return "se pasó al otro lado";
  return Math.abs(lejos(ahora)) < Math.abs(lejos(antes)) ? "mejoró" : "empeoró";
}
const OTROS_CASOS = "ya no mira los mismos casos";
const MALAS = new Set(["empeoró", "se perdió", "se pasó al otro lado", "sin rango para juzgarla", OTROS_CASOS]);
/* ¿Se midieron igual? null, o en qué se diferencian. */
const distintoDe = (antes, m) => { const q = ["corte", "meses", "poblacion", "ventana"].filter((k) => (antes[k] ?? null) !== (m[k] ?? null)); return q.length ? q.map((k) => `${{ corte: "el corte", meses: "los meses con que aprende", poblacion: "la población", ventana: "el período bajado" }[k]} (${antes[k] ?? "—"})`).join(", ") : null; };
const mismaDescarga = (antes, m) => JSON.stringify(antes.datos || {}) === JSON.stringify(m.datos || {});

/* Leer y construir es lo que tarda: las pruebas de una misma corrida comparten las filas y los índices. */
const guardado = new Map(), unaVez = (k, f) => { if (!guardado.has(k)) guardado.set(k, f()); return guardado.get(k); };
const indicesDe = (filas, k, corte, meses, hasta) => unaVez(`${k}|${corte}|${meses}|${hasta}`, async () => {
  const p = B.partir(filas, corte, meses, hasta), obra = p.despues.filter(B.esObra); if (!p.antes.length || !obra.length) throw new Error(`con el corte ${corte} no hay filas ${p.antes.length ? "de obra para probar" : "para aprender"}`);
  return { antes: p.antes, despues: obra, todos: p.despues, x: await B.construir(p.antes) }; // aprende con todos los contratos, como la aplicación, y se prueba en obra
});
const POBLACION = "obra, con el índice de todos los contratos";

async function correr(prueba, { carpeta = null, corte = null, meses = null, M = mediciones() } = {}) {
  const p = PRUEBAS[prueba]; if (!p) throw new Error(`no hay una prueba «${prueba}»: ${Object.keys(PRUEBAS).join(", ")}`);
  const u = ultima(prueba, M), datos = {}, c = { carpeta, filas: null, indices: null }; corte = corte || (u && u.corte) || hace12Meses(); meses = meses || (u && u.meses) || 24; let hasta = null;
  for (const n of p.necesita) { const e = carpeta ? D.estado(carpeta, n) : { ok: false, porque: "no está" }; if (!e.ok) return { prueba, falta: n, porque: e.porque }; datos[n] = { bajado: e.recibo.bajado, filas: e.recibo.filas, ...(e.recibo.desde ? { desde: e.recibo.desde } : {}) }; }
  const conIndice = p.necesita.includes("historico"); if (conIndice) {
    const aprende = B.partir([], corte, meses).desde, desde = datos.historico.desde; if (desde && desde > aprende) throw new Error(`«historico» se bajó desde el ${desde}, y para aprender con los ${meses} meses anteriores al ${corte} hace falta desde el ${aprende}: con menos, la cifra sale mal y parece buena`);
    hasta = new Date(Date.parse(datos.historico.bajado[0]) - B.MADURAN_DIAS * DIA).toISOString().slice(0, 10);
    const k = path.join(carpeta, "historico"); c.filas = unaVez(k, () => B.leer(carpeta, "historico")); c.indices = () => indicesDe(c.filas, k, corte, meses, hasta);
  }
  /* sin índice no hay corte que fije el período: lo fija lo que se bajó (en noviembre entra el alumbrado navideño; con dos años de más, dos festivos de más) */
  const ventana = conIndice ? null : p.necesita.filter((n) => datos[n].desde).map((n) => `${n} desde el ${datos[n].desde}${D.CONJUNTOS[n].dias ? ` hasta el ${datos[n].bajado[datos[n].bajado.length - 1]}` : ""}`).join(", ") || null;
  const r = await p.medir({ ...c, corte, hasta, meses }); vale(prueba, p, r);
  return { fecha: new Date().toISOString().slice(0, 10), prueba, poblacion: conIndice ? POBLACION : null, corte: conIndice ? corte : null, hasta, meses: conIndice ? meses : null, ...(ventana ? { ventana } : {}), version: versionDelArbol(), datos, ...r };
}
/* Una prueba que no vio casos no «pasa»: dio cero diferencias porque no comparó nada. */
function vale(prueba, p, r) {
  const n = r.cifras.length ? r.cifras[0].n : 0; if (!(n >= p.casos)) throw new Error(`«${prueba}» solo vio ${n || 0} casos y necesita al menos ${p.casos}: eso no es una medición. ¿Cambió la función que prueba, o el conjunto de datos?`);
  const mala = r.cifras.find((c) => !EXACTA.test(c.unidad) && c.bajo == null && c.tolerancia == null && Number.isFinite(c.valor) && c.n > 0 && !c.pocas); if (mala) throw new Error(`«${prueba}»: la cifra «${mala.id}» no trae rango ni tolerancia, y sin eso nunca se sabría si empeoró`);
}

function enTexto(m, antes) {
  const otra = antes ? distintoDe(antes, m) : null, misma = !!antes && !otra && mismaDescarga(antes, m), L = [`${m.prueba}${m.poblacion ? ` · ${m.poblacion}` : ""}${m.corte ? ` · cierres desde ${m.corte}${m.hasta ? ` hasta ${m.hasta}` : ""}` : ""}`, `  ${m.titular}`]; let empeoro = false;
  if (otra) L.push(`  (la última guardada, del ${antes.fecha}, no es comparable: cambió ${otra})`);
  for (const c of m.cifras) { const a = !otra && antes && antes.cifras.find((x) => x.id === c.id), v = a && misma && Number.isFinite(a.n) && Math.abs(c.n - a.n) > 0.02 * a.n ? `${OTROS_CASOS} (eran ${a.n})` : comparar(a || null, c); if (a && (MALAS.has(v) || v.startsWith(OTROS_CASOS))) empeoro = true; const d = c.unidad === "casos" || c.unidad === "días" ? 0 : c.unidad === "%" ? 1 : 2;
    L.push(`  · ${c.que}: ${co(c.valor, d)} ${c.unidad}${c.bajo != null ? ` [${co(c.bajo, d)} a ${co(c.alto, d)}]` : ""} (n = ${c.n})${a ? ` · antes ${co(a.valor, d)} (${antes.fecha}): ${v}` : ""}`); }
  if (!otra && antes) for (const a of antes.cifras) if (!m.cifras.some((c) => c.id === a.id)) { empeoro = true; L.push(`  · ${a.que}: antes ${co(a.valor, 2)} (${antes.fecha}) y ahora no salió: se perdió`); }
  if (m.ejemplos && m.ejemplos.length) L.push("  Para leer uno por uno (no se guardan):", ...m.ejemplos.map((e) => `    ${e}`));
  return { texto: L.join("\n"), empeoro };
}

module.exports = { PRUEBAS, POBLACION, mediciones, ultima, comparar, distintoDe, vale, enTexto, correr, leerLineas, ARCHIVO, EXACTA };

if (require.main === module) (async () => {
  const a = process.argv.slice(2), opcion = (n) => { const i = a.indexOf(n); return i < 0 ? undefined : a.splice(i, 2)[1]; }, marca = (n) => { const i = a.indexOf(n); if (i < 0) return false; a.splice(i, 1); return true; };
  const corte = opcion("--corte"), meses = opcion("--meses"), guardar = marca("--guardar"), [carpeta, ...pedidas] = a, M = mediciones(), rara = a.find((x) => x.startsWith("--"));
  if (rara) throw new Error(`no hay una opción «${rara}»`);
  if (corte && !/^\d{4}-\d{2}-\d{2}$/.test(corte)) throw new Error("--corte AAAA-MM-DD");
  if (meses && !(Number(meses) >= 1)) throw new Error("--meses 24");
  if (!carpeta) { for (const [k, p] of Object.entries(PRUEBAS)) { const u = ultima(k, M); console.log(`${k}\n   ${p.pregunta}\n   ${u ? `${u.fecha}: ${u.titular}` : "sin medir"}\n   necesita: ${p.necesita.join(", ") || "nada"}`); } return; }
  const dir = carpeta === "-" ? null : path.resolve(carpeta); if (dir && !fs.existsSync(dir)) throw new Error(`no existe la carpeta ${dir}`);
  const quieren = pedidas.length ? pedidas : Object.keys(PRUEBAS).filter((k) => dir || !PRUEBAS[k].necesita.length); let mal = false; const sin = [];
  for (const k of quieren) {
    const t = Date.now(), m = await correr(k, { carpeta: dir, corte, meses: meses ? Number(meses) : null, M }); if (m.falta) { sin.push(`${k} («${m.falta}»: ${m.porque})`); continue; }
    const r = enTexto(m, ultima(k, M)); mal = mal || r.empeoro; console.log(`${r.texto}\n  (${Math.round((Date.now() - t) / 1000)} s)\n`); if (guardar) fs.appendFileSync(ARCHIVO, `${JSON.stringify({ ...m, ejemplos: undefined })}\n`);
  }
  if (sin.length) console.log(`Sin medir: ${sin.join(" · ")}. Se bajan con node tools/investigacion/datos.js <carpeta> <conjunto>.`);
  process.exitCode = pedidas.length && sin.length ? 2 : mal ? 1 : 0;
})().catch((e) => { console.error(e.message); process.exit(2); });
