/* ============================================================================
   lib/apu/rentabilidad · Precio competitivo, flujo de caja, VEG y payback
   ----------------------------------------------------------------------------
   Este módulo responde tres preguntas distintas que la app solía confundir:

     ¿Cuánto deja?      → margen (bruto y neto). Decide si VALE LA PENA.
     ¿Se puede?         → K_max, el capital de trabajo máximo expuesto.
                          Decide si la empresa PUEDE. No lo sustituye el margen.
     ¿Cuánto vale la    → VEG = P(ganar)·U_esperada − C_preparación.
      oportunidad?        Es el ORDEN PRIMARIO, no el margen.

   Un contrato puede tener utilidad contable positiva todo el tiempo y caja
   negativa todo el tiempo: se quiebra por caja. Por eso se publican por
   separado y ninguno se promedia con el otro.

   ── LA PIEZA DELICADA: P(ganar | precio) ───────────────────────────────────
   En licitación y menor cuantía de obra con pliego tipo (obligatorio por la Ley
   1882 de 2018, art. 4, modificado por la Ley 2022 de 2020) EL MÉTODO CON EL QUE
   PUNTÚAN EL PRECIO SE ESCOGE AL AZAR con la TRM de la fecha que fija el pliego:
   el proponente elige su precio SIN SABER si le tocará una media o el menor
   valor. En MÍNIMA CUANTÍA (y subasta) no: gana el menor precio, y ahí esta
   curva NO se aplica (`reglaDePrecio`, 27-sep-2026). La consecuencia es dura y va contra
   la intuición: **ofertar más barato NO maximiza la probabilidad de ganar**.
   Bajar el precio compra probabilidad SOLO en el escenario «menor valor»
   (≈25 % bajo el supuesto declarado de cuatro mecanismos equiprobables) y la
   DESTRUYE en los otros tres, mientras el margen cae linealmente.

   Por eso `pGanarPorPrecio` no es una sigmoide monótona sino una MEZCLA de los
   dos regímenes, que es lo que §1.E.5 del diseño prescribe («reportar la curva
   como mezcla, no como una sola»):

       P(b) = π · P_menor_valor(b)  +  (1 − π) · P_central(b)
       P_menor_valor(b) = Φ((b − μ)/σ)^(n̄−1)     ← ESTA es la sigmoide: crece
                                                     monótonamente con la baja
       P_central(b)     = exp(−(b − μ)² / 2σ²) / n̄ ← campana alrededor del centro

   La sigmoide sigue ahí y se publica aparte (`p_menor_valor`), para que se vea
   de dónde sale cada mitad. Y el resultado se aplica como MULTIPLICADOR sobre
   la `p` de lib/probabilidad, normalizado para valer 1 en la mediana del
   mercado: así ofertar al centro devuelve EXACTAMENTE la probabilidad que ya
   publica /api/oportunidades. Dos cálculos de la misma cifra que discrepan es
   el defecto que este repositorio ya ha pagado dos veces.

   `n̄` es una REFERENCIA FIJA, no el número de oferentes de la entidad: el
   efecto de nivel de la competencia ya lo lleva `p_base`. Ponerlo también en la
   forma lo contaba dos veces y hacía que, con una baja muy por encima de la
   mediana, catorce oferentes dieran más probabilidad que tres.

   `lib/probabilidad.js` NO toma el precio (se comprobó: solo lee
   `_cierre_prorrogado` y el contexto de competencia y baja). De ahí que la
   modulación por precio viva aquí y no allí.

   DÓNDE TERMINA ESTE MÓDULO. Aquí se responde «cuánto deja ESTE precio». La
   pregunta siguiente —«¿y cuál es el precio que más deja?»— vive en
   `lib/apu/optimizador`, que barre el rango de bajas plausibles llamando a
   `rentabilidad()` una vez por punto. No está aquí para no meter dentro del
   motor una función que itera sobre el motor, y sobre todo para que el precio
   recomendado y el margen que se enseña salgan literalmente de la misma cuenta.

   DÓNDE EMPIEZA ESTE MÓDULO. El presupuesto —ítems, costo directo, AIU, IVA y
   contribución— lo calcula `lib/apu/calculo.js`, y aquí no se recalcula nada de
   eso: `desdePresupuesto()` toma su `resumen` tal cual y le añade la capa que
   aquel no cubre —flujo de caja mes a mes, capital expuesto, payback, precio
   piso, maldición del ganador y VEG—. Un segundo cálculo del costo directo
   divergiría del primero a la primera corrección que se aplicara a uno solo.
   ========================================================================== */
"use strict";

const { numCO } = require("../lenguaje_pantalla.js"); // hoja sin dependencias: coma decimal en lo que se lee

const PI_MENOR_VALOR = 0.25;
const N_REFERENCIA_CURVA = 6;
/* σ que usa la curva de precio cuando el índice NO publica un IQR utilizable
   (celda concentrada: el histograma es de puntos porcentuales enteros y la
   colapsa). Es un SUPUESTO SIN FUENTE, y hay que decirlo: decide cuánta
   probabilidad pierde una oferta que no llega al centro del mercado, y con
   mediana 35 % y baja máxima 20 % lleva el factor al suelo de 0,01, mientras
   que con la dispersión observada en producción (σ ≈ 25 pp en una muestra de
   extremos) el mismo caso daría ≈ 0,56.

   NO se ha recalibrado a propósito: hacerlo con una muestra de extremos sería
   la «suavización» que este proyecto prohíbe. `lib/indice_baja.medirDispersion`
   lo mide sobre el corpus entero y lo publica en `indice:baja:meta.dispersion`
   (importa ESTA constante, no la copia); con esa medición delante se decide. */
const DISPERSION_DEFECTO = 4.0;
const LAMBDA_MALDICION = 0.21;
const SIGMA_EST_BAJO = 0.08;
const SIGMA_EST_ALTO = 0.15;
/* EL COSTO DE PREPARAR LA OFERTA ES LA PÓLIZA DE SERIEDAD (5-nov-2026, dato del dueño: «enviar una oferta solo nos
   cuesta la póliza»). Antes era $5.000.000 fijos y sin fuente: con una utilidad del 8 %, ningún contrato de menos de
   $62.500.000 dejaba ganancia esperada aunque se ganara seguro. Ahora es lo que cuesta la póliza DE ESE proceso:
     suma asegurada = presupuesto oficial × % de la garantía de seriedad
     póliza = (suma asegurada × TASA_PRIMA_SERIEDAD + GASTOS_EXPEDICION_POLIZA) × (1 + IVA_POLIZA)
   · El %: el que fija el pliego (lib/garantia_seriedad, elegido en lib/guia_proceso) cuando quien llama lo pasa; si no,
     el 10 % del presupuesto oficial que traen los ocho documentos tipo de obra (cuadro de la garantía de seriedad;
     leídos el 5-nov-2026 en las copias oficiales de Colombia Compra Eficiente). En régimen especial cada entidad fija
     el suyo (la UPN pidió 20 % a los demás y 10 % a las Mipyme, Acuerdo 027 de 2018): sin el del pliego, el 10 % puede
     quedarse corto.
   · La prima, los gastos y el IVA: los de las dos pólizas del dueño de 2026, que traen las tres cosas por separado.
     Seguros Mundial (Cali): prima $189.771 sobre $158.142.581 (0,12 %), gastos $5.000, IVA $37.006. Aseguradora
     Solidaria (UPN): prima $404.688 sobre $269.791.786,20 (0,15 %), gastos $11.000, IVA $78.981 (total impreso
     $494.668). En las dos el IVA es el 19 % de prima + gastos. Se toman la tasa MAYOR y los gastos MAYORES: en precios
     el error caro es quedarse corto en el costo. Con los gastos fijos aparte, un contrato pequeño no sale con una
     póliza de unos pocos miles de pesos (la tasa total lineal daba $3.667 a $20 millones; revisión adversaria).
     SIN DATO: la prima mínima de la aseguradora, que puede pesar en los contratos pequeños. Dos pólizas son poca
     muestra: si el corredor da otra tarifa, se cambia aquí y solo aquí.
   · Sin presupuesto oficial se toma el precio de la oferta como base (está cerca de él); sin ninguno de los dos, null. */
const TASA_PRIMA_SERIEDAD = 404688 / 269791786.20;
const GASTOS_EXPEDICION_POLIZA = 11000;
const IVA_POLIZA = 0.19;
const PCT_SERIEDAD_DEFECTO = 10;
/* el % de la garantía, si es legible: un número (o texto numérico) entre 0 y 100; lo demás —vacío, booleano, lista— es
   null, y quien llama usa el de los documentos tipo. UNA regla, para el cálculo y para lo que dice la pantalla. */
function pctSeriedadLegible(v) {
  if (typeof v !== "number" && !(typeof v === "string" && v.trim() !== "")) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}
function costoPreparacionDe({ presupuestoCop = null, pctSeriedad = null } = {}) {
  const base = Number(presupuestoCop);
  if (presupuestoCop == null || !(Number.isFinite(base) && base > 0)) return null;
  const usar = pctSeriedadLegible(pctSeriedad) ?? PCT_SERIEDAD_DEFECTO;
  return Math.round((base * usar / 100 * TASA_PRIMA_SERIEDAD + GASTOS_EXPEDICION_POLIZA) * (1 + IVA_POLIZA));
}
const A_CURVA_S = 2.0;
const DSO_DIAS_DEFECTO = 60;
const L_MESES_DEFECTO = 3;
const I_EA_DEFECTO = 0.20;
const RETEGARANTIA_PCT = 5;
const U_MIN_DEFECTO = 5;
const INDIRECTO_PCT_DEFECTO = 12;
const PLAZO_REFERENCIA_MESES = 8;
const PRIMA_RIESGO_PCT_DEFECTO = 2.32;

/* E[Z_(n)] — esperanza del MÁXIMO de n normales estándar. Es la convención
   correcta aquí: condicionado a ser el más bajo entre n oferentes, el error de
   estimación propio se comporta como el mínimo de n extracciones, y por
   simetría de la normal su magnitud esperada es la del máximo. */
const TABLA_Z = [[1, 0], [2, 0.5642], [3, 0.8463], [4, 1.0294], [5, 1.1630], [6, 1.2672],
  [8, 1.4236], [10, 1.5388], [12, 1.6292], [15, 1.7359], [20, 1.8675]];

function esperanzaMaximoNormal(n) {
  const k = Math.max(1, Math.round(Number(n) || 1));
  if (k >= 20) return TABLA_Z[TABLA_Z.length - 1][1];
  for (let i = 0; i < TABLA_Z.length - 1; i++) {
    const [n0, z0] = TABLA_Z[i], [n1, z1] = TABLA_Z[i + 1];
    if (k === n0) return z0;
    if (k > n0 && k < n1) return z0 + (z1 - z0) * (k - n0) / (n1 - n0);
  }
  return TABLA_Z[TABLA_Z.length - 1][1];
}

/* Φ, con la aproximación de Abramowitz-Stegun para erf. Sin dependencias. */
function phi(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

/* ── La CURVA de precio, aislada (ago 2026 · A4) ───────────────────────────
   Multiplicador RELATIVO de la probabilidad por ofertar con una baja `b`
   cuando el centro del mercado está en `mu`: mezcla de «menor valor» (Φ^(n−1))
   y métodos centrales (campana /n), normalizada a EXACTAMENTE 1 en `mu`.
   Es la única implementación: la usa `pGanarPorPrecio` (el editor de APU) y la
   usa `lib/probabilidad` para el factor de precio del listado. Dos curvas
   «equivalentes hoy» divergirían a la primera corrección aplicada a una sola,
   y aquí la divergencia sería entre la probabilidad de la tarjeta y la del
   editor para el MISMO proceso. Devuelve `null` sin centro o sin oferta. */
function multiplicadorPrecio({
  baja_ofertada_pct = null, baja_mediana_pct = null, baja_p25 = null, baja_p75 = null,
  pi_menor_valor = PI_MENOR_VALOR,
} = {}) {
  const mu = numero(baja_mediana_pct);
  const b = numero(baja_ofertada_pct);
  if (mu == null || b == null) return null;
  const n = N_REFERENCIA_CURVA;
  // σ del IQR cuando el índice lo publica; si no, el defecto declarado
  let sigma = DISPERSION_DEFECTO;
  /* El ORIGEN viaja con la cifra: una dispersión sin su procedencia no se puede
     discutir, igual que `granularidad_utilizada` en el índice de baja o
     `origen_b_max` aquí al lado. Medido en producción (24-ago-2026): 404 de
     1 555 celdas (26 %) no tienen dispersión medible y usan el supuesto, y sin
     este campo un σ supuesto de 4 pp es indistinguible de uno medido de 4 pp. */
  let origen_sigma = "supuesta";
  const p25 = numero(baja_p25), p75 = numero(baja_p75);
  if (p25 != null && p75 != null && p75 > p25) {
    sigma = Math.max(0.5, (p75 - p25) / 1.349);
    origen_sigma = "medida";
  }
  const menorValor = (x) => Math.pow(phi((x - mu) / sigma), n - 1);
  const central = (x) => Math.exp(-((x - mu) ** 2) / (2 * sigma * sigma)) / n;
  const mezcla = (x) => pi_menor_valor * menorValor(x) + (1 - pi_menor_valor) * central(x);
  const enCentro = mezcla(mu);
  const enOferta = mezcla(b);
  return {
    multiplicador: enCentro > 0 ? enOferta / enCentro : 1,
    mu, b, sigma, origen_sigma, n, pi_menor_valor,
    en_oferta: enOferta, menor_valor: menorValor(b), central: central(b),
  };
}

/* ── Cómo se gana con el precio en ESTA modalidad (27-sep-2026, N13') ────────
   La regla es UNA y vive en lib/guia_proceso (`comoSeGanaElPrecio`): la misma
   que escribe la explicación y el consejo de precio de Mis procesos. Se LLAMA
   con require diferido —esta hoja no se ata al grafo de la guía al cargar— y sin
   try/catch: un fallo aquí tiene que verse, no degradar callado a la curva del
   sorteo. Sin modalidad (una llamada a mano) la regla es «no consta» y la curva
   sigue como estaba, con el supuesto dicho. */
function reglaDePrecio(modalidad) {
  return require("../guia_proceso.js").comoSeGanaElPrecio(modalidad == null ? "" : modalidad);
}

/* ¿La modalidad está entre las que se midieron y en las que el precio, solo, apenas predice quién gana?
   La respuesta es la de lib/frecuencia_precio (una sola lista para la lista, Precios y el sugeridor). */
const precioNoPredice = (regla) => require("../frecuencia_precio.js").cubreModalidad(regla && regla.clave);
// la cifra del ajuste es una referencia, no una sugerencia: menor precio, precio sin puntos o precio que no predice
const soloReferencia = (regla) => regla.se_gana === "menor_precio" || regla.se_gana === "no_puntua" || precioNoPredice(regla);

/* ── P(ganar | precio) ────────────────────────────────────────────────────── */
function pGanarPorPrecio({
  p_base = null, baja_ofertada_pct = null, baja_mediana_pct = null,
  baja_p25 = null, baja_p75 = null, oferentes = null, pi_menor_valor = PI_MENOR_VALOR,
  modalidad = null, curva_minima = null, presupuesto_oficial = null, baja_ofertada_exacta = null, tipo_obra = null, entidad_nit = null,
} = {}) {
  const regla = reglaDePrecio(modalidad);
  const como = { como_se_gana: regla.frase, como_se_gana_clave: regla.se_gana, como_se_gana_fuente: regla.fuente, modalidad_clave: regla.clave };
  const sinDato = {
    p: p_base != null ? p_base : null, p_base,
    modulada: false, multiplicador: 1, p_menor_valor: null, p_central: null,
    supuesto: null, sin_modular_por: "sin_centro_de_mercado", nota_corta: null, ...como,
    mensaje: "Sin baja histórica de la entidad no hay centro de mercado contra el que situar el precio: "
      + "se publica la probabilidad base, sin modular por precio.",
  };
  /* DONDE GANA EL MENOR PRECIO NO HAY SORTEO DEL MÉTODO, y la curva de abajo es
     la de un sorteo (25 % «menor valor» + 75 % métodos centrales). Aplicarla a una
     mínima cuantía le decía «se sortea en la audiencia» y le ponía un multiplicador
     de un modelo que ahí no rige. Tampoco se pone π = 1: sin calibrar, con dos
     puntos de baja multiplica la cifra por 4 o por 0,1 (docs/INVESTIGACION_LICITANTE.md
     §8). Hasta tener una curva medida de las bajas ganadoras de mínima cuantía, la
     probabilidad sale SIN ajustar por precio y el mensaje lo dice, con el hecho que
     sí hay: cuánto baja su oferta y cuánto bajaron los que ganaron aquí. */
  if (regla.se_gana === "menor_precio") {
    const mu = numero(baja_mediana_pct), b = numero(baja_ofertada_pct);
    const hecho = mu != null && b != null
      ? ` Su oferta baja ${numCO(b, 2)} % del presupuesto oficial y los que ganaron aquí bajaron cerca de ${numCO(mu, 2)} %.`
      : mu != null ? ` Los que ganaron aquí bajaron cerca de ${numCO(mu, 2)} % del presupuesto oficial.` : "";
    /* SOLO SE REBAJA, NUNCA SE PREMIA (27-sep-2026, decisión de la sesión, a confirmar por el
       dueño): sin ningún ajuste, quien baja MENOS que los ganadores veía hasta el doble de
       probabilidad que antes —en Precios el error caro es el falso positivo (CLAUDE.md)—. Si su
       oferta baja menos que la mediana, la cifra se rebaja con la curva de siempre como cota
       prudente; si baja más, no sube: no hay curva medida de mínima cuantía que lo sostenga. */
    /* LA TABLA MEDIDA DE LA MÍNIMA CUANTÍA (30-sep-2026, decisión del dueño): donde gana el
       menor precio, su probabilidad es la frecuencia con la que el ganador bajó MENOS que
       usted, en las mínimas cuantías con los oferentes que suele tener esta entidad
       (`lib/indice_baja.frecuenciaMinimaCuantia`, la única lectura de la tabla). Sube si
       baja más y baja si baja menos, en los dos sentidos. No se multiplica por `p_base`: el
       reparto 1/(1 + rivales) de la base ES lo que la tabla sustituye —ya está medida con
       ese número de rivales—, y cobrarlo otra vez contaría a los rivales dos veces. Solo
       mínima cuantía: la subasta no tiene tabla y sigue abajo con «solo rebajar». Sin
       tabla utilizable (índice anterior, sin conteo de oferentes, tramo sin base) queda
       la regla de antes y el mensaje dice por qué. */
    const tabla = regla.clave === "minima" && curva_minima
      ? require("../indice_baja.js").frecuenciaMinimaCuantia(curva_minima, oferentes, b)
      : null;
    if (tabla && tabla.fraccion != null) {
      /* LA ENTIDAD SIGUE REBAJANDO ENCIMA DE LA TABLA (revisión adversaria, 30-sep-2026). La tabla
         es nacional por tramo de oferentes; en una entidad donde los ganadores bajan mucho, la
         tabla sola inflaba la cifra de quien baja menos que ellos (medido: 5 a 9 oferentes,
         entidades con mediana ≥ 15 %, oferta del 10 %: la tabla decía 20 de cada 100 y ganaron
         9). Si la entidad tiene baja con base y su oferta baja MENOS que sus ganadores, la
         frecuencia se multiplica por la rebaja de siempre (`multiplicadorPrecio`, capada en 1):
         medido así queda igual o por debajo de lo real en todas las capas. Si baja más, no
         cambia nada: nunca premia. */
      const cEnt = mu != null ? multiplicadorPrecio({ baja_ofertada_pct, baja_mediana_pct, baja_p25, baja_p75, pi_menor_valor }) : null;
      const rebajaEntidad = cEnt ? Math.min(1, cEnt.multiplicador) : 1;
      const pCruda = tabla.fraccion * rebajaEntidad;
      const pFinal = Math.min(0.95, Math.max(0.01, pCruda));
      /* la frase dice la FRECUENCIA medida; si el tope, el suelo o la rebaja de la entidad la
         mueven, se dice, para que el número de la tarjeta y el de la frase no se contradigan */
      const veces = Math.round(tabla.fraccion * 100);
      const frecuencia = tabla.fraccion >= 1 ? "en todas"
        : veces <= 0 ? "en menos de 1 de cada 100" : `en ${Math.min(99, veces)} de cada 100`;
      const cierre = rebajaEntidad < 1
        ? ` Como en esta entidad los que ganaron bajaron cerca de ${numCO(mu, 2)} %, más que usted, la cifra se rebaja por prudencia a ${numCO(Math.round(pFinal * 100), 0)} de cada 100.`
        : pCruda > 0.95 ? " La aplicación no da más de 95 de cada 100."
          : pCruda < 0.01 ? " La aplicación no da menos de 1 de cada 100."
            : " Esa es su probabilidad si su oferta cumple los requisitos.";
      return {
        ...sinDato,
        p: redondear(pFinal, 4),
        modulada: true, multiplicador: null, medida_en_minima: true, tabla_minima: tabla,
        rebaja_entidad: rebajaEntidad < 1 ? redondear(rebajaEntidad, 3) : null,
        solo_rebaja: false,
        sin_modular_por: null, baja_ofertada_pct: b, baja_mediana_pct: mu,
        nota_corta: `Medido en ${numCO(tabla.procesos, 0)} mínimas cuantías ${tabla.tramo_texto}`
          + (rebajaEntidad < 1 ? ", rebajado porque aquí los ganadores bajan más" : ""),
        mensaje: `${regla.frase} En ${numCO(tabla.procesos, 0)} mínimas cuantías adjudicadas ${tabla.tramo_texto}, `
          + `${frecuencia} el ganador bajó menos que su ${numCO(b, 2)} %.${cierre} Si baja más, sube; si baja menos, baja.`,
        supuesto: `El tramo sale de cuántos oferentes suele tener esta entidad (${numCO(oferentes, 1)}). La tabla deja `
          + "fuera los contratos adjudicados por el presupuesto exacto o a menos de una centésima de punto de él, que no "
          + "dicen cuánto bajó el ganador. No descuenta el riesgo de que su oferta no cumpla los requisitos.",
      };
    }
    const porQueSinTabla = !tabla ? ""
      : tabla.motivo === "sin_oferentes" ? " No se sabe cuántos suelen presentarse en esta entidad, y sin eso no se puede leer la tabla medida de mínima cuantía."
        : tabla.motivo === "tramo_sin_base" ? ` La tabla medida tiene ${numCO(tabla.procesos, 0)} mínimas cuantías ${tabla.tramo_texto}: hacen falta ${numCO(tabla.min_procesos, 0)}.`
          : tabla.motivo === "sin_baja" ? " Sin la baja de su oferta no se puede leer la tabla medida de mínima cuantía."
            : "";
    const cMin = p_base != null ? multiplicadorPrecio({ baja_ofertada_pct, baja_mediana_pct, baja_p25, baja_p75, pi_menor_valor }) : null;
    if (cMin && cMin.multiplicador < 1) {
      return {
        ...sinDato,
        p: redondear(Math.max(0.01, p_base * cMin.multiplicador), 4),
        modulada: true, multiplicador: redondear(cMin.multiplicador, 3), solo_rebaja: true,
        sin_modular_por: null, baja_ofertada_pct: b, baja_mediana_pct: mu,
        nota_corta: "Aquí gana el menor precio: su oferta baja menos que los ganadores",
        sin_tabla_minima: porQueSinTabla.trim() || null,
        mensaje: `${regla.frase}${hecho} Como su oferta baja menos que los que ganaron aquí, la probabilidad se rebaja `
          + "por prudencia; si bajara más, no se sube: la aplicación todavía no tiene medido cuánto sube su opción por "
          + `cada punto en este tipo de proceso.${porQueSinTabla}`,
      };
    }
    return {
      ...sinDato,
      sin_modular_por: "gana_el_menor_precio",
      baja_ofertada_pct: b, baja_mediana_pct: mu,
      sin_tabla_minima: porQueSinTabla.trim() || null,
      nota_corta: "Aquí gana el menor precio: no se ajusta por su precio",
      mensaje: `${regla.frase}${hecho} La probabilidad se muestra sin ajustar por su precio: la aplicación todavía `
        + "no tiene medido cuánto sube su opción por cada punto que baje en este tipo de proceso, y la regla de los "
        + `procesos con sorteo del método daría aquí una cifra falsa.${porQueSinTabla}`,
    };
  }
  /* EN CONCURSO DE MÉRITOS EL PRECIO NO DA PUNTOS (revisión adversaria, 28-sep-2026): la
     curva del sorteo le subía la probabilidad a quien bajaba más en un proceso donde bajar
     no suma nada —y el optimizador sugería un descuento con ella—. La probabilidad sale sin
     ajustar por precio, en los dos sentidos: aquí ni premia ni castiga. */
  if (regla.se_gana === "no_puntua") {
    return {
      ...sinDato,
      sin_modular_por: "el_precio_no_puntua",
      baja_ofertada_pct: numero(baja_ofertada_pct), baja_mediana_pct: numero(baja_mediana_pct),
      nota_corta: "En concurso de méritos el precio no da puntos: no se ajusta por su precio",
      mensaje: `${regla.frase} La probabilidad se muestra sin ajustar por su precio: bajarlo no le suma puntos; `
        + "solo no pase del presupuesto oficial.",
    };
  }
  /* EN LICITACIÓN Y EN MENOR CUANTÍA EL PRECIO, SOLO, APENAS PREDICE QUIÉN GANA (28-oct-2026, decisión
     del dueño tras el consejo; docs/MEMORIA.md). Medido en la base nacional de obra, aprendiendo con
     los años anteriores y probando año por año: el precio como % del presupuesto le gana al azar («1 de
     cada N») por muy poco, lejos de lo que se exige para dar un porcentaje, y la curva de abajo —un supuesto que nunca se midió— movía la probabilidad con él. Aquí la
     probabilidad es la de la entidad SIN ajustar por precio, y en su lugar se dice el HECHO contado:
     cuántas ofertas ganaron a su precio, cuántas 3 puntos más abajo y cuántas por azar
     (lib/frecuencia_precio). Ninguna cifra de esa frase entra en la probabilidad ni en el sugeridor. */
  if (precioNoPredice(regla)) {
    const FP = require("../frecuencia_precio.js");
    const bajaExacta = numero(baja_ofertada_exacta) ?? numero(baja_ofertada_pct);
    const f = FP.frecuenciaPorPrecio({ modalidad: regla.clave, baja_ofertada_pct: bajaExacta, oferentes, presupuesto_oficial, tipo_obra, entidad_nit });
    // dónde ofertaron los que ganaron en su tipo de obra y su modalidad, y a cuántos puntos queda su oferta (28-oct-2026)
    const rango = FP.rangoGanadores({ modalidad: regla.clave, tipo_obra, oferentes, pct_oferta: bajaExacta != null ? 100 - bajaExacta : null, entidad_nit });
    return {
      ...sinDato,
      sin_modular_por: "el_precio_no_predice",
      baja_ofertada_pct: numero(baja_ofertada_pct), baja_mediana_pct: numero(baja_mediana_pct),
      frecuencia_precio: f.aplica ? f : null,
      // sin los oferentes de la entidad viaja su porqué (`frase`, `aplica: false`); sin tabla o sin modalidad medida, nada
      rango_ganadores: rango.aplica || rango.frase ? rango : null,
      nota_corta: f.aplica ? f.corta : "El precio, por sí solo, apenas predice quién gana: no se ajusta por su precio",
      // la regla de la modalidad ya viaja aparte (`como_se_gana`): el mensaje es el hecho, sin repetirla
      mensaje: f.aplica
        ? f.frase
        : "En licitaciones y menores cuantías de obra, el precio, por sí solo, apenas predice quién gana (medido año por año "
          + "en procesos ya cerrados: casi igual que el azar, no lo bastante para dar un porcentaje), así que la probabilidad no se ajusta por su precio. "
          + (f.motivo === "franja_sin_base" ? `A este precio no hay al menos 100 ofertas medidas${f.poblacion ? ` en ${f.poblacion}` : ""} para decir cuántas ganaron.`
            : f.motivo === "tramo_concentrado" ? `${f.frase_motivo} Cuántas ganaron a cada precio no se dice.`
            : f.motivo === "sin_oferentes" ? "No se sabe cuántos suelen presentarse a esta entidad, y cuántas ganaron a cada precio depende de eso: aquí no se dice."
            : f.motivo === "pocos_oferentes" ? "La cuenta de cuántas ganaron a cada precio solo tiene procesos con 3 o más ofertas, y a esta entidad suelen presentarse menos: aquí no se dice."
            : f.motivo === "supera_presupuesto" ? "A un precio por encima del presupuesto oficial no se dice cuántas ganaron: una oferta así se rechaza."
            : ""),
      supuesto: "La cuenta usa procesos ya cerrados de la base abierta de SECOP II, con 3 o más ofertas válidas. "
        + "Ninguna base abierta dice qué ofertas quedaron hábiles: la frecuencia mezcla las que cumplieron y las que no.",
    };
  }
  const c = multiplicadorPrecio({ baja_ofertada_pct, baja_mediana_pct, baja_p25, baja_p75, pi_menor_valor });
  if (!c) return sinDato;
  const { mu, b, sigma, n } = c;

  /* EL NÚMERO DE OFERENTES NO ENTRA EN LA CURVA, Y ES DELIBERADO. La FORMA se
     evalúa con un `n` de REFERENCIA fijo; el NIVEL lo pone `p_base`, que ya
     cae con los rivales (1/(1+rivales)) en lib/probabilidad.

     Meter `n` en las dos mitades lo contaba dos veces y rompía la invariante
     A.10 en el extremo: con una baja muy por encima de la mediana, el término
     central (1/n) del DENOMINADOR se encoge con `n` e infla el multiplicador,
     de modo que catorce oferentes acababan dando MÁS probabilidad que tres.
     Además no hay con qué calibrar esa dependencia —la curva se infiere, no se
     observa: el corpus no trae las ofertas perdedoras—, así que fijar la forma
     en una referencia declarada es lo honesto y lo que hace la monotonía
     demostrable en vez de afortunada. */
  const nDato = numero(oferentes);
  const estimadoN = nDato == null || nDato < 1;

  /* El multiplicador es el efecto RELATIVO del precio, normalizado a 1 en la
     mediana del mercado y —por lo de arriba— INDEPENDIENTE del número de
     oferentes. De ahí que la invariante «más oferentes ⇒ P(ganar) no sube» se
     cumpla por construcción sobre el producto `p_base × multiplicador`: el
     único factor que ve a `n` es `p_base`, y ese cae.
     `p_base` tiene que ser la probabilidad SIN precio (`p_sin_precio` de
     lib/probabilidad, A5): si llegara la `p` del listado ya modulada por precio,
     el precio se cobraría dos veces. */
  /* SI NO CONSTA CÓMO PUNTÚAN EL PRECIO, SOLO SE REBAJA (30-sep-2026, decisión del dueño):
     régimen especial, «otra» o un proceso sin modalidad no dicen si hay sorteo del método, y
     la curva del sorteo PREMIABA bajar más que el centro del mercado sobre un supuesto. En
     Precios el error caro es el falso positivo: bajar menos que los ganadores sigue restando;
     bajar más no suma. */
  const noConsta = regla.se_gana == null;
  const mult = noConsta ? Math.min(1, c.multiplicador) : c.multiplicador;
  const base = p_base != null ? p_base : c.en_oferta;
  const p = Math.min(0.95, Math.max(0.01, base * (p_base != null ? mult : 1)));

  return {
    p: redondear(p, 4),
    p_base,
    modulada: true,
    multiplicador: redondear(mult, 3),
    p_menor_valor: redondear(c.menor_valor, 4),
    p_central: redondear(c.central, 4),
    baja_ofertada_pct: b, baja_mediana_pct: mu,
    oferentes_forma: n, oferentes_entidad: nDato, oferentes_estimados: estimadoN,
    dispersion_pp: redondear(sigma, 2),
    sin_modular_por: null, ...como,
    solo_rebaja: noConsta,
    nota_corta: noConsta ? "No consta cómo puntúan el precio: bajar más no sube su probabilidad" : null,
    /* el supuesto dice el MODELO y, al lado, la regla de la modalidad: donde hay sorteo
       del método, la frase de la regla lo explica; donde no consta, se dice que la cifra
       lo supone (el concurso de méritos ya salió arriba: ahí no se modula). */
    supuesto: `mezcla de ${Math.round(pi_menor_valor * 100)} % «menor valor» y `
      + `${Math.round((1 - pi_menor_valor) * 100)} % métodos centrales (supuesto: cuatro métodos con la misma probabilidad). `
      + (regla.se_gana === "metodo_al_azar"
        ? regla.frase
        : `${regla.frase} La cifra supone que el método con el que puntúan el precio se escoge al azar, como en los pliegos tipo de obra.`),
    mensaje: noConsta && b > mu + sigma / 2
      ? "Está ofertando por DEBAJO del centro del mercado. No consta cómo puntúan el precio en este proceso, así que "
        + "la probabilidad no se sube por bajar más; el margen sí cae."
      : b > mu + sigma / 2
      ? "Está ofertando por DEBAJO del centro del mercado. Eso compra probabilidad solo en el escenario "
        + "«menor valor» (≈25 %) y la reduce en los otros tres, mientras el margen cae linealmente."
      : b < mu - sigma / 2
        ? "Está ofertando por ENCIMA del centro del mercado: más margen, menos probabilidad en todos los métodos."
        : "Está ofertando cerca del centro del mercado, que es la jugada dominante en tres de los cuatro métodos.",
  };
}

/* ── Ajuste competitivo sugerido a partir del índice de baja ───────────────── */
/* `iva_utilidad` ({fraccion, variante}, R-01b): la mediana de baja es la de los
   TOTALES adjudicados, así que el presupuesto descontado es un total y su
   precio es lo que cabe dentro con el IVA de la utilidad (public/ganancia,
   `precioDentroDeTotal`). El editor SIEMPRE la manda; sin ella no se convierte
   (llamadas antiguas y pruebas de la aritmética de la mediana). */
function ajusteCompetitivo({ baja = null, presupuesto_oficial = null, precio_oferta = null, modalidad = null, iva_utilidad = null, dos_precios = null } = {}) {
  const po = numero(presupuesto_oficial);
  const GAN = require("../../public/ganancia.js");
  const mediana = baja && baja.nivel !== "sin_dato" ? numero(baja.baja_mediana) : null;
  /* EN LICITACIÓN DE OBRA, LOS DOS PRECIOS DEL PANEL (28-dic-2026, lib/dos_precios_licitacion): «presupuesto oficial menos
     esa baja» era el precio único que se cambió por dos, y aquí seguiría vivo, tres renglones más abajo. Llegan YA
     calculados por `pisoTecho` y no se calculan otra vez: dos cuentas iguales hoy divergen a la primera corrección. La
     baja de la entidad se sigue diciendo como lo que es, un hecho. */
  const dos = dos_precios || null;
  if (mediana == null && !dos) {
    return {
      aplicable: false, nivel: (baja && baja.nivel) || "sin_dato", dos_precios: null,
      baja_mediana_pct: null, precio_sugerido: null, factor: null,
      granularidad_utilizada: (baja && baja.granularidad_utilizada) || null,
      procesos_contados: (baja && baja.procesos_contados) || 0,
      mensaje: (baja && baja.mensaje)
        || "Sin índice de baja para esta entidad: no hay recomendación de precio. Sin dato NO es «baja 0 %».",
    };
  }
  /* ACOTADO COMO EL TECHO DEL PANEL (27-sep-2026): una mediana NEGATIVA (la
     entidad adjudicó por encima de su presupuesto) daba un precio sugerido por
     encima del presupuesto —rechazo— y rompía «techo ≡ precio sugerido». La
     mediana medida se publica tal cual; el precio sugerido es, a lo más, el
     presupuesto (lib/apu/piso_techo, 22-sep-2026). */
  const factor = dos ? dos.muchas.pct / 100 : 1 - Math.max(0, mediana) / 100;
  const totalSugerido = dos ? dos.muchas.total : po != null && po > 0 ? Math.round(po * factor) : null;
  const dentro = iva_utilidad && totalSugerido != null ? GAN.precioDentroDeTotal(totalSugerido, iva_utilidad) : null;
  const sugerido = dos ? dos.muchas.precio : dentro ? dentro.precio : totalSugerido;
  const propio = numero(precio_oferta);
  const propioTotal = iva_utilidad && propio != null ? GAN.ivaSobrePrecio(propio, iva_utilidad).total : propio;
  const regla = reglaDePrecio(modalidad);
  const conBaja = mediana != null;   // en licitación de obra puede no haber historial de la entidad: va en null, no en 0
  return {
    aplicable: true,
    nivel: (baja && baja.nivel) || "sin_dato",
    dos_precios: dos,
    baja_mediana_pct: mediana,
    baja_p25: conBaja ? numero(baja.baja_p25) : null, baja_p75: conBaja ? numero(baja.baja_p75) : null,
    granularidad_utilizada: (baja && baja.granularidad_utilizada) || null,
    procesos_contados: (baja && baja.procesos_contados) ?? null,   // sin leer el índice es null: no se contaron cero
    factor: redondear(factor, 4),
    precio_sugerido: sugerido,
    /* lo que la entidad compara con su presupuesto a ese precio (con el IVA de
       la utilidad cuando cuenta); igual a `precio_sugerido` si no cuenta */
    total_sugerido: totalSugerido,
    iva_utilidad: dentro ? { caso: dentro.caso, iva: dentro.iva } : null,
    baja_propia_pct: propioTotal != null && po > 0 ? redondear((1 - propioTotal / po) * 100, 2) : null,
    diferencia_cop: sugerido != null && propio != null ? sugerido - propio : null,
    /* el rótulo de esa cifra en Precios: donde gana el menor precio, el precio no da puntos
       o el precio, solo, apenas predice quién gana (licitación y menor cuantía, medido el
       28-oct-2026) no es una sugerencia —el optimizador, en la misma pantalla, dice que no
       sugiere precio— sino el presupuesto con la baja de los que ganaron */
    rotulo_precio: dos ? dos.muchas.rotulo : soloReferencia(regla) ? "Presupuesto oficial menos esa baja" : "Precio sugerido",
    mensaje: dos ? `${baja && baja.mensaje ? `${baja.mensaje} ` : ""}${dos.cuantas} ${dos.nota} ${fraseAjuste(regla, dos)}` : `${baja.mensaje ? `${baja.mensaje} ` : ""}El ${soloReferencia(regla) ? "precio de referencia" : "precio sugerido"} es el presupuesto oficial descontado esa mediana`
      + (dentro && dentro.iva > 0
        ? `, menos el IVA de la utilidad (${require("./piso_techo.js").cop(dentro.iva)})${dentro.caso === "con_iva" ? ", que esta entidad incluye en su presupuesto" : ", contado por prudencia: no se sabe si esta entidad lo incluye en su presupuesto"}. `
        : ". ")
      + fraseAjuste(regla),
  };
}

/* Lo que el ajuste competitivo NO es, según cómo se gana con el precio en la
   modalidad (la regla de lib/guia_proceso). Una sola redacción: la dicen el
   ajuste y el «cómo leerlo» de op=rentabilidad. */
function fraseAjuste(regla, dosPrecios = null) {
  if (precioNoPredice(regla)) {
    // en licitación de obra las cifras son del país (lib/dos_precios_licitacion): «los que ganaron aquí» sería falso
    return `${dosPrecios ? "Estas cifras se cuentan en todo el país, no en esta entidad, y no dicen" : "Esta cifra dice cuánto bajaron los que ganaron aquí, no"} hasta dónde bajar: en licitaciones y menores cuantías, `
      + "el precio, por sí solo, apenas predice quién gana (medido año por año en procesos ya cerrados: casi igual que el azar, no lo bastante para dar un porcentaje). "
      + regla.frase;
  }
  if (regla.se_gana === "menor_precio") {
    return `${regla.frase} Esta cifra dice cuánto bajaron los que ganaron aquí, no hasta dónde bajar: su límite es su costo.`;
  }
  if (regla.se_gana === "no_puntua") return `${regla.frase} Esta cifra es solo la referencia de cuánto bajaron los que ganaron aquí.`;
  return "NO es una recomendación de minimizar: donde el método con el que puntúan el precio se escoge al azar, "
    + "el centro del mercado es la jugada dominante en la mayoría de los métodos. "
    + (regla.se_gana === "metodo_al_azar" ? regla.frase : `${regla.frase} La cifra supone ese sorteo.`);
}

/* ── Maldición del ganador ─────────────────────────────────────────────────── */
function primaMaldicion(costoDirecto, oferentes, { lambda = LAMBDA_MALDICION, sigma_est = SIGMA_EST_BAJO } = {}) {
  const nDato = numero(oferentes);
  const n = Math.max(1, Math.round(nDato != null && nDato >= 1 ? nDato : 6));
  const z = esperanzaMaximoNormal(n - 1);
  return {
    oferentes: n, estimado: nDato == null || nDato < 1,
    e_z: redondear(z, 4), lambda, sigma_est,
    valor: Math.round(lambda * sigma_est * z * (Number(costoDirecto) || 0)),
    pct: redondear(lambda * sigma_est * z * 100, 2),
  };
}

/* ── Precio piso ──────────────────────────────────────────────────────────
   La utilidad entra UNA sola vez, por `u_min` en el denominador. Los
   imprevistos entran UNA sola vez, por la «I». Si el APU que se usa ya trajera
   AIU completo, no se aplicarían ni `f_A` ni `u_min` — aquí el costo directo
   viene SIN AIU (se declara aparte), así que sí se aplican. */
function precioPiso({
  costo_directo = 0, administracion_pct = 20, imprevistos_pct = 4, u_min_pct = U_MIN_DEFECTO,
  tau_ingreso_pct = 0, garantias = 0, costo_financiero = 0, oferentes = null,
  lambda = LAMBDA_MALDICION, presupuesto_oficial = null,
  iva_utilidad = null,   // {fraccion, variante} (R-01b): la baja máxima es la del TOTAL
  costo_a_costo = null,  // lo que su precio lleva a costo (lib/apu/piso_techo.costoACostoDe): sin A ni I encima
} = {}) {
  const cd = Number(costo_directo) || 0;
  /* la MISMA base que el precio y que el piso del panel (10-nov-2026, decisión del dueño): con la casilla de lo
     subcontratado apagada, esa parte va sin administración ni imprevistos. La prima de la maldición del ganador sigue
     sobre todo el costo: el error de estimar también existe en lo subcontratado. Fuera de rango, 0 */
  const aCostoCrudo = costo_a_costo == null || costo_a_costo === "" ? NaN : Number(costo_a_costo);
  const aCosto = Number.isFinite(aCostoCrudo) && aCostoCrudo > 0 && aCostoCrudo <= cd ? aCostoCrudo : 0;
  const cEsp = (cd - aCosto) * (1 + administracion_pct / 100) + (cd - aCosto) * (imprevistos_pct / 100) + aCosto
    + (Number(garantias) || 0) + (Number(costo_financiero) || 0);
  const denominador = 1 - u_min_pct / 100 - tau_ingreso_pct / 100;

  const escenarios = {};
  for (const [nombre, sigma] of [["sigma_8", SIGMA_EST_BAJO], ["sigma_15", SIGMA_EST_ALTO]]) {
    const prima = primaMaldicion(cd, oferentes, { lambda, sigma_est: sigma });
    const piso = denominador > 0 ? Math.round((cEsp + prima.valor) / denominador) : null;
    const po = numero(presupuesto_oficial);
    const pisoTotal = iva_utilidad && piso != null ? require("../../public/ganancia.js").ivaSobrePrecio(piso, iva_utilidad).total : piso;
    escenarios[nombre] = {
      sigma_est: sigma, prima: prima.valor, precio_piso: piso,
      baja_maxima_admisible_pct: pisoTotal != null && po > 0 ? redondear((1 - pisoTotal / po) * 100, 2) : null,
    };
  }
  return {
    c_esperado: Math.round(cEsp),
    administracion_pct, imprevistos_pct, u_min_pct, tau_ingreso_pct,
    denominador: redondear(denominador, 4),
    sin_equilibrio: !(denominador > 0),
    escenarios,
    /* El escenario que decide es el ALTO. σ_est = 8 % es un valor de arranque
       SIN CALIBRAR y, como la prima CRECE con σ, es ANTI-conservador: subestimar
       σ produce un piso más bajo, que es exactamente el error caro. */
    precio_piso_decision: escenarios.sigma_15.precio_piso,
    nota: "El piso que decide es el del escenario σ = 15 %. σ = 8 % es un valor de arranque sin calibrar contra "
      + "ninguna obra propia y, al ser la prima creciente en σ, usarlo solo sería anti-conservador.",
  };
}

/* ── Flujo de caja mes a mes ──────────────────────────────────────────────
   Curva S: s(τ) = τ^a / (τ^a + (1−τ)^a). El acta del mes es V·Δs.
   El anticipo NO elimina el pico de caja: lo desplaza. Desde que empieza la
   amortización cada acta llega recortada, y el pico de exposición cae cerca del
   final de la obra, no al principio. */
/* COTA DEL PLAZO (ago 2026). `plazo_meses` lo teclea una persona y entraba sin
   límite en un bucle mes a mes: con 10 000 000 la función gastaba 15 SEGUNDOS
   —un cuarto del `maxDuration` de la petición— y acababa reventando la pila con
   un «Maximum call stack size exceeded», o sea un 500 opaco. 600 meses son 50
   años: por encima de eso no hay contrato de obra, solo un dato mal escrito. Se
   RECORTA y se DECLARA (`plazo_recortado`) en vez de calcular sobre un número
   que nadie quiso escribir; recortar en silencio sería cambiarle la cifra al
   usuario sin decírselo. */
const MAX_PLAZO_MESES = 600;
const acotarPlazo = (v, porDefecto = 12) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return { meses: porDefecto, recortado: false };
  if (n > MAX_PLAZO_MESES) return { meses: MAX_PLAZO_MESES, recortado: true };
  return { meses: n, recortado: false };
};

function flujoCaja({
  valor_contrato = 0, costo_total = 0, plazo_meses = 12, cola_liquidacion_meses = L_MESES_DEFECTO,
  anticipo_pct = 0, anticipo_es_dato = false, dso_dias = DSO_DIAS_DEFECTO,
  retenciones_pct = 0, retegarantia_pct = RETEGARANTIA_PCT, i_ea = I_EA_DEFECTO, a_curva = A_CURVA_S,
  costo_indirecto = 0, garantias = 0,
} = {}) {
  const V = Number(valor_contrato) || 0;
  const plazo = acotarPlazo(plazo_meses);
  const T = plazo.meses;
  const L = Math.min(MAX_PLAZO_MESES, Math.max(0, Math.round(Number(cola_liquidacion_meses) || 0)));
  const alfa = Math.min(0.5, Math.max(0, (Number(anticipo_pct) || 0) / 100));
  const dsoMeses = Math.max(0, Math.round((Number(dso_dias) || 0) / 30));
  const iMensual = Math.pow(1 + (Number(i_ea) || 0), 1 / 12) - 1;

  const s = (x) => {
    const tau = Math.min(1, Math.max(0, x));
    if (tau <= 0) return 0;
    if (tau >= 1) return 1;
    const p = Math.pow(tau, a_curva);
    return p / (p + Math.pow(1 - tau, a_curva));
  };

  const meses = [];
  let acumulado = 0;
  let financiero = 0;
  const retegarantiaTotal = V * (1 - alfa) * (retegarantia_pct / 100);

  /* EL HORIZONTE TIENE QUE ALCANZAR AL ÚLTIMO COBRO (ago 2026). Iba hasta
     `T + L`, pero el acta del mes k se cobra en `k + dsoMeses`: con un DSO mayor
     que la cola de liquidación, las actas de los últimos meses caían FUERA del
     bucle y su dinero no entraba en ningún mes. Medido con el propio `dso_dias`
     que usa la suite (150): se perdían $95 M de $1 000 M; con el P85 que
     recomienda el informe (195 días), $475 M — y con ellos `k_max` se inflaba y
     el payback salía «no retorna» sobre un contrato sano. El horizonte se
     extiende lo justo para que el último cobro tenga su mes. */
  const horizonte = Math.max(T + L, T + dsoMeses);
  for (let t = 1; t <= horizonte; t++) {
    const ds = t <= T ? s(t / T) - s((t - 1) / T) : 0;
    const actaBruta = V * ds;

    // egresos: el costo directo sigue la curva; el indirecto es lineal en el
    // plazo (por eso alargar el plazo sin obra adicional NUNCA sube la utilidad)
    const egresoObra = (Number(costo_total) || 0) * ds;
    const egresoIndirecto = t <= T ? (Number(costo_indirecto) || 0) / T : 0;
    const egresoGarantias = t === 1 ? (Number(garantias) || 0) : 0;

    // ingresos de caja: anticipo en t=1; el acta se cobra DSO meses después,
    // neta de amortización y retenciones; la retegarantía vuelve al final
    const tActa = t - dsoMeses;
    const dsCobrada = tActa >= 1 && tActa <= T ? s(tActa / T) - s((tActa - 1) / T) : 0;
    const actaCobrada = V * dsCobrada;
    const amortizacion = actaCobrada * alfa;
    const retenciones = actaCobrada * (retenciones_pct / 100);
    const retegarantia = actaCobrada * (1 - alfa) * (retegarantia_pct / 100);
    const cobro = actaCobrada - amortizacion - retenciones - retegarantia;

    // la retegarantía vuelve al cierre del horizonte (que con un DSO largo va
    // más allá de T + L: no puede devolverse antes del último cobro)
    const ingreso = (t === 1 ? V * alfa : 0) + cobro + (t === horizonte ? retegarantiaTotal : 0);
    const egreso = egresoObra + egresoIndirecto + egresoGarantias;

    acumulado += ingreso - egreso;
    if (acumulado < 0) financiero += -acumulado * iMensual;

    meses.push({
      mes: t,
      acta_bruta: Math.round(actaBruta),
      ingreso: Math.round(ingreso),
      egreso: Math.round(egreso),
      neto: Math.round(ingreso - egreso),
      acumulado: Math.round(acumulado),
    });
  }

  const kMax = Math.max(0, ...meses.map((m) => -m.acumulado));
  // payback: primer mes con acumulado ≥ 0 DESPUÉS de haberse puesto negativo.
  // Sin esa condición, un contrato con anticipo daría payback = 1 por el propio
  // anticipo, que es dinero de la entidad y no ha devuelto ningún capital.
  let payback = null;
  let huboExposicion = false;
  for (const m of meses) {
    if (m.acumulado < 0) huboExposicion = true;
    else if (huboExposicion && m.acumulado >= 0) { payback = m.mes; break; }
  }
  if (!huboExposicion) payback = 0;

  return {
    meses,
    k_max: Math.round(kMax),
    payback_meses: payback,
    payback_estado: payback === 0 ? "sin_exposicion" : payback == null ? "no_retorna_en_el_horizonte" : "ok",
    costo_financiero: Math.round(financiero),
    i_mensual: redondear(iMensual, 6),
    plazo_meses: T, plazo_recortado: plazo.recortado, cola_liquidacion_meses: L, dso_meses: dsoMeses,
    anticipo_pct: alfa * 100,
    anticipo_es_dato,
    descuento_acta_pct: redondear(alfa * 100 + retenciones_pct + (1 - alfa) * retegarantia_pct, 2),
    /* `anticipo_pct = 0` significa SIN DATO en este corpus, no «sin anticipo».
       Calcular la caja asumiendo 0 % infla el costo financiero, infla el piso y
       hace que la app diga «no presentarse» a procesos que sí lo eran. */
    nota_anticipo: anticipo_es_dato
      ? null
      : "El corpus NO trae el anticipo: `anticipo_pct = 0` es AUSENCIA DE DATO. Este flujo es el escenario SIN "
        + "anticipo, que es una COTA INFERIOR de la caja. El anticipo real se lee en el pliego.",
  };
}

/* ── El indicador de decisión ─────────────────────────────────────────────── */
function rentabilidad(entrada = {}) {
  const {
    precio_oferta = 0, costo_directo = 0, presupuesto_oficial = null,
    aiu = null, fiscal = null, plazo_meses = 12, anticipo_pct = 0, anticipo_es_dato = false,
    p_base = null, competencia = null, baja = null, modalidad = null, tipo_obra = null, entidad_nit = null,
    costo_preparacion = null, pct_seriedad = null, dso_dias = DSO_DIAS_DEFECTO, i_ea = I_EA_DEFECTO,
    garantias_pct = 2, costo_oculto_pct = 1.5,
    indirecto_pct = INDIRECTO_PCT_DEFECTO, prima_riesgo_pct = PRIMA_RIESGO_PCT_DEFECTO,
    /* {fraccion, variante} (R-01b, 27-sep-2026): con ella la baja ofertada y el
       «supera el presupuesto» se miden con el TOTAL que compara la entidad (su
       precio más el IVA de la utilidad cuando cuenta). `V` sigue siendo SU
       PRECIO: el IVA es de la DIAN y no entra en el margen. El editor y el
       optimizador SIEMPRE la mandan (contextoDePresupuesto); sin ella no se
       convierte —llamadas antiguas— y la respuesta lo dice con `null`. */
    iva_utilidad = null,
  } = entrada;

  const V = Number(precio_oferta) || 0;
  const CD = Number(costo_directo) || 0;
  const po = numero(presupuesto_oficial);
  const T = acotarPlazo(plazo_meses).meses;

  const margenBrutoPct = V > 0 ? redondear((V - CD) * 100 / V, 2) : null;

  /* DOS DESCOMPOSICIONES DISTINTAS DEL MISMO `V`, y confundirlas es contar dos
     veces. El AIU es la estructura de PRECIO que se declara en la oferta: su
     «A» cubre nominalmente dirección de obra, pólizas, ensayos e impuestos. Lo
     de abajo es la estructura de COSTO real, donde esas tres cosas son líneas
     separadas. Usar `valor_a` como si fuera el indirecto Y sumar aparte
     garantías e impuestos cobraba la administración dos veces y dejaba en rojo
     presupuestos sanos.

     `C_indirecto` es FUNCIÓN DEL PLAZO —dirección de obra, campamento y
     personal se pagan por mes— y por eso lleva el factor T/T_ref: sin él,
     alargar el plazo sin obra adicional no movería la utilidad, y la invariante
     dice que no puede SUBIRLA. El porcentaje está anclado a un plazo de
     referencia declarado, no suelto. */
  const indirecto = Math.round(CD * (indirecto_pct / 100) * (T / PLAZO_REFERENCIA_MESES));
  const garantias = Math.round(V * (garantias_pct / 100));
  const oculto = Math.round(V * (costo_oculto_pct / 100));
  const impuestos = fiscal ? fiscal.tau_costo_valor : 0;
  /* La «I» del AIU no es un costo: es el INGRESO que financia la prima de
     riesgo. Restar las dos sería contar el imprevisto dos veces. Se publican
     enfrentadas para que se vea si la I declarada cubre el riesgo estimado. */
  const primaRiesgo = Math.round(V * (prima_riesgo_pct / 100));

  const oferentes = competencia && competencia.promedio_oferentes != null && competencia.nivel !== "sin_dato"
    ? competencia.promedio_oferentes : null;

  // retenciones que salen del acta: definitivas + retefuente (anticipo de renta:
  // afecta caja, se recupera fuera del contrato) — sin la retegarantía, que el
  // flujo trata aparte porque vuelve en la liquidación
  const retencionesPct = (fiscal ? fiscal.tau_costo_pct : 0) + (fiscal ? fiscal.retefuente_obra_pct : 2);

  const flujo = flujoCaja({
    valor_contrato: V, costo_total: CD, plazo_meses, cola_liquidacion_meses: L_MESES_DEFECTO,
    anticipo_pct, anticipo_es_dato, dso_dias, retenciones_pct: retencionesPct, i_ea,
    costo_indirecto: indirecto, garantias,
  });

  const mg = primaMaldicion(CD, oferentes, { sigma_est: SIGMA_EST_ALTO });

  const utilidad = V - CD - indirecto - garantias - impuestos
    - flujo.costo_financiero - oculto - primaRiesgo - mg.valor;
  const margenNetoPct = V > 0 ? redondear(utilidad * 100 / V, 2) : null;

  const ivaOferta = iva_utilidad ? require("../../public/ganancia.js").ivaSobrePrecio(V, iva_utilidad) : null;
  const totalEvaluado = ivaOferta && ivaOferta.total != null ? ivaOferta.total : V;
  const bajaOfertada = po != null && po > 0 ? redondear((1 - totalEvaluado / po) * 100, 2) : null;
  // la frase decide con la cifra SIN redondear: $40.000 sobre $1.000 millones redondeaban a «0 %» y pasaban la guarda
  const bajaOfertadaExacta = po != null && po > 0 ? (1 - totalEvaluado / po) * 100 : null;
  const pPrecio = pGanarPorPrecio({
    p_base,
    baja_ofertada_pct: bajaOfertada,
    baja_mediana_pct: baja ? baja.baja_mediana : null,
    baja_p25: baja ? baja.baja_p25 : null,
    baja_p75: baja ? baja.baja_p75 : null,
    oferentes,
    presupuesto_oficial: po, // para decir en pesos lo que cuesta bajar 3 puntos (lib/frecuencia_precio)
    baja_ofertada_exacta: bajaOfertadaExacta,
    tipo_obra, // por el objeto del proceso (lib/frecuencia_precio.tipoDeObra): la referencia es la de su tipo
    entidad_nit, // la entidad del proceso: si concentra su tramo, la cifra es la suya; si no, la del tramo sin la que lo concentra
    modalidad, // la regla de «cómo se gana con el precio» (lib/guia_proceso)
    // la tabla medida de mínima cuantía, si el editor la adjuntó a la baja (30-sep-2026)
    curva_minima: baja ? baja.curva_minima_cuantia || null : null,
  });

  const p = pPrecio.p;
  /* el costo de preparar: el que se declare; si no, la póliza de seriedad de este proceso (costoPreparacionDe) */
  /* declarado = un número, o un texto numérico no vacío, ≥ 0 (el 0 es un dato); un espacio, un booleano o una lista
     no son «$0 declarado» (revisión adversaria, 5-nov-2026) */
  const cDeclarado = typeof costo_preparacion === "number" || (typeof costo_preparacion === "string" && costo_preparacion.trim() !== "") ? Number(costo_preparacion) : null;
  const prepDeclarado = Number.isFinite(cDeclarado) && cDeclarado >= 0;
  const pctLegible = pctSeriedadLegible(pct_seriedad);
  const cPrep = prepDeclarado ? cDeclarado : costoPreparacionDe({ presupuestoCop: po != null && po > 0 ? po : V, pctSeriedad: pct_seriedad });
  const veg = p != null && cPrep != null ? Math.round(p * utilidad - cPrep) : null;

  /* `Math.pow(negativo, fraccionario)` es NaN, y `JSON.stringify` lo serializa
     como null — que en este repositorio significa «sin dato» y aquí significaría
     lo contrario: la peor cifra posible. Ocurre cuando la pérdida supera el
     capital expuesto (anticipo alto + precio bajo el costo), que es alcanzable.
     Se publica null CON motivo, y la nota lo dice en vez de explicar un ROIC
     que no viene. */
  const baseRoic = flujo.k_max > 0 ? 1 + utilidad / flujo.k_max : null;
  const roic = baseRoic != null && baseRoic > 0
    ? redondear(Math.pow(baseRoic, 12 / (flujo.plazo_meses + flujo.cola_liquidacion_meses)) - 1, 4)
    : null;
  const roicEstado = flujo.k_max > 0
    ? (baseRoic > 0 ? "calculado" : "perdida_supera_el_capital")
    : "sin_capital_expuesto";

  return {
    precio_total: V,
    costo_directo: CD,
    margen_bruto_pct: margenBrutoPct,
    margen_bruto_cop: V - CD,
    utilidad_esperada: Math.round(utilidad),
    margen_neto_pct: margenNetoPct,
    costos: {
      indirecto, garantias, impuestos,
      financiero: flujo.costo_financiero, oculto,
      prima_riesgo: primaRiesgo, maldicion_ganador: mg.valor,
    },
    imprevistos: {
      declarado_en_aiu: aiu ? aiu.valor_i : null,
      prima_riesgo_estimada: primaRiesgo,
      cubre: aiu ? aiu.valor_i >= primaRiesgo : null,
      nota: "La «I» del AIU es el ingreso que financia el riesgo, no un costo aparte. Si la I declarada no cubre "
        + "la prima estimada, el imprevisto lo paga la utilidad.",
    },
    maldicion_ganador: mg,
    p_ganar: p,
    p_ganar_detalle: pPrecio,
    baja_ofertada_pct: bajaOfertada,
    costo_preparacion: cPrep,
    /* de dónde sale: «declarado» o «poliza_seriedad» (con el % que se usó y si era el del pliego), para que la pantalla
       lo diga */
    costo_preparacion_origen: prepDeclarado ? "declarado" : cPrep == null ? null : "poliza_seriedad",
    costo_preparacion_pct_seriedad: prepDeclarado || cPrep == null ? null : (pctLegible ?? PCT_SERIEDAD_DEFECTO),
    costo_preparacion_pct_del_pliego: prepDeclarado || cPrep == null ? null : pctLegible != null,
    veg,
    veg_positivo: veg != null ? veg > 0 : null,
    k_max: flujo.k_max,
    payback_meses: flujo.payback_meses,
    payback_estado: flujo.payback_estado,
    roic_anual: roic,
    roic_estado: roicEstado,
    roic_nota: roicEstado === "calculado"
      ? "ROIC ANTES de renta y DESPUÉS de deuda (el costo financiero ya está dentro de la utilidad). "
        + "Se compara contra el retorno exigido al capital propio, NUNCA contra la tasa de la deuda: "
        + "eso cobraría el mismo capital dos veces."
      : roicEstado === "perdida_supera_el_capital"
        ? "ROIC no publicable: la pérdida esperada supera el capital expuesto, así que el retorno no "
          + "es un porcentaje interpretable. Mire la utilidad esperada y el margen, que sí lo dicen."
        : "ROIC indefinido: sin capital expuesto no hay retorno sobre capital que medir.",
    flujo,
    /* Filtros duros, ANTES del orden y nunca como penalización suave. */
    filtros_duros: {
      utilidad_no_positiva: utilidad <= 0,
      veg_no_positivo: veg != null ? veg <= 0 : null,
      supera_presupuesto_oficial: po != null && po > 0 ? totalEvaluado > po : null,
    },
    iva_utilidad: ivaOferta ? { caso: ivaOferta.caso, iva: ivaOferta.iva, total: ivaOferta.total } : null,
    /* Honestidad del dato: si las deducciones del pliego no constan, todo lo de
       arriba es una COTA SUPERIOR del margen, no una estimación. */
    margen_es_cota_superior: fiscal ? !!fiscal.margen_es_cota_superior : true,
    advertencias: advertencias({ fiscal, flujo, po, V, utilidad, veg, p, ivaOferta }),
  };
}

const NO_CUBRE_PRESENTARSE = "El valor esperado de la ganancia no cubre el costo de preparar la oferta.";
const SIN_PROBABILIDAD = "Sin probabilidad de ganar: no hay base de competencia para esta entidad.";
function advertencias({ fiscal, flujo, po, V, utilidad, veg, p, ivaOferta = null }) {
  const a = [];
  if (fiscal && fiscal.margen_es_cota_superior) {
    a.push("Las estampillas no constan: el margen mostrado es una COTA SUPERIOR. Léalas en el pliego antes de fijar precio.");
  }
  if (fiscal && fiscal.contribucion_obra_publica && fiscal.contribucion_obra_publica.aplica) {
    a.push("La contribución especial del 5 % está contada como escenario conservador. Si la obra es vía terciaria "
      + "puede aplicar la excepción: se lee en el pliego, no se estima.");
  }
  if (!flujo.anticipo_es_dato) a.push(flujo.nota_anticipo);
  if (flujo.plazo_recortado) {
    a.push(`El plazo indicado supera los ${MAX_PLAZO_MESES} meses (50 años) y se recortó a ese máximo para el flujo `
      + "de caja: revise el dato, porque el payback y el capital máximo se calcularon sobre el plazo recortado.");
  }
  if (po != null && po > 0 && V > po) a.push("El precio calculado SUPERA el presupuesto oficial: presentarse implicaría "
    + "trabajar por debajo del costo estimado.");
  else if (po != null && po > 0 && ivaOferta && ivaOferta.total != null && ivaOferta.total > po) {
    a.push(ivaOferta.caso === "con_iva"
      ? "Con el IVA de la utilidad, que esta entidad incluye en su presupuesto, el precio calculado SUPERA el presupuesto oficial: una oferta así se rechaza."
      : "Con el IVA de la utilidad el precio calculado pasa el presupuesto oficial. Mire el Formulario 1 del pliego: si su cierre trae esa fila, se rechaza; si no, cabe.");
  }
  if (utilidad <= 0) a.push("Utilidad esperada no positiva: filtro duro, no penalización suave.");
  if (veg != null && veg <= 0) a.push(NO_CUBRE_PRESENTARSE);
  if (p == null) a.push(SIN_PROBABILIDAD);
  return a.filter(Boolean);
}

/* ── Adaptador desde `lib/apu/calculo.calcularPresupuesto` ─────────────────
   Traduce SU vocabulario al de este módulo en un solo sitio. Si el presupuesto
   cambia de forma, se arregla aquí y no en cada consumidor.

   `contextoDePresupuesto` está EXTRAÍDO de `desdePresupuesto` y no duplicado:
   `lib/apu/optimizador` necesita exactamente estos mismos cuatro campos para
   evaluar la curva con el mismo motor, y dos traducciones del mismo presupuesto
   divergirían a la primera corrección aplicada a una sola — que es como decir
   que el precio recomendado se calcularía con una estructura fiscal distinta de
   la del margen que se enseña al lado. */
function contextoDePresupuesto(presupuesto) {
  const r = (presupuesto && presupuesto.resumen) || {};
  const cfg = (presupuesto && presupuesto.configuracion) || {};
  /* `deducciones_estimadas` es 0 cuando el municipio no se ha cargado, y ahí el
     margen es una COTA SUPERIOR: se propaga tal cual, no se rellena con un
     supuesto que lo haría parecer completo. */
  const deducciones = Number(r.deducciones_estimadas) || 0;
  const contribucion = Number(r.contribucion_obra_publica) || 0;
  const precio = Number(r.precio_final ?? r.precio_venta) || 0;
  return {
    precio,
    costo_directo: Number(r.costo_directo_total) || 0,
    aiu: {
      valor_a: Number(r.administracion) || 0,
      valor_i: Number(r.imprevistos) || 0,
      valor_u: Number(r.utilidad) || 0,
    },
    fiscal: {
      tau_costo_valor: deducciones + contribucion,
      tau_costo_pct: precio > 0 ? redondear((deducciones + contribucion) * 100 / precio, 2) : 0,
      retefuente_obra_pct: 2,
      margen_es_cota_superior: !(Number(cfg.deducciones_pct) > 0),
    },
    // `anticipo_pct = null` en la configuración significa SIN DATO, no 0 %
    anticipo_pct: cfg.anticipo_pct == null ? 0 : cfg.anticipo_pct,
    anticipo_es_dato: cfg.anticipo_pct != null,
    /* R-01b: la fracción MEDIDA en este presupuesto y la variante del pliego;
       la ausencia viaja como null (la regla la cuenta por prudencia) */
    iva_utilidad: {
      fraccion: r.iva_utilidad_fraccion == null ? null : Number(r.iva_utilidad_fraccion),
      variante: cfg.variante_iva === "con_iva" || cfg.variante_iva === "sin_iva" ? cfg.variante_iva : null,
    },
  };
}

function desdePresupuesto(presupuesto, contexto = {}) {
  const t = contextoDePresupuesto(presupuesto);
  return rentabilidad({
    precio_oferta: t.precio,
    costo_directo: t.costo_directo,
    aiu: t.aiu,
    fiscal: t.fiscal,
    anticipo_pct: t.anticipo_pct,
    anticipo_es_dato: t.anticipo_es_dato,
    iva_utilidad: t.iva_utilidad,
    ...contexto,
  });
}

const numero = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const redondear = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

module.exports = { DISPERSION_DEFECTO, SIN_PROBABILIDAD, NO_CUBRE_PRESENTARSE,
  MAX_PLAZO_MESES, acotarPlazo,
  rentabilidad, desdePresupuesto, contextoDePresupuesto,
  pGanarPorPrecio, multiplicadorPrecio, ajusteCompetitivo, fraseAjuste, reglaDePrecio, precioPiso, primaMaldicion,
  flujoCaja, esperanzaMaximoNormal, phi,
  PI_MENOR_VALOR, N_REFERENCIA_CURVA, LAMBDA_MALDICION, SIGMA_EST_BAJO, SIGMA_EST_ALTO,
  TASA_PRIMA_SERIEDAD, GASTOS_EXPEDICION_POLIZA, IVA_POLIZA, PCT_SERIEDAD_DEFECTO, pctSeriedadLegible, costoPreparacionDe, DSO_DIAS_DEFECTO, L_MESES_DEFECTO, I_EA_DEFECTO, U_MIN_DEFECTO,
  INDIRECTO_PCT_DEFECTO, PLAZO_REFERENCIA_MESES, PRIMA_RIESGO_PCT_DEFECTO,
};
