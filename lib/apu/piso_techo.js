"use strict";
/* Panel Piso / Techo — la única pregunta que importa: ¿me presento o no, y a cuánto?
   (Plan maestro Detekta v3, Fase 3, ago 2026.)

   Es una capa PURA sobre datos que la acción `rentabilidad` de /api/apu YA
   reúne: el resumen del presupuesto (costo directo, AIU), la baja histórica
   (`lib/indice_baja.bajaDeMercado`, cascada entidad+familia → entidad →
   departamento+familia con MÍNIMO 5 procesos), la competencia de la entidad
   (`lib/indice_competencia.competenciaDe`, mínimo 5) y la cuantía publicada.
   No lee Redis, no recalcula el costo directo, no reimplementa la cascada:
   un segundo cálculo de cualquiera de los tres divergiría del primero a la
   primera corrección (la lección de `total_procesos`/`procesos_contados`), y
   aquí la divergencia sería entre el precio que la app RECOMIENDA y el que
   enseña al lado.

   Tres reglas que no se negocian:
   · «Sin referencia» sin techo. Un techo calculado sobre tres procesos es peor
     que ningún techo, porque el usuario lo va a creer. Si la baja no tiene base
     (n < 5 en los tres niveles), el panel enseña el piso y lo dice. NUNCA se
     usa el índice por SEGMENTO (mínimo 3, último recurso de otra pantalla).
   · El número de oferentes de un proceso ABIERTO no existe: `hgi6-6wh3` (que
     lista los proponentes) responde 0 filas hasta la apertura de ofertas —
     medido 2026-08-15 sobre procesos reales, ver docs/datos.md §5. Lo que sí
     tiene base es CUÁNTOS SUELEN presentarse a esta entidad (histórico, n ≥ 5).
     Un conteo desconocido viaja en `null` y se dice «Sin referencia», jamás 0.
   · El veredicto es una FRASE completa con sus cifras, nunca un porcentaje
     suelto. La cifra que la sostiene viaja al lado con su fuente.

   FÓRMULAS (las del encargo, con una precisión):
     costo_total     = CD × (1 + A + I + U_min)          [aditivo, la convención de los pliegos tipo]
     piso_rentable   = costo_total ÷ (1 − τ)             τ = contribución 5 % + deducciones de acta declaradas
     techo           = presupuesto_oficial × (1 − baja_mediana)     solo con n ≥ 5
                       EN LICITACIÓN DE OBRA (28-dic-2026) no hay UN techo sino dos precios, contados en las de todo el
                       país: el centro de las ofertas cuando llegan tres o más —que ocupa el lugar del techo— y el de
                       una o dos (lib/dos_precios_licitacion; `dos_precios` en la respuesta)
     umbral_temerario= presupuesto_oficial × (1 − baja)  (referencia por modalidad, umbralTemerario;
                                                          la media−σ de las ofertas no se conoce
                                                          antes del cierre)
   La precisión es τ: el encargo escribe «costo_total con la utilidad mínima»,
   pero la contribución especial de obra pública (Ley 418/1997) y las estampillas
   se descuentan de cada acta y NO están dentro de la A del catálogo (el motor de
   rentabilidad las trata como línea aparte a propósito). Un piso que no las
   cubriera prometería «no perder plata» perdiéndola en cada pago. Sin las
   deducciones cargadas, τ solo lleva el 5 % y el piso se declara COTA INFERIOR. */

/* este panel corre por cada fila de la lista: lo que pide prestado se busca una vez (lib/diferida) */
const { diferida } = require("../diferida.js");
const GAN = require("../../public/ganancia.js");
const modalidadEnLlano = diferida(() => require("../guia_proceso.js").modalidadEnLlano); // guia_proceso arrastra medio lib/
const dondeSeMidio = diferida(() => require("../indice_baja.js").dondeSeMidio);
const precioNoPrediceEn = diferida(() => require("../frecuencia_precio.js").precioNoPrediceEn);
const dosPrecios = diferida(() => require("../dos_precios_licitacion.js").dosPrecios);
const miles = diferida(() => require("../lenguaje_pantalla.js").miles);

const CONTRIBUCION_PCT_DEFECTO = (() => {
  try { return require("./calculo.js").CONTRIBUCION_OBRA_PUBLICA; } catch (_) { return 5; }
})();
const MIN_PROCESOS_TECHO = 5;   // la regla sagrada del encargo: n ≥ 5 en los tres niveles
const TEMERARIO_PCT = 20;       // «por debajo del 80 % del presupuesto» — REFERENCIA donde no hay medición (ver umbralTemerario)

/* El corte de la alerta de precio artificialmente bajo, POR MODALIDAD (18-oct-2026).
   La norma (Decreto 1082 de 2015, art. 2.2.1.1.2.2.4) no fija un porcentaje: el corte es
   una referencia, y donde hay medición sale de la base nacional de obra de SECOP II
   (`scripts/base_obra`, p6dx-8zbt + wi7w-2nvm, adjudicados 2024 → corte del 17-oct-2026):
   de cada 100 ganadoras, a cuántas les habría saltado la alerta. En licitación y menor
   cuantía el precio de quien gana cae cerca del centro de las ofertas (piso medido, mediana
   − una desviación: 93,3 % y 93,4 % del presupuesto) y a 80 % la alerta casi nunca saltaba
   (2 de 1.750; 27 de 5.387): a 88 % salta a 17 de 1.750 y a 116 de 5.387. En mínima gana el
   menor precio y a 80 % saltaba a 734 de 3.708 ganadoras: a 70 %, a 258 (conteos del 17-oct, antes
   del rescate bajo el 50 %; los vigentes son los de la tabla). Los dos cortes los
   decidió el dueño el 18-oct-2026. Sin medición (otra modalidad o desconocida) se queda la
   referencia de siempre: en precios cuesta más una alerta falsa que una tardía.
   La modalidad se clasifica con la regla que ya existe (lib/guia_proceso.modalidadEnLlano). */
const TEMERARIO_POR_MODALIDAD = Object.freeze({
  // los conteos son DATOS (cifras.json, `umbral_alerta`, campo «todas», en el corte de la fila):
  // la frase que ve el usuario se arma con ellos, y scripts/base_obra/vigilar_corte.js los compara
  // con cada corrida nueva de la base
  // 4-nov-2026, decisión del dueño: las cifras de la base con las reglas corregidas del 26-oct (lotes, oferta
  // doble y centavos), las de `vigia_despues` en tools/analisis/reglas_antes_despues_2026-10-26.json. Los CORTES no
  // cambian (88 % y 70 %): ganar con más descuento sigue siendo raro. Antes: 17 de 1.750, 116 de 5.387 y 270 de 3.720.
  licitacion: Object.freeze({ baja_pct: 12, nombre: "licitaciones", ganadoras: 2190, bajo_el_corte: 33, datos_al: "26-oct-2026" }),
  menor_cuantia: Object.freeze({ baja_pct: 12, nombre: "menores cuantías", ganadoras: 5894, bajo_el_corte: 124, datos_al: "26-oct-2026" }),
  // mínima, con el rescate bajo el 50 % de limpieza.js (18-oct-2026)
  minima: Object.freeze({ baja_pct: 30, nombre: "mínimas cuantías", ganadoras: 3958, bajo_el_corte: 276, datos_al: "26-oct-2026" }),
});
/* «Con datos comparables» porque los conteos no son TODAS las ganadoras: solo procesos con las
   ofertas publicadas, sin lotes, con la ganadora identificada y sin inconsistencias; una oferta bajo el
   50 % del precio base solo entra si la confirman lo adjudicado y el contrato (limpieza.js, rescate):
   quedan fuera algunas ganadoras bajo el corte (revisión adversaria, 18-oct-2026).
   «En licitaciones de obra adjudicadas en SECOP II desde 2024 (datos al 26-oct-2026), 33 de 2.190
   ofertas ganadoras con datos comparables tuvieron más del 12 % de descuento.» — hecho medido y frecuencia natural. */
function fraseCorte(m) {
  return `En ${m.nombre} de obra adjudicadas en SECOP II desde 2024 (datos al ${m.datos_al}), ${miles(m.bajo_el_corte)} de ${miles(m.ganadoras)} ofertas ganadoras con datos comparables tuvieron más del ${m.baja_pct} % de descuento.`;
}
function umbralTemerario(modalidad) {
  return umbralTemerarioDeClave(modalidadEnLlano(modalidad).clave);
}
/* Lo mismo para quien ya tiene la clave de la modalidad (la guía del proceso). */
function umbralTemerarioDeClave(clave) {
  const m = TEMERARIO_POR_MODALIDAD[clave];
  const baja = m ? m.baja_pct : TEMERARIO_PCT;
  return { clave, baja_pct: baja, corte_pct: 100 - baja, medido: !!m,
    fuente: m ? fraseCorte(m) : clave === "desconocida" ? "No se conoce la modalidad del proceso: se usa la referencia general." : "Sin medición para esta modalidad: se usa la referencia general." };
}

const numero = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const red = (n) => Math.round(n);

/* Formato colombiano sin depender del ICU del entorno: «$478.900.000». */
function cop(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  const s = Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${n < 0 ? "−" : ""}$${s}`;
}
function pct(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${(Math.round(n * 10) / 10).toString().replace(".", ",")} %`;
}
/* EL LÍMITE QUE CALCULÓ LA ENTIDAD, MEDIDO EN PROCESOS CERRADOS (17-oct-2026).
   UNA SOLA tabla: la leen el Formulario 1 (verificación 5) y el panel Piso /
   Techo; ninguno copia las cifras. Es un HECHO observado en las actas, no un
   umbral: la alerta la manda el corte de la modalidad (umbralTemerario,
   desde el 18-oct-2026). Cada fila lleva su
   fuente; agregar un caso es agregar una fila, y el texto deja de decir
   «solo N casos» al llegar a MIN_CASOS_LIMITE_ENTIDAD. */
const LIMITE_ENTIDAD_MEDIDO = Object.freeze({
  fecha: "17-oct-2026",
  modalidad: "menor cuantía",
  casos: Object.freeze([
    Object.freeze({ entidad: "Pasto", proceso: "SA-2026-9", limite_pct: 92.78, fuente: "Informe de subsanación final, pág. 6" }),
    Object.freeze({ entidad: "Caldas", proceso: "SAMC-SI-027-2026", limite_pct: 92.33, fuente: "Apertura sobre No. 2, hoja Evaluación" }),
    Object.freeze({ entidad: "Caldas", proceso: "SAMC-SI-020-2026", limite_pct: 91.61, fuente: "Apertura sobre No. 2, hoja Evaluación" }),
  ]),
});
const MIN_CASOS_LIMITE_ENTIDAD = 5;

/* Rango, N y frase, derivados de la tabla (nada escrito a mano). El máximo
   viaja SIN redondear: es el que decide el estado en el Formulario 1; la frase
   redondea a un decimal solo para MOSTRAR. */
function limiteEntidadMedido(tabla = LIMITE_ENTIDAD_MEDIDO) {
  const vals = (tabla && tabla.casos || []).map((c) => numero(c.limite_pct)).filter((x) => x != null);
  if (!vals.length) return null;
  const n = vals.length, min = Math.min(...vals), max = Math.max(...vals);
  const casos = n < MIN_CASOS_LIMITE_ENTIDAD ? ` (solo ${n} caso${n === 1 ? "" : "s"})` : "";
  const proc = `${n} proceso${n === 1 ? "" : "s"} de ${tabla.modalidad} ya cerrado${n === 1 ? "" : "s"}`;
  const rango = min === max ? `en el ${pct(min)}` : `entre el ${pct(min)} y el ${pct(max)}`;
  return {
    n, min_pct: min, max_pct: max, fecha: tabla.fecha,
    frase: `En ${proc}, el límite que calculó la entidad quedó ${rango} del presupuesto${casos}. Si su oferta queda por debajo de ese rango, tenga lista la justificación de precios desde el APU.`,
    fuentes: tabla.casos.map((c) => `${c.entidad} ${c.proceso}: ${pct(c.limite_pct)} (${c.fuente})`),
  };
}


/* La baja que sostiene el techo tiene que venir con base: n ≥ 5 y granularidad
   declarada. `bajaDeMercado` ya lo garantiza (devuelve `sin_dato` por debajo del
   mínimo), pero aquí se vuelve a exigir por si algún consumidor pasa un objeto
   armado a mano: la regla es del panel, no de quien lo alimenta. */
function bajaUtilizable(baja) {
  if (!baja || baja.nivel === "sin_dato") return null;
  const mediana = numero(baja.baja_mediana);
  const n = numero(baja.procesos_contados);
  if (mediana == null || n == null || n < MIN_PROCESOS_TECHO || !baja.granularidad_utilizada) return null;
  /* EL RANGO EN QUE CAYÓ LA MITAD DE LAS ADJUDICACIONES VIAJA CON LA MEDIANA
     (6-sep-2026, M-DGF-01). `lib/indice_baja` ya lo publica (`baja_p25` /
     `baja_p75`, encogidos con la misma mezcla que la mediana) y el motor de
     precio ya lo USA —`lib/apu/rentabilidad.multiplicadorPrecio` deriva σ de
     (p75 − p25) / 1,349—: aquí se LEE del mismo registro, no se recalcula. Sin
     él, el panel donde se fija el precio enseña un centro sin decir si lo
     normal es un rango estrecho o ancho. Puede faltar (un índice anterior al
     encogimiento): entonces es `null`, nunca 0, y quien dibuje decide con la
     ausencia, no con un cero creíble. */
  return {
    mediana, procesos: n, granularidad: baja.granularidad_utilizada, modalidad: baja.modalidad_utilizada || null,
    p25: numero(baja.baja_p25), p75: numero(baja.baja_p75),
  };
}

/* Cómo se dice la baja según DE DÓNDE salió (la cascada solo baja en
   especificidad; el texto tiene que decir a qué nivel llegó).
   DOS CORRECCIONES DEL 23-sep-2026, las dos por llamar a la regla en vez de
   tener una propia:
   · El signo, con `<= 0` como `mensajeDe` (lib/indice_baja): se comparaba
     `=== 0`, y con una mediana de −2 el panel decía «Esta entidad suele bajar
     −2 %» mientras el techo, acotado al presupuesto, decía en la misma pantalla
     que el precio ES el presupuesto. Una mediana negativa es «no bajó», como la
     cero. `b` sale de `bajaUtilizable`, que descarta la mediana ausente, y
     aun así se vuelve a exigir aquí porque la función se exporta: en JS
     `null <= 0` es TRUE, y un «sin dato» leído como «no bajó» sería el cero
     creíble que este repositorio prohíbe. Sin mediana, null (no hay frase).
   · El lugar sale de `dondeSeMidio`, la derivación del servidor que ya
     publica la tarjeta (`baja_donde`): estas tres ramas propias decían «esta
     entidad» sin distinguir la familia de todo lo que contrata, y «esta zona»
     sobre un departamento con nombre. `require` diferido: `indice_baja` carga
     `almacen` y el índice de competencia, y este panel es una capa pura. */
function fraseBaja(b) {
  const mediana = numero(b && b.mediana);
  if (mediana == null) return null;
  const n = `${b.procesos} proceso${b.procesos === 1 ? "" : "s"}`;
  const mod = b.modalidad ? ` en ${b.modalidad}` : "";
  const donde = dondeSeMidio(b.granularidad);
  if (mediana <= 0) {
    return `En ${donde}, quien ganó no bajó el precio: se suele adjudicar por el presupuesto oficial (${n}${mod}).`;
  }
  return `En ${donde}, quien ganó suele bajar ${pct(mediana)} del presupuesto oficial (${n}${mod}).`;
}

function competenciaUtilizable(c) {
  if (!c || c.nivel === "sin_dato") return null;
  const promedio = numero(c.promedio_oferentes);
  const n = numero(c.total_procesos ?? c.procesos_contados ?? c.procesos);
  if (promedio == null || n == null || n < MIN_PROCESOS_TECHO) return null;
  return { promedio, procesos: n };
}

/* Cuánto del costo directo va al precio A COSTO (10-nov-2026): costo directo − la base del AIU que usó el motor
   (`resumen.base_aiu`, lib/apu/calculo). Con la casilla de lo subcontratado encendida la base es todo el costo y da 0.
   Sin la base (un borrador guardado antes, un resumen sin ella) o fuera de rango, 0: el AIU sobre todo, el lado
   prudente. La ausencia se descarta ANTES de convertir (Number(null) sería 0 y la base cero pondría todo a costo). */
function costoACostoDe({ costo_directo_total = null, base_aiu = null } = {}) {
  const cd = numero(costo_directo_total), base = numero(base_aiu);
  if (cd == null || base == null || cd <= 0 || base < 0 || base > cd) return 0;
  /* SIN redondear (revisión adversaria, 10-nov-2026): con la administración por tiempo la A es valor ÷ base, sin tope, y
     el medio peso del redondeo se multiplicaba por ella (con 1,49 pesos propios, el mínimo quedaba 3,59 M bajo el precio) */
  return cd - base;
}

function pisoTecho(entrada = {}) {
  const {
    presupuesto_oficial = null,
    costo_directo = null,
    aiu = {},                       // { administracion_pct, imprevistos_pct, utilidad_pct, modo }
    utilidad_minima_pct = null,     // la que el usuario declaró; sin ella, la U del AIU
    deducciones_pct = null,         // null = sin dato (el piso es cota inferior)
    contribucion_pct = CONTRIBUCION_PCT_DEFECTO,
    baja = null,
    competencia = null,
    precio_actual = null,
    modalidad = null,
    tipo_trabajo = null,            // solo descarta los dos precios en la interventoría; que sea obra lo dice la modalidad
    items_totales = null,
    items_costeados = null,
    temerario_pct = null,           // null = el corte de la modalidad (umbralTemerario)
    /* { variante: "con_iva"|"sin_iva"|otro, fraccion? } — la variante sale del
       lector del pliego; sin ella, «no se sabe» y el IVA de la utilidad SE
       CUENTA (R-01b). `fraccion` la manda el editor desde su presupuesto
       calculado (exacta con subcontratos); sin ella se deriva del AIU. */
    iva_utilidad = null,
    /* LO SUBCONTRATADO A COSTO (10-nov-2026, decisión del dueño): la parte del costo directo que el precio lleva A COSTO,
       sin la administración, los imprevistos ni la utilidad propios —la casilla «Aplicar mi administración, imprevistos
       y ganancia también a lo subcontratado» apagada—. Sale de `costoACostoDe` (costo directo − base del AIU del motor).
       null, 0 o fuera de rango: el AIU sobre todo el costo, el mínimo más alto. */
    costo_a_costo = null,
    /* DE DÓNDE SALE EL PRESUPUESTO (PLAN_X20, D5, 11-nov-2026): «pliego» cuando el editor arrancó con el techo del
       pliego definitivo (`cuantia_fuente`, lib/apu/calculo); cualquier otro valor, el de SECOP II. Hasta hoy la
       fuente decía «SECOP II» también con la cifra del pliego, y no se sabía cuál mandaba. */
    presupuesto_fuente = null,
  } = entrada;

  const corte = umbralTemerario(modalidad);
  const temerarioPct = numero(temerario_pct) ?? corte.baja_pct;
  const po = numero(presupuesto_oficial);
  const cd = numero(costo_directo);
  const A = numero(aiu.administracion_pct) ?? 0;
  const I = numero(aiu.imprevistos_pct) ?? 0;
  const U = numero(aiu.utilidad_pct) ?? 0;
  const uMin = numero(utilidad_minima_pct) ?? U;
  const uMinEsDeclarada = numero(utilidad_minima_pct) != null;
  const ded = numero(deducciones_pct);
  const tauPct = (numero(contribucion_pct) ?? 0) + (ded ?? 0);
  const precioActual = numero(precio_actual);

  const aCostoFuente = (() => { const v = numero(costo_a_costo), c = numero(costo_directo); return v != null && v > 0 && c != null && v <= c ? v : 0; })();
  const fuentes = {
    presupuesto_oficial: presupuesto_fuente === "pliego"
      ? "El pliego definitivo del proceso, leído en Mis procesos: dice menos que SECOP II, y su oferta no puede pasar la cifra más baja."
      : "SECOP II (`p6dx-8zbt`, precio_base): lo que la entidad tiene presupuestado.",
    costo: items_totales != null
      ? `Su APU: ${items_costeados ?? "?"} de ${items_totales} ítems costeados con el catálogo (costo directo + A ${pct(A)} + I ${pct(I)} + U mínima ${pct(uMin)}).`
      : "Su APU (costo directo + AIU con la utilidad mínima).",
    piso: `Costo directo × (1 + A + I + U mínima) ÷ (1 − ${pct(tauPct)} de contribución de obra pública${ded != null ? " y deducciones de acta" : ""}). `
      + (ded == null ? "Las deducciones de acta (estampillas, ReteICA) NO están cargadas: el piso es una COTA INFERIOR." : "Deducciones de acta cargadas por el usuario.")
      + (aCostoFuente > 0 ? ` Lo subcontratado (${cop(aCostoFuente)}) entra a costo, sin su administración, imprevistos ni utilidad, como en su precio.` : ""),
    baja: "Histórico de procesos ADJUDICADOS en SECOP II (`p6dx-8zbt`): 1 − valor adjudicado ÷ presupuesto oficial. "
      + "Cascada entidad+familia → entidad → departamento+familia; solo se usa un nivel con 5 o más procesos.",
    oferentes: "Histórico de la entidad (`p6dx-8zbt`, respuestas al procedimiento), promedio con 5 o más procesos. "
      + "El número de oferentes de ESTE proceso no se conoce hasta la apertura de ofertas (`hgi6-6wh3` lista los "
      + "proponentes solo después de cerrar).",
    umbral_temerario: `Referencia: ${100 - temerarioPct} % del presupuesto oficial. ${numero(temerario_pct) != null ? "Corte declarado por quien llama." : corte.fuente} La media de las ofertas menos una desviación `
      + "no se conoce antes del cierre. Fundamento del riesgo: Decreto 1082 de 2015, art. 2.2.1.1.2.2.4 (oferta con "
      + "valor artificialmente bajo — la entidad debe pedir justificación y rechaza si no la sustenta).",
  };

  /* ── casos en que el panel no puede responder, dichos con su motivo ── */
  const base = { aplicable: false, estado: null, veredicto: null, cifras: {}, fuentes, supuestos: [], dos_precios: null };
  if (cd == null || cd <= 0) {
    return { ...base, estado: "sin_costo", motivo: "sin_costo",
      veredicto: "Sin ítems costeados no hay costo con el que comparar: agregue las cantidades del pliego y calcule el APU." };
  }
  if (po == null || po <= 0) {
    return { ...base, estado: "sin_presupuesto", motivo: "sin_presupuesto_oficial",
      veredicto: "Este presupuesto no está asociado a un proceso con presupuesto oficial: no hay contra qué comparar el piso." };
  }
  if (tauPct >= 100) {
    return { ...base, estado: "sin_costo", motivo: "deducciones_invalidas",
      veredicto: "Las deducciones declaradas superan el 100 % del valor: revise el porcentaje." };
  }

  /* ── piso ── */
  /* EL MÍNIMO USA LA MISMA BASE QUE EL PRECIO (10-nov-2026, decisión del dueño: «haz el 2»). Con la casilla de lo
     subcontratado apagada, el motor pone lo subcontratado al precio a costo (`lib/apu/calculo`: precio de venta = base
     del AIU × factor + lo de fuera de la base); el piso cargaba el AIU sobre TODO el costo y decía «No se presente» a un
     precio armado como el usuario lo pidió. Aquí la parte a costo entra sin factor, igual que en el precio. Fuera de
     rango (negativa, mayor que el costo, sin dato) no se usa: el AIU sobre todo es el mínimo más alto, el lado prudente. */
  const aCostoCrudo = numero(costo_a_costo);
  const aCosto = aCostoCrudo != null && aCostoCrudo > 0 && aCostoCrudo <= cd ? aCostoCrudo : 0;
  const baseAiu = cd - aCosto;
  const factorAiuMin = (aiu.modo === "compuesto")
    ? (1 + A / 100) * (1 + I / 100) * (1 + uMin / 100)
    : 1 + (A + I + uMin) / 100;
  const factorAiuCero = (aiu.modo === "compuesto")
    ? (1 + A / 100) * (1 + I / 100)
    : 1 + (A + I) / 100;
  const costoTotal = red(baseAiu * factorAiuMin + aCosto);
  // la regla vive en public/ganancia.js: el detalle de «Lo que deja» rehace el mismo mínimo al mover los controles
  const piso = GAN.precioMinimo({ costo_directo: cd, costo_a_costo: aCosto, administracion_pct: A, imprevistos_pct: I, utilidad_pct: uMin, modo: aiu.modo, descuentos_pct: tauPct });
  const pisoCeroUtilidad = red((baseAiu * factorAiuCero + aCosto) / (1 - tauPct / 100));
  /* Lo que cuesta hacer la obra SIN un peso de ganancia: costo directo +
     administración + imprevistos. Se publica porque `lib/ganancia` lo necesita
     REDONDEADO UNA SOLA VEZ para que la resta que enseña la tarjeta cuadre al
     peso —precio − descuentos − esto = lo que queda—; deducirlo de
     `piso_sin_utilidad`, que ya está redondeado y además dividido por (1 − τ),
     acumula dos redondeos y puede mover el resultado un peso justo en el borde
     del signo. `costo_total` NO sirve: ese lleva la utilidad mínima dentro, y
     dos cifras parecidas con nombres parecidos es el defecto que este
     repositorio ya pagó con `total_procesos`/`procesos_contados`. */
  const costoSinUtilidad = red(baseAiu * factorAiuCero + aCosto);

  /* ── techo (solo con base) ── */
  const b = bajaUtilizable(baja);
  /* EL TECHO NUNCA SUPERA EL PRESUPUESTO OFICIAL (22-sep-2026). Una mediana de baja
     NEGATIVA existe en el índice (la entidad adjudicó por encima del oficial en su
     historial: adendas, ajustes) y daba un techo de 1.050 M sobre un presupuesto
     de 1.000 M, que `lib/ganancia` tomaba como precio esperado: una «ganancia»
     sobre un precio que SECOP II no admite. La mediana medida se publica tal cual
     (`baja_esperada_pct`); el precio al que se adjudica se acota al oficial. */
  /* EL IVA DE LA UTILIDAD (R-01b, 27-sep-2026). El presupuesto oficial, lo
     adjudicado y el umbral son TOTALES de la entidad; el piso, el costo y el
     precio del editor son SU PRECIO (costo + AIU). Compararlos sin convertir
     decía «cabe» de un precio que, con el IVA de la utilidad que la mitad de
     las entidades mete en su presupuesto, se rechaza. Todo el panel habla en
     SU PRECIO: los totales se convierten con la única regla
     (public/ganancia.precioDentroDeTotal), y la adjudicación esperada se
     publica aparte para quien necesita el total (lib/ganancia). */
  const fraccionIva = numero(iva_utilidad && iva_utilidad.fraccion) ?? GAN.fraccionIvaUtilidad(A, I, U, aiu.modo);
  const opIva = { fraccion: fraccionIva, variante: iva_utilidad && iva_utilidad.variante };
  const casoIva = GAN.casoIvaUtilidad(opIva.variante);
  const cuentaIva = casoIva !== "sin_iva";
  const precioDentro = (total) => GAN.precioDentroDeTotal(total, opIva).precio;
  const bajaDeTotal = (total) => (total != null ? (1 - total / po) * 100 : null);
  /* el precio más alto que, con su IVA de la utilidad, no pasa el presupuesto */
  const precioMaximo = precioDentro(po);
  /* EN LICITACIÓN DE OBRA, DOS PRECIOS Y NO UNO (28-dic-2026, decisión del dueño; docs/MEMORIA.md). La baja de la entidad
     junta procesos con pocas y con muchas ofertas: con una o dos se adjudica casi por el presupuesto y con tres o más el
     puntaje premia quedar cerca del centro de lo que ofrecen todos. Medido en las adjudicadas que cerraron en 2026, con tres o más
     la cifra única quedaba a más de cuatro puntos del centro en el caso típico y la de la tabla a menos de uno. El de
     TRES O MÁS ocupa el lugar del techo —es el prudente y el que más se da— para que todo lo que decide con él (la
     escala, el recorrido de la lista, lo que le queda) use el mismo; el de una o dos viaja al lado. Es el CENTRO de las
     ofertas y así se dice: con pocas ofertas quien gana suele cobrar más. No depende de que la entidad tenga historial.
     La baja medida de la entidad se sigue publicando tal cual: es un hecho, y deja de ser el precio. Sin tabla, o si
     SECOP II no la publica como licitación de obra (el literal de `modalidad`), `null` y todo queda como estaba. */
  const dos = dosPrecios({ modalidad, clave: corte.clave, tipo_trabajo, presupuesto_oficial: po, precioDe: precioDentro });
  if (dos) for (const d of [dos.muchas, dos.pocas]) if (d.total > d.precio) d.nota += `; con el IVA de la utilidad${casoIva === "con_iva" ? "" : " (contado por prudencia)"}, ${cop(d.total)}`;
  const adjudicacionEsperada = dos ? dos.muchas.total : b ? red(po * (1 - Math.max(0, b.mediana) / 100)) : null;
  const techo = dos ? dos.muchas.precio : b ? precioDentro(adjudicacionEsperada) : null;
  /* EN LICITACIÓN Y MENOR CUANTÍA EL TECHO ES UNA REFERENCIA, NO UN REQUISITO PARA GANAR (28-oct-2026,
     decisión del dueño tras el consejo; docs/MEMORIA.md). El panel decía «baje hasta el techo para tener
     opción» y «No se presente» cuando el techo quedaba bajo el piso; medido en la base nacional de obra
     (aprender 2020-2025, probar 2026), el precio, por sí solo, apenas predice quién gana: ninguna franja de precio
     se convierte en regla. Ahí el rango es su piso hasta el precio máximo que cabe en el
     presupuesto, y el techo se dice como lo que es: el precio al que se suele adjudicar. Las cifras no cambian;
     cambian las frases que decidían con ellas. La modalidad la decide lib/frecuencia_precio, no una lista aquí. */
  const techoEsReferencia = precioNoPrediceEn(modalidad);
  const pisoTotal = GAN.ivaSobrePrecio(piso, opIva);

  if (dos) fuentes.dos_precios = `Procesos y ofertas publicados en SECOP II (\`p6dx-8zbt\` y \`wi7w-2nvm\`). ${dos.nota}${dos.prueba ? ` ${dos.prueba}` : ""}`;

  /* ── umbral temerario (referencia) ── */
  const umbral = precioDentro(po * (1 - temerarioPct / 100));

  /* ── oferentes ── */
  const comp = competenciaUtilizable(competencia);

  /* ── lo que NO SE PUDO LEER (24-sep-2026) ── el mismo centinela que ya
     reconocen la tarjeta y la ganancia (`motivo: "no_se_leyo"`): falló la
     consulta, no faltan datos. Sin esto el panel decía «no hay procesos
     anteriores comparables» y «no tenemos historial suficiente de esta
     entidad» sobre un índice que nadie pudo mirar. */
  const bajaNoLeida = !b && !!baja && baja.motivo === "no_se_leyo";
  const compNoLeida = !comp && !!competencia && competencia.motivo === "no_se_leyo";

  const cifras = {
    presupuesto_oficial: po,
    costo_total: costoTotal,
    costo_sin_utilidad: costoSinUtilidad,
    // 0 es un dato aquí: todo el costo lleva su AIU (la casilla encendida, o sin nada subcontratado)
    costo_a_costo: aCosto,
    piso_rentable: piso,
    piso_sin_utilidad: pisoCeroUtilidad,
    piso_es_cota_inferior: ded == null,
    utilidad_minima_pct: uMin,
    utilidad_minima_declarada: uMinEsDeclarada,
    tau_pct: Math.round(tauPct * 100) / 100,
    baja_esperada_pct: b ? b.mediana : null,
    /* Mismos números que `baja_p25`/`baja_p75` del índice, con el sufijo `_pct`
       de este bloque (como `baja_esperada_pct` lo es de `baja_mediana`): no son
       dos cosas, es la misma cifra bajo la convención del panel. Sin base
       utilizable van `null` junto con la mediana: un rango sin los 5 procesos
       del techo sería una precisión que nadie midió. */
    baja_p25_pct: b ? b.p25 : null,
    baja_p75_pct: b ? b.p75 : null,
    baja_procesos: b ? b.procesos : null,
    baja_granularidad: b ? b.granularidad : null,
    /* el lugar en palabras de pantalla, derivado UNA vez aquí (23-sep-2026): el panel de
       Precios decía «lo que suele bajar aquí» sobre una baja que podía ser del departamento */
    baja_donde: b ? dondeSeMidio(b.granularidad) : null,
    baja_modalidad: b ? b.modalidad : null,
    /* LA BAJA QUE NO SE PUDO LEER NO ES «NO HAY» (24-sep-2026): con
       `motivo: "no_se_leyo"` (lib/indice_baja.SIN_LECTURA_BAJA) nadie contó nada,
       así que el conteo va null —antes un `|| 0` lo volvía «0 comparables» y el
       panel decía «no hay procesos anteriores»— y `baja_motivo` lo dice para
       quien arma su propia frase (el margen de la lista). La ausencia se
       descarta ANTES de convertir: `numero(null)` no es 0. */
    baja_motivo: bajaNoLeida ? "no_se_leyo" : null,
    /* el gemelo para los oferentes (24-sep-2026): el panel decía «Menos de 5 procesos
       con oferentes contados» cuando nadie pudo contar nada */
    oferentes_motivo: compNoLeida ? "no_se_leyo" : null,
    baja_procesos_vistos_sin_base: !b && baja && !bajaNoLeida ? numero(baja.procesos_contados) : null,
    techo_competitivo: techo,
    umbral_temerario: umbral,
    /* R-01b: el total que suele adjudicar la entidad (presupuesto × (1 − baja)),
       el precio más alto que cabe en el presupuesto, y el piso y el techo como
       baja sobre el presupuesto (la de su TOTAL: así se miden las bajas del
       índice), sin redondear —la baja máxima del listado decide con ella—. */
    adjudicacion_esperada: adjudicacionEsperada,
    precio_maximo: precioMaximo,
    piso_baja_pct: bajaDeTotal(pisoTotal.total),
    techo_baja_pct: dos ? dos.muchas.baja_pct : b ? Math.max(0, b.mediana) : null,
    iva_utilidad: { caso: casoIva, cuenta: cuentaIva, fraccion: fraccionIva, iva_del_piso: pisoTotal.iva },
    /* el rango donde cayó la mitad de las adjudicaciones, en SU PRECIO (la escala del panel). En licitación, la mitad
       central de los CENTROS con tres o más ofertas: la franja tiene que rodear al precio que marca, y la de la entidad
       junta los dos mundos */
    rango_mitad_precio: dos
      ? { desde: precioDentro(po * dos.mitad_central_pct.desde / 100), hasta: precioDentro(po * dos.mitad_central_pct.hasta / 100) }
      : b && b.p25 != null && b.p75 != null && b.p75 > b.p25
      ? { desde: precioDentro(po * (1 - b.p75 / 100)), hasta: precioDentro(po * (1 - Math.max(0, b.p25) / 100)) } : null,
    oferentes_promedio: comp ? comp.promedio : null,
    oferentes_procesos: comp ? comp.procesos : null,
    precio_actual: precioActual,
    modalidad: modalidad || null,
  };

  const supuestos = [];
  if (!uMinEsDeclarada) supuestos.push(`La utilidad mínima aceptable no se declaró: se usó la U del AIU (${pct(U)}). Cámbiela en Ajustes.`);
  if (ded == null) supuestos.push("Las deducciones de acta (estampillas, ReteICA) no están cargadas: el piso solo descuenta la contribución del 5 %. Es una cota inferior.");
  supuestos.push(`El umbral de precio artificialmente bajo es de referencia (${100 - temerarioPct} % del presupuesto oficial${numero(temerario_pct) == null && corte.medido ? ", medido para esta modalidad" : ""}): la media de las ofertas no se conoce antes del cierre.`);
  const pctIva = fraccionIva != null ? `${(Math.round(fraccionIva * 10000) / 100).toString().replace(".", ",")} %` : null;
  const QUE_MIRAR_IVA = "Mire el Formulario 1 del pliego: si su cierre trae la fila del IVA sobre la utilidad, la entidad la cuenta dentro del presupuesto.";
  if (cuentaIva && fraccionIva > 0) {
    supuestos.push(casoIva === "con_iva"
      ? `Esta entidad incluye en su presupuesto el IVA de la utilidad (${pctIva} de su precio): el techo y el máximo ya lo descuentan, porque esa plata es de la DIAN.`
      : `No se sabe si esta entidad incluye en su presupuesto el IVA de la utilidad (${pctIva} de su precio): se descontó del techo y del máximo, por prudencia. ${QUE_MIRAR_IVA}`);
  }

  /* ── frases de contexto (siempre viajan, con o sin veredicto) ── */
  const vistos = cifras.baja_procesos_vistos_sin_base;
  const frases = {
    presupuesto: `Lo que la entidad tiene presupuestado: ${cop(po)}.`
      + (cuentaIva && precioMaximo != null && precioMaximo < po ? ` Con el IVA de la utilidad encima, su precio puede llegar hasta ${cop(precioMaximo)}.` : ""),
    costo: `Lo que a usted le cuesta hacerlo (con A, I y una utilidad mínima del ${pct(uMin)}): ${cop(costoTotal)}.`,
    piso: `Su precio mínimo para no perder plata: ${cop(piso)}${ded == null ? " (cota inferior: faltan las deducciones de acta)" : ""}.`,
    /* con los dos precios al lado, «quien ganó no bajó el precio» y «cerca del 94 %» parecen contradecirse: se dice qué junta */
    baja: b ? `${fraseBaja(b)}${dos ? " No separa los procesos con pocas ofertas de los de muchas." : ""}`
      // la frase de la lectura fallida es UNA, la del índice: se llama, no se reescribe
      : bajaNoLeida ? require("../indice_baja.js").SIN_LECTURA_BAJA.mensaje
      // en licitación la referencia SÍ está (los dos precios, del país): lo que falta es solo el dato de esta entidad
      : dos ? `De esta entidad ${vistos > 0 ? `solo hay ${vistos} proceso${vistos === 1 ? "" : "s"} adjudicado${vistos === 1 ? "" : "s"} comparable${vistos === 1 ? "" : "s"} y hacen falta ${MIN_PROCESOS_TECHO}` : "no hay procesos anteriores comparables"} para decir cuánto suele bajar.`
      : (vistos > 0
        ? `Sin referencia: solo hay ${vistos} proceso${vistos === 1 ? "" : "s"} adjudicado${vistos === 1 ? "" : "s"} comparable${vistos === 1 ? "" : "s"} y hacen falta ${MIN_PROCESOS_TECHO} para estimar cuánto se suele bajar.`
        : "Sin referencia: no hay procesos anteriores comparables con los que estimar cuánto se suele bajar."),
    techo: dos
      ? `En el país, si llegan tres o más ofertas, el centro de lo que ofrecen todos suele quedar cerca de ${cop(techo)}${dos.muchas.total > techo ? `, sin el IVA de la utilidad (con él, ${cop(dos.muchas.total)})` : ""}. `
        // la tarjeta dice lo que paga la entidad y aquí todo va en SU precio: sin decirlo, el mismo «se suele adjudicar» sale con dos cifras
        + `Si llegan una o dos, se suele adjudicar casi por el presupuesto: ${cop(dos.pocas.precio)}${dos.pocas.total > dos.pocas.precio ? `, también sin ese IVA (con él, ${cop(dos.pocas.total)})` : ""}. Es una referencia: en licitaciones y menores cuantías, el precio, por sí solo, apenas predice quién gana.`
      : techo != null
      ? `${techoEsReferencia ? "El precio al que se suele adjudicar aquí" : "El precio al que probablemente se gana"}: ${cop(techo)}${cuentaIva && adjudicacionEsperada > techo ? `, sin el IVA de la utilidad (con él, ${cop(adjudicacionEsperada)})` : ""}.`
        + (techoEsReferencia ? " Es una referencia: en licitaciones y menores cuantías, el precio, por sí solo, apenas predice quién gana." : "")
      : null,
    oferentes: comp
      ? `A esta entidad suelen presentarse ${comp.promedio.toString().replace(".", ",")} oferentes por proceso (${comp.procesos} procesos).`
      : compNoLeida
        ? "Cuántos se presentan aquí: no se pudo consultar en esta carga, no es falta de datos. Vuelva a cargar la página en unos minutos."
        : "Cuántos se presentan aquí: sin referencia — no hay 5 procesos anteriores de esta entidad con oferentes contados.",
    umbral: `Por debajo de ${cop(umbral)} la entidad puede pedirle que justifique el precio.`,
  };

  /* ── veredicto ── */
  let estado, veredicto, detalle = null;
  if (piso > po) {
    estado = "no_presentarse_supera_presupuesto";
    veredicto = `No se presente. Su precio mínimo para no perder plata (${cop(piso)}) está por encima del presupuesto oficial (${cop(po)}): una oferta que lo supere se rechaza.`;
  } else if (precioMaximo != null && piso > precioMaximo) {
    /* solo el IVA de la utilidad lo pasa: con «con_iva» es rechazo; sin saberlo
       es una DUDA que se resuelve mirando el Formulario 1 —ámbar, decisión del
       dueño del 30-sep-2026—, con la misma frase condicional y qué mirar */
    estado = casoIva === "con_iva" ? "no_presentarse_supera_presupuesto" : "confirmar_iva";
    veredicto = casoIva === "con_iva"
      ? `No se presente. Su precio mínimo para no perder plata (${cop(piso)}) más el IVA de la utilidad (${cop(pisoTotal.iva)}) suma ${cop(pisoTotal.total)}: pasa el presupuesto oficial (${cop(po)}), y una oferta que lo supere se rechaza.`
      : `Con el IVA de la utilidad, su precio mínimo para no perder plata (${cop(piso)} más ${cop(pisoTotal.iva)}) pasa el presupuesto oficial (${cop(po)}). Si la entidad lo cuenta, no se presente: se rechaza.`;
    if (casoIva !== "con_iva") detalle = `${QUE_MIRAR_IVA} Si no la trae, su precio cabe.`;
  } else if (techoEsReferencia) {
    estado = "presentarse";
    veredicto = `Preséntese entre ${cop(piso)} y ${cop(precioMaximo)}.`;
    /* cuál de los dos queda por debajo de su mínimo: con tres o más es lo corriente; con una o dos, casi nunca */
    const bajoSuMinimo = !dos ? "" : dos.pocas.precio < piso ? ": los dos quedan por debajo de su mínimo" : techo < piso ? ": el primero queda por debajo de su mínimo" : "";
    const ref = dos
      ? `En el país${dos.muchas.total > techo ? ", sin contar el IVA de la utilidad" : ""}, con tres o más ofertas el centro de lo que ofrecen todos suele quedar cerca de ${cop(techo)}; con una o dos se suele adjudicar cerca de ${cop(dos.pocas.precio)}${bajoSuMinimo}. Es una referencia, no un requisito para ganar: en licitaciones y menores cuantías, el precio, por sí solo, apenas predice quién gana.`
      : techo != null
      ? `Aquí se suele adjudicar cerca de ${cop(techo)}${techo < piso ? ", por debajo de su mínimo" : ""}: es una referencia, no un requisito para ganar. En licitaciones y menores cuantías, el precio, por sí solo, apenas predice quién gana.`
      : frases.baja;
    detalle = piso < umbral ? `${ref} ${frases.umbral}` : ref;
  } else if (techo == null) {
    estado = "sin_referencia";
    veredicto = bajaNoLeida
      ? `Su precio mínimo es ${cop(piso)}. No se pudo consultar a cuánto se suele adjudicar en esta entidad.`
      : `Su precio mínimo es ${cop(piso)}. No tenemos historial suficiente de esta entidad para estimar a cuánto se suele adjudicar.`;
    detalle = frases.baja;
  } else if (techo < piso) {
    estado = "no_presentarse";
    veredicto = "No se presente. El precio que necesita para ganar está por debajo del precio que necesita para no perder plata.";
    detalle = `Para ganar habría que ofertar cerca de ${cop(techo)} y su mínimo es ${cop(piso)}: le faltan ${cop(piso - techo)}.`;
  } else {
    estado = "presentarse";
    veredicto = `Preséntese entre ${cop(piso)} y ${cop(techo)}.`;
    if (piso < umbral) detalle = frases.umbral;
  }

  /* dónde está el precio ACTUAL del editor respecto al rango: es lo que hace
     accionable el veredicto (¿bajo, subo o dejo el precio como está?) */
  let precio_actual_estado = null;
  if (precioActual != null && precioActual > 0) {
    if (precioMaximo != null ? precioActual > precioMaximo : precioActual > po) precio_actual_estado = "supera_presupuesto";
    /* El caso NORMAL del APU con U = 5 %: el precio cubre CD + A + I + U pero
       no la contribución del 5 % (y las estampillas) que la entidad descuenta
       de cada acta. Decir solo «perdería plata» sería cierto y no accionable;
       hay que decir POR QUÉ y cuánto falta. */
    else if (precioActual < piso && precioActual >= costoTotal) precio_actual_estado = "bajo_el_piso_por_deducciones";
    else if (precioActual < piso) precio_actual_estado = "bajo_el_piso";
    else if (!techoEsReferencia && techo != null && precioActual > techo) precio_actual_estado = "sobre_el_techo";
    /* SIN TECHO NO HAY «RANGO» del que estar dentro. La cascada caía en
       «en_rango» siempre que el precio no superara el presupuesto ni bajara del
       piso, también cuando la baja no tiene base (`sin_referencia`, techo null):
       el panel decía «no tenemos historial suficiente de esta entidad» y, dos
       líneas más abajo, «su precio está dentro del rango recomendado» —una
       validación implícita sobre un dato que no existe, que es justo lo que la
       regla del techo (mínimo 5 adjudicaciones) existe para impedir. */
    else if (!techoEsReferencia && techo == null) precio_actual_estado = "sobre_el_piso_sin_referencia";
    else precio_actual_estado = "en_rango";
  }
  const frasePrecioActual = {
    supera_presupuesto: precioActual > po
      ? `Su precio actual (${cop(precioActual)}) supera el presupuesto oficial: así no se puede presentar.`
      : `Su precio actual (${cop(precioActual)}) más el IVA de la utilidad pasa el presupuesto oficial (${cop(po)})${casoIva === "con_iva" ? "" : " si la entidad lo cuenta"}: baje hasta ${cop(precioMaximo)}.`,
    bajo_el_piso_por_deducciones: `Su precio actual (${cop(precioActual)}) cubre el costo y su administración, imprevistos y utilidad, pero no la contribución del 5 %${ded != null ? " ni las deducciones de acta" : ""} que le descuentan de cada pago: le faltan ${cop(piso - precioActual)} para no perder plata.`,
    bajo_el_piso: `Su precio actual (${cop(precioActual)}) está por debajo de su mínimo: perdería plata.`,
    sobre_el_techo: `Su precio actual (${cop(precioActual)}) está por encima de lo que suele ganar aquí: baje hasta ${cop(techo)} para tener opción.`,
    sobre_el_piso_sin_referencia: `Su precio actual (${cop(precioActual)}) cubre su mínimo. No hay historial suficiente de esta entidad para decir si es competitivo.`,
    en_rango: techoEsReferencia
      ? `Su precio actual (${cop(precioActual)}) cubre su mínimo y cabe en el presupuesto.`
      : `Su precio actual (${cop(precioActual)}) está dentro del rango recomendado.`,
  }[precio_actual_estado] || null;

  return {
    aplicable: true,
    estado,
    veredicto,
    detalle,
    frases,
    cifras,
    precio_actual_estado,
    techo_es_referencia: techoEsReferencia,
    // los dos precios de licitación de obra, con sus textos; null en todo lo demás (y sin tabla)
    dos_precios: dos,
    frase_precio_actual: frasePrecioActual,
    supuestos,
    fuentes,
    minimo_procesos: MIN_PROCESOS_TECHO,
    limite_entidad_medido: limiteEntidadMedido(),
    normativa: {
      precio_artificialmente_bajo: "Decreto 1082 de 2015, art. 2.2.1.1.2.2.4; Guía de Colombia Compra Eficiente para el manejo de ofertas con valor artificialmente bajo.",
      supera_presupuesto: "Rechazo por exceder el presupuesto oficial: causal de los Documentos Tipo (numeral 1.15 del Documento Base) y de los pliegos de las entidades.",
      contribucion: "Contribución especial de obra pública, 5 % (Ley 418 de 1997, art. 120; permanente por Ley 1738 de 2014).",
    },
  };
}

module.exports = { pisoTecho, costoACostoDe, bajaUtilizable, competenciaUtilizable, fraseBaja, cop, pct, MIN_PROCESOS_TECHO, TEMERARIO_PCT, TEMERARIO_POR_MODALIDAD, umbralTemerario, umbralTemerarioDeClave, fraseCorte, LIMITE_ENTIDAD_MEDIDO, MIN_CASOS_LIMITE_ENTIDAD, limiteEntidadMedido };
