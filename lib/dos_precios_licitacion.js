"use strict";
/* ============================================================================
   lib/dos_precios_licitacion · En licitación de obra, dos precios de referencia según cuántas ofertas lleguen
   ----------------------------------------------------------------------------
   Para qué existe (28-dic-2026, decisión del dueño): hasta hoy la pantalla daba UN precio en licitación,
   «el precio al que se suele adjudicar aquí»: el presupuesto menos la baja histórica de la entidad. Esa
   cifra junta procesos con pocas y con muchas ofertas, y son dos mundos: con una o dos se adjudica casi por
   el presupuesto; con tres o más, el puntaje premia quedar cerca del centro de lo que ofrecieron todos.
   Medido en las licitaciones de obra que cerraron en 2026 y ya se adjudicaron: con tres o más ofertas, la cifra
   única quedaba a más de cuatro puntos del centro en el caso típico; la de esta tabla, a menos de uno.

   Qué es cada cifra, y ninguna se escribe a mano (`data/dos_precios_licitacion.json`):
     · con tres o más ofertas: la mediana del CENTRO de las ofertas (en cada proceso, la oferta de la mitad), en % del
       presupuesto. Las pantallas dicen «el centro de las ofertas» y NUNCA «se suele adjudicar»: que la mediana de lo
       adjudicado caiga hoy en el mismo sitio lo hacen los procesos con muchas ofertas, que son los más. Con menos de
       diez, quien gana suele ofrecer más que el centro (lo tumbó la revisión adversaria del 28-dic-2026);
     · con una o dos: la mediana de lo ADJUDICADO, en % del presupuesto;
     · de tres a cinco (`tres_a_cinco`): va contado al lado y NO es un tercer precio. Con tan pocas se adjudica cerca
       del 98 %, y así fue los cinco años de 2022 a 2026: callarlo dejaría creer que siempre hay que llegar al centro.
   La regenera `node tools/investigacion/dos_precios.js <carpeta> --data`; `tools/investigacion/revision.js` avisa
   cuándo toca (cada tres meses: el centro bajó siete décimas en 2025 y otras siete en 2026, y una foto vieja envejece).
   Sin renovar NO se apaga sola: la cifra única a la que se volvería es peor, y la nota dice siempre de qué fechas es.

   Reglas que no hay que deshacer:
     · solo si SECOP II la PUBLICA como licitación de obra pública: el literal de la modalidad, «Licitación pública Obra
       Publica». El tipo que se lee del objeto (`tipo_trabajo`) es la regla del FILTRO, «ante la duda, obra»: sirve para
       no esconder un proceso y no para ponerle precio. Con ella, a 76 de las 1.012 licitaciones de 2026 que la lista llama
       obra (aseo, alumbrado público, concesiones) les salía el precio de las obras, y ahí se adjudica casi al 100 %
       aunque lleguen muchas ofertas: seis puntos menos que nadie les había medido. Con el literal, ninguna. Las 7 obras
       de 953 que no lo traen siguen con el precio único de antes: en
       precios el error caro es el falso positivo;
     · el literal viaja en la fila, en el borrador y en la foto de Mis procesos, y por eso todas las pantallas responden lo
       mismo. El tipo no: leído solo del objeto da «servicios» en una de cada cuatro obras;
     · es del PAÍS, no de la entidad: mirar primero a la entidad no acerca la cifra más de lo que hace el azar (tablero
       de investigación, `referencia-de-precio`), y una cifra sola se explica en una línea;
     · seis meses y no doce: con tres o más ofertas quedó más cerca en 2022, 2023, 2025 y 2026 (en 2024, la de doce);
     · solo licitación. En menor cuantía el centro del país no se probó para esto y la pantalla sigue como estaba;
     · es una REFERENCIA: ni un porcentaje de ganar ni un precio sugerido (regla del 28-oct-2026);
     · sin tabla legible, `null`: quien llama se queda con lo de antes. Jamás un porcentaje escrito aquí.
   ============================================================================ */
const { diferida } = require("./diferida.js");
const modalidadEnLlano = diferida(() => require("./guia_proceso.js").modalidadEnLlano); // guia_proceso arrastra medio lib/
const tipoTrabajoDe = diferida(() => require("./filtros_lista.js").tipoTrabajoDe);
const { numCO, miles } = require("./lenguaje_pantalla.js");

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
// un día que EXISTE: «2026-13-01» tiene la forma de una fecha y la nota diría «entre el 1 de undefined»
const esDia = (s) => { const d = RE_DIA.test(String(s)) ? new Date(`${s}T00:00:00Z`) : null; return !!d && Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s; };
const MIN_PROCESOS = 100;   // con menos procesos en una de las dos mitades la tabla no se usa
const MIN_PARA_CONTAR = 50; // y con menos de estos, lo de tres a cinco ofertas no se dice (es un hecho al lado, no un precio)
const CASI_TODO = 99;       // «casi por el presupuesto» es un texto fijo: por debajo de esto dejaría de ser cierto
const PCT_MINIMO = 70;      // el generador no cuenta nada por debajo (tools/investigacion/pruebas.js): un 54 es un 94 mal tecleado
const esPct = (x) => typeof x === "number" && Number.isFinite(x) && x >= PCT_MINIMO && x <= 100;   // de aquí sale un precio: fuera de ahí, no hay tabla
const esConteo = (x) => Number.isSafeInteger(x) && x > 0;
const esParteDe = (x, total) => esConteo(x) && x <= total;
const esAnio = (x, generado) => Number.isInteger(x) && x >= 2020 && x <= Number(String(generado).slice(0, 4));   // no se prueba con un año que no había llegado
const ERROR_MAXIMO = 5;     // con un error típico mayor la prueba no respalda la cifra (o está mal escrita): no se cita
const VENTANA_DIAS = [150, 200];   // «seis meses»: una tabla de un día o de diez años no es esta
const diasEntre = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;

/* ¿La tabla trae lo que hace falta para decir los dos precios? Se comprueba entera ANTES de usarla: un campo que falte
   daría un precio en NaN o en cero, y aquí el precio es lo que decide. */
function legible(t) {
  if (!t || t.formato !== 1 || t.modalidad !== "licitacion") return null;
  const a = t.una_o_dos, b = t.tres_o_mas;
  if (!a || !b || !esDia(t.adjudicadas_desde) || !esDia(t.adjudicadas_hasta) || t.adjudicadas_desde > t.adjudicadas_hasta) return null;
  const ancho = diasEntre(t.adjudicadas_desde, t.adjudicadas_hasta); if (ancho < VENTANA_DIAS[0] || ancho > VENTANA_DIAS[1]) return null;
  // la tabla no puede contar lo que todavía no había pasado el día que se hizo (una adjudicación con la fecha mal digitada)
  if (!esDia(t.generado) || t.adjudicadas_hasta > t.generado) return null;
  if (!esConteo(t.adjudicadas) || !esConteo(a.procesos) || !esConteo(b.procesos) || a.procesos + b.procesos !== t.adjudicadas) return null;
  if (!esParteDe(a.con_precio, a.procesos) || a.con_precio < MIN_PROCESOS || !esParteDe(b.con_centro, b.procesos) || b.con_centro < MIN_PROCESOS) return null;
  const c = b.centro_pct, d = a.adjudicado_pct;
  if (!c || !d || ![c.p25, c.p50, c.p75, d.p50].every(esPct) || !(c.p25 <= c.p50 && c.p50 <= c.p75) || !(c.p50 <= d.p50) || d.p50 < CASI_TODO) return null;
  return t;
}

let _tabla;
/* La tabla, leída UNA vez por instancia. Ilegible o de otro formato es «sin tabla», no un 500. */
function tabla() {
  if (_tabla !== undefined) return _tabla;
  try { _tabla = legible(require("../data/dos_precios_licitacion.json")); } catch { _tabla = null; }
  return _tabla;
}

/* ¿Es una licitación de OBRA? Lo dice SECOP II en la modalidad («Licitación pública Obra Publica»; en SECOP I, «Licitación
   obra pública»), y sin ese literal no hay dos precios. El tipo de trabajo solo descarta lo que se publica como obra y
   es una interventoría. Los estudios y diseños NO se quitan (última revisión adversaria): 16 obras de 2026 perdían los dos
   precios porque su descripción dice «ajuste de estudios y diseños», las 16 con contrato de Obra, y como cada pantalla lee
   un texto distinto, la tarjeta y Precios daban otra cifra. `clave`: la de la modalidad, de quien ya la sacó con lib/guia_proceso (el
   panel, que corre por cada fila de la lista); no reemplaza al literal. */
const PUBLICADA_DE_OBRA = /\bobra\s+publica\b/, NO_ES_OBRA = /^interventoria$/;
const enLlano = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const esLicitacionDeObra = ({ modalidad = null, clave = null, tipo_trabajo = null } = {}) =>
  PUBLICADA_DE_OBRA.test(enLlano(modalidad)) && !NO_ES_OBRA.test(enLlano(tipo_trabajo).trim())
    && (clave != null ? clave : modalidadEnLlano(modalidad).clave) === "licitacion";

/* El tipo de trabajo de un proceso que llega a Precios: el que mandó la tarjeta o Mis procesos y, sin él (un borrador
   viejo, un proceso que ya no está en la lista), el que la regla de la lista lee en el objeto. null: no se sabe. Aquí solo
   sirve para reconocer la interventoría: que diga «servicios» de una obra es corriente. */
const tipoDelProceso = ({ tipo_trabajo = null, objeto = null } = {}) => {
  const dado = String(tipo_trabajo || "").trim().toLowerCase(), texto = String(objeto || "").trim();
  return dado || (texto ? tipoTrabajoDe({ nombre_del_procedimiento: texto.slice(0, 4000) }) : null);
};

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function periodoEnLlano(desde, hasta) {
  const [a1, m1, d1] = desde.split("-").map(Number), [a2, m2, d2] = hasta.split("-").map(Number);
  return `entre el ${d1} de ${MESES[m1 - 1]}${a1 === a2 ? "" : ` de ${a1}`} y el ${d2} de ${MESES[m2 - 1]} de ${a2}`;
}

/* Lo que la tabla dice y no cambia de un proceso a otro. Se arma UNA vez por tabla: la lista pide los dos precios por
   cada fila, dos veces. */
const _fijos = new WeakMap();
function loFijoDe(t) {
  const hecho = _fijos.get(t);
  if (hecho) return hecho;
  const a = t.una_o_dos, b = t.tres_o_mas, c = b.centro_pct, d = a.adjudicado_pct;
  const p = t.prueba && t.prueba.tres_o_mas, e = p && esConteo(p.procesos) && esAnio(t.prueba.anio, t.generado) && Number.isFinite(p.error_tipico) && p.error_tipico > 0 && p.error_tipico <= ERROR_MAXIMO ? p : null;
  const cien = (n) => Math.round((n * 100) / t.adjudicadas), deCada100 = cien(a.procesos);
  // hacia ARRIBA: «a menos de 0,8 puntos» de un error típico de 0,73 es cierto; «a menos de 0,7» no. Y «a más de» o «o más», hacia ABAJO
  const arriba = (x) => numCO(Math.ceil(x * 10 - 1e-9) / 10, 1), abajo = (x) => numCO(Math.floor(x * 10 + 1e-9) / 10, 1);
  const k = t.tres_a_cinco, z = k && esParteDe(k.procesos, b.procesos) && esParteDe(k.con_precio, k.procesos) && k.con_precio >= MIN_PARA_CONTAR
    && k.adjudicado_pct && esPct(k.adjudicado_pct.p50) && k.adjudicado_pct.p50 - c.p50 >= 1 ? k : null;
  // la baja, sin el polvo de la resta en binario (100 − 94,13 = 5,8700000000000045)
  const lado = (pct, rotulo, corto, que_es, nota) => Object.freeze({ rotulo, corto, que_es, pct, baja_pct: Math.round((100 - pct) * 100) / 100, nota });
  const f = {
    /* `que_es`: qué es esa cifra, con las únicas palabras con que se puede decir. Las pantallas lo pintan y no lo redactan:
       escrito en cada una, decían «se suele adjudicar» de un precio que con pocas ofertas no es el que gana */
    muchas: lado(c.p50, "Si llegan tres o más ofertas", "con tres o más ofertas", "el centro de las ofertas cuando llegan tres o más",
      `El centro de lo que ofrecen todos: cerca del ${numCO(c.p50, 1)} % del presupuesto oficial`),
    pocas: lado(d.p50, "Si llegan una o dos ofertas", "con una o dos ofertas", "el precio al que se suele adjudicar cuando llegan una o dos",
      "Se suele adjudicar casi por el presupuesto oficial"),
    comunes: Object.freeze({
      // la mitad central de los centros, en % del presupuesto: la franja de la escala del panel
      mitad_central_pct: Object.freeze({ desde: c.p25, hasta: c.p75 }),
      de_cada_100_pocas: deCada100,
      cuantas: `De cada 100 licitaciones de obra del país, a ${deCada100} llegaron una o dos ofertas.`
        + `${z ? ` A otras ${cien(z.procesos)} llegaron de tres a cinco, y la mitad de esas se adjudicó al ${abajo(z.adjudicado_pct.p50)} % del presupuesto o más.` : ""}`,
      // las que de verdad dan los dos precios, no todas las adjudicadas: de unas pocas no se conoce el precio
      nota: `Contado en ${miles(a.con_precio + b.con_centro)} licitaciones de obra de todo el país, adjudicadas ${periodoEnLlano(t.adjudicadas_desde, t.adjudicadas_hasta)}. No es un precio sugerido ni un porcentaje de ganar.`,
      // la fuente del de tres o más, solo: la justificación que se manda a la entidad cita ese y no el otro
      fuente_de_muchas: `Contado en ${miles(b.con_centro)} de esas licitaciones, de todo el país, adjudicadas ${periodoEnLlano(t.adjudicadas_desde, t.adjudicadas_hasta)}.`,
      // `de`: cuántas cerraron ese año con tres o más y ya se adjudicaron, se hayan podido comparar o no (de las que siguen
      // sin adjudicar no se sabe nada). Decir «las que cerraron» a secas, o «las» de las comparadas, sería falso
      prueba: e ? `Probado con ${miles(e.procesos)} ${esConteo(e.de) && e.de >= e.procesos ? `de las ${miles(e.de)} licitaciones` : "licitaciones"} que cerraron en ${t.prueba.anio} con tres o más ofertas y ya se adjudicaron: en la mitad, el centro real quedó a menos de ${arriba(e.error_tipico)} puntos del presupuesto de esta cifra`
        + `${Number.isFinite(e.nueve_de_diez) && e.nueve_de_diez >= e.error_tipico ? `; en una de cada diez, a más de ${abajo(e.nueve_de_diez)}` : ""}.` : null,
      desde: t.adjudicadas_desde, hasta: t.adjudicadas_hasta, generado: t.generado || null,
    }),
  };
  _fijos.set(t, f);
  return f;
}

/* LOS DOS PRECIOS de un proceso, o null (SECOP II no la publica como licitación de obra, no hay tabla o no hay
   presupuesto). `total` es lo que paga la entidad; `precio` es SU precio (sin el IVA de la utilidad que la entidad cuenta
   encima), que sale de `precioDe`: la conversión es de quien llama (lib/apu/piso_techo), con la única regla
   (public/ganancia.precioDentroDeTotal). Los textos van redactados aquí, UNA vez: las pantallas los pintan. */
function dosPrecios({ modalidad = null, clave = null, tipo_trabajo = null, presupuesto_oficial = null, precioDe = (total) => total } = {}, { tabla: dada } = {}) {
  const t = dada !== undefined ? legible(dada) : tabla();
  const po = presupuesto_oficial == null || presupuesto_oficial === "" ? NaN : Number(presupuesto_oficial);
  if (!t || !Number.isFinite(po) || !(po > 0) || !esLicitacionDeObra({ modalidad, clave, tipo_trabajo })) return null;
  const { muchas, pocas, comunes } = loFijoDe(t);
  const enPlata = (lado) => { const total = Math.round((po * lado.pct) / 100); return { ...lado, total, precio: precioDe(total) }; };
  return { muchas: enPlata(muchas), pocas: enPlata(pocas), ...comunes };
}

module.exports = { dosPrecios, esLicitacionDeObra, tipoDelProceso, tabla, legible, MIN_PROCESOS };
