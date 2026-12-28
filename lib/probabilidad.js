/* ============================================================================
   lib/probabilidad · P(ganar) estimada con lo que YA hay en Redis
   ----------------------------------------------------------------------------
   Un número entre 0 y 1 que responde «¿cuántas veces de cada cien me llevaría
   este proceso?». No sustituye a leer el pliego y no es una promesa: es la
   cuenta más honesta que se puede hacer con los datos disponibles.

   ESTRUCTURA:  P ≈ 1 / (1 + rivales esperados)  ·  ajustes observables

   Es la aproximación de reparto uniforme: si se presentan N rivales y todos
   están habilitados, cada uno gana 1 de cada N+1 veces. docs/ATRACTIVIDAD.md
   propone la forma cerrada con binomial negativa (que corrige la
   sobredispersión del contador de oferentes); aquí se usa la versión simple a
   propósito, porque el parámetro de dispersión NO está medido y fingirlo sería
   añadir precisión falsa sobre un dato que ya es ruidoso.

   DE DÓNDE SALEN LOS RIVALES ESPERADOS (ago 2026 · A2/A3 de
   docs/PROBABILIDAD_MEJORADA.md) — nunca un neutro inventado:
     1. `rivales_estimados` de la ENTIDAD, si el índice de competencia lo trae:
        r̂ = w·r̄_e + (1−w)·μ, con w = n_e/(n_e+m). Es la media posterior
        gamma-Poisson: los datos propios de la entidad pesan lo que valen
        (`peso_datos`) y el resto lo pone el promedio global μ. Vale para TODAS
        las entidades del índice, también las que tienen 1-4 procesos — antes
        esas caían al respaldo y UN proceso más en el histórico multiplicaba la
        probabilidad por 2,60 (de 5 rivales inventados a 2 medidos) sin que el
        mercado hubiera cambiado. `fuente` sigue diciendo "entidad" y además
        viajan `peso_datos` y `encogido:true`.
     2. promedio histórico de LA ENTIDAD (`promedio_oferentes`, ≥5 procesos)
        — es lo que hay cuando el hash de producción es anterior al
        encogimiento (`indice:competencia` no se purga nunca): mismo
        comportamiento que antes hasta que alguien reconstruya el índice.
     3. promedio de SU DEPARTAMENTO      (cuando la entidad no tiene base)
     4. PROMEDIO_CONSERVADOR = 5         (P = 1/6; deliberadamente pesimista)
   La fuente usada viaja SIEMPRE en la respuesta: una probabilidad sin su origen
   no se puede auditar ni discutir.

   LA BANDA. Con `rivales_desv` (√Var de la posterior, publicada por el índice)
   se publican `p_lo`/`p_hi` = la misma cadena evaluada en r̂ ± 1,645·σ. Es la
   respuesta honesta a «diferenciar pocos datos de muchos datos»: no un
   multiplicador, una banda que se estrecha con n_e. `ordenar_por=ve_conservador`
   ordena por la cota inferior (opción, no default).

   LOS TRES AJUSTES, y por qué cada uno:
     · cierre prorrogado ×1,20   una entidad mueve el cierre casi siempre porque
                                 NO llegaron ofertas suficientes. Es la única
                                 señal de competencia observable ANTES del cierre
                                 que existe en el corpus (el contador de
                                 oferentes es ex-post: en un proceso abierto vale
                                 0 por construcción). Sale gratis del dedup de
                                 lectura, que ya recorre todas las versiones de
                                 cada `_k` — ver lib/almacen.leerChunksDedup.
     · PRECIO (A4)               f_precio = mult( min(b_max, b_mkt) ), donde
                                 b_mkt es la baja mediana de la celda (índice de
                                 baja) y b_max la baja MÁXIMA que el dueño puede
                                 aceptar sin perder plata (`baja_maxima_pct` del
                                 contexto: la del APU del proceso o la declarada;
                                 sin declarar ⇒ b_max = b_mkt ⇒ f = 1). `mult` es
                                 LA MISMA CURVA de lib/apu/rentabilidad
                                 (`multiplicadorPrecio`: 25 % «menor valor» +
                                 75 % métodos centrales, normalizada a 1 en la
                                 mediana). Lo que mueve la probabilidad no es
                                 dónde está el centro del mercado sino a qué
                                 distancia de él puedo ofertar sin perder plata.
     · colisión de cierres MEDIDA  si la misma entidad cierra varios procesos el
                                 mismo día, los rivales —firmas de 1 a 20
                                 personas con el mismo cuello de botella de
                                 ingeniería— se reparten entre ellos. Desde el
                                 16-ago-2026 (A7) el factor SALE DEL HISTÓRICO:
                                 `indice:competencia:meta.colision` publica el
                                 multiplicador implícito medido por entidad
                                 (§9.3 del doc) y `factorColisionDe` lo convierte
                                 en el factor (umbral de muestra y tope). Medido
                                 en producción: 1,06 sobre 1 465 entidades — el
                                 ×1,15 que había era un supuesto y no estaba
                                 respaldado. FACTOR_COLISION_CIERRES (1,15) queda
                                 SOLO como respaldo declarado cuando no hay
                                 medición (índice sin reconstruir), y el desglose
                                 dice cuál de los dos aplicó (`origen`).

   El factor de prórroga es un SUPUESTO declarado, no un coeficiente ajustado:
   no hay etiqueta (no se sabe qué se ganó y qué se perdió) contra la que
   calibrarlo, y el flag no se persiste al histórico (B3). Por eso es una
   constante con nombre, vive aquí y viaja en el desglose de la respuesta.

   ── `p` Y `p_sin_precio` SON DOS CIFRAS, y el editor consume la SEGUNDA (A5) ─
   `p_sin_precio` es la cadena SIN el factor de precio: base × prórroga ×
   colisión. `/api/apu?op=rentabilidad` la toma como `p_base` y allí
   `pGanarPorPrecio` aplica el precio UNA vez, con la baja que el dueño está
   ofertando de verdad. Hasta ago 2026 el editor recibía la `p` ya multiplicada
   por la rampa de baja y volvía a modular por precio: el precio se cobraba DOS
   VECES (§2.5c del doc), y ofertar exactamente en la mediana costaba un 15 %
   de probabilidad en las entidades que descuentan.

   ── LO QUE SE RETIRÓ, PARA QUE NADIE LO VUELVA A PONER ─────────────────────
   1. EL AJUSTE POR TERTIL DE COMPETENCIA (×1,30 / ×0,70) — era el MISMO dato
      dos veces: `competencia.nivel` es el tertil del promedio que ya está en
      `rivales`. Sigue viajando, filtrando y ordenando; ya no multiplica.
   2. LA RAMPA DE BAJA (×1,10 hasta 2 % … ×0,85 desde 5 %). Penalizaba a una
      entidad por dónde está el CENTRO de su mercado: dos entidades con la misma
      competencia, cada oferente en su centro, daban 0,25 y 0,2125 — «falso como
      probabilidad de ganar»: si estoy en el centro de mi mercado mi posición
      frente a los rivales es idéntica; lo que cambia es el MARGEN, no las veces
      que gano. Era una penalización de margen disfrazada de probabilidad. Y el
      ×1,10 se retira SIN sustituto: «se puede ofertar cerca del oficial» es
      buena noticia para el margen, no una probabilidad más alta. La baja de la
      entidad SIGUE en la tarjeta como instrucción de precio («para tener opción
      hay que ofertar ~5 % por debajo») y en `ordenar_por=baja`; lo que ya no
      hace es multiplicar sin saber cuánto puede bajar el dueño.
   3. EL CORTE DURO EN 5 PROCESOS como estimador (ver arriba). El mínimo de 5
      sigue mandando sobre lo que se PUBLICA como promedio y sobre el badge.

   ── UNA SOLA CUENTA, TRES LECTORES ─────────────────────────────────────────
   `trazaP` es la implementación; `estimarPDetalle` es su vista redondeada y
   `lib/probabilidad_desglose` su vista narrada. La traza publica la cadena
   multiplicativa SIN REDONDEAR (p antes y después de cada ajuste). Repetir la
   cuenta para poder explicarla era la alternativa obvia y es justo la que este
   proyecto ya pagó cara (`total_procesos`/`procesos_contados`): dos cuentas
   «equivalentes hoy» divergen a la primera corrección que se aplique a una
   sola, y aquí la divergencia sería entre el número que enseña la tarjeta y el
   número que lo justifica.
   ========================================================================== */
"use strict";

const PROMEDIO_CONSERVADOR = 5;      // sin ningún dato: P = 1/(1+5) = 0,1666…
const FACTOR_CIERRE_PRORROGADO = 1.20;
/* Respaldo del factor de colisión cuando la meta del índice no trae medición.
   Desde A7 el que se APLICA con índice reconstruido es el medido (ver
   `factorColisionDe`); este 1,15 es el supuesto original, conservado solo para
   el hash viejo y declarado como tal en el desglose. */
const FACTOR_COLISION_CIERRES = 1.15;
/* Guardas de la medición: mínimo de entidades con los dos grupos para creerse
   la cifra, y tope por si el histórico trajera un artefacto. */
const COLISION_MIN_ENTIDADES = 30;
const COLISION_FACTOR_MIN = 0.8;
const COLISION_FACTOR_MAX = 1.5;
/* Techo: ni con todo a favor esta cuenta puede afirmar una cuasi-certeza. El
   modelo no ve inhabilidades, RUP vencido, experiencia específica del pliego ni
   indicadores financieros exigidos — todo eso puede tumbar la oferta y no está
   en los datos abiertos. */
const P_MAXIMA = 0.95;
const P_MINIMA = 0.01;
/* z de la banda: 90 % central de la posterior de r̂ (±1,645·σ). */
const Z_BANDA = 1.645;

/* LA AUSENCIA SE DESCARTA ANTES DE CONVERTIR (22-sep-2026): `Number(null)` es 0,
   y con `promedio_departamento: null` —lo que el listado pasa cuando la fila
   no trae departamento— la cadena creía tener CERO rivales medidos en el
   departamento: p = 0,95 y la tarjeta decía «1 de 2 se gana» al lado de «sin
   histórico». Es la regla dura de CLAUDE.md aplicada a la única conversión de
   este módulo; un promedio de departamento de 0 rivales no existe (solo se
   agregan entidades con base). */
/* Las cifras de un motivo se LEEN (title de «Ver cómo se calcula» y modal): coma
   decimal, la regla única de lib/lenguaje_pantalla, con la precisión de las
   viñetas del desglose: 1 decimal la baja del mercado (red1) y 2 la baja máxima
   del dueño (lib/baja_maxima la publica con 2: redondearla a 1 subía su propio
   límite, «2,35» → «2,4»). El número que decide (`factor`, `p`) no pasa por aquí. */
const { numCO } = require("./lenguaje_pantalla.js");
const { diferida } = require("./diferida.js");
const cubreModalidad = diferida(() => require("./frecuencia_precio.js").cubreModalidad);
const multiplicadorPrecio = diferida(() => require("./apu/rentabilidad.js").multiplicadorPrecio);
const claveCanonica = diferida(() => require("./indice_competencia.js").claveCanonica);
const numero = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/* Resolución ÚNICA de todo lo que se publica: base, factores y `p`. Que sea la
   misma en los tres es lo que permite rehacer la cuenta a mano desde la tarjeta. */
const redondear4 = (x) => Math.round(x * 1e4) / 1e4;

/* Promedio de oferentes utilizable de una entidad. Misma invariante que el
   badge de la tarjeta (lib/indice_competencia.competenciaDe): un promedio sin
   procesos contados detrás NO es un promedio. */
function promedioDeEntidad(competencia) {
  const c = competencia || {};
  const procesos = Number(c.total_procesos) || 0;
  const promedio = numero(c.promedio_oferentes);
  if (procesos <= 0 || !c.nivel || c.nivel === "sin_dato" || promedio == null || promedio < 0) return null;
  return promedio;
}

/* Rivales ENCOGIDOS de la entidad (índice reconstruido con A2). `null` si el
   registro no los trae — hash anterior al encogimiento — o si son basura. */
function rivalesEncogidos(competencia) {
  const c = competencia || {};
  /* `numero()` no es guarda de ausencia: `Number(null)` es 0. Se descarta la
     ausencia ANTES (la lección de la rampa). */
  if (c.rivales_estimados == null || c.rivales_estimados === "") return null;
  const r = numero(c.rivales_estimados);
  if (r == null || r < 0) return null;
  // la misma guarda para el peso y la desviación: `Number(null)` es 0, y un
  // peso «0» donde hay ausencia diría «los datos propios no pesan nada»
  const w = c.peso_datos == null || c.peso_datos === "" ? null : numero(c.peso_datos);
  const sd = c.rivales_desv == null || c.rivales_desv === "" ? null : numero(c.rivales_desv);
  const pr = c.prior == null || c.prior === "" ? null : numero(c.prior);
  return {
    rivales: r,
    peso_datos: w != null && w >= 0 && w <= 1 ? w : null,
    desv: sd != null && sd >= 0 ? sd : null,
    // B7: el prior hacia el que se encogió (departamento o global) y su origen
    prior: pr != null && pr >= 0 ? pr : null,
    prior_origen: typeof c.prior_origen === "string" ? c.prior_origen : null,
  };
}

/* ─────────────── el factor de PRECIO (A4) ───────────────
   `baja`: registro de bajaDeMercado (mediana, p25/p75, nivel). `bajaMaxima`: la
   baja máxima que el dueño soporta, en % (o null = no declarada).
   Devuelve null sin centro de mercado (no hay contra qué situar nada). Con
   centro:
     · sin b_max declarada  → factor 1, `origen_b_max: "neutra"`
     · b_max ≥ mediana      → factor 1 (puede jugar en el centro)
     · b_max < mediana      → mult(b_max), calculado con la curva de rentabilidad
   EL TOPE `min(b_max, mediana)` ES DELIBERADO y por eso el listado y el editor
   pueden dar factores distintos para la misma cifra: `b_max` es hasta dónde el
   dueño PUEDE bajar, no lo que va a ofertar. La tarjeta no conoce la oferta y
   asume que, si puede, ofertará en el centro del mercado (la jugada dominante en
   3 de 4 métodos): premiarla por una baja más agresiva que nadie ha decidido
   sería subir la probabilidad con una oferta especulativa. El editor de APU sí
   conoce la baja REAL ofertada y `pGanarPorPrecio` la evalúa sin tope, en las
   dos direcciones — con la MISMA curva.
   La curva se IMPORTA (require diferido: lib/apu/rentabilidad es hoja, pero el
   diferido deja el grafo de este módulo como estaba). PROHIBIDO reimplementarla
   aquí. */
function factorPrecio(baja, bajaMaxima, origenBmax = null) {
  const b = baja || null;
  if (!b || !b.nivel || b.nivel === "sin_dato") return null;
  if (b.baja_mediana == null || b.baja_mediana === "") return null;
  const mediana = numero(b.baja_mediana);
  if (mediana == null) return null;
  const bmax = bajaMaxima == null || bajaMaxima === "" ? null : numero(bajaMaxima);
  // `apu` (calculada del presupuesto guardado del proceso) o `declarada` (`?baja_max=`)
  const origen = bmax == null ? "neutra" : (origenBmax === "apu" ? "apu" : "declarada");
  if (bmax == null || bmax >= mediana) {
    /* Los campos de dispersión viajan TAMBIÉN en esta rama: un consumidor no
       puede recibir `undefined` según por dónde salga la función. Aquí no hay
       curva que evaluar, así que ninguno de los dos tiene valor — y `null` es
       «no aplica», no una dispersión de cero. */
    return { factor: 1, mediana, b_max: bmax, origen_b_max: origen, ofertable: bmax == null ? mediana : bmax,
      dispersion_pp: null, dispersion_origen: null };
  }
  const c = multiplicadorPrecio({
    baja_ofertada_pct: bmax, baja_mediana_pct: mediana,
    baja_p25: b.baja_p25, baja_p75: b.baja_p75,
  });
  const f = c && Number.isFinite(c.multiplicador) ? c.multiplicador : 1;
  return {
    factor: redondear4(Math.min(1, Math.max(0.01, f))),
    mediana, b_max: bmax, origen_b_max: origen, ofertable: bmax,
    dispersion_pp: c ? Math.round(c.sigma * 100) / 100 : null,
    /* MEDIDA (del IQR de la celda) o SUPUESTA (el defecto del motor, cuando el
       índice no publica un IQR utilizable). Sin esto, un 4 supuesto y un 4
       medido son el mismo número en pantalla — y son dos cosas distintas. */
    dispersion_origen: c ? c.origen_sigma : null,
  };
}

/* Factor de colisión a APLICAR, a partir de la medición publicada por el índice
   (`indice:competencia:meta.colision`, lib/indice_competencia.medirColision).
     medición con ≥ COLISION_MIN_ENTIDADES entidades y multiplicador finito
       → { factor: multiplicador implícito acotado, origen: "medido", … }
     si no → { factor: FACTOR_COLISION_CIERRES, origen: "supuesto" }
   Se REDONDEA a 4 decimales, como todo lo que se publica: `base × Π factores`
   tiene que reproducir `p`. `Number(null)` es 0: la ausencia se descarta antes. */
function factorColisionDe(medicion) {
  const m = medicion || null;
  const crudo = m ? m.multiplicador_implicito : null;
  const mult = crudo == null || crudo === "" ? null : numero(crudo);
  const ents = m ? numero(m.entidades_con_ambos_grupos) : null;
  if (mult == null || mult <= 0 || ents == null || ents < COLISION_MIN_ENTIDADES) {
    return { factor: FACTOR_COLISION_CIERRES, origen: "supuesto", entidades: ents, procesos: null };
  }
  const acotado = Math.min(COLISION_FACTOR_MAX, Math.max(COLISION_FACTOR_MIN, mult));
  return {
    factor: redondear4(acotado), origen: "medido",
    entidades: ents, procesos: numero(m.procesos_colision),
    acotado: acotado !== mult,
  };
}

/* B3: factor de PRÓRROGA a aplicar, a partir de la medición del índice
   (`meta.prorroga`, misma forma que la colisión). Con ≥ COLISION_MIN_ENTIDADES
   entidades medidas, el multiplicador implícito acotado; si no, el 1,20
   declarado. Hoy la señal apenas empieza a acumularse (el delta la estampa
   desde el 16-ago-2026 y el backfill no la trae), así que en producción es
   «supuesto» hasta que haya base — y ese día cambia solo, con su origen. */
function factorProrrogaDe(medicion) {
  const m = medicion || null;
  const crudo = m ? m.multiplicador_implicito : null;
  const mult = crudo == null || crudo === "" ? null : numero(crudo);
  const ents = m ? numero(m.entidades_con_ambos_grupos) : null;
  if (mult == null || mult <= 0 || ents == null || ents < COLISION_MIN_ENTIDADES) {
    return { factor: FACTOR_CIERRE_PRORROGADO, origen: "supuesto", entidades: ents };
  }
  const acotado = Math.min(COLISION_FACTOR_MAX, Math.max(COLISION_FACTOR_MIN, mult));
  return { factor: redondear4(acotado), origen: "medido", entidades: ents, acotado: acotado !== mult };
}

/* ─────────────────────── el estimador ───────────────────────
   `contexto`:
     competencia            competenciaDe(indice, lic) — histórico de la entidad
                            (con `rivales_estimados`/`peso_datos`/`rivales_desv`
                            si el índice está reconstruido)
     promedio_departamento  respaldo cuando la entidad no tiene base
     baja                   bajaDeMercado(indiceBaja, lic) — el CENTRO del mercado
     baja_maxima_pct        baja máxima que el dueño soporta (APU o declarada);
                            null ⇒ factor de precio neutro
     baja_maxima_origen     "apu" (del presupuesto guardado del proceso) o
                            "declarada" (`?baja_max=`); viaja en el ajuste
     baja_para_precio       la misma baja ENCOGIDA hacia la referencia de su
                            modalidad (lib/indice_baja.encogerBaja); opcional
     colision_cierres       nº de procesos de la MISMA entidad que cierran el
                            MISMO DÍA (incluido este); >1 activa el ajuste.
     colision_medida        `meta.colision` del índice de competencia (la
                            medición A7); sin ella el factor es el respaldo 1,15.
     prorroga_medida        `meta.prorroga` (B3); sin base, el respaldo 1,20.
                            OJO: es el mismo día exacto, no una ventana de días.
                            La clave la fabrica `claveColision` con `entidad|
                            YYYY-MM-DD`, y ensancharla a una ventana cambiaría la
                            probabilidad de todos los procesos del corpus.

   `trazaP` es la ÚNICA implementación. Devuelve la cadena multiplicativa sin
   redondear —`p_antes`/`p_despues` de cada paso— para que quien tenga que
   EXPLICAR el número no tenga que volver a calcularlo. `estimarPDetalle` es su
   vista redondeada: el contrato que consume la app. */
/* ¿El precio da puntos en esta modalidad? La regla es UNA (lib/guia_proceso.comoSeGanaElPrecio,
   require diferido) y se memoriza por literal: la lista la consulta miles de veces con una
   decena de modalidades distintas. */
const REGLA_PRECIO_MEMO = new Map();
function reglaPrecioDe(l) {
  const m = String((l && (l.modalidad_de_contratacion || l.tipo_de_proceso)) || "");
  if (!REGLA_PRECIO_MEMO.has(m)) {
    let r = { se_gana: null, clave: null };
    try { const g = require("./guia_proceso.js").comoSeGanaElPrecio(m); r = { se_gana: g.se_gana, clave: g.clave }; } catch { r = { se_gana: null, clave: null }; }
    REGLA_PRECIO_MEMO.set(m, r);
  }
  return REGLA_PRECIO_MEMO.get(m);
}
function precioNoPuntua(l) { return reglaPrecioDe(l).se_gana === "no_puntua"; }
/* EN LICITACIÓN Y EN MENOR CUANTÍA EL PRECIO, SOLO, APENAS PREDICE QUIÉN GANA (28-oct-2026, medido en
   la base nacional de obra, año por año con los años anteriores; docs/MEMORIA.md). La
   modalidad que cubre la medición la dice lib/frecuencia_precio, no una lista copiada aquí. */
function precioNoPredice(l) { return cubreModalidad(reglaPrecioDe(l).clave); }

function trazaP(lic, contexto = {}) {
  const l = lic || {};
  let rivales = null, fuente = null, pesoDatos = null, desv = null, encogido = false, prior = null, priorOrigen = null;
  const enc = rivalesEncogidos(contexto.competencia);
  if (enc) {
    rivales = enc.rivales; fuente = "entidad"; pesoDatos = enc.peso_datos; desv = enc.desv; encogido = true;
    prior = enc.prior; priorOrigen = enc.prior_origen;
  } else {
    rivales = promedioDeEntidad(contexto.competencia);
    fuente = rivales != null ? "entidad" : null;
  }
  if (rivales == null) {
    rivales = numero(contexto.promedio_departamento);
    fuente = rivales != null && rivales >= 0 ? "departamento" : null;
  }
  if (rivales == null || rivales < 0) { rivales = PROMEDIO_CONSERVADOR; fuente = "conservador"; }

  /* La base se REDONDEA aquí, no al publicarla. Publicando `round(base)` pero
     multiplicando por la base cruda, `base × Π factores` se desviaba de `p` en
     hasta 1,2e-4 —más de una unidad del último decimal publicado— en el 95 % de
     los casos: la tarjeta enseñaba una cuenta que no daba su propio resultado.
     Redondeando una sola vez, al principio, la única diferencia que queda es el
     redondeo final de `p`: media unidad del último decimal. La cadena de `pasos`
     sigue SIN redondear a partir de ahí, que es lo que necesita el desglose. */
  const base = redondear4(1 / (1 + rivales));
  const pasos = [];
  let p = base;
  let factorSinPrecio = 1;   // producto de los factores que NO son de precio
  const aplicar = (nombre, factor, motivo, extra = {}) => {
    const antes = p;
    p *= factor;
    if (nombre !== "precio") factorSinPrecio *= factor;
    pasos.push({ nombre, factor, motivo, p_antes: antes, p_despues: p, ...extra });
  };

  /* NO hay ajuste por tertil de competencia, y no es un olvido: el nivel es el
     tertil del MISMO promedio que ya está en `rivales`, así que multiplicar por
     él contaba la competencia dos veces (ver la cabecera). El efecto entra
     ENTERO por `1/(1+rivales)`, que además es continuo. */

  if (l._cierre_prorrogado) {
    const fpr = factorProrrogaDe(contexto.prorroga_medida);
    aplicar("cierre_prorrogado", fpr.factor,
      fpr.origen === "medido"
        ? `el cierre se movió por adenda: suele indicar que no llegaron ofertas suficientes (efecto MEDIDO en el histórico sobre ${fpr.entidades} entidades)`
        : "el cierre se movió por adenda: suele indicar que no llegaron ofertas suficientes (supuesto declarado: la señal aún no tiene base medida)",
      { origen: fpr.origen, entidades_medicion: fpr.entidades });
  }

  /* PRECIO. Con centro de mercado el ajuste viaja SIEMPRE, también cuando el
     factor sale exactamente 1: así «no aparece» solo puede significar «no hay
     baja histórica», y no se vuelve a confundir «no sé» con «no mueve nada». */
  /* La baja PARA EL PRECIO puede venir encogida hacia la referencia de su
     modalidad (`baja_para_precio`, lib/indice_baja.encogerBaja); si no viene,
     la baja tal cual. La mediana medida de la celda sigue viajando aparte. */
  const bajaPrecio = contexto.baja_para_precio || contexto.baja;
  /* EN CONCURSO DE MÉRITOS EL PRECIO NO DA PUNTOS (28-sep-2026, la misma regla de Precios): no
     poder bajar hasta el centro del mercado no le resta nada, y la tarjeta le quitaba hasta el
     62 % de la probabilidad por eso. El paso viaja con factor 1 y dice por qué. */
  const noPuntua = precioNoPuntua(l);
  /* …Y DONDE EL PRECIO, SOLO, APENAS PREDICE QUIÉN GANA (28-oct-2026): la curva sin medir restaba
     probabilidad, hasta dejarla en 1 de cada 100, al proceso donde su baja máxima no llegaba a la
     de los ganadores; medido en la base nacional, año por año, el precio, solo, le gana al azar por
     muy poco, lejos de lo que se exige para dar un porcentaje. El paso viaja con factor 1 y dice por qué, como el del
     concurso de méritos. */
  const noPredice = !noPuntua && precioNoPredice(l);
  const fp = noPuntua || noPredice ? null : factorPrecio(bajaPrecio, contexto.baja_maxima_pct, contexto.baja_maxima_origen);
  if (noPuntua && bajaPrecio && numero(bajaPrecio.baja_mediana) != null) {
    aplicar("precio", 1, "en concurso de méritos el precio no da puntos: su precio no resta ni suma", {
      baja_mediana_pct: numero(bajaPrecio.baja_mediana), baja_maxima_pct: numero(contexto.baja_maxima_pct), origen_b_max: "no_puntua",
      baja_ofertable_pct: null, dispersion_pp: null, baja_mediana_celda: null, peso_datos_baja: null, referencia_baja: null,
    });
  }
  if (noPredice && bajaPrecio && numero(bajaPrecio.baja_mediana) != null) {
    aplicar("precio", 1, "en licitaciones y menores cuantías el precio, por sí solo, apenas predice quién gana (medido año por año en procesos ya cerrados: casi igual que el azar, no lo bastante para dar un porcentaje): su precio no resta ni suma", {
      baja_mediana_pct: numero(bajaPrecio.baja_mediana), baja_maxima_pct: numero(contexto.baja_maxima_pct), origen_b_max: "no_predice",
      baja_ofertable_pct: null, dispersion_pp: null, baja_mediana_celda: null, peso_datos_baja: null, referencia_baja: null,
    });
  }
  if (fp) {
    const celda = bajaPrecio && bajaPrecio.baja_mediana_celda != null ? numero(bajaPrecio.baja_mediana_celda) : null;
    // si la mediana se encogió, se dice de dónde viene la cifra que se usa
    const m = celda != null && celda !== fp.mediana
      ? `${numCO(fp.mediana, 1)} % (su celda: ${numCO(celda, 1)} %, ajustada hacia el mercado de la modalidad)`
      : `${numCO(fp.mediana, 1)} %`;
    const segun = fp.origen_b_max === "apu" ? " (según su presupuesto guardado)" : "";
    const motivo = fp.origen_b_max === "neutra"
      ? `aquí el que gana descuenta ~${m}; sin una baja máxima declarada se asume que puede ofertar en ese centro: el precio no resta ni suma`
      : fp.factor >= 1
        ? `puede bajar hasta ${numCO(fp.b_max, 2)} % sin perder plata${segun} y aquí el que gana descuenta ~${m}: puede jugar en el centro del mercado`
        : `solo puede bajar hasta ${numCO(fp.b_max, 2)} % sin perder plata${segun} y aquí el que gana descuenta ~${m}: ofertar por encima del centro cuesta probabilidad`;
    aplicar("precio", fp.factor, motivo, {
      baja_mediana_pct: fp.mediana, baja_maxima_pct: fp.b_max, origen_b_max: fp.origen_b_max,
      baja_ofertable_pct: fp.ofertable, dispersion_pp: fp.dispersion_pp,
      // encogimiento de la celda (null si no se encogió)
      baja_mediana_celda: bajaPrecio && bajaPrecio.baja_mediana_celda != null ? bajaPrecio.baja_mediana_celda : null,
      peso_datos_baja: bajaPrecio && bajaPrecio.peso_datos != null ? bajaPrecio.peso_datos : null,
      referencia_baja: bajaPrecio && bajaPrecio.referencia ? bajaPrecio.referencia : null,
    });
  }

  const colision = Number(contexto.colision_cierres) || 0;
  if (colision > 1) {
    const fc = factorColisionDe(contexto.colision_medida);
    aplicar("colision_cierres", fc.factor,
      fc.origen === "medido"
        ? `la entidad cierra ${colision} procesos el mismo día: los rivales se reparten (efecto MEDIDO en el histórico sobre ${fc.entidades} entidades)`
        : `la entidad cierra ${colision} procesos el mismo día: los rivales se reparten (supuesto declarado: el índice no trae medición)`,
      { origen: fc.origen, entidades_medicion: fc.entidades });
  }

  // guarda dura: nada no finito puede salir de aquí. Un NaN en el orden no
  // explota — `sort` lo trata como «iguales» y la lista degrada en silencio al
  // orden de lectura de los chunks, con 200 OK (docs/ATRACTIVIDAD.md, R-NaN).
  const pAntesDeLimites = p;
  const noFinito = !Number.isFinite(p);
  if (noFinito) p = 1 / (1 + PROMEDIO_CONSERVADOR);
  const pSinLimitar = p;
  const limitar = (x) => Math.min(P_MAXIMA, Math.max(P_MINIMA, x));
  p = limitar(p);

  /* p SIN precio: la misma cadena sin el factor de precio, con los mismos
     límites. Es lo que consume el editor de APU como `p_base` (A5). */
  let pSinPrecio = base * factorSinPrecio;
  if (!Number.isFinite(pSinPrecio)) pSinPrecio = 1 / (1 + PROMEDIO_CONSERVADOR);
  pSinPrecio = limitar(pSinPrecio);

  /* La BANDA: la cadena entera evaluada en r̂ ± z·σ. Sin `rivales_desv` no hay
     banda (null, jamás ±0: «no sé cuánto vale la banda» no es «la banda es
     nula»). r̂ − z·σ no puede bajar de 0 rivales. */
  let pLo = null, pHi = null;
  if (encogido && desv != null && Number.isFinite(pAntesDeLimites)) {
    const factores = base > 0 ? pAntesDeLimites / base : 1;
    pLo = limitar(redondear4(1 / (1 + rivales + Z_BANDA * desv)) * factores);
    pHi = limitar(redondear4(1 / (1 + Math.max(0, rivales - Z_BANDA * desv))) * factores);
    if (!Number.isFinite(pLo) || !Number.isFinite(pHi)) { pLo = null; pHi = null; }
  }

  return {
    rivales, fuente, base, pasos,
    encogido, peso_datos: pesoDatos, rivales_desv: desv, prior, prior_origen: priorOrigen,
    // lo que salió de la cadena, antes de la guarda de finitud y de los límites
    p_antes_de_limites: pAntesDeLimites,
    no_finito: noFinito,
    // `limite` dice si el clamp MORDIÓ, que es distinto de que exista
    limite: p > pSinLimitar ? "piso" : p < pSinLimitar ? "techo" : null,
    p,
    p_sin_precio: pSinPrecio,
    p_lo: pLo, p_hi: pHi,
    p_minima: P_MINIMA,
    p_maxima: P_MAXIMA,
  };
}

/* Vista redondeada: el contrato que consumen /api/oportunidades, /api/resumen y
   el editor de APU. No calcula nada — proyecta la traza. Los campos de siempre
   (`p`, `base`, `rivales_esperados`, `fuente`, `ajustes`) conservan nombre,
   posición y redondeo; los nuevos se añaden. */
function estimarPDetalle(lic, contexto = {}) {
  const t = trazaP(lic, contexto);
  return {
    p: redondear4(t.p),
    base: t.base,                          // ya viene redondeada desde `trazaP`
    rivales_esperados: Math.round(t.rivales * 100) / 100,
    fuente: t.fuente,
    ajustes: t.pasos.map(({ nombre, factor, motivo }) => ({ nombre, factor, motivo })),
    // A5: lo que consume el editor como p_base
    p_sin_precio: redondear4(t.p_sin_precio),
    // A3/A6: cuánto pesan los datos propios de la entidad y la banda
    encogido: t.encogido,
    peso_datos: t.peso_datos,
    prior: t.prior, prior_origen: t.prior_origen,
    p_lo: t.p_lo == null ? null : redondear4(t.p_lo),
    p_hi: t.p_hi == null ? null : redondear4(t.p_hi),
  };
}


/* Valor esperado en COP. No es «lo que se gana»: es la cuantía ponderada por la
   probabilidad de llevársela. El margen real (docs/ATRACTIVIDAD.md lo llama
   `m`) no se puede estimar desde datos públicos —el dataset no trae costos— así
   que aquí NO se inventa: VE queda en unidades de contrato, comparable entre
   procesos, y el dueño aplica su margen mentalmente. */
function valorEsperado(lic, p) {
  const cuantia = Number((lic && (lic.cuantia_cop ?? lic.precio_base)) || 0);
  const prob = Number(p) || 0;
  const ve = cuantia * prob;
  return Number.isFinite(ve) ? Math.round(ve) : 0;
}

/* Promedio de oferentes por DEPARTAMENTO, derivado del mismo índice por entidad
   que ya se lee para las tarjetas: se pondera cada entidad por sus procesos
   contados, que es lo que hace comparable a una alcaldía con 3 procesos con una
   gobernación con 40. Se calcula una vez por petición sobre el corpus ya
   deduplicado en memoria — cero comandos de Redis. */
function promediosPorDepartamento(filas, competenciaDe) {
  const acc = new Map();
  const vistas = new Set();
  for (const l of filas || []) {
    const depto = String(l.departamento_entidad || "").trim().toUpperCase();
    if (!depto) continue;
    const c = competenciaDe(l);
    const prom = promedioDeEntidad(c);
    if (prom == null) continue;
    // una entidad aporta UNA vez a su departamento, no una por proceso: si no,
    // la entidad que más publica arrastraría el promedio del departamento entero
    const clave = `${depto}|${String(l.entidad || "").trim().toUpperCase()}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    const peso = Math.max(1, Number(c.total_procesos) || 1);
    const a = acc.get(depto) || { suma: 0, peso: 0, entidades: 0 };
    a.suma += prom * peso; a.peso += peso; a.entidades++;
    acc.set(depto, a);
  }
  const salida = new Map();
  for (const [depto, a] of acc) {
    if (a.peso > 0) salida.set(depto, Math.round((a.suma / a.peso) * 100) / 100);
  }
  return salida;
}

/* Procesos de la MISMA entidad que cierran el MISMO día. Clave por entidad +
   día local de la fecha de cierre; los procesos sin fecha de cierre no cuentan
   (no se puede colisionar con una fecha que no existe). */
function indiceColisionCierres(filas) {
  const cuenta = new Map();
  for (const l of filas || []) {
    const k = claveColision(l);
    if (!k) continue;
    cuenta.set(k, (cuenta.get(k) || 0) + 1);
  }
  return cuenta;
}

const MAX_MEMO_CANONICA = 20000;
const _memoCanonica = new Map();
function canonicaMemo(nombre) {
  const k = String(nombre);
  const v = _memoCanonica.get(k);
  if (v !== undefined) return v;
  const c = claveCanonica(k);
  if (_memoCanonica.size < MAX_MEMO_CANONICA) _memoCanonica.set(k, c);
  return c;
}

function claveColision(l) {
  if (!l || !l.fecha_cierre) return null;
  const d = String(l.fecha_cierre).slice(0, 10); // YYYY-MM-DD tal como viene
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  /* LA MISMA IDENTIDAD DE ENTIDAD QUE LA MEDICIÓN (ago 2026). El disparador
     agrupaba por NIT y el factor medido (`medirColision`) estratifica por
     `claveCanonica(entidad)`: dos regionales que COMPARTEN NIT —el dataset lo
     hace, y la propia CCE lo advierte— cerrando el mismo día recibían el
     multiplicador de colisión sin colisión real. Es la lección de identidad ya
     pagada («clave canónica → legado → alias»), que no se había aplicado aquí.
     El NIT queda de respaldo para las filas sin nombre de entidad.
     MEMOIZADA POR NOMBRE (ago 2026): `claveCanonica` normaliza y aplica dos
     reemplazos, y esta función se llama DOS veces por fila del corpus (el
     índice de colisión y luego la fila). Medido sobre 20 000 filas, pasar del
     NIT a la clave canónica costaba 15 ms → 269 ms, y a 120 000 filas más de
     un segundo. Los nombres de entidad se repiten masivamente (unas 3 500
     entidades para todo el corpus), así que un Map lo devuelve a ~0. El tope
     existe porque la instancia serverless vive entre peticiones: sin él, un
     corpus con nombres basura haría crecer el Map sin final. */
  const canonica = canonicaMemo(l.entidad || "");
  const ent = canonica || String(l.nit_entidad || "").trim().toUpperCase();
  if (!ent) return null;
  return `${ent}|${d}`;
}

/* A7 · lectura de la MEDICIÓN de la colisión (lib/indice_competencia.medirColision)
   frente al factor vigente. Vive aquí porque aquí vive la constante; el índice
   mide y no opina. No cambia el factor solo: dice cuánto vale lo medido y una
   persona decide (docs/PROBABILIDAD_MEJORADA.md §9.3: ≈1 ⇒ retirar). */
function leerColision(medicion) {
  // `Number(null)` es 0: la ausencia se descarta ANTES de convertir (la regla de siempre)
  const crudo = medicion ? medicion.multiplicador_implicito : null;
  const m = crudo == null || crudo === "" || !Number.isFinite(Number(crudo)) ? null : Number(crudo);
  const F = FACTOR_COLISION_CIERRES;
  const lectura = m == null ? "sin medición: no hay entidades con procesos en colisión y de control a la vez"
    : Math.abs(m - 1) < 0.03 ? `el efecto medido es ≈1 (${m}): cerrar varios procesos el mismo día NO cambia las ofertas recibidas; el factor ${F} no está respaldado por el histórico`
      : m > 1 ? `los procesos que cierran el mismo día reciben MENOS ofertas: multiplicador implícito ${m} frente al ${F} vigente`
        : `los procesos que cierran el mismo día reciben MÁS ofertas (${m} < 1): el factor ${F} va en la dirección CONTRARIA a lo medido`;
  return { ...(medicion || {}), factor_vigente: F, lectura };
}

module.exports = {
  estimarPDetalle, trazaP, valorEsperado, leerColision,
  promediosPorDepartamento, indiceColisionCierres, claveColision, promedioDeEntidad,
  // se exportan para probarlos AISLADOS: la neutralidad del precio sin b_max y
  // la lectura del encogimiento son propiedades suyas, no de la cadena entera
  factorPrecio, rivalesEncogidos, factorColisionDe, factorProrrogaDe,
  PROMEDIO_CONSERVADOR, COLISION_MIN_ENTIDADES, COLISION_FACTOR_MIN, COLISION_FACTOR_MAX,
  FACTOR_CIERRE_PRORROGADO, FACTOR_COLISION_CIERRES, P_MAXIMA, P_MINIMA, Z_BANDA,
};
