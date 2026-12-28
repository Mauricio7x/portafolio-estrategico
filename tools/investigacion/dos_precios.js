"use strict";
/* ============================================================================
   tools/investigacion/dos_precios.js · La tabla de los dos precios de licitación, sacada de los datos abiertos
   ----------------------------------------------------------------------------
     node tools/investigacion/dos_precios.js <carpeta>            la tabla que saldría, su prueba y cuánto cambia frente a la que hay
     node tools/investigacion/dos_precios.js <carpeta> --data     además la escribe en data/dos_precios_licitacion.json
     … --hasta 2026-10-01                                         como si fuera ese día: solo lo adjudicado hasta ahí

   <carpeta> es la de datos.js, con `ofertas` y, para saber cuáles son de interventoría, `historico`. De aquí
   sale el precio que la pantalla muestra en licitación (lo lee lib/dos_precios_licitacion.js). Se renueva cada tres meses, y
   revision.js avisa.

   QUÉ CUENTA. Las licitaciones de obra adjudicadas en los 182 días que terminan en la última adjudicación con centro:
     · si llegaron tres o más ofertas, el CENTRO de cada proceso (la oferta de la mitad, en % del presupuesto; cómo se saca, en
       `ofertasPorProceso` de pruebas.js) y, de todos esos centros, el de la mitad;
     · si llegaron una o dos, lo adjudicado, en % del presupuesto, y de todos, el de la mitad;
     · aparte, lo adjudicado en las que recibieron de tres a cinco: un hecho que se dice al lado, no un tercer precio.
   Cuántas llegaron lo dice SECOP II, no cuántas se encontraron. La que no trae ese número o el día de la adjudicación no entra,
   y se dice cuántas son. Es de todo el país y de seis meses: el porqué, en la bitácora (`s36` y `s37`).

   LA PRUEBA NO MIRA EL FUTURO. Una tabla que se renueva cada tres meses se usa hasta con tres meses de vieja. Por eso cada
   licitación se compara con la que estaba puesta el primer día del trimestre en que cerró, hecha con lo adjudicado hasta el
   día anterior. Es esta misma función y la misma que llama la pantalla (`dosPrecios`), no una copia. Si ese día la tabla no se
   podía publicar, seguía puesta la del trimestre anterior, como pasaría de verdad. Y se dice de cuántas: las que cerraron ese año y
   ya se adjudicaron, se hayan podido comparar o no (`de`). La que la pantalla no cubre (sin el literal «Obra Publica», o de
   interventoría) no se cuenta como probada: el tipo sale del objeto, que viene en `historico` si la carpeta
   lo trae.

   NO ESCRIBE una tabla que la aplicación no aceptaría, ni una que ya nace vieja, ni una a la que le falten las ofertas de lo
   último que cerró: datos.gov.co parte las ofertas por años y las cambia de conjunto, y sin las del año nuevo saldría una
   tabla con fecha de hoy y precios de ayer. Que con tres o más ofertas lo adjudicado se aleje del centro NO la frena (en enero de
   2026 quedaban a más de un punto): la pantalla dice «el centro de las ofertas», que es lo que esto cuenta, y nunca que a ese
   precio se adjudique.
   Ni en pantalla ni en el archivo va un NIT o el nombre de una entidad: solo cuántas son.
   ============================================================================ */
const fs = require("fs"), path = require("path");
const M = require("./metricas.js"), D = require("./datos.js"), { ofertasPorProceso, dia, co } = require("./pruebas.js");
const { dosPrecios, dosCasos, legible, MIN_PROCESOS } = require("../../lib/dos_precios_licitacion.js"), { hoyColombia } = require("../../lib/habiles.js");
const ARCHIVO = path.join(__dirname, "..", "..", "data", "dos_precios_licitacion.json");
const VENTANA_DIAS = 182, VIEJA_DIAS = 30, ULTIMAS = 40;

const enDia = (d) => new Date(d * 864e5).toISOString().slice(0, 10), anioDe = (d) => new Date(d * 864e5).getUTCFullYear();
const trimestre = (d) => { const f = new Date(d * 864e5); return Date.UTC(f.getUTCFullYear(), 3 * Math.floor(f.getUTCMonth() / 3), 1) / 864e5; };
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100), entidades = (F) => new Set(F.map((x) => x.e)).size;
const cuartos = (v) => ({ p25: r2(M.cuantil(v, 0.25)), p50: r2(M.cuantil(v, 0.5)), p75: r2(M.cuantil(v, 0.75)) });
const conCentro = (x) => x.n >= 3 && x.centro != null, conPrecio = (x) => x.pct != null;
/* Las licitaciones que se pueden contar: las que dicen cuántas ofertas llegaron y qué día se adjudicaron. */
const contables = (L) => L.filter((x) => x.m === "licitacion" && x.n >= 1 && x.sale != null);

/* LA TABLA con lo adjudicado hasta el día `al`, incluido. `L` es lo que da `ofertasPorProceso`. null si no hay ni un centro. */
function tablaAl(L, al, ventana = VENTANA_DIAS) {
  const H = contables(L).filter((x) => x.sale <= al), C = H.filter(conCentro); if (!C.length) return null;
  const fin = C.reduce((a, x) => Math.max(a, x.sale), -Infinity), V = H.filter((x) => x.sale > fin - ventana && x.sale <= fin);
  const pocas = V.filter((x) => x.n <= 2), muchas = V.filter((x) => x.n >= 3), centros = muchas.filter(conCentro), pagadas = pocas.filter(conPrecio), adjudicadas = muchas.filter(conPrecio), hastaCinco = muchas.filter((x) => x.n <= 5);
  return {
    formato: 1, modalidad: "licitacion", adjudicadas_desde: enDia(fin - ventana + 1), adjudicadas_hasta: enDia(fin), adjudicadas: V.length,
    una_o_dos: { procesos: pocas.length, con_una: pocas.filter((x) => x.n === 1).length, con_precio: pagadas.length, adjudicado_pct: cuartos(pagadas.map((x) => x.pct)) },
    tres_o_mas: { procesos: muchas.length, con_centro: centros.length, entidades: entidades(centros), ofertas: cuartos(muchas.map((x) => x.n)), centro_pct: cuartos(centros.map((x) => x.centro)), con_precio: adjudicadas.length, adjudicado_pct: cuartos(adjudicadas.map((x) => x.pct)) },
    tres_a_cinco: { procesos: hastaCinco.length, con_precio: hastaCinco.filter(conPrecio).length, adjudicado_pct: cuartos(hastaCinco.filter(conPrecio).map((x) => x.pct)) },
  };
}
/* LA TABLA QUE ESTABA PUESTA un día: la hecha el primer día de su trimestre o, si esa no se podía publicar, la última que sí. */
function puestaEl(L, ventana = VENTANA_DIAS) {
  const hechas = new Map(), hecha = (h) => { if (!hechas.has(h)) { const t = tablaAl(L, h - 1, ventana); hechas.set(h, legible(t && { ...t, generado: enDia(h) })); } return hechas.get(h); };
  return (d) => { let h = trimestre(d); for (let i = 0; i < 4; i++, h = trimestre(h - 1)) if (hecha(h)) return hecha(h); return null; };
}

/* Cada licitación que cerró entre `desde` y antes de `hasta` y ya se adjudicó, con lo que la pantalla le habría dicho y lo que pasó:
   el centro de las ofertas si llegaron tres o más, y lo adjudicado si llegaron una o dos. `dice` es null si la pantalla no daba los
   dos precios: la que SECOP II no publica como de obra pública, o la de interventoría. La regla es la de la
   aplicación, con la modalidad y el tipo de cada proceso: escribir «obra» aquí probaba licitaciones que la pantalla no cubre. */
function contraLaPuesta(L, desde, hasta) {
  const puesta = puestaEl(L);
  return L.filter((x) => x.m === "licitacion" && x.n >= 1 && x.rec >= desde && x.rec < hasta).map((x) => {
    const pocas = x.n <= 2, p = dosPrecios({ modalidad: x.modalidad, tipo_trabajo: x.tipo, presupuesto_oficial: x.pb }, { tabla: puesta(x.rec) });
    return { id: x.id, e: x.e, n: x.n, casos: dosCasos({ modalidad: x.modalidad, tipo_trabajo: x.tipo }, { tabla: puesta(x.rec) }), pocas, real: pocas ? x.pct : x.centro, dice: p ? (pocas ? p.pocas : p.muchas).pct : null };
  });
}

/* Lo que «Probabilidad de ganar» habría dicho en cada una (los dos casos) contra las ofertas que llegaron. `en_el_rango` debe
   andar por la mitad: «suelen ser entre» son los cuartiles. */
function loQueLlego(T) {
  const C = T.filter((f) => f.casos), B = C.filter((f) => !f.pocas); if (!B.length) return null;
  const cien = (k, de) => Math.round((1000 * k) / de) / 10;
  return { procesos: C.length, pocas_dijo: r2(M.media(C.map((f) => f.casos.de_cada_100_pocas))), pocas_paso: cien(C.length - B.length, C.length),
    en_el_rango: cien(B.filter((f) => f.n >= f.casos.desde && f.n <= f.casos.hasta).length, B.length),
    una_de_cada_dijo: r2(M.media(B.map((f) => f.casos.una_de_cada))), una_de_cada_paso: r2(M.mediana(B.map((f) => f.n))) };
}

/* LA PRUEBA que va con la tabla: las que cerraron en el año del corte y ya se adjudicaron (las que siguen sin adjudicar no se bajan);
   si apenas empieza y son pocas, las del año anterior. */
function prueba(L, al) {
  const lado = (T) => { const C = T.filter((f) => f.real != null && f.dice != null), d = C.map((f) => Math.abs(f.dice - f.real)); return { procesos: C.length, de: T.length, entidades: entidades(C), error_tipico: r2(M.mediana(d)), error_medio: r2(M.media(d)), nueve_de_diez: r2(M.cuantil(d, 0.9)) }; };
  for (const y of [anioDe(al), anioDe(al) - 1]) {
    const T = contraLaPuesta(L, dia(`${y}-01-01`), dia(`${y + 1}-01-01`)), tres_o_mas = lado(T.filter((f) => !f.pocas)), una_o_dos = lado(T.filter((f) => f.pocas)), llegan = loQueLlego(T);
    if (tres_o_mas.procesos >= MIN_PROCESOS && una_o_dos.procesos >= MIN_PROCESOS) return { anio: y, como: `cada licitación que cerró en ${y} y ya se adjudicó, contra la tabla que habría estado puesta al empezar el trimestre en que cerró. «de» son todas esas, se hayan podido comparar o no`, tres_o_mas, una_o_dos, ...(llegan ? { llegan } : {}) };
  }
  return null;
}

/* El archivo entero, listo para escribir. `recibo` es el de datos.js: de ahí salen los días en que se bajó. */
function armar(L, { al, recibo, hoy }) {
  const t = tablaAl(L, al); if (!t) return null;
  const { formato, modalidad, ...cuerpo } = t, V = contables(L).filter((x) => conCentro(x) && x.sale >= dia(t.adjudicadas_desde) && x.sale <= dia(t.adjudicadas_hasta)), de = [...new Set(V.flatMap((x) => x.conjuntos))].sort();
  return {
    formato,
    que_es: "Licitaciones de obra adjudicadas: a cuánto se adjudica, en % del presupuesto oficial, según cuántas ofertas llegaron. Con tres o más, la mediana del centro de las ofertas de cada proceso; con una o dos, y aparte con tres a cinco, la mediana de lo adjudicado. Conteos y porcentajes, ningún proceso ni entidad con nombre. La lee lib/dos_precios_licitacion.js.",
    modalidad, generado: hoy, fuente: `datos.gov.co · p6dx-8zbt (procesos) y ${de.join(" y ")} (ofertas), bajados el ${recibo.bajado.join(" y el ")}`,
    generador: "node tools/investigacion/dos_precios.js <carpeta> --data", ...cuerpo, prueba: prueba(L, al),
  };
}

/* ¿Por qué no se puede publicar? Una frase, o null si se puede. */
function porQueNo(t, L, { hoy, hay = null } = {}) {
  if (!t) return "no hay ni una licitación con sus ofertas publicadas";
  // una sola fecha mal digitada corre la ventana entera, y la pantalla diría «adjudicadas entre … y» un día que no ha llegado
  if (t.adjudicadas_hasta > hoy) return `trae una adjudicación con fecha del ${t.adjudicadas_hasta}, que todavía no llega: en SECOP II quedó mal digitada. Vuelva a correrlo con --hasta ${hoy}, que la deja por fuera`;
  if (!legible(t)) { const a = t.una_o_dos.con_precio, b = t.tres_o_mas.con_centro; return Math.min(a, b) < MIN_PROCESOS ? `hay pocos casos (con una o dos ofertas, ${a}; con tres o más, ${b}) y hacen falta ${MIN_PROCESOS} de cada uno. Siga con la tabla que hay y vuelva a intentarlo en un mes` : "la aplicación no la aceptaría (lib/dos_precios_licitacion.js · legible)"; }
  if (!dosCasos({ modalidad: "Licitación pública Obra Publica" }, { tabla: t })) return "no dice cuántas ofertas llegan, y la opción de ganar volvería al porcentaje de antes (lib/dos_precios_licitacion.js · casosDe)";
  // sin el tipo, una interventoría se contaría como probada; el nombre viene con las ofertas y «historico» trae la descripción
  // (una suelta que falte en «historico», bajado otro día, no la frena: `enTexto` dice cuántas)
  const delAnio = t.prueba ? contables(L).filter((x) => anioDe(x.rec) === t.prueba.anio) : [];
  if (delAnio.filter((x) => x.tipo == null).length > delAnio.length / 20) return "no se sabe el tipo de trabajo de muchas, y una interventoría pasaría por probada: baje también «historico» en la misma carpeta (node tools/investigacion/datos.js <carpeta> historico)";
  if (!t.prueba) return `no hay ${MIN_PROCESOS} licitaciones de cada clase para probarla`;
  const atraso = dia(hoy) - dia(t.adjudicadas_hasta); if (atraso > VIEJA_DIAS) return `lo último que trae es del ${t.adjudicadas_hasta}, hace ${atraso} días. Baje «ofertas» otra vez en una carpeta nueva`;
  if (hay && t.adjudicadas_hasta < hay.adjudicadas_hasta) return `la que hay llega hasta el ${hay.adjudicadas_hasta} y esta, solo hasta el ${t.adjudicadas_hasta}`;
  const U = contables(L).filter((x) => x.n >= 3 && x.sale <= dia(t.adjudicadas_hasta)).sort((a, b) => b.rec - a.rec).slice(0, ULTIMAS), con = U.filter(conCentro).length;
  if (con < ULTIMAS / 4) return `de las ${U.length} últimas en cerrar con tres o más ofertas, solo ${con} traen las ofertas: datos.gov.co pudo haberlas pasado a otro conjunto (corra revision.js)`;
  return null;
}

/* Cuánto cambia frente a la que hay, en palabras. */
function cambio(t, hay) {
  if (!hay) return "No hay una tabla puesta con qué comparar.";
  const parte = (que, a, b, d, u) => `${que} ${a === b ? `sigue en ${co(b, d)}${u}` : `${b > a ? "sube" : "baja"} de ${co(a, d)} a ${co(b, d)}${u}`}`, cien = (x) => Math.round((100 * x.una_o_dos.procesos) / x.adjudicadas);
  const igual = (...k) => k.every((c) => JSON.stringify(t[c]) === JSON.stringify(hay[c])), laTabla = igual("adjudicadas_desde", "adjudicadas_hasta", "adjudicadas", "una_o_dos", "tres_o_mas", "tres_a_cinco");
  return `Frente a la que hay (del ${hay.generado}, con lo adjudicado hasta el ${hay.adjudicadas_hasta}): ${laTabla ? `es la misma, cifra por cifra${igual("prueba") ? "" : "; cambia algo de la prueba"}`
    : [parte("con tres o más ofertas", hay.tres_o_mas.centro_pct.p50, t.tres_o_mas.centro_pct.p50, 2, " %"), parte("con una o dos", hay.una_o_dos.adjudicado_pct.p50, t.una_o_dos.adjudicado_pct.p50, 2, " %"), parte("a las que llegan una o dos,", cien(hay), cien(t), 0, " de cada 100")].join("; ")}.`;
}

function enTexto(t, L) {
  const a = t.una_o_dos, b = t.tres_o_mas, z = t.tres_a_cinco, p = t.prueba, cien = (x) => Math.round((100 * x.procesos) / t.adjudicadas), tres = (x) => `${co(x.p50, 2)} % [la mitad central, de ${co(x.p25, 2)} a ${co(x.p75, 2)}]`, lado = (q, x) => `  ${q}: ${x.procesos} de las ${x.de} que cerraron y ya se adjudicaron, de ${x.entidades} entidades. La mitad queda a ${co(x.error_tipico, 2)} puntos o menos; nueve de cada diez, a ${co(x.nueve_de_diez, 2)} o menos; el promedio, ${co(x.error_medio, 2)}`;
  const T = L.filter((x) => x.m === "licitacion"), sinN = T.filter((x) => !(x.n >= 1)).length, sinDia = T.filter((x) => x.n >= 1 && x.sale == null).length, sinTipo = p ? contables(L).filter((x) => x.tipo == null && anioDe(x.rec) === p.anio).length : 0;
  return [`${t.adjudicadas} licitaciones de obra adjudicadas entre el ${t.adjudicadas_desde} y el ${t.adjudicadas_hasta} (${t.fuente})`,
    `  con tres o más ofertas: ${b.procesos}. El centro de las ofertas, ${tres(b.centro_pct)}, en las ${b.con_centro} que publicaron tres o más entre el 70 y el 100 % del presupuesto, de ${b.entidades} entidades. Lo adjudicado, ${tres(b.adjudicado_pct)}, en ${b.con_precio}`,
    `  Cuando llegan tres o más, son ${co(b.ofertas.p50, 1)} en el caso típico [la mitad central, de ${co(b.ofertas.p25, 1)} a ${co(b.ofertas.p75, 1)}]`,
    `  con una o dos: ${a.procesos}, ${cien(a)} de cada 100. Lo adjudicado, ${tres(a.adjudicado_pct)}, en ${a.con_precio}`,
    `  con tres a cinco: ${z.procesos}, ${cien(z)} de cada 100. Lo adjudicado, ${tres(z.adjudicado_pct)}, en ${z.con_precio}. Es un hecho que se dice al lado, no un tercer precio`,
    ...(p ? [`Probada con las que cerraron en ${p.anio} y ya se adjudicaron, cada una contra la tabla que estaba puesta al empezar su trimestre:`, lado("tres o más", p.tres_o_mas), lado("una o dos", p.una_o_dos),
      ...(p.llegan ? [`  cuántas llegan, en ${p.llegan.procesos}: una o dos, dijo ${co(p.llegan.pocas_dijo, 1)} de cada 100 y pasó ${co(p.llegan.pocas_paso, 1)}. Con tres o más, dentro del rango cayeron ${co(p.llegan.en_el_rango, 1)} de cada 100 (debe andar por la mitad); dijo 1 de cada ${co(p.llegan.una_de_cada_dijo, 1)} y fue 1 de cada ${co(p.llegan.una_de_cada_paso, 1)}`] : [])] : []),
    `De las ${T.length} licitaciones bajadas (desde 2020) no se cuentan ${sinN} sin el número de ofertas y ${sinDia} sin el día de la adjudicación.`,
    ...(sinTipo ? [`De ${sinTipo} de las que cerraron en ${p.anio} no se sabe el tipo de trabajo (no salen en «historico», o no está en la carpeta): las de interventoría se contaron como probadas, y a esas la pantalla no les da los dos precios.`] : [])].join("\n");
}

module.exports = { trimestre, tablaAl, puestaEl, contraLaPuesta, loQueLlego, prueba, armar, porQueNo, cambio, enTexto };

if (require.main === module) try {
  const a = process.argv.slice(2), marca = (n) => { const i = a.indexOf(n); if (i < 0) return false; a.splice(i, 1); return true; }, opcion = (n) => { const i = a.indexOf(n); return i < 0 ? null : a.splice(i, 2)[1] || ""; };
  const escribir = marca("--data"), hasta = opcion("--hasta"), [carpeta] = a, hoy = hoyColombia();
  if (!carpeta || a.length > 1 || carpeta.startsWith("--")) throw new Error("node tools/investigacion/dos_precios.js <carpeta de datos.js, con «ofertas»> [--data] [--hasta AAAA-MM-DD]");
  if (hasta != null && !(/^\d{4}-\d{2}-\d{2}$/.test(hasta) && Number.isFinite(dia(hasta)) && enDia(dia(hasta)) === hasta)) throw new Error("--hasta AAAA-MM-DD");
  const e = D.estado(carpeta, "ofertas"); if (!e.ok) throw new Error(`«ofertas»: ${e.porque}. Se baja con node tools/investigacion/datos.js <carpeta> ofertas`);
  /* con --hasta, solo lo que ya se sabía ese día: la que no dice cuándo se adjudicó no se puede ubicar y sale */
  const todas = ofertasPorProceso(carpeta), al = hasta ? dia(hasta) : Infinity, L = hasta ? todas.filter((x) => x.sale != null && x.sale <= al) : todas;
  const ultima = contables(L).filter(conCentro).reduce((m, x) => Math.max(m, x.sale), -Infinity), t = Number.isFinite(ultima) ? armar(L, { al: ultima, recibo: e.recibo, hoy }) : null;
  let hay = null; try { hay = legible(JSON.parse(fs.readFileSync(ARCHIVO, "utf8"))); } catch { /* no hay, o no se puede leer: es «sin tabla» */ }
  const texto = `${JSON.stringify(t, null, 1)}\n`, no = porQueNo(JSON.parse(texto), L, { hoy, hay }); if (t) console.log(`${enTexto(t, L)}\n${cambio(t, hay)}`);
  if (no) { console.log(`${escribir ? "NO SE ESCRIBIÓ" : "Con --data no se escribiría"}: ${no}.`); process.exitCode = escribir ? 1 : 0; }
  else if (!escribir) console.log("No se escribió nada. Con --data se escribe en data/dos_precios_licitacion.json.");
  else {
    fs.writeFileSync(ARCHIVO, texto);
    console.log("Escrita en data/dos_precios_licitacion.json. Falta correr la suite (node tests/e2e.js) y decirle al dueño cuánto cambió.");
  }
} catch (x) { console.error(x.message); process.exitCode = 2; }
