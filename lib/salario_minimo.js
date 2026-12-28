/* lib/salario_minimo.js · El salario mínimo de cada año, con su decreto, y cuál le toca a cada proceso
   ─────────────────────────────────────────────────────────────────────────────
   LA ÚNICA COPIA de la cifra (26-dic-2026). Estaba escrita a mano en cuatro sitios
   (perfiles, parámetros, la guía y la puerta de entrada) y sin año: el 1 de enero la
   aplicación habría seguido con la del año anterior sin un solo aviso. Aquí se pregunta
   al LLAMAR, con el día de Colombia, y no al arrancar.

   TRES PREGUNTAS DISTINTAS, y ninguna es «el vigente» a secas:
   · lo que se paga HOY (la hora de mano de obra, el prompt de precios, el tope que el
     dueño se fija, un contrato escrito en pesos): `smmlvHoy()`;
   · la CAPACIDAD de contratación: el del año en que se publicó el pliego DEFINITIVO.
     Lo dice el factor E: «el presupuesto oficial estimado debe ser liquidado con el
     SMMLV para el año de publicación del pliego de condiciones definitivo del proceso de
     contratación» (Guía CCE-EICP-GI-22 del 29-sep-2023, pág. 12, y el documento base de
     licitación de transporte versión 4, Resolución 465 de 2024);
   · la EXPERIENCIA exigida como porcentaje del presupuesto: el pliego tipo (num. 3.5.9)
     NO dice el año, y las entidades no lo resuelven igual. Medido en obras publicadas en
     2025 y cerradas en 2026: INVIAS (5 actas; LP-DEO-SMCN-038-2025, pág. 60) y el IDU
     (IDU-LP-SGDU-014-2025, pág. 18) usan el del CIERRE; la Gobernación del Cesar
     (LOP-SIN-0009-2025, págs. 6 y 7), el de la PUBLICACIÓN. Por eso se juzga con los dos y
     se compara lo que contestan: `conLosDosSalarios`, la única manera de hacerlo.
   Un salario mayor convierte el mismo presupuesto en MENOS salarios: el del cierre pide
   menos y el de la publicación, más. Con el mismo año en los dos lados no cambia nada,
   que es el caso de casi todos los procesos: los que cruzan el 1 de enero son los de
   diciembre (98 obras de 2025 a 2026).

   CADA DICIEMBRE: se agrega el año nuevo con su decreto LEÍDO, no de una noticia. Si
   falta, la aplicación sigue con el último conocido y lo dice (`en_tabla: false`), y la
   suite se pone en rojo («unidad salario mínimo por año»). */
"use strict";

const { hoyColombia, fechaOperable } = require("./habiles.js");
const { diferida } = require("./diferida.js");
// lib/filtros llega hasta aquí por rup → capacidad
const rangoDeFase = diferida(() => require("./filtros.js").rangoDeFase);
const fechaCierre = diferida(() => require("./negocio.js").fechaCierre);

/* Los decretos, leídos el 26-dic-2026 en el normograma de la Cancillería (2024 y 2025) y
   en dapre.presidencia.gov.co (2026). El auxilio de transporte de 2025 sale de los
   considerandos del Decreto 1470 de 2025, que cita el Decreto 1573 de 2024. */
const TABLA = Object.freeze({
  2025: Object.freeze({ salario: 1423500, auxilio: 200000, norma: "Decreto 1572 de 2024", norma_auxilio: "Decreto 1573 de 2024" }),
  2026: Object.freeze({ salario: 1750905, auxilio: 249095, norma: "Decreto 1469 de 2025", norma_auxilio: "Decreto 1470 de 2025" }),
  2027: Object.freeze({ salario: 1927746, auxilio: 294254, norma: "Decreto 1985 de 2026", norma_auxilio: "Decreto 1986 de 2026" }),
});
const ANIOS = Object.freeze(Object.keys(TABLA).map(Number)); // las claves enteras de un objeto salen siempre de menor a mayor
const PRIMERO = ANIOS[0], ULTIMO = ANIOS[ANIOS.length - 1];

const anioHoy = (ahoraMs) => Number(hoyColombia(ahoraMs).slice(0, 4));

/* El de un año. Si la tabla no lo trae, el más cercano que sí trae, y lo DICE: una cifra
   del año anterior presentada como la de este es justo el defecto que este módulo quita. */
function salarioDe(anio, ahoraMs) {
  const a = Number.isInteger(anio) ? anio : anioHoy(ahoraMs);
  const usado = TABLA[a] ? a : a < PRIMERO ? PRIMERO : ULTIMO;
  return { anio: a, anio_usado: usado, en_tabla: usado === a, ...TABLA[usado] };
}
const salarioHoy = (ahoraMs) => salarioDe(anioHoy(ahoraMs));
const smmlvHoy = (ahoraMs) => salarioHoy(ahoraMs).salario;

/* ── el año que le toca a un proceso ───────────────────────────────────── */
const anioDeFecha = (v) => {
  const f = String(v == null ? "" : v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(f) && fechaOperable(f) ? Number(f.slice(0, 4)) : null;
};

/* LAS FECHAS POR FASE VIENEN CINCO HORAS ATRÁS. Medido el 27-dic-2026 en las 1.032 obras
   publicadas entre el 20-dic-2025 y el 20-ene-2026 que traen las dos: la de la fase es siempre
   `fecha_de_publicacion_del` menos cinco horas, y la que está en hora de Colombia es esta (con
   ella 1.009 se publicaron entre las 6 de la mañana y la medianoche; con la otra, 107 saldrían
   entre la 1 y las 5 de la mañana). Un pliego del 1 de enero a las 12:18 de la noche quedaba en
   el año anterior: les pasó a 53 de los 63 procesos publicados antes de las 6 ese día. Si las
   dos hablan de la misma publicación (menos de un día entre ellas), manda la hora de Colombia. */
const enHoraDeColombia = (fila, campo) => (Math.abs(Date.parse(fila.fecha_de_publicacion_del) - Date.parse(fila[campo])) < 86400e3 ? fila.fecha_de_publicacion_del : fila[campo]);

/* EL AÑO DEL PLIEGO DEFINITIVO. `fecha_de_publicacion_fase_3` es la de la fase de ofertas
   (medido el 26-dic-2026: viene en las 23.985 obras en «Presentación de oferta» publicadas
   desde el 1-oct-2025). En la manifestación manda `fecha_de_publicacion`. Un BORRADOR no
   tiene pliego definitivo todavía: saldrá hoy o después, así que cuenta el año de hoy. */
function anioDelPliego(fila, ahoraMs) {
  const hoy = anioHoy(ahoraMs);
  if (!fila) return { anio: hoy, origen: "sin_proceso" };
  const definitivo = anioDeFecha(enHoraDeColombia(fila, "fecha_de_publicacion_fase_3"));
  if (definitivo) return { anio: definitivo, origen: "pliego_definitivo" };
  const fase = rangoDeFase(fila);
  if (fase === 0 || (fase === -1 && anioDeFecha(fila.fecha_de_publicacion_fase_2))) return { anio: hoy, origen: "borrador" };
  const publicado = anioDeFecha(enHoraDeColombia(fila, "fecha_de_publicacion")) || anioDeFecha(fila.fecha_de_publicacion_del) || anioDeFecha(fila.fecha_de_ultima_publicaci);
  return publicado ? { anio: publicado, origen: "publicacion" } : { anio: hoy, origen: "sin_fecha" };
}

/* Los dos salarios de un proceso. `cruza`: se publicó en un año y cierra en el siguiente
   (o en el otro), con salarios distintos. Un cierre a más de dos años es una fecha mal
   escrita, y uno anterior a la publicación no dice nada: ninguno de los dos cuenta. */
function salariosDelProceso(fila, ahoraMs) {
  const p = anioDelPliego(fila, ahoraMs);
  const c = fila ? anioDeFecha(fila.fecha_cierre || fechaCierre(fila)) : null;
  const cierre = c != null && c > p.anio && c <= p.anio + 2 ? c : p.anio;
  const publicacion = salarioDe(p.anio, ahoraMs), alCierre = salarioDe(cierre, ahoraMs);
  return { publicacion, cierre: alCierre, cruza: publicacion.salario !== alCierre.salario, origen: p.origen };
}
/* el de la capacidad de contratación: la regla escrita, sin ambigüedad */
const salarioDelPliego = (fila, ahoraMs) => salarioDe(anioDelPliego(fila, ahoraMs).anio, ahoraMs).salario;

/* El presupuesto en salarios mínimos con los dos. `alto` es el que más pide y `bajo` el que
   menos (iguales si el proceso no cruza de año). */
function presupuestoEnSalarios(presupuestoCOP, salarios) {
  const v = Number(presupuestoCOP);
  if (!(v > 0)) return { alto: null, bajo: null };
  const s = salarios || salariosDelProceso(null);
  const a = v / s.publicacion.salario, b = v / s.cierre.salario;
  return { alto: Math.max(a, b), bajo: Math.min(a, b) };
}

/* JUZGAR CON LOS DOS Y COMPARAR LO QUE CONTESTAN (27-dic-2026): la única manera de tratar un
   proceso que cruza el 1 de enero. `juzgar(presupuesto en salarios)` es el juicio de quien
   llama y `respuesta(juicio)`, lo que de él ve quien lo lee. Si los dos contestan igual, el año
   no importa y no se menciona. Si no, `cambia`: ni se afirma ni se niega, y se dice qué
   contesta cada uno. Antes cada sitio miraba lo suyo —uno el estado, otro el año, otro nada— y
   la revisión adversaria encontró siete respuestas que cambiaban con el año sin decirlo.
   Un «no» solo es seguro con el que menos pide, y un «sí», con el que más. */
function conLosDosSalarios(enSalarios, juzgar, respuesta = (x) => x) {
  const menosPide = juzgar(enSalarios.bajo);
  if (enSalarios.alto === enSalarios.bajo) return { menosPide, masPide: menosPide, cambia: false };
  const masPide = juzgar(enSalarios.alto);
  return { menosPide, masPide, cambia: JSON.stringify(respuesta(menosPide)) !== JSON.stringify(respuesta(masPide)) };
}

/* La frase para quien lee la experiencia de un proceso que cruza el año. Una sola redacción
   para la ficha, el reparto y el dictamen. null si no cruza: no hay nada que preguntar. Del
   pliego solo se dice el año si se sabe: en borrador el definitivo todavía no existe, y sin
   ninguna fecha de publicación se cuenta el de hoy. `preguntar: false` cuando la respuesta
   de la entidad no cambiaría nada. */
const DEL_PLIEGO = Object.freeze({ borrador: "El pliego definitivo todavía no sale", sin_fecha: "SECOP II no publica cuándo salió el pliego" });
function fraseDosSalarios(salarios, { preguntar = true } = {}) {
  if (!salarios || !salarios.cruza) return null;
  const pliego = DEL_PLIEGO[salarios.origen] || `El pliego es de ${salarios.publicacion.anio}`;
  return `${pliego} y el proceso cierra en ${salarios.cierre.anio}: unas entidades pasan el presupuesto a salarios mínimos con el del año del pliego y otras con el del año del cierre.${preguntar ? " Pregúntele a la entidad con cuál lo hace." : ""}`;
}

module.exports = { TABLA, ANIOS, anioHoy, salarioDe, salarioHoy, smmlvHoy, anioDelPliego, salariosDelProceso, salarioDelPliego, presupuestoEnSalarios, conLosDosSalarios, fraseDosSalarios };
