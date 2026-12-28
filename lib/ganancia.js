/* ============================================================================
   lib/ganancia · ¿CUÁNTA PLATA DEJA ESTE CONTRATO?
   ----------------------------------------------------------------------------
   La tarjeta enseñaba «$1.183M de contrato esperado por intento — presupuesto ×
   opción de ganar, contando las veces que no se gana · no es utilidad». Era
   correcto y NADIE lo entendía: el contratista lo leía como la plata que le
   queda (lo reportó el dueño con esas palabras). Un número que se lee al revés
   de lo que dice es peor que no tenerlo.

   Este módulo responde la pregunta que el usuario CREÍA estar leyendo: si gana
   este contrato, cuánta plata le queda. Y la responde con una sola aritmética,
   la que el panel Piso/Techo ya usa en producción, para que la tarjeta y
   «Precios» nunca digan dos cifras distintas del mismo proceso.

   ── LA CUENTA, ENTERA Y EN UNA LÍNEA ──────────────────────────────────────
       ganancia = V × (1 − τ)  −  CD × (1 + (A + I)/100)

     V   precio al que probablemente se adjudica  = presupuesto oficial × (1 − baja)
     CD  costo directo de la obra
     A,I administración e imprevistos, en % del costo directo
     τ   lo que le descuentan de cada acta: contribución de obra pública (5 %,
         Ley 418/1997) + estampillas/ReteICA declaradas

   Equivale EXACTAMENTE a `(V − piso_sin_utilidad) × (1 − τ)`, y por eso se
   calcula así: `piso_sin_utilidad` lo publica `lib/apu/piso_techo`, que es
   quien define en este repositorio qué es «no perder plata». Reimplementar la
   cuenta habría creado una segunda definición de punto de equilibrio, y la
   divergencia se vería en el peor sitio posible: la tarjeta diría que deja y el
   panel de Precios que no. Hay prueba de la identidad, en las dos direcciones.

   Corolario que la prueba fija: en `V = piso_rentable` la ganancia vale
   exactamente `CD × U_min/100`. Es la definición de piso rentable, y sirve de
   control cruzado de que las dos cuentas son la misma.

   ── DE DÓNDE SALE EL COSTO DIRECTO: DOS NIVELES, NUNCA UN INVENTO ──────────
   · `apu` — el usuario ya costeó ESTE proceso en Precios: el costo directo está
     MEDIDO (`costo_directo_guardado` del borrador). La cifra es suya.
   · `estructura_de_precio` — no lo ha costeado. El costo NO se adivina: se
     cierra por la IDENTIDAD con la que se arma cualquier oferta de obra en
     Colombia —precio = costo directo × (1 + A + I + U)—, así que suponer que
     arma la oferta con su estructura actual para llegar al precio de mercado
     fija `CD = V / (1 + (A+I+U)/100)`. Es un supuesto DECLARADO sobre CÓMO
     construye el precio, no una estimación de sus costos, y viaja escrito.
   · Sin presupuesto oficial no hay ninguna de las dos: `null` y su motivo.
     Jamás un 0 — la regla de `anticipo_pct = 0` de todo el repositorio.

   ── LA CONTRIBUCIÓN DEL 5 % NO SE LE APLICA A TODO, Y ESO MUEVE EL SIGNO ────
   El art. 120 de la Ley 418/1997 (mod. Ley 1106/2006 art. 6, permanente por
   Ley 1738/2014) grava «los contratos de OBRA PÚBLICA» y sus adiciones. Una
   interventoría o una consultoría son contratos de consultoría (Ley 80/1993
   art. 32 num. 2), no de obra: cobrarles el 5 % restaría ~5 puntos de un margen
   típico de 4 y pondría en rojo, en la tarjeta, contratos que dejan plata. Se
   aplica por TIPO DE TRABAJO (el que ya clasifica `lib/filtros_lista`), y ante
   un tipo desconocido se aplica —el error cae del lado de no prometer de más—.

   ── ¿Y SI SU ADMINISTRACIÓN YA INCLUYE LOS IMPUESTOS? ──────────────────────
   El desglose de AIU que se radica en una oferta suele llevar dentro de la «A»
   una línea de «impuestos, tasas y contribuciones». Si es el caso, descontar la
   contribución OTRA VEZ aquí la cobraría dos veces, y el error vale 5 puntos
   del valor del contrato: más que la utilidad entera. No se adivina y no se
   promedia: lo declara el usuario con `contribucion_en_administracion`. El
   defecto es `false` —la doctrina que Piso/Techo ya aplica en producción: la
   contribución se descuenta del acta y va aparte—, y cuando está en `false` la
   respuesta dice con cuánta ganancia declarada se dejaría de perder plata
   (`utilidad_minima_para_no_perder_pct`), que es la instrucción accionable.

   ── SIEMPRE AL PRECIO DE MERCADO, TAMBIÉN CUANDO SALE EN ROJO ──────────────
   La ganancia se evalúa al precio al que la entidad SUELE ADJUDICAR, no al que
   el usuario tenga escrito en su borrador. Consecuencia deliberada: si su costo
   es tan alto que su precio mínimo queda por encima de ese techo, la cifra sale
   NEGATIVA — y eso es exactamente el veredicto «no se presente» del panel
   Piso/Techo («el precio que necesita para ganar está por debajo del precio que
   necesita para no perder plata»), adelantado a la tarjeta sin abrir Precios.
   La alternativa —enseñar la utilidad que dejaría a SU precio— sería una cifra
   en verde sobre un proceso que casi con seguridad no va a ganar. Aquí el falso
   positivo es el caro, como en todo el módulo de precios.

   ── UNA ASIMETRÍA CON `b_max`, DICHA PARA QUE NADIE LA «ARREGLE» A CIEGAS ──
   `lib/baja_maxima` calcula la baja máxima que el dueño soporta con la MISMA
   `pisoTecho`, y ahí la contribución sigue cobrándose SIEMPRE, sin mirar el
   tipo de trabajo ni el interruptor. No es un descuido y tampoco es doctrina:
   ese piso alimenta `p_ganar`, cuya cadena está medida en producción y probada
   contra el desglose de `/api/inteligencia`, así que moverlo aquí cambiaría la
   probabilidad de todo el corpus por un encargo que era sobre otra cifra. Queda
   apuntado como lo que es —un pendiente separado, no una decisión— y afecta
   solo a interventorías y consultorías CON presupuesto guardado: ahí el piso
   sale ~5 puntos alto y la probabilidad, algo baja.

   ── LO QUE ESTA CIFRA NO DESCUENTA, DICHO Y NO DISIMULADO ──────────────────
   El costo de financiar la obra mientras la entidad paga (el manual lo estima
   en ~5 puntos de margen), los ensayos, el plan de manejo ambiental y la
   liquidación. Ninguno consta en el dataset y ninguno se inventa: por eso la
   ganancia viaja SIEMPRE con `es_cota_superior` y sus motivos. Quien quiera el
   número con caja, payback y maldición del ganador tiene `lib/apu/rentabilidad`
   —que exige un presupuesto de verdad, y por eso vive en Precios y no aquí—.
   ========================================================================== */
"use strict";

const { pisoTecho } = require("./apu/piso_techo.js");
const { diferida } = require("./diferida.js");
const dondeSeMidio = diferida(() => require("./indice_baja.js").dondeSeMidio);
const precioNoPrediceEn = diferida(() => require("./frecuencia_precio.js").precioNoPrediceEn);
const dosPrecios = diferida(() => require("./dos_precios_licitacion.js").dosPrecios);
/* La ARITMÉTICA de la cuenta vive en `public/ganancia.js` (UMD) y aquí solo se
   USA: el navegador la necesita para recalcular en vivo en el detalle, y dos
   implementaciones de la misma resta acabarían enseñando dos cifras del mismo
   contrato. Este módulo conserva lo que el navegador NO puede hacer: leer el
   precio de mercado y τ de `pisoTecho`, resolver el costo directo y redactar. */
const GAN = require("../public/ganancia.js");

/* La tarifa vive en `lib/apu/calculo` (que es quien la aplica a los pesos del
   editor). Se IMPORTA, no se copia: dos tarifas que se desincronicen serían dos
   contribuciones distintas para el mismo contrato. `require` diferido y con
   respaldo por el mismo motivo que en `piso_techo`. */
const CONTRIBUCION_PCT = (() => {
  try { return require("./apu/calculo.js").CONTRIBUCION_OBRA_PUBLICA; } catch (_) { return 5; }
})();

/* Estructura de precio por defecto: la MISMA que traen los campos de Ajustes en
   el editor (A 15 · I 5 · U 5, el default recuperado del catálogo, dentro de
   las bandas del manual: A 12-20, I 3-5, U 5-10). No es una medición y se
   declara como supuesto en cuanto se usa. */
const AIU_DEFECTO = Object.freeze({ administracion_pct: 15, imprevistos_pct: 5, utilidad_pct: 5, modo: "aditivo" });

/* Tipos de trabajo de `lib/filtros_lista` que NO son contrato de obra pública y
   por tanto no causan la contribución del 5 %. Un tipo que no esté en la lista
   —incluido «otra» y el desconocido— SÍ la causa: ante la duda, no prometer. */
const TIPOS_SIN_CONTRIBUCION = Object.freeze(["interventoria", "consultoria"]);

const numero = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const cop = (n) => (n == null || !Number.isFinite(n)
  ? "—"
  : `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`);
const pct = (n) => (n == null || !Number.isFinite(n) ? "—" : `${(Math.round(n * 10) / 10).toString().replace(".", ",")} %`);

function aplicaContribucion(tipoTrabajo) {
  return !TIPOS_SIN_CONTRIBUCION.includes(String(tipoTrabajo || "").trim().toLowerCase());
}

/* Ganancia mínima declarada (en % del costo directo) con la que el precio deja
   de perder plata, dados A, I y τ. Se despeja de la igualdad del punto de
   equilibrio, y el despeje NO es el mismo en los dos modos de AIU:

     aditivo    (1 + (A+I+u)/100)·(1−τ) = 1 + (A+I)/100
                ⇒ u = 100 · (1 + (A+I)/100) · (1/(1−τ) − 1)
     compuesto  (1+A/100)(1+I/100)(1+u/100)·(1−τ) = (1+A/100)(1+I/100)
                ⇒ u = 100 · (1/(1−τ) − 1)          ← A e I se cancelan

   Solo tiene sentido cuando el costo directo se cierra POR la estructura de
   precio (nivel `estructura_de_precio`): ahí subir la ganancia declarada baja
   el costo directo implícito y mueve el resultado. Con el costo MEDIDO de un
   APU, el precio de mercado no se mueve porque el usuario declare otra
   ganancia, y lo accionable es el piso del panel Piso/Techo, no esta cifra.
   Sin descuentos (τ = 0) no hay nada que despejar y devuelve 0. */
/* El despeje vive en `public/ganancia.js` con la aritmética: aquí solo se
   DELEGA. Dos despejes del mismo punto de equilibrio divergirían, y este es
   el que la tarjeta cita como «necesitaría declarar al menos N %». */
const utilidadMinimaParaNoPerder = GAN.utilidadMinimaParaNoPerder;

/* LA FRASE DE LA BAJA PARA LA TARJETA (23-sep-2026): la del SERVIDOR, no una
   cuarta redactada en la pantalla. Es el `mensaje` del mismo registro de
   `bajaDeMercado` que fijó el precio —el que la tarjeta ya enseña en «Más
   detalles» (`baja_mercado.mensaje`, escrito por `mensajeDe`)—, así que la
   celda y el chip dicen lo mismo con las mismas palabras. Solo se usa si el
   registro y la cuenta coinciden en si hay cifra (con una mediana que el panel
   no usó, la frase diría una baja que el precio no lleva); si no, o si el
   registro no trae frase (uno armado a mano), la del panel Piso/Techo sobre
   la MISMA baja (`frases.baja`: `fraseBaja` o «Sin referencia…»). Nunca dice
   «sin bajar» sobre una baja ausente: esa rama exige una mediana ≤ 0 medida. */
function fraseDeLaBaja(baja, pt) {
  const usada = numero(pt && pt.cifras && pt.cifras.baja_esperada_pct) != null;
  const delIndice = baja && typeof baja.mensaje === "string" && baja.mensaje.trim() ? baja.mensaje : null;
  const indiceConCifra = numero(baja && baja.baja_mediana) != null;
  if (delIndice && indiceConCifra === usada) return delIndice;
  return (pt && pt.frases && pt.frases.baja) || null;
}

/* ─────────────────────────────────────────────────────────────────────────
   `gananciaDeProceso` — la única definición. La llaman el listado (la tarjeta)
   y quien quiera auditarla; nunca se recalcula por fuera.
   ───────────────────────────────────────────────────────────────────────── */
function gananciaDeProceso(entrada = {}) {
  const {
    presupuesto_oficial = null,
    tipo_trabajo = null,
    baja = null,                     // registro de lib/indice_baja.bajaDeMercado
    competencia = null,              // registro de lib/indice_competencia.competenciaDe
    costo_directo = null,            // MEDIDO, del borrador de APU de este proceso
    costo_a_costo = null,            // la parte que su precio lleva a costo (lib/apu/piso_techo.costoACostoDe); solo con costo medido
    borrador = null,                 // id del borrador del que salió, para poder auditarlo
    aiu = null,                      // {administracion_pct, imprevistos_pct, utilidad_pct, modo}
    aiu_origen = null,               // "suyo" (config del usuario) | null ⇒ se usa el defecto
    deducciones_pct = null,          // null = sin cargar ⇒ la cifra es COTA SUPERIOR
    contribucion_en_administracion = false,
    /* ¿el usuario RESPONDIÓ la pregunta de si su administración ya paga los
       impuestos del contrato? No es lo mismo «dijo que no» que «nunca se lo
       preguntamos»: son 5 puntos del contrato —más que la ganancia entera— y
       mientras no conste, la cifra no puede AFIRMAR una pérdida que
       desaparece bajo la otra lectura. Es la distinción «sin dato vs cero»
       de todo el repositorio, aplicada a un booleano. */
    contribucion_declarada = false,
    p_ganar = null,
    /* con qué variante cuadró el presupuesto del pliego (lib/apu_pliego,
       `variante_que_cuadro`), si el usuario lo leyó en Precios y quedó en su
       borrador; sin ella, «no se sabe» y el IVA de la utilidad SE CUENTA (R-01b) */
    variante_iva = null,
    /* el literal de SECOP (lib/frecuencia_precio.modalidadDeFila): en licitación y menor cuantía el precio al que
       se suele adjudicar es una REFERENCIA, no el precio para ganar (28-oct-2026) */
    modalidad = null,
    /* el análisis de ESTE proceso calcula la administración POR TIEMPO (lib/baja_maxima.pisoTechoDeBorrador): la A la
       deriva Precios con sus parámetros, y con la tecleada «lo que deja» salía positivo donde Precios lo da negativo
       (revisión adversaria, 10-nov-2026). Sin cifra, y la frase dice dónde verlo. */
    administracion_por_tiempo = false,
  } = entrada;

  const po = numero(presupuesto_oficial);
  /* Se ACOTAN a [0, 100] como hace `lib/apu/calculo.normalizarConfig`: la
     configuración viaja VERBATIM dentro del borrador (nadie la valida al
     guardarla), así que un valor absurdo llegaría hasta aquí. Con A e I
     negativos el factor podría dar 0 y el costo directo saldría infinito. */
  const acotar = (n, d) => Math.min(100, Math.max(0, n ?? d));
  const A = acotar(numero(aiu && aiu.administracion_pct), AIU_DEFECTO.administracion_pct);
  const I = acotar(numero(aiu && aiu.imprevistos_pct), AIU_DEFECTO.imprevistos_pct);
  const U = acotar(numero(aiu && aiu.utilidad_pct), AIU_DEFECTO.utilidad_pct);
  const modo = (aiu && aiu.modo === "compuesto") ? "compuesto" : "aditivo";
  const origenAiu = aiu_origen === "suyo" ? "suyo" : "defecto";
  const ded = numero(deducciones_pct);
  const contribucionAplica = aplicaContribucion(tipo_trabajo) && !contribucion_en_administracion;
  /* Declarada también cuando la contribución no viene al caso (interventoría,
     consultoría): ahí no hay ninguna pregunta pendiente que pueda mover el signo. */
  const contribucionDeclarada = contribucion_declarada === true
    || contribucion_en_administracion === true || !aplicaContribucion(tipo_trabajo);
  const contribucionPct = contribucionAplica ? CONTRIBUCION_PCT : 0;

  const sinCifra = (motivo, frase) => ({
    valor: null, por_intento: null, base: null, motivo, frase,
    precio_esperado: null, origen_precio: null, baja_granularidad: null, baja_donde: null, costo_directo: null,
    /* los campos de la baja viajan también aquí (null = sin cifra, no «sin bajar»):
       antes faltaban en esta rama y la tarjeta leía `undefined` */
    baja_aplicada_pct: null, baja_procesos: null, baja_frase: null,
    descuentos: null, costo_sin_ganancia: null, utilidad_declarada: null, margen_pct: null,
    contribucion_aplica: contribucionAplica, contribucion_pct: contribucionPct, contribucion_posible_pct: aplicaContribucion(tipo_trabajo) ? CONTRIBUCION_PCT : 0, tau_pct: null,
    aiu: { administracion_pct: A, imprevistos_pct: I, utilidad_pct: U, modo, origen: origenAiu },
    utilidad_minima_para_no_perder_pct: null,
    es_cota_superior: true, cota_superior_por: [], supuestos: [], borrador: null,
    /* Los campos nuevos viajan también en la rama sin cifra: un consumidor que
       lea `veredicto` no puede recibir `undefined` según la rama. */
    desglose: null, veredicto: null, perdida_al_precio_de_referencia: false, techo_es_referencia: false, piso_rentable: null, peor: null, mejor: null,
    sin_gastar_imprevisto: null, alivio_contribucion: null, dos_precios: null,
    contribucion_declarada: contribucionDeclarada,
  });

  if (administracion_por_tiempo === true) {
    return sinCifra("administracion_por_tiempo",
      "Su análisis calcula la administración por tiempo: lo que deja se ve en Precios, con el análisis abierto.");
  }
  if (po == null || po <= 0) {
    return sinCifra("sin_presupuesto_oficial",
      "Este proceso no publica presupuesto oficial: no hay contra qué calcular lo que deja.");
  }

  /* LA BAJA QUE NO SE PUDO LEER NO ES «SIN HISTORIAL» (23-sep-2026). Con el
     índice de baja sin leer (`motivo: "no_se_leyo"`, lib/indice_baja.
     SIN_LECTURA_BAJA) la cuenta caía al presupuesto oficial como precio y
     afirmaba «no hay historial suficiente de esta entidad»: sobre una entidad
     que baja un 5 % medido en doce contratos, eso es una ganancia inflada en
     presupuesto × baja. En precios el error caro es el falso POSITIVO: sin la
     baja no se presupone ningún precio de mercado y no hay cifra. La frase es
     la del registro (una sola redacción del hecho) más lo que falta por eso. */
  /* …salvo en licitación de obra (28-dic-2026): ahí el precio no sale de la baja de la entidad sino de la cuenta del país
     según cuántas ofertas lleguen (lib/dos_precios_licitacion), que no depende de ese índice y se lee igual */
  if (baja && baja.motivo === "no_se_leyo" && !dosPrecios({ modalidad, tipo_trabajo, presupuesto_oficial: po })) {
    return sinCifra("no_se_leyo_baja",
      `${baja.mensaje || "No se pudo consultar cuánto se suele bajar en esta entidad."} Sin ese dato no se calcula a qué precio se adjudicaría ni cuánto deja.`);
  }

  /* ── V: el precio al que probablemente se adjudica ──────────────────────
     La baja tiene que venir CON BASE (n ≥ 5 en la cascada de `bajaDeMercado`);
     `pisoTecho` ya lo exige y devuelve `techo_competitivo: null` si no. Sin
     base se usa el presupuesto oficial y se DECLARA: la mediana global medida
     del corpus es 0 % —adjudicar por el oficial es lo normal— así que es el
     supuesto neutro, no un optimismo.
     EN LICITACIÓN DE OBRA (28-dic-2026, decisión del dueño) no hay un precio sino dos, según cuántas ofertas lleguen
     (`dos_precios` de `pisoTecho`). La cuenta va con el de TRES O MÁS: es el prudente y el que más se da, y la
     celda dice «como mínimo». Lo que quedaría con una o dos viaja al lado, con la misma función y el mismo costo. */

  /* ── CD: medido si hay APU de este proceso; si no, cerrado por la identidad
     de construcción de la oferta. Se resuelve DESPUÉS de V porque el segundo
     camino depende de V, y por eso V se calcula primero con un piso/techo de
     sondeo que solo usa la baja (el costo no interviene en el techo). */
  const factorAiuTotal = modo === "compuesto"
    ? (1 + A / 100) * (1 + I / 100) * (1 + U / 100)
    : 1 + (A + I + U) / 100;

  const cdMedido = numero(costo_directo);
  const conApu = cdMedido != null && cdMedido > 0;

  // sondeo: `techo_competitivo` NO depende del costo directo, así que un costo
  // cualquiera > 0 basta para leerlo; se usa el propio presupuesto oficial
  const ivaUtilidad = { variante: variante_iva };
  const sonda = pisoTecho({
    presupuesto_oficial: po, costo_directo: po,
    aiu: { administracion_pct: A, imprevistos_pct: I, utilidad_pct: U, modo },
    deducciones_pct: ded, contribucion_pct: contribucionPct, baja, competencia, modalidad, tipo_trabajo,
    iva_utilidad: ivaUtilidad,
  });
  const dos = sonda.dos_precios || null;
  /* V es lo que PAGA la entidad: el total adjudicado (≤ po: `pisoTecho` acota
     la mediana negativa, 22-sep-2026). Desde el 27-sep-2026 no es el
     `techo_competitivo`, que ahora es SU PRECIO —sin el IVA de la utilidad—;
     el IVA lo separa `desglose` con la misma regla, y la prueba ata las dos. */
  const adjudicacion = numero(sonda.cifras && sonda.cifras.adjudicacion_esperada);
  const V = adjudicacion != null && adjudicacion > 0 ? adjudicacion : po;
  const origenPrecio = adjudicacion != null && adjudicacion > 0 ? "mercado" : "presupuesto_oficial";

  /* La derivación vive en el módulo UMD para que el detalle del navegador
     rehaga el MISMO costo implícito al mover la estructura de precio. El costo
     se cierra con SU PRECIO, no con lo que paga la entidad: el IVA de la
     utilidad no es parte de la oferta que él arma con su AIU. */
  const CD = conApu ? cdMedido : GAN.costoDirectoImplicito(GAN.precioSuyoDentroDe(V, A, I, U, modo, variante_iva), A, I, U, modo);

  /* ── la cuenta, con la MISMA función del panel ─────────────────────────── */
  // lo subcontratado a costo solo existe con el costo MEDIDO del borrador: el implícito no sabe qué se subcontrató
  const aCosto = conApu ? costo_a_costo : null;
  const pt = pisoTecho({
    presupuesto_oficial: po, costo_directo: CD,
    aiu: { administracion_pct: A, imprevistos_pct: I, utilidad_pct: U, modo },
    deducciones_pct: ded, contribucion_pct: contribucionPct,
    baja, competencia, modalidad, tipo_trabajo,
    iva_utilidad: ivaUtilidad,
    costo_a_costo: aCosto,
  });
  if (!pt.aplicable) {
    return sinCifra(pt.motivo || "sin_costo", pt.veredicto);
  }
  const tauPct = numero(pt.cifras.tau_pct) || 0;
  /* LA RESTA QUE SE ENSEÑA TIENE QUE CUADRAR AL PESO: precio − descuentos −
     costo = lo que queda. Por eso el costo sale de `costo_sin_utilidad`, que
     `pisoTecho` redondea UNA vez, y no de `piso_sin_utilidad`, que además ya
     viene dividido por (1 − τ): dos redondeos encadenados pueden mover el
     resultado un peso justo en el borde del signo, y aquí el signo es lo que
     decide si el usuario se presenta.
     El nombre es `costo_sin_ganancia` y NO `costo_total` a propósito: el
     `costo_total` de `pisoTecho` lleva la utilidad mínima dentro. Dos cifras
     parecidas con nombres parecidos es `total_procesos`/`procesos_contados`. */
  const cuentaA = (precio) => GAN.desglose({
    precio, costo_directo: CD, costo_a_costo: pt.cifras.costo_a_costo,
    administracion_pct: A, imprevistos_pct: I, utilidad_pct: U, modo,
    descuentos_pct: tauPct, contribucion_pct: contribucionPct,
    contribucion_declarada: contribucionDeclarada,
    variante_iva,
  });
  const d = cuentaA(V);
  /* con una o dos ofertas, solo con el costo MEDIDO: sin él el costo se cierra con el precio de tres o más, y la
     diferencia entre los dos precios saldría como ganancia de un costo que nadie calculó */
  const dPocas = dos && conApu ? cuentaA(dos.pocas.total) : null;
  /* La identidad que ata esta tarjeta al panel Piso/Techo: el costo sin
     ganancia del desglose TIENE que ser el `costo_sin_utilidad` que publica
     `pisoTecho`, redondeado una sola vez. Si divergieran, la tarjeta diría que
     deja y el panel que no. Hay prueba, y aquí queda la aserción viva. */
  const costoSinGanancia = numero(pt.cifras.costo_sin_utilidad);
  const descuentos = d.descuentos;
  const valor = d.valor;
  const utilidadDeclarada = d.utilidad_declarada;
  const p = numero(p_ganar);
  const porIntento = p != null && p > 0 ? Math.round(valor * p) : null;

  /* ── por qué la cifra es una COTA SUPERIOR ──────────────────────────────
     Se enumera. «Cota superior» sin decir por qué es una etiqueta; con los
     motivos es una lista de lo que el usuario puede cargar para cerrarla. */
  const cotaPor = [];
  if (ded == null) cotaPor.push("no están cargadas las estampillas ni el ReteICA del pliego");
  cotaPor.push("no descuenta el costo de financiar la obra mientras la entidad paga");
  if (!conApu) cotaPor.push("no descuenta los ensayos, el plan de manejo ambiental ni la liquidación");

  const supuestos = [];
  if (origenPrecio === "presupuesto_oficial") {
    supuestos.push("No hay historial suficiente de esta entidad para saber cuánto se suele bajar: se supone que se adjudica por el presupuesto oficial.");
  }
  if (!conApu) {
    supuestos.push(`Todavía no ha costeado este proceso: se supone que arma la oferta con su estructura actual (administración ${pct(A)}, imprevistos ${pct(I)}, ganancia ${pct(U)}) hasta el precio de mercado. Calcúlelo en Precios para tener la cifra con su costo real.`);
  }
  if (origenAiu === "defecto") {
    supuestos.push(`Su administración, imprevistos y ganancia no están declarados: se usan los de referencia (${pct(A)} · ${pct(I)} · ${pct(U)}).`);
  }
  if (!aplicaContribucion(tipo_trabajo)) {
    supuestos.push("La contribución del 5 % es de los contratos de obra pública (Ley 418 de 1997, art. 120): a una interventoría o una consultoría no se le descuenta.");
  } else if (contribucion_en_administracion) {
    supuestos.push("Usted declaró que su administración ya incluye la contribución del 5 % y las estampillas: no se descuentan otra vez.");
  }

  /* La ganancia mínima que evitaría la pérdida solo se puede despejar cuando el
     costo se cierra por la estructura de precio: con el costo MEDIDO, subir la
     ganancia declarada no mueve el precio al que la entidad adjudica. */
  const uMinima = conApu ? null : utilidadMinimaParaNoPerder(A, I, tauPct, modo);

  /* ── la frase: el hecho, no el modelo ───────────────────────────────────
     En rojo NO se dice solo «pierde plata»: se dice qué hacer. Y qué hacer
     depende del nivel — con el costo medido lo que falta es precio; con el
     costo cerrado por la estructura, lo que falta es ganancia declarada. */
  const cifra = (n) => cop(n);
  /* LA REFERENCIA NO TAPA UN RECHAZO CIERTO (segunda revisión adversaria, 28-oct-2026): si su mínimo no cabe en
     el presupuesto (con el IVA de la utilidad cuando cuenta o no se sabe), Precios dice «No se presente» y la
     tarjeta tiene que decir lo mismo, en rojo. Y «el precio al que se suele adjudicar aquí» exige historial
     medido: sin él, V es el presupuesto oficial. */
  const pisoT = numero(pt.cifras && pt.cifras.piso_rentable);
  const maximoT = numero(pt.cifras && pt.cifras.precio_maximo) ?? po;
  const minimoCabe = pisoT != null && maximoT != null && pisoT <= maximoT;
  // en la modalidad, ¿el precio al que se suele adjudicar es solo una referencia? (el mismo campo de lib/apu/piso_techo)
  const techoEsReferencia = precioNoPrediceEn(modalidad);
  const precioEsReferencia = techoEsReferencia && origenPrecio === "mercado" && minimoCabe;
  let frase;
  // en licitación de obra, qué es ese precio (se dice junto a él: ya no es «el de aquí», y con pocas ofertas no es al que se adjudica)
  const conCuantas = dos ? `, ${dos.muchas.que_es},` : "";
  /* el IVA de la utilidad se nombra en la frase cuando sale de lo que le pagan:
     sin él, «a $950 millones le quedan…» no cuadraría con la cuenta de abajo */
  const conIva = d.iva_utilidad > 0
    ? ` (de eso, ${cop(d.iva_utilidad)} son el IVA de la utilidad${d.iva_caso === "con_iva" ? "" : ", contado por prudencia"})` : "";
  if (d.veredicto === "deja") {
    frase = `Si gana este contrato a ${cop(V)}${conIva}${conCuantas} le quedan ${cifra(valor)} después de pagar la obra`
      + (tauPct > 0 ? ` y los ${cop(descuentos)} que le descuentan de las actas.` : ".")
      + (d.imprevistos > 0 ? ` Y hasta ${cifra(d.sin_gastar_imprevisto)} si no gasta la reserva para imprevistos.` : "");
  } else if (d.veredicto === "depende") {
    /* NI «deja» NI «pierde»: el signo lo deciden dos cosas que todavía no
       constan, y decir cualquiera de las dos sería inventar. Se dicen LAS DOS
       con su nombre en castellano y qué las cierra. */
    const cierran = [];
    if (d.imprevistos > 0) cierran.push(`si gasta o no la reserva para imprevistos (${cifra(d.imprevistos)})`);
    if (d.alivio_contribucion > 0) cierran.push(`si su administración ya paga o no los impuestos del contrato (${cifra(d.alivio_contribucion)})`);
    frase = `A ${cop(V)}${conIva}${conCuantas} este contrato puede dejarle hasta ${cifra(d.mejor)} o costarle ${cifra(-d.peor)}`
      + (cierran.length ? `: depende de ${cierran.join(" y de ")}.` : ".")
      /* CON APU y peor caso en rojo, la advertencia del panel Piso/Techo SIGUE
         viajando: lo que usted costeó, con la reserva gastada, no cabe en el
         precio al que aquí se adjudica. Suavizar el veredicto no puede
         significar perder la instrucción — es el mismo proceso que el panel
         marca «no se presente», y la tarjeta tiene que decirlo. */
      + (conApu && d.peor < 0
        ? ` Ojo: lo que usted costeó (${cop(costoSinGanancia)} de obra, administración e imprevistos) no cabe en ese precio si gasta la reserva.`
        : (conApu ? "" : ` Calcúlelo en Precios con su costo real para cerrar la cifra.`))
      /* LA INSTRUCCIÓN NO SE PIERDE AL SUAVIZAR EL VEREDICTO. Que el rango
         cruce el cero no quita que, en la cuenta prudente, una ganancia
         declarada del 5 % no cubra una contribución del 5 %: es la lección
         central del manual («el olvido más caro del país») y lo accionable es
         subir la ganancia declarada. Se dice en «depende» igual que en
         «pierde», porque el usuario la necesita en los dos casos. */
      + (!conApu && contribucionAplica && d.peor < 0 && uMinima
        ? ` Con una ganancia declarada del ${pct(U)} la cuenta prudente no cubre la contribución del ${pct(CONTRIBUCION_PCT)}. Necesitaría declarar al menos ${pct(uMinima)}.`
        : "");
  } else if (conApu && precioEsReferencia) {
    /* LICITACIÓN Y MENOR CUANTÍA (28-oct-2026): la pérdida es AL PRECIO DE REFERENCIA, y ese precio no es el que
       hay que poner para ganar (medido: el precio, solo, apenas predice quién gana). La cifra no cambia; deja de ser
       el «no se presente» de la tarjeta y dice su mínimo, como el panel de Precios. La pérdida por la estructura
       de precio (las dos ramas de abajo) no depende del precio de referencia y sigue igual. */
    frase = `${dos ? `Con ${dos.muchas.que_es}` : "Al precio al que se suele adjudicar aquí"}, ${cop(V)}${conIva}, lo que usted costeó (${cop(costoSinGanancia)} de obra, `
      + `administración e imprevistos) no cabe: perdería ${cifra(-d.mejor)} aun en el mejor de los casos. Es una referencia, no un requisito `
      + `para ganar: en licitaciones y menores cuantías el precio, por sí solo, apenas predice quién gana. Su precio mínimo para no perder plata es ${cop(pisoT)}.`;
  } else if (conApu) {
    frase = `A ${cop(V)}${conIva} este contrato deja una pérdida de ${cifra(-d.mejor)} aun en el mejor de los casos: lo que usted costeó `
      + `(${cop(costoSinGanancia)} de obra, administración e imprevistos) no cabe en ${dos ? dos.muchas.que_es : "el precio al que aquí se adjudica"}`
      + (tauPct > 0 ? `, menos los ${cop(descuentos)} que le descuentan de las actas.` : ".")
      // el rechazo cierto se dice con su motivo: el mínimo pasa el presupuesto oficial, a cualquier precio que se suela adjudicar
      + (pisoT != null && po != null && pisoT > po ? ` Su precio mínimo para no perder plata (${cop(pisoT)}) pasa el presupuesto oficial (${cop(po)}): una oferta así se rechaza.` : "");
  } else if (contribucionAplica) {
    frase = `A ${cop(V)}${conIva} este contrato deja una pérdida de ${cifra(-d.mejor)} aun en el mejor de los casos: con una ganancia declarada del ${pct(U)} `
      + `no alcanza para pagar la contribución del ${pct(CONTRIBUCION_PCT)} de obra pública. Necesitaría declarar al menos ${pct(uMinima)}.`;
  } else {
    frase = `A ${cop(V)}${conIva} este contrato deja una pérdida de ${cifra(-d.mejor)} aun en el mejor de los casos: `
      + `con una ganancia declarada del ${pct(U)} no alcanza para lo que le descuentan de las actas.`;
  }

  /* si su mínimo no cabe en el presupuesto, lo de una o dos ofertas no se dice ni viaja: «le quedarían $26 M» junto a «una
     oferta así se rechaza» sería contradecirse en el mismo renglón (la referencia no tapa un rechazo cierto) */
  const dePocas = minimoCabe ? dPocas : null;
  const enPalabras = (x) => (x.veredicto === "deja" ? `le quedarían ${cifra(x.valor)} como mínimo`
    : x.veredicto === "depende" ? `podría dejarle hasta ${cifra(x.mejor)} o costarle ${cifra(-x.peor)}`
    : `perdería ${cifra(-x.mejor)} aun en el mejor de los casos`);

  return {
    valor,
    por_intento: porIntento,
    base: conApu ? "apu" : "estructura_de_precio",
    // lo que el precio lleva a costo (la casilla de lo subcontratado apagada): el detalle lo usa para cuadrar con la tarjeta
    costo_a_costo: pt.cifras.costo_a_costo,
    motivo: null,
    frase,
    /* EL DESGLOSE ENTERO, para que el detalle no tenga que recalcular nada y
       para que la resta se pueda auditar línea a línea: precio − descuentos −
       obra − administración − imprevistos = lo que queda, cuadrado al peso. */
    desglose: d,
    veredicto: d.veredicto,
    // la pérdida es solo al precio de referencia (licitación y menor cuantía, con costo): la tarjeta no la pinta en rojo
    perdida_al_precio_de_referencia: d.veredicto === "pierde" && conApu && precioEsReferencia,
    techo_es_referencia: techoEsReferencia,
    // su mínimo para no perder plata (lib/apu/piso_techo), para que el detalle lo diga junto a la pérdida de referencia
    piso_rentable: pisoT != null ? Math.round(pisoT) : null,
    peor: d.peor,
    mejor: d.mejor,
    sin_gastar_imprevisto: d.sin_gastar_imprevisto,
    alivio_contribucion: d.alivio_contribucion,
    contribucion_declarada: contribucionDeclarada,
    precio_esperado: Math.round(V),
    origen_precio: origenPrecio,
    /* LICITACIÓN DE OBRA: los dos precios (lo que PAGA la entidad) y qué quedaría con una o dos ofertas. Las cifras de esta
       respuesta (`peor`, `mejor`, `por_intento`, el desglose) son las de tres o más. null en todo lo demás. */
    dos_precios: dos ? {
      muchas: { total: dos.muchas.total, corto: dos.muchas.corto, que_es: dos.muchas.que_es },
      pocas: { total: dos.pocas.total, corto: dos.pocas.corto, que_es: dos.pocas.que_es,
        valor: dePocas ? dePocas.valor : null, peor: dePocas ? dePocas.peor : null, mejor: dePocas ? dePocas.mejor : null, veredicto: dePocas ? dePocas.veredicto : null },
      frase: dePocas ? `Si llegan una o dos ofertas se suele adjudicar casi por el presupuesto, ${cop(dos.pocas.total)}: ahí ${enPalabras(dePocas)}.` : null,
      cuantas: dos.cuantas, nota: dos.nota,
      // el presupuesto contra el que se compara su mínimo: el detalle lo vuelve a comparar al mover los controles
      presupuesto: po,
    } : null,
    /* R-01b: cuánto de `precio_esperado` es IVA de la utilidad y por qué se
       cuenta; el detalle lo necesita para rehacer la cuenta en vivo */
    iva_utilidad: { caso: d.iva_caso, variante: GAN.casoIvaUtilidad(variante_iva) === "no_se_sabe" ? null : variante_iva, valor: d.iva_utilidad },
    baja_aplicada_pct: numero(pt.cifras.baja_esperada_pct),
    baja_procesos: numero(pt.cifras.baja_procesos),
    /* DE DÓNDE SALIÓ LA BASE (22-sep-2026): la cascada de `bajaDeMercado` baja de
       la entidad al departamento+familia sin que nadie lo pida, y la tarjeta
       decía «es lo que suele pagar esta entidad» sobre ocho contratos de toda
       Antioquia. `pisoTecho` ya lo publicaba; aquí se perdía en la copia. */
    baja_granularidad: pt.cifras.baja_granularidad || null,
    baja_donde: dondeSeMidio(pt.cifras.baja_granularidad),
    baja_frase: fraseDeLaBaja(baja, pt),
    costo_directo: Math.round(CD),
    costo_sin_ganancia: costoSinGanancia,
    descuentos,
    utilidad_declarada: utilidadDeclarada,
    margen_pct: V > 0 ? Math.round((valor / V) * 10000) / 100 : null,
    contribucion_aplica: contribucionAplica,
    contribucion_pct: contribucionPct,
    // la que se descontaría si su administración NO la pagara: el detalle la necesita para volver a descontarla al quitar la casilla
    contribucion_posible_pct: aplicaContribucion(tipo_trabajo) ? CONTRIBUCION_PCT : 0,
    tau_pct: tauPct,
    aiu: { administracion_pct: A, imprevistos_pct: I, utilidad_pct: U, modo, origen: origenAiu },
    utilidad_minima_para_no_perder_pct: uMinima,
    es_cota_superior: true,
    cota_superior_por: cotaPor,
    supuestos,
    borrador: conApu ? (borrador || null) : null,
    fuentes: {
      precio: dos ? sonda.fuentes.dos_precios
        : "Histórico de adjudicaciones de SECOP II (`p6dx-8zbt`): presupuesto oficial menos lo que descontó quien ganó. Solo se usa con 5 o más procesos comparables.",
      costo: conApu
        ? "El costo directo que usted calculó para este proceso en Precios."
        : "Cerrado por la identidad con la que se arma una oferta de obra: precio = costo directo × (1 + administración + imprevistos + ganancia).",
      descuentos: `Contribución especial de obra pública, ${pct(CONTRIBUCION_PCT)} del valor del contrato (Ley 418 de 1997, art. 120; permanente por Ley 1738 de 2014)`
        + (ded != null ? `, más el ${pct(ded)} de estampillas y ReteICA que usted cargó.` : ". Las estampillas del pliego no están cargadas.")
        /* LO QUE SE PIERDE Y LO QUE VUELVE SON DOS COSAS, y aquí solo se resta
           lo primero. La retención en la fuente es un anticipo del impuesto de
           renta —que grava la ganancia, no lo facturado— y la de garantía se
           devuelve al liquidar: restarlas del margen cobraría dos veces una
           plata que el contratista recupera. Sobre un contrato de $3.216 M la
           retefuente sola son $64 M. Aprietan la CAJA, y eso lo calcula el
           análisis de precios, no esta cuenta. */
        + " No se descuentan aquí la retención en la fuente ni la de garantía: se las devuelven o se las cruzan en su declaración.",
    },
  };
}

module.exports = {
  gananciaDeProceso, aplicaContribucion, utilidadMinimaParaNoPerder,
  AIU_DEFECTO, TIPOS_SIN_CONTRIBUCION, CONTRIBUCION_PCT, cop, pct,
};
