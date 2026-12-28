"use strict";
/* lib/evaluacion.js · La CAPTURA de las evaluaciones de una entidad (Nivel 3, 26-oct-2026). PURO: sin red ni Redis.
   De un informe de evaluación, una resolución de adjudicación o un acta ya leídos por el navegador (texto con
   marcadores de página `\f<n>`), una sesión de Claude Code devuelve por oferta quién quedó hábil, por qué no, los
   puntajes y los puntos fuera del precio, y por proceso el método, la TRM y el adjudicatario, CADA DATO CON SU CITA.
   Aquí se verifica cada dato contra el texto guardado y se resumen los hechos de la entidad SOLO con lo verificado.
   Por qué así (docs/ADJUDICACION_NIVEL3_DISENO_2026-10-26.md § 10 y § 11):
   - el piloto de 30 mostró que, con los hábiles y el método reales, el motor de precio acierta al ganador casi
     siempre, y que donde no, lo decidieron los puntos fuera del precio: por eso se guardan también esos puntos;
   - una cifra se acepta solo si está COMPLETA dentro de su cita (como detekta-lector/lector/verificar_citas.py):
     un puntaje leído mal da una tasa creíble y falsa, y «sin dato» no es «cero»;
   - la cita se busca con `buscarCita`/`paginasDe` del dictamen (una sola regla de «está en el texto»).
   La elección del documento (`papel`, `elegirDocumento`) se mudó aquí desde tools/analisis/adjudicacion: las
   herramientas del piloto la llaman, no la copian. */

const Dic = require("./dictamen.js");

/* ── qué documento se lee de cada proceso ─────────────────────────────────── */
const nombrePlegado = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
/* LOS NOMBRES SE LEEN COMO SE QUISIERON ESCRIBIR (27-dic-2026). En los 247.885 archivos de 2.327 obras adjudicadas,
   «adjudicación» y «evaluación» salen mal escritas de más de 30 maneras («ADJUDCACION», «AJUDICACION», «EVALUCION») y la
   primera, además, abreviada («RES ADJ», «ACTA AUDIENCIA ADJUD»). A dos letras o menos de la palabra es la palabra; la única
   otra que queda tan cerca es «evacuación». Las pegadas («1-30_EvaluacionFinalTecnica») se separan antes, o la parte técnica
   pasaría por el informe completo. El nombre se pliega con la MISMA regla del clasificador (los require van diferidos:
   documentos_proceso carga lectores que viven en ciclos). */
const PALABRAS = ["adjudicacion", "evaluacion"];
function nombreLeido(nombre) {
  const { levenshtein } = require("./apu_mapeo.js");
  return require("./documentos_proceso.js").nombrePlegado(String(nombre || "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"))
    .replace(/[a-z]+/g, (w) => (/^adj(?:ud(?:ic)?)?$/.test(w) ? "adjudicacion" : w.length < 8 || w === "evacuacion" ? w : PALABRAS.find((p) => levenshtein(w, p) <= 2) || w));
}
/* El papel de un archivo ya clasificado por `documentos_proceso.clasificarArchivo` (tipo + nombre). */
function papel(a) {
  const n = nombreLeido(a && a.nombre);
  /* UN INFORME PARCIAL (28-oct-2026, medido en la primera lectura de producción): «INFORME DEFINITIVO DE EVALUACIÓN
     JURÍDICA» de Pasto dice que las tres ofertas cumplen en lo jurídico, pero no si quedaron hábiles en lo técnico y lo
     financiero, ni trae puntajes: con él no se sabe quién quedó hábil. El informe de UNA sola parte (jurídica,
     financiera o técnica, sin la económica ni la ponderación) va después de la resolución y del acta. */
  if (a && a.tipo === "informe_evaluacion") {
    /* LAS PARTES SON PALABRAS ENTERAS (revisión adversaria): «Politécnico», «comité técnico evaluador», «anexo técnico» o
       «Instituto Técnico» no son la evaluación técnica, y «evaluación de experiencia» sí es una parte. «General» no hace
       completo un informe («evaluación jurídica general» sigue siendo solo la jurídica). Las partes también salen cortadas o
       con erratas («JURICA», «FINAN Y ORG», «FCIERA», «TENICA»), y lo financiero, el cupo y lo organizacional son una sola. */
    const m = n.replace(/\b(?:comite|anexo|instituto|colegio|centro|servicio)s?\s+tecnic[oa]s?\b/g, " ");
    /* …y EL PRELIMINAR tampoco dice quién quedó hábil: dice a quién le falta corregir (27-dic-2026) */
    if (/\bpre[a-z]*limi/.test(m) && !/\b(?:final|defini)/.test(m)) return "informe_parcial";
    const partes = [/\bjur(?!isdic|ad)/, /\bfinan|\bfcier[oa]|\bresid(?:ual|\b)|\borg(?:an(?:iz|zi)|\b)/, /\bte[cn]+ic[oa]s?\b/, /\bexperi/, /\bsst\b/].filter((re) => re.test(m)).length;
    return partes === 1 && !/(econom|ponder|puntaj|consolid|integral|calificacion)/.test(m) ? "informe_parcial" : "informe_evaluacion";
  }
  if (a && a.tipo === "resolucion" && /adjudic/.test(n)) return "resolucion_adjudicacion";
  if (/\bacta\b/.test(n) && /(cierre|audiencia|adjudic|evaluac|apertura)/.test(n)) return "acta";
  if (/(habilitant|ponderab|verificacion de requisitos)/.test(n)) return "habilitantes_o_ponderables";
  return null;
}
/* EL INFORME QUE NO SE LLAMA «INFORME» (27-dic-2026). El clasificador pide «informe» o «resolución» completas, y las
   entidades escriben «EVALUACION DEFINITIVA SAMC-002.pdf», «CONSOLIDADO EVALUACION FINAL», «RES_ 1178 … POR LA CUAL SE
   ADJUDICA…» o «Acto de Adjudicación»: quedaban en «otro» y la aplicación decía que la entidad no había publicado nada.
   Se reconocen aquí y no en el clasificador, que además decide qué se lee del pliego. Las cinco palabras que apartan son
   las que salieron en esos nombres; el comité que se nombra lo aparta «evaluador».
   «INFORME FINAL» o «CONSOLIDADO DEFINITIVO» no dicen de qué: cargados entre el cierre y la adjudicación son la evaluación
   (de 243, menos de 20 eran otra cosa: respuestas y subsanaciones), y meses después son de interventoría (504). Por eso solo
   valen a tiempo (`dias`: los que pasaron de la adjudicación a la carga), y sin saber cuándo se adjudicó no valen. */
const RE_NO_ES_DE_LAS_OFERTAS = /\b(?:cesion|contratista|suspension|mipyme|asistencia)/;
const RE_INFORME_SIN_APELLIDO = /\binforme\b.*\b(?:final|definitiv|seleccion|consolidad|habilita|pondera|puntaje)|\bconsolidad[oa]\b.*\b(?:final|definitiv|puntaje|elegibilidad)/;
const DIAS_TRAS_ADJUDICAR = 10;
const llegoTarde = (dias) => dias !== null && dias > DIAS_TRAS_ADJUDICAR;
function papelPorNombre(a, dias = null) {
  if (a.tipo !== "otro" || papel(a) === "acta") return null;
  const n = nombreLeido(a.nombre);
  if (RE_NO_ES_DE_LAS_OFERTAS.test(n)) return null;
  if (!llegoTarde(dias) && (/evalua(?!dor)/.test(n) || (dias !== null && RE_INFORME_SIN_APELLIDO.test(n)))) return papel({ tipo: "informe_evaluacion", nombre: a.nombre });
  return /adjudic|recomendacion.*comite/.test(n) ? "resolucion_adjudicacion" : null;
}
/* LA RESOLUCIÓN QUE NO DICE DE QUÉ ES («RESOLUCION 2749.pdf») se reconoce por el día: la de adjudicar se carga el mismo día. En
   1.673 obras con la suya bien nombrada, solo 8 tenían otra sin apellido esos días (27-dic-2026). Lo que sí dice de qué es
   —delegar, designar, abrir, aprobar la póliza, revocar…— no cuenta. */
const RE_OTRA_RESOLUCION = /delega|designa|nombra|encarg|comite|supervi|pertura|aproba|poliza|garantia|civil|suspen|reanuda|desiert|revoca|recurso|rechaz|modific|correc|aclara|reglament|habiles|factura/;
const papelPorDia = (a, dias) => {
  const n = nombreLeido(a.nombre);
  return dias !== null && dias >= -1 && dias <= 2 && /\bres(?:ol[a-z]*)?\b/.test(n) && !RE_OTRA_RESOLUCION.test(n) ? "resolucion_adjudicacion" : null;
};
/* El documento que se lee primero, por papel; dentro del mismo papel, el último que la entidad cargó (un informe
   definitivo reemplaza al preliminar). Solo legibles (PDF u hoja). Lo reconocido solo por el nombre va detrás del informe y
   de la resolución con su tipo —donde ya se elegía bien no cambia nada— y delante del acta, que puede ser la de cierre; lo
   reconocido solo por el día, detrás del acta.

   LA FECHA DICE LO QUE EL NOMBRE NO (27-dic-2026). La evaluación se carga entre el cierre y la adjudicación. Lo de antes del
   cierre no se elige nunca: en 2.327 obras eran 13, diez actas de apertura o de riesgos, el informe de un contrato anterior y dos
   resoluciones que no eran la de este proceso o estaban repetidas. Lo de más de diez días después de adjudicar solo se elige si no hay nada a tiempo: hay quien publica
   tarde, y también es cuando salen la evaluación de una cesión y la del contratista. Sin esas fechas, como siempre. */
const ORDEN = [["informe_evaluacion", papel], ["resolucion_adjudicacion", papel], ["informe_evaluacion", papelPorNombre], ["resolucion_adjudicacion", papelPorNombre],
  ["acta", papel], ["resolucion_adjudicacion", papelPorDia], ["informe_parcial", papel], ["informe_parcial", papelPorNombre]];
const PRIORIDAD = ORDEN.map(([p, regla]) => (regla === papel ? p : `${p}_por_${regla === papelPorDia ? "dia" : "nombre"}`));   // la anota tools/analisis/adjudicacion/piloto_nivel3.js
const diaDe = (f) => (/^\d{4}-\d{2}-\d{2}/.test(String(f || "")) ? String(f).slice(0, 10) : null);
function elegirDocumento(archivos, { cierre = null, adjudicado = null } = {}) {
  const desde = diaDe(cierre), adj = diaDe(adjudicado);
  const dias = (a) => (adj && diaDe(a.fecha_carga) ? Math.round((Date.parse(diaDe(a.fecha_carga)) - Date.parse(adj)) / 864e5) : null);
  const suyos = (archivos || []).filter((a) => a.legible && !(desde && diaDe(a.fecha_carga) && diaDe(a.fecha_carga) < desde));
  for (const tarde of [false, true]) for (const [p, regla] of ORDEN) {
    const c = suyos.filter((a) => llegoTarde(dias(a)) === tarde && regla(a, dias(a)) === p)
      .sort((x, y) => String(y.fecha_carga || "").localeCompare(String(x.fecha_carga || "")));
    if (c.length) return { papel: p, ...c[0], otros_del_mismo_papel: c.length - 1 };
  }
  return null;
}

/* ── el esquema que devuelve la sesión ───────────────────────────────────── */
const MOTIVOS = ["experiencia", "financiera", "juridica", "capacidad_residual", "tecnica", "precio_bajo", "no_subsano", "limitacion_mipyme", "formulario_oferta", "otro"];
/* Lo que la pantalla dice de cada motivo: en palabras del contratista, sin vocabulario interno. */
const MOTIVO_TEXTO = {
  experiencia: "experiencia", financiera: "indicadores financieros", juridica: "documentos jurídicos", capacidad_residual: "cupo para contratar",
  tecnica: "requisitos técnicos", precio_bajo: "precio muy por debajo del resto", no_subsano: "no corrigió a tiempo lo que le pidieron",
  limitacion_mipyme: "no cumplía la limitación a pequeñas empresas", formulario_oferta: "cambió el formulario de la oferta", otro: "otro motivo",
};
const CRITERIOS = ["calidad", "industria_nacional", "mujeres", "mipyme", "discapacidad", "gerencia_proyectos", "maquinaria", "plan_calidad", "ambiental", "social", "otro"];
const CRITERIO_TEXTO = {
  calidad: "factor de calidad", industria_nacional: "apoyo a la industria nacional", mujeres: "empresas de mujeres", mipyme: "pequeña empresa",
  discapacidad: "personas con discapacidad", gerencia_proyectos: "gerencia de proyectos", maquinaria: "maquinaria", plan_calidad: "plan de calidad",
  ambiental: "criterios ambientales", social: "criterios sociales", otro: "otro criterio",
};
const METODOS_CAPTURA = ["mediana", "geometrica", "aritmetica_baja", "menor_valor", "otro"];
const ESTADOS = ["habil", "rechazada", "sin_dato"];
const MAX_OFERTAS = 120;
const cita = { type: "string" }, pagina = { type: "integer" };
const ESQUEMA = {
  type: "object", required: ["documento_util", "ofertas"],
  properties: {
    documento_util: { type: "boolean" },
    motivo_no_util: { type: "string" },
    metodo: { type: "object", required: ["nombre", "cita", "pagina"], properties: { nombre: { type: "string", enum: METODOS_CAPTURA }, cita, pagina } },
    trm: { type: "object", required: ["valor", "cita", "pagina"], properties: { valor: { type: "string" }, fecha: { type: "string" }, cita, pagina } },
    adjudicatario: { type: "object", required: ["nombre", "cita", "pagina"], properties: { nombre: { type: "string" }, valor: { type: "string" }, cita, pagina } },
    ofertas: { type: "array", items: { type: "object", required: ["oferente", "estado", "cita", "pagina"], properties: {
      oferente: { type: "string" }, numero: { type: "string" }, estado: { type: "string", enum: ESTADOS },
      estado_cita: cita, estado_pagina: pagina,
      motivo: { type: "string", enum: MOTIVOS }, motivo_texto: { type: "string" },
      valor: { type: "string" }, puntaje_precio: { type: "string" }, puntaje_total: { type: "string" },
      otros_puntos: { type: "array", items: { type: "object", required: ["criterio", "puntos"], properties: { criterio: { type: "string", enum: CRITERIOS }, puntos: { type: "string" } } } },
      cita, pagina } } },
  },
};

/* ── números escritos a la colombiana o a la inglesa ─────────────────────── */
/* «1.116.184.929», «$ 942,406,356.00», «49,5», «3.678,15», «3126.00», «$857.184.194.75». La regla, por el último
   grupo de cifras (el que va detrás de la última marca):
     · con UNA o DOS cifras, esa marca es la decimal, haya una marca o varias, iguales o mezcladas. Un grupo de
       miles siempre tiene tres cifras, así que no hay otra lectura. El OCR escribe «$ 1.746.981.977.00» y
       «$859,492.599.67»; leídos como miles salían cien veces mayores (1-nov-2026: así quedó guardada la oferta
       de GYMCOL SAS en la SA-2026-11 de Pasto, «$857.184.194.75» como 85.718 millones). Es la regla de los
       puntos de `lib/apu_pliego.numeroColombiano`, que no se puede llamar aquí: allí la coma es siempre la
       decimal y aquí llegan cifras a la inglesa;
     · con TRES, en dinero y en TRM son miles, con una marca o con varias, iguales o mezcladas: un monto en pesos
       no trae tres decimales. «1.116» de un monto no es uno coma uno; «3.678» de una TRM son 3.678 pesos; el OCR
       escribe «5,000.000» y «6.188,000» por cinco y seis millones, y la suma de su propia fila lo confirma
       (revisión adversaria del 1-nov-2026: con la última marca tomada por decimal salían mil veces menores);
     · con CUATRO o más, en dinero y en TRM: null. Un monto no trae cuatro decimales; «$ 15.051271» es un
       separador de miles que el OCR perdió, y leído como decimal daba quince pesos;
     · en un puntaje con TRES o más: una sola marca, la decimal («99.966», «0.2500»); varias todas iguales, miles;
       la última distinta de las demás (iguales entre sí), la decimal («1.234,567»); mezcladas antes de la
       última, no se sabe cuál es la decimal: null.
   Los grupos de miles tienen TRES cifras: «1.74.981.977», «8.59.497.599.73», «1.746.981.97700» o «1.5.3» no están
   escritos de ninguna forma y dan null («no sé»). Antes se pegaban todas sus cifras en un número creíble. Un
   separador de miles que el OCR perdió («1.746.981977,00») también da null: el lado seguro. Las marcas sueltas al
   final son puntuación de la frase; una al principio, delante de un número que trae otra marca, es la de un
   prefijo («$.1.234.567», «Pto.49,5»), y sola delante de las cifras es la decimal («.5»). Sin cifras: null. */
function numeroDe(s, tipo = "puntaje") {
  if (s === null || s === undefined) return null;
  const t = String(s).replace(/[^\d.,]/g, "").replace(/[.,]+$/, "").replace(/^[.,]+(?=\d+[.,]\d)/, "");
  if (!/\d/.test(t)) return null;
  const grupos = t.split(/[.,]/), marcas = t.replace(/\d/g, ""), k = marcas.length;
  let decimal = false;
  if (k) {
    const ultimo = grupos[k], previas = [...marcas.slice(0, -1)];
    if (ultimo.length <= 2) decimal = true;
    else if (tipo === "dinero" || tipo === "trm") decimal = false;   // con cuatro o más, ese grupo no es de miles: null abajo
    else if (k === 1) decimal = true;
    else if (previas.every((m) => m === marcas[k - 1])) decimal = false;
    else if (previas.every((m) => m === previas[0])) decimal = true;
    else return null;
  }
  const miles = grupos.slice(1, decimal ? k : k + 1);
  if (miles.some((g) => g.length !== 3)) return null;
  const n = Number(`${grupos[0]}${miles.join("")}${decimal ? `.${grupos[k]}` : ""}`);
  return Number.isFinite(n) ? n : null;
}
const TIPO_DE_CAMPO = { valor: "dinero", puntaje_precio: "puntaje", puntaje_total: "puntaje", puntos: "puntaje", trm: "trm" };
/* ¿La cifra está COMPLETA en la cita? Por su VALOR, leído con la misma regla a los dos lados («100» y «100,00»
   son la misma; «4,95» y «49,5» no). Comparar solo los dígitos dejaba pasar una coma corrida, y un puntaje de
   precio diez veces menor voltea «ganó sin el mejor puntaje de precio» (revisión adversaria del 26-oct-2026).
   Una cifra que solo aparece dentro de otra más larga no cuenta. */
function cifraEnCita(campoTexto, citaTexto, tipo) {
  const enCita = [...String(citaTexto || "").matchAll(/\d[\d.,]*\d|\d/g)].map((m) => m[0]);
  const v = numeroDe(campoTexto, tipo);
  return v !== null && enCita.some((x) => { const w = numeroDe(x, tipo); return w !== null && Math.abs(w - v) <= 1e-9 * Math.max(1, Math.abs(v)); });
}

/* ── el oferente tiene que estar en su cita ──────────────────────────────── */
const GENERICAS = new Set("consorcio union temporal ut sas s a ltda limitada de del la las el los y e sa bic ingenieria ingenieros construcciones constructora obras servicios colombia proyectos".split(" "));
/* «A&N», «D&C», «S\&G»: el «&» se pega («an», «dc», «sg») a los dos lados de la comparación */
const limpio = (s) => nombrePlegado(s).replace(/\\?\s*&\s*/g, "").replace(/[^a-z0-9]+/g, " ").trim();
/* LA CLAVE DEL OFERENTE para juntar sus entradas (3-nov-2026, segunda revisión adversaria): `limpio` deja «S.A.S» en
   «s a s» y «SAS» en «sas», y «P.T.» en «p t» frente a «pt»: la misma firma escrita de dos formas en dos tablas contaba
   como DOS ofertas, y el proceso salía completo con una regla de precio al revés. Las letras sueltas seguidas se pegan
   («s a s» → «sas»); las cifras no («ETAPA 1» no se pega con nada). */
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const claveDeOferente = (s) => limpio(s).split(" ").reduce((acc, x) => {
  const ultima = acc[acc.length - 1];
  if (/^[a-z]$/.test(x) && acc.length && acc.pegable) { acc[acc.length - 1] = ultima + x; return acc; }
  acc.push(x); acc.pegable = /^[a-z]$/.test(x); return acc;
}, Object.assign([], { pegable: false })).join(" ");
/* las palabras PROPIAS del nombre; un número suelto también lo es («CONSORCIO VIAS 1» no es «… 2») */
const fichas = (s) => limpio(s).split(" ").filter((t) => (t.length >= 2 || /^\d$/.test(t)) && !GENERICAS.has(t));
/* TODAS las palabras propias tienen que estar en la cita: con la mitad, «CONSORCIO VIAS DEL NORTE» se sostenía en la
   fila de «… DEL SUR» y «VIAL 2025» en la de «VIAL 2024» (revisión adversaria del 26-oct-2026). */
/* UNA PALABRA PARTIDA POR LA CELDA (3-nov-2026, la MEN-137-2026 del Tolima): una tabla estrecha corta el nombre a mitad
   de palabra y mete las otras columnas en medio («CONSORCIO $ INFRACULTUR 2 94,28% … 405.328.218,66 AL 26 …»). La
   palabra cuenta si sus pedazos están en la cita, EN ORDEN y como palabras enteras de letras: el primero de 3 letras
   o más, los demás de 2 o más, hasta 3 pedazos, y la palabra de 6 letras o más. Así «vial» no se arma con «vi» y «al». */
function palabraPartida(palabra, tokens) {
  if (!/^[a-z]{6,}$/.test(palabra)) return false;
  const buscar = (resto, desde, pedazos) => {
    if (!resto) return pedazos >= 2;
    if (pedazos >= 3) return false;
    for (let j = desde; j < tokens.length; j++) {
      const t = tokens[j];
      if (!/^[a-z]+$/.test(t) || t.length < (pedazos ? 2 : 3) || !resto.startsWith(t)) continue;
      if (t === palabra) continue;   // la palabra entera no es un pedazo: esa ya la mira `nombreEnCita`
      if (buscar(resto.slice(t.length), j + 1, pedazos + 1)) return true;
    }
    return false;
  };
  return buscar(palabra, 0, 0);
}
function nombreEnCita(nombre, citaTexto, { entero = false } = {}) {
  const f = fichas(nombre), c = ` ${limpio(citaTexto)} `;
  if (!f.length) { const n = limpio(nombre); return !!n && c.includes(` ${n} `); }
  const tokens = limpio(citaTexto).split(" ");
  return f.every((t) => c.includes(` ${t} `) || (!entero && palabraPartida(t, tokens)));
}
/* Dónde empieza el nombre en la cita: la primera palabra que es una palabra propia del nombre o el primer pedazo de una
   (3 letras o más). Con un nombre partido por la celda, las cifras se buscan desde ahí (revisión adversaria del 3-nov-2026:
   una cita que empezaba en la cola de la fila de arriba le daba a INFRACULTURAL el puntaje de SOLUCIONES). */
function dondeEmpiezaElNombre(nombre, citaTexto) {
  const f = fichas(nombre);
  for (const m of String(citaTexto || "").matchAll(/\S+/g)) {
    const partes = limpio(m[0]).split(" ").filter(Boolean);
    if (partes.some((x) => f.includes(x) || (/^[a-z]{3,}$/.test(x) && f.some((y) => y.length > x.length && y.startsWith(x))))) return m.index;
  }
  return 0;
}
/* EL NÚMERO DE LA PROPUESTA en la cita (3-nov-2026): una palabra suelta de cifras («6», «6.», «06») que NO es parte del
   nombre (las palabras del nombre se descuentan primero: en «… ETAPA 1 1 $ …» el primer «1» es del nombre) y que va
   PEGADA al nombre, justo antes o justo después de una de sus palabras. Un pedazo de una cifra de dinero («,14» de los
   centavos, «688» de los miles) no es una palabra suelta, y un puntaje de otra columna no va pegado al nombre. */
function numeroDePropuesta(numero, oferente, citaTexto) {
  const n = String(numero == null ? "" : numero).trim().replace(/^0+(?=\d)/, "");
  if (!/^\d{1,4}$/.test(n)) return null;
  const crudos = String(citaTexto || "").split(/\s+/).filter(Boolean);
  const quedan = new Map();
  for (const x of limpio(oferente).split(" ").filter(Boolean)) quedan.set(x, (quedan.get(x) || 0) + 1);
  const delNombre = crudos.map((x) => {
    const partes = limpio(x).split(" ").filter(Boolean);
    if (!partes.length || !partes.every((y) => quedan.get(y) > 0)) return false;
    for (const y of partes) quedan.set(y, quedan.get(y) - 1);
    return true;
  });
  /* un pedazo de una palabra partida por la celda («INFRACULTUR … AL») también es del nombre: el número va pegado a él */
  const propias = fichas(oferente);
  const esPedazo = (x) => limpio(x).split(" ").some((y) => /^[a-z]{2,}$/.test(y) && !GENERICAS.has(y)
    && propias.some((f) => f.length > y.length && ((y.length >= 3 && f.startsWith(y)) || f.endsWith(y))));
  const pegado = (i) => delNombre[i - 1] === true || delNombre[i + 1] === true || (i > 0 && esPedazo(crudos[i - 1])) || (i + 1 < crudos.length && esPedazo(crudos[i + 1]));
  return crudos.some((x, i) => !delNombre[i] && /^0*\d{1,4}[.)]?$/.test(x) && x.replace(/[.)]$/, "").replace(/^0+(?=\d)/, "") === n && pegado(i)) ? n : null;
}
/* ¿Es el mismo oferente escrito de otra forma («CONSORCIO TORRE PT» y «CONSORCIO TORRE P.T.»)? Los números tienen
   que ser los mismos, las palabras propias de uno tienen que estar todas en el otro y compartir al menos la mitad. */
const numerosDe = (s) => limpio(s).split(" ").filter((t) => /^\d+$/.test(t)).sort().join(" ");
const parecido = (a, b) => {
  if (numerosDe(a) !== numerosDe(b)) return false;
  const x = new Set(fichas(a)), y = new Set(fichas(b));
  if (!x.size || !y.size) return limpio(a) === limpio(b);
  const i = [...x].filter((t) => y.has(t)).length;
  return (i === x.size || i === y.size) && i / (x.size + y.size - i) >= 0.5;
};

/* ── palabras que sostienen un estado o un método ────────────────────────── */
const RE_HABIL = /(habil|habilitad|cumple|aceptad|admisible|admitid|valida)/;
const RE_RECHAZO = /(rechaz|no cumple|incumpl|no habil|inhabil|no se habilit|no fue habilitad|descartad|no admisible|inadmisible|no admitid|no subsan|no valida|invalid|excluid)/;
/* «no se encuentra incurso en causales de rechazo» ni «en inhabilidades o incompatibilidades» es lo que se dice de
   una oferta HÁBIL: esas frases nombran la regla, no un rechazo, y se quitan antes de buscar la palabra. */
const sinNombresDeReglas = (s) => s.replace(/causal(?:es)? de rechazo/g, " ").replace(/\b(?:inhabilidad|incompatibilidad)(?:es)?\b/g, " ");
/* el motivo de un rechazo también se sostiene en el texto: con su palabra en la cita del estado o en la frase del motivo */
const RE_MOTIVO = {
  experiencia: /experiencia/, financiera: /(financier|liquidez|endeudamiento|cobertura de intereses|capital de trabajo|rentabilidad)/,
  juridica: /(juridic|garantia|poliza|camara de comercio|existencia y representacion|antecedentes|parafiscal|seguridad social|\brup\b|registro unico de proponentes)/,
  capacidad_residual: /(capacidad residual|capacidad de contratacion|\bk ?r\b)/, tecnica: /(tecnic|personal|profesional|maquinaria|equipo)/,
  precio_bajo: /(artificialmente baj|precio baj|valor baj|presuntamente baj)/, no_subsano: /subsan/, limitacion_mipyme: /(mipyme|limitacion)/,
  formulario_oferta: /(formulario|oferta economica|propuesta economica|modific)/, otro: /./,
};
const RE_METODO = { mediana: /mediana/, geometrica: /geometric/, aritmetica_baja: /aritmetica baja|media aritmetica baja/, menor_valor: /menor valor|menor precio/, otro: /./ };

/* ── la verificación ─────────────────────────────────────────────────────── */
/* `captura` es lo que devolvió la sesión; `texto` el documento guardado (con marcadores de página);
   `paginas_sin_leer`, las páginas con imagen que el OCR no leyó; `recortado`, si el texto pasó del tope y se cortó.
   Devuelve { errores } si la forma no cuadra con el esquema, o { captura, verificacion } con SOLO lo que se
   sostiene: una oferta cuya cita no está en el texto o no nombra al oferente se aparta entera; una cifra que no
   está completa en su cita se quita (queda «sin dato») y se anota por qué.
   `captura.completa` dice si el proceso se puede usar para las reglas de precio y de puntos fuera del precio:
   ninguna oferta apartada, ninguna sin estado, ninguna repetida con datos distintos, ninguna página sin leer y el
   texto entero.
   Sin eso, la oferta que faltaba podía ser justo la del mejor puntaje de precio (revisión adversaria, 26-oct-2026). */
function verificarCaptura(captura, texto, { paginas_sin_leer = [], recortado = false } = {}) {
  const errores = Dic.validarContraEsquema(captura, ESQUEMA);
  if (errores.length) return { errores: errores.slice(0, 8) };
  if (captura.ofertas.length > MAX_OFERTAS) return { errores: [`raiz.ofertas: más de ${MAX_OFERTAS} ofertas`] };
  const indice = Dic.paginasDe(texto);
  const apartados = [];
  let total = 0, verificadas = 0, incompleta = false;
  /* Una cita de más de CITA_MAX caracteres se aparta ENTERA. Nació cuando `buscarCita` comparaba solo los primeros
     CITA_MAX y una cola inventada se colaba detrás de 200 caracteres reales; desde el 5-nov-2026 compara la cita
     entera, y el tope se queda porque la fila de una tabla de evaluación cabe en él y una cita más larga suele ser
     media tabla pegada, donde el nombre y las cifras de dos oferentes se mezclan. */
  const comprobar = (c, p) => {
    total++;
    if (Dic.plegar(c).length > Dic.CITA_MAX) return { motivo: "cita_demasiado_larga" };
    const r = Dic.buscarCita(c, p, indice);
    if (r.verificada || r.pagina_real) verificadas++;
    return r;
  };
  const aparta = (campo, i, motivo, extra = {}) => apartados.push({ campo, indice: i, motivo, ...extra });
  const enPagina = (r) => (r && (r.verificada || r.pagina_real) ? (r.pagina_real || null) : null);

  const ofertas = [];
  captura.ofertas.forEach((o, i) => {
    const r = comprobar(o.cita, o.pagina);
    if (!(r.verificada || r.pagina_real)) { incompleta = true; return aparta("ofertas", i, r.motivo || "cita_no_encontrada", { oferente: o.oferente }); }
    if (!nombreEnCita(o.oferente, o.cita)) { incompleta = true; return aparta("ofertas", i, "la_cita_no_nombra_al_oferente", { oferente: o.oferente }); }
    const v = { oferente: o.oferente, cita: o.cita, pagina: enPagina(r) };
    /* EL NÚMERO DE LA PROPUESTA (3-nov-2026): separa a dos oferentes que se llaman casi igual («CONSORCIO HERVEO ETAPA 1»,
       propuesta 1, y «CONSORCIO HERVEO ETAPA 1.», propuesta 6, en la LPO-116-2026 del Tolima). Pegado al nombre en la cita
       y fuera de toda cifra (`numeroDePropuesta`) */
    if (o.numero !== undefined) {
      const n = numeroDePropuesta(o.numero, o.oferente, o.cita);
      if (n) v.numero = n;
      else aparta("ofertas.numero", i, "numero_fuera_de_la_cita", { oferente: o.oferente, numero: o.numero });
    }
    /* con el nombre partido por la celda, las cifras se buscan desde donde empieza el nombre */
    const citaCifras = nombreEnCita(o.oferente, o.cita, { entero: true }) ? o.cita : o.cita.slice(dondeEmpiezaElNombre(o.oferente, o.cita));
    for (const k of ["valor", "puntaje_precio", "puntaje_total"]) {
      if (o[k] === undefined) continue;
      if (cifraEnCita(o[k], citaCifras, TIPO_DE_CAMPO[k])) v[k] = numeroDe(o[k], TIPO_DE_CAMPO[k]);
      else aparta(`ofertas.${k}`, i, "cifra_fuera_de_la_cita", { oferente: o.oferente, cifra: o[k] });
    }
    if (Array.isArray(o.otros_puntos)) {
      const otros = [];
      o.otros_puntos.forEach((x) => { if (cifraEnCita(x.puntos, citaCifras, "puntaje")) otros.push({ criterio: x.criterio, puntos: numeroDe(x.puntos, "puntaje") }); else aparta("ofertas.otros_puntos", i, "cifra_fuera_de_la_cita", { oferente: o.oferente, criterio: x.criterio, cifra: x.puntos }); });
      if (otros.length) v.otros_puntos = otros;
    }
    /* el estado: con una palabra que lo sostenga en la cita de la fila o en la suya propia. Una oferta con puntaje
       de precio comprobado está en la tabla de ponderación, que solo trae hábiles; pero un puntaje NO gana a una
       palabra de rechazo («RECHAZADA 0,00»): ante la duda, «sin dato». */
    let sostenEstado = nombrePlegado(o.cita);
    if (o.estado_cita) {
      const re = comprobar(o.estado_cita, o.estado_pagina);
      if (re.verificada || re.pagina_real) sostenEstado += ` ${nombrePlegado(o.estado_cita)}`;
      else aparta("ofertas.estado_cita", i, re.motivo || "cita_no_encontrada", { oferente: o.oferente });
    }
    const palabras = sinNombresDeReglas(sostenEstado), rechazo = RE_RECHAZO.test(palabras);
    if (o.estado === "rechazada" && rechazo) v.estado = "rechazada";
    else if (o.estado === "habil" && !rechazo && (RE_HABIL.test(palabras) || typeof v.puntaje_precio === "number")) v.estado = "habil";
    else { v.estado = "sin_dato"; if (o.estado !== "sin_dato") aparta("ofertas.estado", i, "estado_sin_respaldo_en_la_cita", { oferente: o.oferente, estado: o.estado }); }
    if (v.estado === "rechazada" && o.motivo) {
      /* la frase del motivo cuenta si está en el texto (en cualquier página: suele venir en otro párrafo) */
      const frase = o.motivo_texto && Dic.plegar(o.motivo_texto).length <= Dic.CITA_MAX && Dic.buscarCita(o.motivo_texto, null, indice);
      const fraseOk = !!(frase && (frase.verificada || frase.pagina_real));
      if (RE_MOTIVO[o.motivo].test(`${palabras} ${fraseOk ? sinNombresDeReglas(nombrePlegado(o.motivo_texto)) : ""}`)) {
        v.motivo = o.motivo;
        if (fraseOk) v.motivo_texto = String(o.motivo_texto).slice(0, 240);
      } else aparta("ofertas.motivo", i, "motivo_sin_respaldo_en_el_texto", { oferente: o.oferente, motivo: o.motivo });
    }
    ofertas.push(v);
  });

  /* UNA ENTRADA POR OFERENTE: la misma oferta capturada de dos tablas (habilitación y ponderación) se junta; si las
     dos dicen cosas distintas, la cifra o el estado en disputa quedan «sin dato» y el proceso, incompleto. */
  const porNombre = new Map();
  for (const v of ofertas) { const k = claveDeOferente(v.oferente); if (!porNombre.has(k)) porNombre.set(k, []); porNombre.get(k).push(v); }
  /* …salvo que el documento las numere DISTINTO y las escriba distinto: con dos números de propuesta comprobados y cada
     número con su propia escritura del nombre, son dos oferentes. Con la MISMA escritura en dos números no se separa (el
     mismo oferente numerado de dos columnas distintas, la propuesta y el orden de elegibilidad, se contaría dos veces):
     queda junto y, si las cifras chocan, incompleto. Una entrada de ese nombre sin número no se sabe de cuál es: se
     aparta y el proceso queda incompleto (ante la duda no se cuenta). */
  /* (revisión adversaria del 3-nov-2026) Y cada escritura está LITERAL en su propia cita, y todas las citas del nombre
     son de la MISMA página: la misma oferta de una tabla preliminar y de la final, con un punto de más puesto por quien
     captura, se separaba en dos. Con dos números que no se pueden separar, el proceso queda incompleto. */
  const escrito = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, " ");
  /* la escritura SIN los puntos de las palabras sin cifras («S.A.S.» → «SAS», «P.T.» → «PT», «LTDA.» → «LTDA»): dos
     escrituras que solo difieren ahí son la misma firma (segunda revisión adversaria: dos tablas de una página numeradas
     fila por fila, con «S.A.S» en una y «SAS» en la otra, se separaban en dos ofertas). El punto de una palabra con cifras
     («ETAPA 1.») sí cuenta. */
  const sinSiglas = (s) => escrito(s).split(" ").map((x) => (/\d/.test(x) ? x : x.replace(/\./g, ""))).join(" ");
  const grupos = [];
  for (const grupo of porNombre.values()) {
    const numeros = [...new Set(grupo.map((g) => g.numero).filter(Boolean))];
    const escrituras = numeros.map((n) => new Set(grupo.filter((g) => g.numero === n).map((g) => sinSiglas(g.oferente))));
    const compartida = escrituras.some((s, i) => escrituras.some((o, j) => j !== i && [...s].some((x) => o.has(x))));
    const literales = grupo.filter((g) => g.numero).every((g) => escrito(g.cita).includes(escrito(g.oferente)));
    const unaPagina = new Set(grupo.map((g) => g.pagina)).size === 1 && grupo[0].pagina != null;
    /* una página del TEXTO donde están todas las escrituras, cada una pegada a su número (segunda revisión: en la LPO-116 la
       tabla de puntajes ocupa dos páginas y la propuesta 1 cae en una y la 6 en otra; la lista de las ofertas, en cambio,
       las trae juntas). Es la prueba de que son dos filas de la misma tabla, no la misma oferta de dos tablas. */
    const filaEn = (pl, s, n) => new RegExp(`(?:^| )(?:${escRe(Dic.plegar(s))} 0*${n}(?=[ .)]|$)|0*${n}[.)]? ${escRe(Dic.plegar(s))}(?= |$))`).test(pl);
    const juntasEnElTexto = numeros.length >= 2 && [...indice.paginas.values()].some((pg) => numeros.every((n) => grupo.filter((g) => g.numero === n).every((g) => filaEn(pg.plegado, g.oferente, n))));
    if (numeros.length < 2 || compartida || !literales || !juntasEnElTexto) {
      if (numeros.length >= 2) { incompleta = true; aparta("ofertas", null, "oferente_con_dos_numeros_sin_separar", { oferente: grupo[0].oferente }); }
      /* dos escrituras distintas, cada una literal en su fila y en la MISMA página, sin número: lo más probable son dos
         oferentes de una misma tabla (el caso HERVEO sin números), no el mismo en dos tablas. No se sabe: incompleto.
         En páginas distintas («S.A.S» en la habilitación y «SAS» en la ponderación) se juntan como siempre. */
      else if (new Set(grupo.map((g) => escrito(g.oferente))).size >= 2 && unaPagina && grupo.every((g) => escrito(g.cita).includes(escrito(g.oferente)))
        && !(numeros.length === 1 && grupo.every((g) => g.numero === numeros[0]))) {
        incompleta = true; aparta("ofertas", null, "dos_escrituras_en_la_misma_pagina", { oferente: grupo[0].oferente });
      }
      grupos.push(grupo); continue;
    }
    for (const n of numeros) grupos.push(grupo.filter((g) => g.numero === n));
    for (const g of grupo.filter((x) => !x.numero)) { incompleta = true; aparta("ofertas", null, "oferente_repetido_sin_numero", { oferente: g.oferente }); }
  }
  const unicas = [];
  for (const grupo of grupos) {
    if (grupo.length === 1) { unicas.push(grupo[0]); continue; }
    const u = { ...grupo[0] };
    for (const k of ["valor", "puntaje_precio", "puntaje_total"]) {
      const vals = [...new Set(grupo.map((g) => g[k]).filter((x) => typeof x === "number"))];
      if (vals.length === 1) u[k] = vals[0]; else { delete u[k]; if (vals.length > 1) { incompleta = true; aparta(`ofertas.${k}`, null, "oferente_repetido_con_cifras_distintas", { oferente: u.oferente }); } }
    }
    const crit = new Map();
    for (const g of grupo) for (const x of g.otros_puntos || []) { if (!crit.has(x.criterio)) crit.set(x.criterio, new Set()); crit.get(x.criterio).add(x.puntos); }
    const otros = [...crit.entries()].filter(([, set]) => set.size === 1).map(([criterio, set]) => ({ criterio, puntos: [...set][0] }));
    if (otros.length) u.otros_puntos = otros; else delete u.otros_puntos;
    const estados = [...new Set(grupo.map((g) => g.estado).filter((e) => e !== "sin_dato"))];
    u.estado = estados.length === 1 ? estados[0] : "sin_dato";
    if (estados.length > 1) { incompleta = true; aparta("ofertas.estado", null, "oferente_repetido_con_estados_distintos", { oferente: u.oferente }); }
    const conMotivo = grupo.find((g) => g.motivo);
    delete u.motivo; delete u.motivo_texto;
    if (u.estado === "rechazada" && conMotivo) { u.motivo = conMotivo.motivo; if (conMotivo.motivo_texto) u.motivo_texto = conMotivo.motivo_texto; }
    unicas.push(u);
  }

  const proceso = {};
  if (captura.metodo) {
    const r = comprobar(captura.metodo.cita, captura.metodo.pagina);
    if ((r.verificada || r.pagina_real) && RE_METODO[captura.metodo.nombre].test(nombrePlegado(captura.metodo.cita))) proceso.metodo = captura.metodo.nombre;
    else aparta("metodo", null, r.verificada || r.pagina_real ? "la_cita_no_nombra_el_metodo" : r.motivo || "cita_no_encontrada");
  }
  if (captura.trm) {
    const r = comprobar(captura.trm.cita, captura.trm.pagina);
    if ((r.verificada || r.pagina_real) && cifraEnCita(captura.trm.valor, captura.trm.cita, "trm")) proceso.trm = { valor: numeroDe(captura.trm.valor, "trm"), ...(captura.trm.fecha ? { fecha: String(captura.trm.fecha).slice(0, 40) } : {}) };
    else aparta("trm", null, r.verificada || r.pagina_real ? "cifra_fuera_de_la_cita" : r.motivo || "cita_no_encontrada");
  }
  if (captura.adjudicatario) {
    const a = captura.adjudicatario, r = comprobar(a.cita, a.pagina);
    if ((r.verificada || r.pagina_real) && nombreEnCita(a.nombre, a.cita)) {
      proceso.adjudicatario = { nombre: a.nombre };
      if (a.valor !== undefined) { if (cifraEnCita(a.valor, a.cita, "dinero")) proceso.adjudicatario.valor = numeroDe(a.valor, "dinero"); else aparta("adjudicatario.valor", null, "cifra_fuera_de_la_cita"); }
    } else aparta("adjudicatario", null, r.verificada || r.pagina_real ? "la_cita_no_nombra_al_adjudicatario" : r.motivo || "cita_no_encontrada");
  }
  const sinLeer = (Array.isArray(paginas_sin_leer) ? paginas_sin_leer : []).filter((n) => Number.isInteger(n) && n > 0);
  const util = captura.documento_util === true && unicas.length > 0;
  const completa = util && !incompleta && unicas.every((o) => o.estado !== "sin_dato") && !sinLeer.length && !recortado;
  return {
    captura: { documento_util: util, completa, ...(captura.documento_util === false && captura.motivo_no_util ? { motivo_no_util: String(captura.motivo_no_util).slice(0, 240) } : {}), ...proceso, ofertas: unicas },
    verificacion: { citas_total: total, citas_verificadas: verificadas, ofertas_recibidas: captura.ofertas.length, ofertas_verificadas: unicas.length,
      completa, ...(sinLeer.length ? { paginas_sin_leer: sinLeer.length } : {}), apartados: apartados.slice(0, 60), apartados_total: apartados.length },
  };
}

/* ── los hechos de una entidad, solo con capturas verificadas ────────────── */
/* `capturas`: las guardadas de la entidad ({ portafolio, id_proceso, captura }). Cuenta, no promedia: la
   pantalla dice «X de N» con su N (frecuencia natural), y un dato que falta es «sin dato», nunca cero. */
function hechosDeEntidad(capturas) {
  const H = { procesos: 0, ofertas: 0, habiles: 0, rechazadas: 0, sin_dato: 0, motivos: {}, metodos: {},
    precio: { con_dato: 0, gano_sin_el_mejor_precio: 0 }, recalculo: { con_dato: 0, con_diferencias: 0, cambia_el_primero: 0 }, fuera_del_precio: { con_dato: 0, con_diferencias: 0, ofertas_que_perdieron: 0, criterios: {} }, procesos_detalle: [] };
  for (const c of capturas || []) {
    const k = c && c.captura;
    if (!k || k.documento_util !== true || !Array.isArray(k.ofertas) || !k.ofertas.length) continue;
    H.procesos++;
    const det = { id_proceso: c.id_proceso || null, portafolio: c.portafolio || null, ofertas: k.ofertas.length, rechazadas: 0, gano_sin_el_mejor_precio: null };
    for (const o of k.ofertas) {
      H.ofertas++;
      if (o.estado === "habil") H.habiles++;
      else if (o.estado === "rechazada") { H.rechazadas++; det.rechazadas++; const m = o.motivo || "sin_motivo"; H.motivos[m] = (H.motivos[m] || 0) + 1; }
      else H.sin_dato++;
    }
    if (k.metodo) H.metodos[k.metodo] = (H.metodos[k.metodo] || 0) + 1;
    H.procesos_detalle.push(det);
    /* Las dos reglas que siguen comparan ofertas entre sí: solo valen en un proceso COMPLETO (ninguna oferta
       apartada, ninguna sin estado, ninguna página sin leer). Con una oferta de menos, la que faltaba podía ser la
       del mejor puntaje de precio, y la frase saldría al revés. */
    if (k.completa !== true) continue;
    /* ¿calculó bien el puntaje de precio? (PLAN_X20 tanda 14, lib/recalculo_informe): con el método del informe o el de su TRM */
    const rc = require("./recalculo_informe.js").recalcularInforme(k);
    if (rc.recalculable) {
      H.recalculo.con_dato++;
      if (rc.difieren) H.recalculo.con_diferencias++;
      if (rc.cambia_el_primero === true) H.recalculo.cambia_el_primero++;
      const plazo = rc.observacion ? require("./recalculo_informe.js").plazoDeObservacion({ fechaPublicacion: c.documento && c.documento.fecha_carga, modalidad: c.modalidad }) : null;
      det.recalculo = { difieren: rc.difieren, cambia_el_primero: rc.cambia_el_primero, frase: rc.frase, observacion: rc.observacion, plazo: plazo ? plazo.frase : null, plazo_hasta: plazo ? plazo.hasta : null };
    }
    const habiles = k.ofertas.filter((o) => o.estado === "habil");
    /* ¿ganó la de mejor puntaje de precio? Solo si TODOS los hábiles traen su puntaje de precio y el
       adjudicatario es uno de ellos: con un hábil sin puntaje no se sabe quién era el mejor en precio. El
       adjudicatario se busca primero con su nombre exacto y, si no está, con uno parecido. */
    const exactos = k.adjudicatario ? habiles.filter((o) => claveDeOferente(o.oferente) === claveDeOferente(k.adjudicatario.nombre)) : [];
    const gan = exactos.length ? exactos : k.adjudicatario ? habiles.filter((o) => parecido(o.oferente, k.adjudicatario.nombre)) : [];
    if (habiles.length >= 2 && gan.length === 1 && habiles.every((o) => typeof o.puntaje_precio === "number")) {
      const mejor = Math.max(...habiles.map((o) => o.puntaje_precio));
      H.precio.con_dato++;
      det.gano_sin_el_mejor_precio = gan[0].puntaje_precio < mejor - 1e-9;
      if (det.gano_sin_el_mejor_precio) H.precio.gano_sin_el_mejor_precio++;
    }
    /* ¿sacaron todos los mismos puntos fuera del precio? total − precio, solo con los dos comprobados */
    const conAmbos = habiles.filter((o) => typeof o.puntaje_precio === "number" && typeof o.puntaje_total === "number");
    if (conAmbos.length >= 2 && conAmbos.length === habiles.length) {
      const fuera = conAmbos.map((o) => Math.round((o.puntaje_total - o.puntaje_precio) * 1e6) / 1e6);
      const max = Math.max(...fuera);
      H.fuera_del_precio.con_dato++;
      /* «perdió» es quedar a más de 0,01 del mejor: los totales se publican con dos decimales y el redondeo no es una pérdida */
      const perdieron = conAmbos.filter((o, i) => fuera[i] < max - 0.01);
      if (perdieron.length) {
        H.fuera_del_precio.con_diferencias++;
        H.fuera_del_precio.ofertas_que_perdieron += perdieron.length;
        /* qué criterio les faltó, cuando la captura trae el desglose: el que sacó menos que el mejor del proceso */
        const mejores = {};
        for (const o of conAmbos) for (const x of o.otros_puntos || []) mejores[x.criterio] = Math.max(mejores[x.criterio] ?? -Infinity, x.puntos);
        for (const o of perdieron) for (const x of o.otros_puntos || []) if (x.puntos < mejores[x.criterio] - 0.01) H.fuera_del_precio.criterios[x.criterio] = (H.fuera_del_precio.criterios[x.criterio] || 0) + 1;
      }
    }
  }
  return H;
}

/* ── lo que la sesión recibe para trabajar ───────────────────────────────── */
const INSTRUCCIONES = [
  "Lea el documento (un informe de evaluación, una resolución de adjudicación o un acta de un proceso de obra pública) y devuelva UN objeto JSON con el esquema `esquema`.",
  "Por cada oferta que el documento nombre: el oferente tal como está escrito; si quedó hábil, rechazada o no se sabe («sin_dato»); si fue rechazada, el motivo (una categoría) y su frase; y lo que el documento cifre de ella: valor de la oferta, puntaje de precio, puntaje total y los otros puntos por criterio.",
  "Las cifras van como TEXTO, copiadas tal cual del documento («$ 942,406,356.00», «49,5»): la aplicación las busca dentro de la cita.",
  "Cada oferta lleva `cita` (de 20 a 200 caracteres, copiada literal de UNA página) que contenga el nombre del oferente y todas las cifras que usted le da, y `pagina` (el número de «=== Página N ===»). Si el estado está en otra parte (por ejemplo, la tabla de rechazos), dé además `estado_cita` y `estado_pagina`.",
  "Una sola entrada por oferente: si aparece en dos tablas (habilitación y ponderación), junte sus datos en una entrada, con la cita de la fila que trae las cifras y `estado_cita` para la otra. Una cita de más de 200 caracteres se aparta entera.",
  "Si el documento numera las propuestas, dé `numero` (el número tal cual, «6»): tiene que estar en la cita pegado al nombre, en la misma fila. Hace falta cuando dos oferentes se llaman casi igual en la MISMA tabla («CONSORCIO HERVEO ETAPA 1» y «CONSORCIO HERVEO ETAPA 1.», propuestas 1 y 6): la aplicación los separa solo si cada uno trae su número y su nombre tal como está escrito en su fila. Sin eso los junta en uno, y si sus cifras chocan el proceso queda incompleto. No deje fuera a ninguno, y no ponga como número el orden de elegibilidad ni un puntaje.",
  "Si la tabla parte el nombre del oferente en varias líneas, o mete otras columnas en medio, la cita va igual: copiada literal de la página, con esas líneas y celdas en medio, hasta 200 caracteres, y empezando en la línea donde empieza el nombre (las cifras de un nombre partido se buscan desde ahí). La aplicación encuentra el nombre aunque venga partido.",
  "Una oferta que aparece en la tabla de ponderación o de puntajes es hábil. Si el documento no dice el estado de una oferta, ponga «sin_dato»: no lo deduzca. El motivo de un rechazo necesita su palabra en el texto («experiencia», «liquidez», «garantía»…): si el documento no la trae, use «otro».",
  "Método (`metodo`), TRM (`trm`) y adjudicatario (`adjudicatario`), solo si el documento los dice, con su cita. Lo que no esté en el texto se omite: nunca un cero ni un valor estimado.",
  "Si el documento no trae evaluación de ofertas (por ejemplo, un acta de apertura), devuelva `documento_util: false`, `motivo_no_util` y `ofertas: []`.",
].join("\n");
const COMO_DEVOLVER = "POST /api/pliego?op=evaluacion con { portafolio, motor: \"sesion\", texto_guardado_el, captura }, con las mismas cabeceras de credencial con las que pidió el expediente, como dice la habilidad. `texto_guardado_el` es el del expediente: si el texto cambió mientras tanto, responde 409 y hay que pedir el expediente otra vez. La respuesta dice cuántas citas se comprobaron y qué se apartó y por qué.";

/* ── claves en Redis (los ayudantes de lib/almacen.js las escriben) ──────── */
const TEXTO_TTL_SEG = 30 * 86400;          // el texto solo hace falta hasta que la sesión lo lea
const CAPTURA_TTL_SEG = 400 * 86400;       // lo verificado dura más de un año: es la historia de la entidad
const claveCaptura = (portafolio) => `evaluacion:${portafolio}`;
const claveTexto = (portafolio) => `evaluacion:texto:${portafolio}`;
/* UN TEXTO RELEÍDO VUELVE A LA COLA (3-nov-2026): si el lector relee un documento que ya tiene captura (le faltó OCR
   por una falla pasajera), esta marca lo pone otra vez en los pendientes hasta que llegue la captura nueva. Dura lo
   que el texto. */
const claveRelectura = (portafolio) => `evaluacion:relectura:${portafolio}`;
const CLAVE_PENDIENTES = "evaluacion:pendientes";
/* LOS PROCESOS CON SU EVALUACIÓN COMPLETA (28-oct-2026, decisión del dueño tras el consejo): HASH portafolio →
   fecha de la lectura, sin caducidad. Es el contador que Precios enseña frente a la meta de la prueba del % por
   precio (200 procesos de 2026 por modalidad con quién quedó hábil, docs/MEMORIA.md). Un HASH y no un número: la
   misma evaluación leída dos veces cuenta una vez, y la que deja de estar completa sale. */
const CLAVE_COMPLETAS = "evaluacion:completas";
const claveEntidad = (clave) => `evaluacion:entidad:${clave}`;
const MAX_POR_LECTURA = 5;                 // procesos cerrados que se leen por cada pulsación del botón

module.exports = {
  papel, PRIORIDAD, elegirDocumento, nombrePlegado,
  MOTIVOS, MOTIVO_TEXTO, CRITERIOS, CRITERIO_TEXTO, METODOS_CAPTURA, ESTADOS, ESQUEMA, MAX_OFERTAS,
  numeroDe, cifraEnCita, nombreEnCita, numeroDePropuesta, dondeEmpiezaElNombre, claveDeOferente, parecido, verificarCaptura, hechosDeEntidad,
  INSTRUCCIONES, COMO_DEVOLVER,
  TEXTO_TTL_SEG, CAPTURA_TTL_SEG, claveCaptura, claveTexto, claveRelectura, CLAVE_PENDIENTES, CLAVE_COMPLETAS, claveEntidad, MAX_POR_LECTURA,
};
