"use strict";
/* ============================================================================
   lib/competencia_por_tamano · ¿Cuántas ofertas llegan a los procesos de este tamaño en esta entidad?
   ----------------------------------------------------------------------------
   PLAN_X20, tanda 1 (11-nov-2026). PURO: sin red ni Redis. Lo llaman el índice de competencia
   (lib/indice_competencia, que acumula y publica) y la medición del plan
   (tools/analisis/plan_x20/medir.js, que lo prueba fuera de muestra): la MISMA regla en los dos.

   Dos cosas distintas, con nombres distintos:
   · EL HECHO (`frasePorTamano`): de los procesos adjudicados de ESTA entidad, en esta modalidad y
     en este tamaño de presupuesto, cuántos tuvieron una sola oferta, cuántos una o dos. Es un
     conteo: «Una sola oferta en 9 de sus 11 procesos de menor cuantía de $150 a $300 millones».
   · EL ANUNCIO (`anunciarPoca`): la proporción ESPERADA de procesos con una o dos ofertas, con el
     historial de la entidad en ese tamaño encogido hacia la entidad entera, hacia su departamento en
     ese tamaño y hacia el país en ese tamaño (K = 4 procesos «virtuales» en cada nivel). No se
     enseña como cifra: solo ORDENA «Las menos peleadas». Medido el 11-nov-2026 en menor cuantía de
     obra (aprende con 2024-2025, prueba con 2026): donde anunció 80 % o más, en 760 procesos de
     entidades con 4 o más previos, el 90,7 % tuvo una o dos ofertas (docs/PLAN_X20.md § 2.3).
     Se publica solo donde se midió y resistió (`MODALIDADES_ANUNCIO`). Medido otra vez el
     11-nov-2026 con la población que cuenta Detekta (`cuentaParaCompetencia` y `oferentesDe`,
     tools/analisis/plan_x20/poblacion.js y poblacion_2026-11-11.json): donde dijo 80 % o más
     acertó en menor cuantía 89,9 % (907 procesos), en mínima cuantía 91,6 % (311) y en régimen
     especial 96,4 % (110); en licitación 72,7 % (44): NO se publica allí. Directa con ofertas
     acierta 98,3 %, pero sin regla ya es 98,8 %: no informa y tampoco se publica.
     Medido otra vez el 28-dic-2026, SOLO en obra y con el índice de la aplicación (aprende con
     2024-2025, prueba con 2026): donde dice 80 % o más, menor cuantía 85,6 % (1.001 procesos),
     mínima 85,8 % (472) y régimen especial 92,2 % (90). El orden aguanta (bitácora s28).
   Cortes de tamaño: los de la medición (menos de $150 millones, 150-300, 300-500, 500-1.000 y más
   de 1.000), en pesos del presupuesto publicado.
   ============================================================================ */

const { NOMBRE_MES } = require("./habiles.js");

const CORTES_TAMANO = [150e6, 300e6, 500e6, 1000e6];
const ROTULOS_TAMANO = [
  "de menos de $150 millones", "de $150 a $300 millones", "de $300 a $500 millones",
  "de $500 a $1.000 millones", "de más de $1.000 millones",
];
const K = 4;                    // encogimiento: procesos «virtuales» con la tasa del nivel de arriba
const MIN_HISTORIAL = 4;        // la entidad «tiene historial» con 4 o más procesos contados (en la modalidad)
const UMBRAL_POCA = 0.8;        // anuncio de poca competencia (una o dos ofertas)
const UMBRAL_MUCHA = 0.3;       // anuncio de mucha competencia
const MODALIDADES_ANUNCIO = Object.freeze(["abreviada", "minima", "especial"]);
const MODALIDAD_EN_FRASE = Object.freeze({
  abreviada: "de menor cuantía", licitacion: "de licitación", minima: "de mínima cuantía",
  especial: "de régimen especial", meritos: "de concurso de méritos", subasta: "de subasta",
  directa: "de contratación directa",
});

/* Tramo del presupuesto (0..4), o null sin presupuesto: «sin dato» no es el tramo más chico. */
function tramoTamano(presupuesto) {
  if (presupuesto == null || presupuesto === "") return null;
  const v = Number(presupuesto);
  if (!Number.isFinite(v) || v <= 0) return null;
  let i = 0;
  while (i < CORTES_TAMANO.length && v >= CORTES_TAMANO[i]) i++;
  return i;
}

/* La clave del segmento «modalidad|tramo», o null si falta cualquiera de las dos. */
function claveSegmento(modalidad, tramo) {
  return modalidad && modalidad !== "otra" && Number.isInteger(tramo) ? `${modalidad}|${tramo}` : null;
}

/* Suma un proceso con `ofertas` (entero ≥ 1) a un contador [procesos, una_o_dos, una]. */
function sumarOfertas(c, ofertas) {
  c[0]++;
  if (ofertas <= 2) c[1]++;
  if (ofertas === 1) c[2]++;
  return c;
}

/* (aciertos + K·previa) / (n + K); sin previa (null) no hay anuncio. */
const encoger = (n, poca, previa) => (previa == null ? null : (poca + K * previa) / (n + K));
const tasa = (c) => (c && c[0] > 0 ? c[1] / c[0] : null);

/* EL ANUNCIO, en cuatro niveles. Cada argumento es un contador [procesos, una_o_dos, …]:
     modalidad   todos los procesos de esa modalidad en el país
     tamano      los de esa modalidad y ese tramo en el país
     depto       los de esa modalidad y ese tramo en el departamento de la entidad
     entidad     los de la entidad en esa modalidad, de cualquier tamaño
     entidadTam  los de la entidad en esa modalidad y ese tramo
   Devuelve {base, tamano, depto, entidad} (las tasas de cada nivel; `entidad` es el anuncio), o
   null si no hay ni la base del país. Es la regla de `modeloCompetencia` de la medición del plan. */
function anunciarPoca({ modalidad, tamano, depto, entidad, entidadTam }) {
  const base = tasa(modalidad);
  if (base == null) return null;
  const pTam = tasa(tamano) ?? base;
  const d = depto || [0, 0];
  const pDep = encoger(d[0], d[1], pTam);
  const e = entidad || [0, 0];
  const pEntGen = encoger(e[0], e[1], pDep);
  const t = entidadTam || [0, 0];
  const pEnt = encoger(t[0], t[1], pEntGen);
  return { base, tamano: pTam, depto: pDep, entidad: pEnt };
}

/* LO QUE LA FRASE AFIRMA: «una» (una sola), «dos» (una o dos), «tres» (tres o más) o null (reparto sin mayoría, o menos
   de MIN_HISTORIAL). La usan la frase y su comprobación: una sola regla para las dos. */
function claseDeFrase(contador) {
  if (!Array.isArray(contador)) return null;
  const [n, poca, una] = contador;
  if (!(n >= MIN_HISTORIAL)) return null;
  return una > n / 2 ? "una" : poca > n / 2 ? "dos" : n - poca > n / 2 ? "tres" : null;
}

/* QUÉ TAN CLARA ERA LA MAYORÍA. Medido (muestra pública, menor cuantía): «una sola» volvió a pasar en 85 % cuando 8 de cada
   10 o más habían sido así, y en 51 % cuando fueron poco más de la mitad: juntarlas le prometería de más a las flojas. */
function fuerzaDe(contador, clase) {
  const [n, poca, una] = contador;
  const parte = (clase === "una" ? una : clase === "dos" ? poca : n - poca) / n;
  return parte >= 0.8 ? "alta" : parte >= 2 / 3 ? "media" : "baja";
}
const FUERZA_EN_FRASE = Object.freeze({
  alta: "donde 8 de cada 10 o más fueron así",
  media: "donde entre 2 de cada 3 y 8 de cada 10 fueron así",
  baja: "donde fueron así más de la mitad, pero menos de 2 de cada 3",
});

/* ¿SE CUMPLE LO QUE DICE LA FRASE? (28-dic-2026). La tarjeta dice un hecho del historial que se lee como anuncio; la
   comprobación cuenta, proceso por proceso, si volvió a pasar lo que la frase decía con el historial de los MESES
   ANTERIORES (lib/indice_competencia, al construir el índice), separada por la fuerza de esa mayoría. Se cuenta por
   segmento «modalidad|tramo», el mismo de la frase: juntar tamaños decía «una sola oferta, 82 %» debajo de una entidad de
   más de $1.000 millones, donde en general llega una sola en 9 de cada 100. Se publica con MIN_CASOS_COMPROBADOS casos o
   más por segmento, clase y fuerza. `base` = [procesos, una_o_dos, una] de TODOS los del segmento: cuánto pasa sin mirar el
   historial. */
const MIN_CASOS_COMPROBADOS = 100;
const CUMPLE = Object.freeze({ una: (k) => k === 1, dos: (k) => k <= 2, tres: (k) => k >= 3 });
const sinCasos = () => ({ alta: [0, 0], media: [0, 0], baja: [0, 0] });
function comprobar(porSegmento, segmento, contadorPrevio, ofertas) {
  const m = porSegmento[segmento] || (porSegmento[segmento] = { base: [0, 0, 0], una: sinCasos(), dos: sinCasos(), tres: sinCasos() });
  sumarOfertas(m.base, ofertas);
  const clase = claseDeFrase(contadorPrevio);
  if (!clase) return;
  const celda = m[clase][fuerzaDe(contadorPrevio, clase)];
  celda[0]++;
  if (CUMPLE[clase](ofertas)) celda[1]++;
}
/* La línea bajo la frase, o null: sin los casos suficientes, o sin saber desde cuándo se contó, no se afirma nada. */
function fraseComprobada(comprobacion, modalidad, tramo, contador) {
  const clase = claseDeFrase(contador), segmento = claveSegmento(modalidad, tramo);
  const m = clase && segmento && comprobacion && comprobacion.por_segmento ? comprobacion.por_segmento[segmento] : null;
  const fuerza = m && m[clase] ? fuerzaDe(contador, clase) : null;
  if (!fuerza || !Array.isArray(m.base) || !Array.isArray(m[clase][fuerza])) return null;
  const [casos, aciertos] = m[clase][fuerza], [todos, unaODos, unas] = m.base;
  if (!(casos >= MIN_CASOS_COMPROBADOS) || !(aciertos >= 0 && aciertos <= casos) || !(todos > 0)) return null;
  const desde = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(comprobacion.desde || ""));
  if (!desde) return null;
  const general = clase === "una" ? unas : clase === "dos" ? unaODos : todos - unaODos;
  const n = (x) => Math.round(x).toLocaleString("es-CO");
  const donde = ["procesos", MODALIDAD_EN_FRASE[modalidad], "de ese tamaño"].filter(Boolean).join(" ");
  return `Comprobado desde ${NOMBRE_MES[Number(desde[2]) - 1]} de ${desde[1]}: con un historial ${FUERZA_EN_FRASE[fuerza]}, volvió a pasar en ${n(aciertos)} de ${n(casos)} ${donde}; en general, en ${n((100 * general) / todos)} de cada 100.`;
}

/* EL HECHO en una frase, o null si la entidad tiene menos de MIN_HISTORIAL procesos de ese tamaño.
   Dice la clase que tiene MÁS de la mitad, con su conteo, sin porcentajes ni promedios. Sin clase
   mayoritaria (un empate a la mitad) dice el reparto entero: presentar como «lo que pasa aquí» una
   mitad, y siempre hacia la poca competencia, era cierto y engañoso (revisión adversaria del
   11-nov-2026: [6, 3, 3] decía «Una sola oferta en 3 de sus 6»). */
function frasePorTamano(contador, modalidad, tramo) {
  if (!Array.isArray(contador)) return null;
  const [n, poca, una] = contador;
  if (!(n >= MIN_HISTORIAL) || !Number.isInteger(tramo) || !ROTULOS_TAMANO[tramo]) return null;
  const donde = [MODALIDAD_EN_FRASE[modalidad], ROTULOS_TAMANO[tramo]].filter(Boolean).join(" ");
  const de = (k) => `en ${k} de sus ${n} procesos ${donde}`;
  const clase = claseDeFrase(contador);
  if (clase === "una") return `Una sola oferta ${de(una)}.`;
  if (clase === "dos") return `Una o dos ofertas ${de(poca)}.`;
  if (clase === "tres") return `Tres ofertas o más ${de(n - poca)}.`;
  const dos = poca - una, mas = n - poca;
  const partes = [[una, "con una sola oferta"], [dos, "con dos"], [mas, "con tres o más"]].filter(([k]) => k > 0).map(([k, t]) => `${k} ${t}`);
  return `De sus ${n} procesos ${donde}: ${partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}` : partes[0]}.`;
}

module.exports = {
  CORTES_TAMANO, ROTULOS_TAMANO, K, MIN_HISTORIAL, UMBRAL_POCA, UMBRAL_MUCHA, MODALIDADES_ANUNCIO, MODALIDAD_EN_FRASE,
  tramoTamano, claveSegmento, sumarOfertas, anunciarPoca, frasePorTamano, MIN_CASOS_COMPROBADOS, claseDeFrase, fuerzaDe, comprobar, fraseComprobada,
};
