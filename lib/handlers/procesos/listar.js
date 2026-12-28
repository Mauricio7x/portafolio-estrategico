/* ============================================================================
   /api/oportunidades · Consulta de oportunidades viables desde la caché Redis
   ----------------------------------------------------------------------------
   TOKEN OPCIONAL (ago 2026), y es el único endpoint donde lo es. Los clientes
   entran por la web pública y solo necesitan ver a qué presentarse; exigirles
   una credencial dejaba la herramienta inservible para ellos.

     sin token   → 200 con todo, pero con las FINANZAS REDACTADAS: `k_cop`,
                   `crpc_cop`, `tope_cop`, `co_estimado`, `puertas.p2_k.{crp,
                   crpc,tope}` y `puertas.p3_caja.patrimonio` viajan en `null`,
                   y los MENSAJES de esas puertas se sustituyen por versiones
                   sin cifras (los originales las llevaban dentro del texto).
                   `finanzas_visibles:false` lo declara en la respuesta.
     con token    → 200 con las cifras. Un token presente pero inválido da 401,
                   en vez de degradar en silencio a modo público.

   Qué se conserva sin token y por qué: el VEREDICTO de cada puerta (es el
   producto) y los derivados de datos públicos (`financiacion_requerida` sale de
   la cuantía publicada). El límite de este enfoque —el booleano de P3 permite
   acotar el patrimonio por bisección con muchos procesos— está documentado en
   lib/publico.js; se acepta a cambio de que la app sirva para algo sin llave.

   Los demás endpoints NO cambian: /api/diagnostico, /api/resumen,
   /api/competencia-detalle, /api/admin/rup y /api/sync/historico siguen
   exigiendo HISTORICO_TOKEN. La clave del gate de public/app.js es del CLIENTE
   y nunca protegió nada.

   GET /api/oportunidades?perfil=helder|genesis|juntos   (alias: consorcio)
     &anticipo_min=0             (excluye anticipos DECLARADOS bajo el mínimo; 0 = sin filtro, el defecto desde el 15-sep-2026;
                                  0 = "sin dato" pasa el filtro y puntúa 0,
                                  porque p6dx-8zbt no trae columna de anticipo)
     &cuantia_rango=bajo|medio|alto
     &competencia_entidad=baja|media|alta|sin_dato  (histórico DE LA ENTIDAD)
     &ubicacion_valida=true|false
     &match=clase|familia|equivalente|texto    (solidez del match UNSPSC)
     &incluir_sin_unspsc=1       (abre la ruta de TEXTO cuando la pertinencia no
                                  llegó a verde; apagada por defecto)
     &incluir_cerradas=1         (por defecto solo procesos abiertos)
     &solo_viables=true|false    (default TRUE: oculta lo que no pasa P1-P3)
     &ordenar_por=atractividad|ve|ve_conservador|p_ganar|anticipo|cuantia|competencia|baja|puntaje
                                 (default ATRACTIVIDAD; `ve_conservador` ordena por
                                  la cota inferior de la banda de probabilidad, A6)
     &baja_max=8                 (A4: baja máxima en % que el dueño soporta sin
                                  perder plata; con ella el factor de precio de
                                  P(ganar) deja de ser neutro. Ilegible ⇒ inerte)
     &orden=asc|desc             (default desc)
     &pagina=1&por_pagina=20     (máx 100)

   → { ok:true, total, viables, no_viables, solo_viables, conteo_socio, resultados,
       pagina, por_pagina, perfil, sincronizado, por_match, indice_competencia,
       conocimiento }
   Cada resultado lleva `rup` con el veredicto GRADUADO: rup.tier
   (clase|familia|equivalente|texto), rup.unspsc {codigo_proceso, codigo_rup,
   mensaje} y rup.pertinencia {nivel, etiqueta, motivo}. La tarjeta que queda de
   una obra con varias publicaciones lleva además `otras_versiones`: [{id_del_proceso,
   fase, estado, fecha_cierre, publica, codigo}] de las que se fundieron en ella (sin
   cifras; no entra en ningún cálculo). Sin gemelas no viaja.

   LAS CUATRO PUERTAS (ago 2026, docs/ATRACTIVIDAD.md). `puntaje_ponderado` ya
   no viaja en la respuesta: lo sustituyen tres campos con significado propio,
   que NO se promedian entre sí porque compensar aquí es un error de categoría
   (no poder financiar la obra no se compensa con cuantía alta):

     puertas   {p1_rup, p2_k, p3_caja, p4_competencia, pasa_todas, no_viable_por}
     p_ganar   probabilidad estimada 0-1, con su desglose y su FUENTE
     ve        valor esperado = p_ganar × cuantía
     socio     (perfil del dueño) con quién, su parte máxima, la condición, el plan B
               y la línea de la tarjeta: lib/socio_por_proceso.resumenParaLista

   ORDEN POR ATRACTIVIDAD (el default): primero lo que pasa las cuatro puertas
   —o lo que cierra con un socio (27-oct-2026)— y, dentro de cada grupo, por VALOR
   ESPERADO descendente (con socio, su parte). La viabilidad manda sobre
   `orden=asc|desc`: lo que no se puede tomar va al final, siempre.

   Lógica: SCAN licitaciones:activo:mes:*:chunk:* → MGET por lotes → inflate →
   dedup por _k (gana :updated_at) → filtros de negocio → rup_valido(perfil)
   → índice de competencia → orden → paginación. El corpus deduplicado, el
   índice y el conocimiento derivado se memoizan a nivel de módulo (instancia
   serverless caliente), sellados con meta.last_sync y con la fecha de
   construcción de cada artefacto.

   AQUÍ CORRE TODO EL JUICIO (jul 2026). /api/sync guarda ancho —cualquier
   proceso que PUEDA interesar— y es esta consulta la que aplica, por perfil:
   matching UNSPSC jerárquico, equivalencias funcionales, co-señal de texto,
   pertinencia del objeto, anti-suministro, capacidad K y tope. Consecuencia
   deliberada: afinar una regla o cargar un RUP nuevo tiene efecto inmediato,
   sin re-sincronizar nada.

   El corpus HISTÓRICO (licitaciones:historico:*) NO se lee aquí: de él solo
   llega el resumen AGREGADO por entidad (promedio y nº de procesos) y el
   conocimiento derivado (equivalencias entre clases, vocabulario por familia).
   Los datos de adjudicación —adjudicatario, NIT, valor adjudicado— nunca salen
   por este endpoint; ni siquiera se guardan en el corpus activo.

   Arranque en frío: si Redis no tiene chunks, dispara /api/sync?modo=auto en
   segundo plano (sin await) y responde 503 con mensaje claro — la web
   reintenta sola.
   ========================================================================== */
"use strict";

const { crearRedis, hayCredenciales } = require("../../redis.js");
const { CLAVES, leerChunksDedup, leerJSON, leerVariosJSON, leerJSONComprimido, descomprimir, escribirJSON } = require("../../almacen.js");
const { autorizarToken, hayCredencial } = require("../../auth.js");
const { sinFinanzas } = require("../../publico.js");
const { PERFILES, evaluarRup } = require("../../rup.js");
const { recargarPerfiles, ID_DUENO, CANDIDATOS_CONSORCIO } = require("../../perfiles.js");

/* EL CONSEJO DE SOCIO VUELVE A LA FILA (27-oct-2026, encargo del dueño: «también se
   debe mostrar procesos en los que se puede presentar en consorcio y determinar qué %
   para cada proceso»). Del 11-sep al 27-oct la fila llevaba solo `{tipo, cierra_todo}`
   —el «con quién» se leía al guardar— y la tarjeta decía «Guárdelo y le decimos con
   cuál». Ahora lleva el resumen de `lib/socio_por_proceso.resumenParaLista`: con quién,
   la parte máxima del dueño, la condición, el plan B y una línea del servidor. Una sola
   fuente: la fila no puede nombrar otra socia ni otra parte que el recomendador (el
   campo `alcanzable_con_socio`, que nombraba la primera socia que alcanzaba contando
   con un anticipo, discrepaba en 14 de 28 filas y se retira). `cierra_todo` sigue: es
   lo que distingue «con un socio sí» de «se acerca pero puede no bastar». Medido sobre
   la respuesta de producción del 27-oct: de 39 B a unos 200 B por fila. */
const { socioPorProceso, resumenParaLista, condicionesDeSolo } = require("../../socio_por_proceso.js");

/* LO QUE SE PUEDE TOMAR VA PRIMERO, TAMBIÉN CON SOCIO (27-oct-2026). El orden ponía al
   final todo lo que el dueño SOLO no pasa, y ahí iban justo las obras para las que existe
   el consorcio: en producción, las 28 en las posiciones 735 a 762 de 762. Lo que cierra
   con un socio entra en el primer grupo, y dentro de él pesa SU parte del valor esperado
   (`veParaOrden`); lo que solo «se acerca» sigue al final con lo que no se puede tomar.
   Funciones puras para que la suite las EJECUTE. */
function cierraConSocio(v) {
  const r = v && v.recomendacion;
  return !!(r && r.tipo === "con_socio" && r.cierra_todo);
}
function parteSuyaDe(v) {
  const suya = cierraConSocio(v) && v.recomendacion.reparto ? v.recomendacion.reparto.suya : null;
  return suya == null || suya === "" || !Number.isFinite(Number(suya)) ? null : Number(suya);
}
/* El rescate por la caja (lo que SOLO la caja deja fuera y un socio abre) vive en
   lib/socio_por_proceso, porque también lo cuenta el pulso (lib/handlers/perfil/entrada,
   `contarOportunidades`): con dos reglas, la portada decía 755 y la lista 758. */
const { soloFallaLaCaja, rescatePorCaja } = require("../../socio_por_proceso.js");
function grupoDeOrden(puertas, veredicto) {
  return (puertas && puertas.pasa_todas) || cierraConSocio(veredicto) ? 1 : 0;
}
function veParaOrden(ve, veredicto) {
  const n = Number(ve) || 0;
  const suya = parteSuyaDe(veredicto);
  return suya == null ? n : Math.round(n * suya / 100);
}
/* LA GANANCIA DE UNA FILA CON SOCIO ES LA DEL CONTRATO ENTERO (lib/ganancia no sabe del
   reparto). Se le añade `parte_suya` —la misma cuenta por la parte máxima del dueño— sin
   tocar el objeto memoizado, que también ordena por ganancia. Sin socio, o sin
   credencial (ganancia null), sale igual que entra. */
function gananciaConParteSuya(g, veredicto) {
  const suya = parteSuyaDe(veredicto);
  if (!g || suya == null) return g;
  const parte = (x) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * suya / 100));
  return { ...g, parte_suya: { pct: suya, valor: parte(g.valor), peor: parte(g.peor), mejor: parte(g.mejor), por_intento: parte(g.por_intento) } };
}
/* La validación y la carga del perfil (alias, fijo, `rup_…` dinámico, `cons_…`
   consorcio) viven en lib/perfil_resolver.js desde el 2-sep-2026: el dictamen
   del pliego resuelve el perfil POR LA MISMA VÍA que este listado. */
const { validarIdPerfil, cargarPerfilResuelto, baseDelPerfil } = require("../../perfil_resolver.js");
const { filtrarProcesosVisibles, ANTICIPO_MIN_DEFAULT, fichaDeOtraVersion, compararVigencia } = require("../../filtros.js");
const { leerIndice, leerIndiceMeta, selloIndice, competenciaDe } = require("../../indice_competencia.js");
const { leerIndiceBaja, leerIndiceBajaMeta, selloIndiceBaja, bajaDeMercado, bajaSegmentoDe, bajaDepartamentoDe, encogerBaja, dondeSeMidio } = require("../../indice_baja.js");
const { leerEquivalencias, leerEquivalenciasMeta } = require("../../equivalencias.js");
const { vocabularioActivo } = require("../../texto_unspsc.js");
const { sinAdjudicacion } = require("../../proyeccion.js");
const { tipoPrecio, presupuestoOficialDe } = require("../../negocio.js");
const { evaluarZona, nombreDeBase } = require("../../accesibilidad.js");
const { evaluarPuertas } = require("../../puertas.js");
const { avisoTarjeta: avisoCapitalTarjeta } = require("../../capital_trabajo.js");
const {
  estimarPDetalle, valorEsperado, promediosPorDepartamento, indiceColisionCierres, claveColision,
} = require("../../probabilidad.js");
/* Los SIETE filtros del listado (Fase 8, plan v4): vocabulario compartido con
   el navegador (public/filtros.js) y aplicación en el servidor
   (lib/filtros_lista.js). Corren DESPUÉS de la cascada y de las puertas: son
   lo que ELIGE quien consulta, no parte del juicio. */
const FiltrosLista = require("../../filtros_lista.js");
const Filtros = require("../../../public/filtros.js");
const { cargarCostosPorProceso, pisoTechoDeBorrador, bajaMaximaDesdePisoTecho, configComoPrecios, gananciaDesdeBorrador } = require("../../baja_maxima.js");
const { gananciaDeProceso } = require("../../ganancia.js");
const { modalidadDeFila } = require("../../frecuencia_precio.js");
const { UMBRAL_POCA, UMBRAL_MUCHA } = require("../../competencia_por_tamano.js");
const { evaluarAdendas } = require("../../adendas.js");

const POR_PAGINA_DEFAULT = 20, POR_PAGINA_MAX = 100;
// ANTICIPO_MIN_DEFAULT vive en lib/filtros con el resto de la cascada: el panel
// tiene que aplicar EXACTAMENTE el mismo default o sus totales no coincidirían.
/* ORDEN POR ATRACTIVIDAD (el default, reescrito en ago 2026): primero lo que
   PASA LAS CUATRO PUERTAS y, dentro de cada grupo, por VALOR ESPERADO
   descendente. El criterio anterior —agrupar por banda de competencia de la
   entidad y desempatar por `puntaje_ponderado`— se retiró porque ese puntaje
   tenía su tercer componente constante en todo lo servido: el desempate real lo
   acababa haciendo la fecha de publicación (docs/ATRACTIVIDAD.md §0).
   La viabilidad manda SIEMPRE sobre `orden=asc|desc`: un proceso que no se
   puede tomar no encabeza la lista ni pidiéndolo al revés. */
/* El centinela con que cada campo de abajo dice «sin dato» (ver el comparador: va al final en los dos sentidos).
   Un orden que no está aquí no tiene centinela declarado (su 0 puede ser un dato) y se ordena tal cual. */
const SIN_DATO_EN_EL_ORDEN = Object.freeze({ cierre: -1e9, margen: -1e18, ganancia: -1e18, baja: -1, cuantia: 0, competencia: 0, ve: -1 });
/* La comparación por el campo del orden, pura y exportada para que la suite la EJECUTE: lo que no tiene el dato va al
   final en los dos sentidos; lo demás, por el campo en el sentido pedido (`dir` = 1 al revés, −1 el normal). */
function compararCampo(ordenarPor, ca, cb, dir) {
  if (Object.prototype.hasOwnProperty.call(SIN_DATO_EN_EL_ORDEN, ordenarPor)) {
    const sa = ca === SIN_DATO_EN_EL_ORDEN[ordenarPor], sb = cb === SIN_DATO_EN_EL_ORDEN[ordenarPor];
    if (sa !== sb) return sa ? 1 : -1;
  }
  return (ca - cb) * dir;
}
/* «LAS MENOS PELEADAS» CON EL ANUNCIO POR TAMAÑO (PLAN_X20, tanda 1, 11-nov-2026). El anuncio
   (lib/competencia_por_tamano) dice qué parte de los procesos de esta entidad, en esta modalidad y
   en este tamaño, se espera con una o dos ofertas. La regla se midió fuera de muestra con
   datos.gov.co y con la población que cuenta Detekta (`cuentaParaCompetencia`, `oferentesDe`):
   donde dijo 80 % o más acertó 89,9 % en menor cuantía, 91,6 % en mínima y 96,4 % en régimen
   especial (tools/analisis/plan_x20/poblacion_2026-11-11.json). Lo que NO replica la medición: el
   índice real filtra por el perfil, no por «obra». Lo anunciado ordena por encima de lo que no
   tiene anuncio, en tres bandas con los umbrales del plan:
     anuncio de poca competencia (≥ 0,8)  →  10 + p   primero, de más a menos segura
     anuncio intermedio                    →   2 + p   entre «media» y «baja» del nivel de siempre
     anuncio de mucha competencia (≤ 0,3)  → 0,5 + p   después de todo lo que tiene nivel
   Sin anuncio (otra modalidad, sin historial, sin presupuesto o un índice anterior) vale el nivel de
   siempre: baja 3 · media 2 · alta 1; sin base, 0 (el centinela: al final en los dos sentidos).
   Ordenar no esconde nada: en oportunidades el error caro es el falso negativo. */
function valorOrdenCompetencia(poca, nivel) {
  if (typeof poca === "number" && Number.isFinite(poca) && poca >= 0 && poca <= 1) {
    if (poca >= UMBRAL_POCA) return 10 + poca;
    if (poca <= UMBRAL_MUCHA) return 0.5 + poca;
    return 2 + poca;
  }
  return { baja: 3, media: 2, alta: 1 }[nivel] || 0;
}
const ORDEN_CAMPOS = {
  // con socio, su parte del valor esperado (`veParaOrden`); solo, el entero
  atractividad: (l, ctx) => (ctx.ve_orden != null ? ctx.ve_orden : ctx.ve) || 0,
  anticipo: (l) => l.anticipo_pct || 0,
  cuantia: (l) => l.cuantia_cop || 0,
  /* Competencia: el nivel de la ENTIDAD (histórico), no el `nivel_competencia`
     de la fila. Aquel sale de columnas EX-POST que SECOP II no publica mientras
     el proceso está abierto, así que en el corpus activo vale «baja» para todo y
     ordenar por él no ordenaba nada. Es el mismo campo que ya filtra
     `?competencia_entidad=` y el que pinta el badge, que es lo que README y
     CLAUDE.md decían que ordenaba aquí desde el principio. */
  /* «LAS MENOS PELEADAS» PONE PRIMERO LAS MENOS PELEADAS (9-nov-2026). El sentido normal es descendente y el campo
     valía baja 1 · media 2 · alta 3: la opción abría con la competencia ALTA, al revés de su nombre y de su concepto
     («Primero las entidades donde se presentan menos oferentes»). Reproducido con este campo y la cuenta del
     comparador: alta → media → baja → sin dato. Ahora la baja vale más; sin base sigue siendo 0, al final. */
  competencia: (l, ctx) => valorOrdenCompetencia(ctx.competencia_poca, ctx.competencia_nivel),
  /* sin presupuesto publicado el contrato esperado no existe (lib/probabilidad lo devuelve 0): −1 lo deja al final en
     los dos sentidos (revisión adversaria del 9-nov-2026: al revés abría con los que no publican valor). Con
     presupuesto, un 0 es un dato (opción de ganar nula) y se ordena como tal. */
  ve: (l, ctx) => (Number((l && (l.cuantia_cop ?? l.precio_base)) || 0) > 0 ? (ctx.ve || 0) : -1),
  p_ganar: (l, ctx) => ctx.p_ganar || 0,
  /* VE CONSERVADOR (A6, ago 2026): cuantía × cota INFERIOR de la banda de la
     probabilidad (`p_lo`). Ordena de modo que la incertidumbre PENALICE en vez
     de premiar: una entidad con 2 procesos y promedio 1 no puede subir por
     encima de una con 40 procesos y promedio 1,5. Sin banda (hash anterior al
     encogimiento) cae al VE de siempre — es una OPCIÓN, no el default. */
  ve_conservador: (l, ctx) => ctx.ve_conservador != null ? ctx.ve_conservador : (ctx.ve || 0),
  // legado: `puntaje_ponderado` ya no viaja en la respuesta (lo sustituyen
  // puertas/p_ganar/ve), pero el campo sigue existiendo en la fila y el orden
  // se conserva para no romper enlaces guardados
  puntaje: (l) => l.puntaje_ponderado || 0,
  /* Baja de mercado: MENOS descuento es MEJOR, porque se puede ofertar más
     cerca del presupuesto. El orden por defecto es descendente, así que el
     campo devuelve `100 − baja` para que la entidad que menos descuenta quede
     arriba. Y `sin_dato` vale −1, nunca 0: si valiera 0 se colaría en el primer
     puesto haciéndose pasar por «no descuenta nada», que es justo la confusión
     entre «no sé» y «cero» que este proyecto ya pagó una vez. */
  baja: (l, ctx) => (ctx.baja && ctx.baja.baja_mediana != null ? 100 - ctx.baja.baja_mediana : -1),
  /* Fase 8 · «Las que cierran antes»: menos días = más arriba. Sin fecha de
     cierre legible va al FINAL (−1e9), nunca disfrazado de «cierra hoy». */
  cierre: (l, ctx) => (ctx.dias_cierre == null ? -1e9 : -ctx.dias_cierre),
  /* Fase 8 · «Dónde me queda más»: margen estimado = techo competitivo − piso
     rentable (Fase 3), SOLO para procesos con costo calculado (un borrador de
     APU guardado con su costo directo). Sin costo → «Sin referencia» y al
     final: jamás se asume margen cero, y jamás se ordena por la cuantía
     haciéndola pasar por margen. */
  margen: (l, ctx) => (ctx.margen && ctx.margen.valor != null ? ctx.margen.valor : -1e18),
  /* «Lo que más deja»: ganancia estimada del contrato (lib/ganancia) PONDERADA
     por la opción de ganar. Se ordena por la ponderada y no por la del contrato
     porque es la que decide dónde poner el tiempo: un contrato enorme que se
     gana una vez de cada veinte deja menos, por intento, que uno mediano que se
     gana una de cada tres. Sin cifra va al final (−1e18), jamás con un cero que
     se leería como «no deja nada». */
  /* ⚠️ SOLO LAS QUE YA COSTEÓ (24-ago-2026) · ORDENABA LA OBRA AL REVÉS.
     Sin APU costeado, `lib/ganancia` cierra el costo por la IDENTIDAD del
     precio (CD = V / (1 + (A+I+U)/100)), así que `valor` se reduce
     algebraicamente a `V × k` con `k = U/(1+A+I+U) − τ`: una CONSTANTE que
     depende de la estructura que tecleó el usuario y del tipo de trabajo, no
     del proceso. Con la estructura de referencia (15/5/5) y la contribución
     del 5 %, `k = −1 %` para OBRA y `+…` para consultoría, de modo que la
     clave era negativa por construcción en toda la obra. Medido ejecutando el
     orden real: «Lo que más deja» ponía las tres interventorías por delante de
     TODA la obra, y dentro de la obra el reparto quedaba perfectamente
     invertido —$12.000 M el último, $120 M el primero—. Quien pide «lo que más
     deja» recibía lo que menos deja.
     La cifra informa si y solo si el costo está MEDIDO, así que este orden
     sigue la doctrina que `margen` ya aplica encima: solo entran los procesos
     con borrador costeado y el resto va al final SIN cifra, jamás con un cero
     ni con una clave derivada de la cuantía que se leería como una medición.
     Para «cuánto dinero hay en juego» ya está `ve` («Mayor contrato
     esperado»), que es otro orden y se llama distinto. */
  ganancia: (l, ctx) => {
    const g = ctx.ganancia;
    if (!g || g.valor == null || g.base !== "apu") return -1e18;
    return g.por_intento != null ? g.por_intento : g.valor;
  },
};
const ORDEN_DEFAULT = "atractividad";
const NIVELES_ENTIDAD = ["baja", "media", "alta", "sin_dato"];

const DEV = !process.env.VERCEL && process.env.NODE_ENV !== "production";
const logDev = (...a) => { if (DEV) console.log("[oportunidades]", ...a); };

/* Corpus deduplicado memoizado por instancia caliente (sello = last_sync). */
let _mem = { sello: null, filas: null };
/* Índice de competencia memoizado (sello = fecha de construcción + nº entidades):
   evita un HGETALL del hash completo en cada petición de una instancia caliente. */
let _memIndice = { sello: null, indice: null, meta: null };
/* Índice de BAJA de mercado, memoizado igual y por lo mismo: son tres HGETALL
   (uno por granularidad) que no hace falta repetir en cada petición. */
let _memBaja = { sello: null, indice: null, meta: null };

/* `medicion` es OPCIONAL: quien lo pasa recibe en él cuántos chunks se
   escanearon y si el corpus salió de la memoria de la instancia (la métrica
   que ARQUITECTURA_MULTITENANT §4.3 pide vigilar antes de optimizar el SCAN). */
/* EL SELLO DEL CORPUS: el mismo corpus mientras no cambien la última sincronización, la última carga completa ni el
   número de chunks (una compactación o una poda cambian el conteo). Una sola definición: la memoria de la instancia y
   el conteo guardado que lee el vigilante (`CLAVES.conteoCorpus`, `/api/diagnostico?solo=tamano`) la llaman. */
const selloCorpus = (meta, claves) => (meta && meta.last_sync ? `${meta.last_sync}|${meta.last_full}|${claves.length}` : null);
/* El conteo con su sello (1-nov-2026): el vigilante lo lee en vez de bajar el corpus. Es un atajo, no un dato del
   que dependa quien lee el corpus: si la escritura falla, la lectura sigue y el vigilante, sin conteo con el sello
   de hoy, lee el corpus entero como antes. */
async function guardarConteoCorpus(redis, sello, filas, chunks) {
  if (!sello || !Number.isInteger(filas)) return;
  try { await escribirJSON(redis, CLAVES.conteoCorpus, { sello, filas, chunks, medido: new Date().toISOString() }); }
  catch (e) { logDev(`no se pudo guardar el conteo del corpus: ${e && e.message}`); }
}
async function cargarCorpus(redis, meta, medicion) {
  // el SCAN corre siempre (1 comando barato); el sello incluye el nº de
  // chunks para que una compactación/poda concurrente (que cambia el conteo)
  // invalide una memoización tomada a mitad de la maniobra
  const claves = await redis.scan(CLAVES.patronChunks);
  if (medicion) { medicion.chunks = claves.length; medicion.instancia_caliente = false; medicion.ilegibles = 0; }
  if (!claves.length) return null;
  const sello = selloCorpus(meta, claves);
  if (sello && _mem.sello === sello && _mem.filas) {
    logDev(`corpus desde memoria caliente (${_mem.filas.length} filas)`);
    if (medicion) { medicion.instancia_caliente = true; medicion.ilegibles = _mem.ilegibles || 0; }
    return _mem.filas;
  }
  // `senales`: el dedup deriva de paso, sin coste, lo que solo existe ENTRE
  // versiones — nº de reescrituras y si el cierre se prorrogó. La prórroga es
  // la única señal de competencia observable ANTES del cierre (lib/probabilidad).
  // `ilegibles`: bloques dañados que se saltaron; con alguno, «no está en la lista» no se puede afirmar
  let ilegibles = 0;
  const filas = await leerChunksDedup(redis, claves, { senales: true, onCorrupto: () => { ilegibles++; } });
  if (medicion) medicion.ilegibles = ilegibles;
  if (sello) _mem = { sello, filas, ilegibles };
  await guardarConteoCorpus(redis, sello, filas.length, claves.length);
  logDev(`corpus leído de Redis: ${claves.length} chunks → ${filas.length} filas únicas`);
  return filas;
}

/* Índice de competencia por entidad. Si nunca se construyó (no se ha corrido
   /api/sync/historico), se devuelve vacío: todas las entidades quedan en
   "sin_dato" y la app sigue funcionando exactamente como antes.
   ---------------------------------------------------------------------------
   «NO SE PUDO LEER» NO ES «NO HAY» (23-sep-2026). Un fallo de la meta o del
   HGETALL se tragaba con un `catch` vacío: todas las filas salían «sin datos de
   cuántos compiten», con HTTP 200 y `indice_competencia` afirmando que el índice
   existía —lo mismo que ve el dueño cuando una entidad de verdad no tiene
   histórico—. Ahora el fallo viaja: `indice` es el centinela INDICE_NO_LEIDO
   (falso a propósito: ver lib/indice_competencia), `competenciaDe` responde
   `motivo: "no_se_leyo"` en cada fila, y `leido`/`error` suben a la respuesta.
   Tres reglas, y las tres las prueba la suite («unidad índice que no se pudo leer»):
   · el fallo NUNCA se memoiza: la petición siguiente vuelve a leer y se cura;
   · un hash VACÍO tampoco se memoiza —con la meta intacta, un hash borrado un
     instante se quedaba pegado a la memoria caliente hasta la siguiente
     reconstrucción—; releer un hash vacío cuesta un comando barato;
   · `_ultimaLecturaIndice` guarda cómo salió la última vez que ESTA instancia
     necesitó el índice (op=salud la repite, cero comandos). Un acierto de la
     memoria caliente también cuenta como lectura buena: si no, un fallo viejo
     se quedaría anunciado en una instancia que ya sirve bien. */
const { INDICE_NO_LEIDO } = require("../../indice_competencia.js");
let _ultimaLecturaIndice = null;
/* El texto del fallo viaja en respuestas públicas: pasa por el CENSO de secretos
   (lib/apu_ocr.tacharClave, el mismo del error de sincronización que publica
   op=salud) y se recorta. require DIFERIDO: el listado no carga el OCR.
   UNA sola regla para las salidas de error de Redis (27-sep-2026): op=baja la
   llama desde aquí (exportada abajo) en vez de devolver `e.message` crudo, que
   habría entregado el token de Upstash a quien tiene la llave del histórico si
   Upstash lo repitiera en su error. No vive en lib/redis porque la cadena de
   requires de lib/filtros alcanza lib/redis, y esa cadena no toca apu/ (cerca
   de la suite). */
const textoDeFallo = (e) => {
  const { tacharClave } = require("../../apu_ocr.js");
  return tacharClave(String((e && e.message) || e || "fallo sin mensaje")).slice(0, 160);
};

/* LA META SE RELEE AL TERMINAR UNA LECTURA EN FRÍO (27-sep-2026). Los dos
   índices se reconstruyen en una clave aparte, se renombran encima de la
   vigente (RENAME) y su meta nueva se escribe DESPUÉS. Leídos por partes
   (HSCAN, lib/redis.hgetallPorPartes), un RENAME a mitad de la lectura mezcla
   dos versiones del mismo hash, y la instancia guardaba esa mezcla con el sello
   de la meta VIEJA. Ahora, al terminar, se relee la meta: si el sello cambió
   por el camino, se repite la lectura UNA vez con la meta nueva, y solo se
   memoiza una lectura cuyo sello no cambió mientras se leía.
   Costo declarado: un GET más por lectura en frío (cero en caliente); en el
   caso raro, una lectura entera más. Lo que esto NO cierra: un RENAME a mitad
   de la lectura con la meta nueva todavía sin escribir no deja rastro en la
   meta; esa mezcla se sirve hasta que la meta llega (segundos, una vez por
   reconstrucción, de madrugada) y entonces el sello distinto obliga a releer. */
async function leerSellado(redis, meta, { leerMeta, selloDe, leer }) {
  // la meta viaja al lector: con almacén de archivos, el sello decide si la foto sirve (lib/foto_indice)
  let datos = await leer(redis, { meta });
  let despues;
  try { despues = await leerMeta(redis); } catch { return { datos, meta, memoizable: false }; }
  if (despues && selloDe(despues) === selloDe(meta)) return { datos, meta, memoizable: true };
  if (!despues) return { datos, meta, memoizable: false };   // la meta desapareció: no se guarda nada
  datos = await leer(redis, { meta: despues });
  let otra = null;
  try { otra = await leerMeta(redis); } catch { otra = null; }
  return { datos, meta: despues, memoizable: !!otra && selloDe(otra) === selloDe(despues) };
}
// los sellos son los de cada índice (una definición, que también lleva la foto del almacén)
const selloCompetencia = selloIndice;
const selloBaja = selloIndiceBaja;
/* ¿De dónde llegó la última lectura en frío? «almacen» (la foto, lib/foto_indice) o «redis», y
   por qué no de la foto. op=salud lo repite, cero comandos: es como se comprueba en producción
   que la foto está ahorrando el ancho de banda de Upstash. */
const fuenteDe = (nombre) => {
  const u = require("../../foto_indice.js").ultimaLectura(nombre);
  return u ? { fuente: u.fuente, motivo_fuente: u.motivo } : { fuente: null, motivo_fuente: null };
};
/* Un campo de una meta que puede faltar (meta null o versión anterior sin el
   campo): null, jamás `undefined` —que JSON tira y deja la clave sin decir nada—. */
const campoDe = (meta, k) => (meta && meta[k] != null ? meta[k] : null);
async function cargarIndice(redis) {
  const fallo = (e, meta) => {
    const error = textoDeFallo(e);
    _ultimaLecturaIndice = { ts: new Date().toISOString(), ok: false, campos: null, error, ...fuenteDe("competencia") };
    return { indice: INDICE_NO_LEIDO, meta, leido: false, error };
  };
  let meta = null;
  try { meta = await leerIndiceMeta(redis); } catch (e) { return fallo(e, null); }
  if (!meta) {
    _memIndice = { sello: null, indice: null, meta: null };
    _ultimaLecturaIndice = { ts: new Date().toISOString(), ok: true, campos: null, error: null };
    return { indice: null, meta: null, leido: true, error: null };
  }
  const sello = selloCompetencia(meta);
  if (_memIndice.sello === sello && _memIndice.indice) {
    const campos = Object.keys(_memIndice.indice).length;
    logDev(`índice desde memoria caliente (${campos} claves)`);
    _ultimaLecturaIndice = { ts: new Date().toISOString(), ok: true, campos, error: null, fuente: _memIndice.fuente, motivo_fuente: _memIndice.motivo_fuente };
    return { indice: _memIndice.indice, meta, leido: true, error: null };
  }
  let indice, memoizable;
  try {
    ({ datos: indice, meta, memoizable } = await leerSellado(redis, meta, { leerMeta: leerIndiceMeta, selloDe: selloCompetencia, leer: leerIndice }));
  } catch (e) { return fallo(e, meta); }
  const campos = Object.keys(indice).length;
  const fuente = fuenteDe("competencia");
  _memIndice = campos && memoizable ? { sello: selloCompetencia(meta), indice, meta, ...fuente } : { sello: null, indice: null, meta: null };
  _ultimaLecturaIndice = { ts: new Date().toISOString(), ok: true, campos, error: null, ...fuente };
  logDev(`índice leído (${fuente.fuente || "redis"}): ${campos} claves`);
  return { indice, meta, leido: true, error: null };
}

/* Índice de baja de mercado. Mismo contrato que el de competencia: si no se ha
   construido, se devuelve vacío y todas las entidades quedan en "sin_dato" —
   la app sigue funcionando exactamente igual, solo sin el badge de baja.
   El MISMO catch mudo que el de competencia (23-sep-2026): un fallo de lectura
   ya no se confunde con «no construido». No se memoiza (la siguiente petición
   relee) y `leido`/`error` suben a `indice_baja` de la respuesta. Y el índice
   viaja como el MISMO centinela INDICE_NO_LEIDO: `bajaDeMercado` responde
   `motivo: "no_se_leyo"` con el conteo en null en cada fila, y la ganancia no
   presupone el presupuesto oficial como precio (lib/indice_baja.SIN_LECTURA_BAJA).
   Los demás lectores del índice (segmento, departamento, encogimiento) lo
   tratan como falso: no pintan nada, que es lo cierto. */
/* `_ultimaLecturaIndiceBaja` es el hermano de `_ultimaLecturaIndice` (26-sep-2026):
   op=salud decía `ok:true` con la baja sin leerse en producción porque solo
   miraba la competencia. Misma forma ({ts, ok, campos, error}), cero comandos,
   y un acierto de la memoria caliente cuenta como lectura buena. `campos` son
   las entidades del nivel «entidad» (el que se enseña), null sin índice. */
let _ultimaLecturaIndiceBaja = null;
const anotarLecturaBaja = (ok, campos, error, fuente = fuenteDe("baja")) => {
  _ultimaLecturaIndiceBaja = { ts: new Date().toISOString(), ok, campos, error, ...fuente };
};
async function cargarIndiceBaja(redis) {
  const fallo = (e, meta) => {
    const error = textoDeFallo(e);
    anotarLecturaBaja(false, null, error);
    return { indice: INDICE_NO_LEIDO, meta, leido: false, error };
  };
  let meta = null;
  try { meta = await leerIndiceBajaMeta(redis); } catch (e) { return fallo(e, null); }
  if (!meta) {
    _memBaja = { sello: null, indice: null, meta: null };
    anotarLecturaBaja(true, null, null);
    return { indice: null, meta: null, leido: true, error: null };
  }
  const sello = selloBaja(meta);
  if (_memBaja.sello === sello && _memBaja.indice) {
    anotarLecturaBaja(true, Object.keys(_memBaja.indice.entidad || {}).length, null, { fuente: _memBaja.fuente, motivo_fuente: _memBaja.motivo_fuente });
    return { indice: _memBaja.indice, meta, leido: true, error: null };
  }
  let indice, memoizable;
  try {
    ({ datos: indice, meta, memoizable } = await leerSellado(redis, meta, { leerMeta: leerIndiceBajaMeta, selloDe: selloBaja, leer: leerIndiceBaja }));
  } catch (e) { return fallo(e, meta); }
  const fuente = fuenteDe("baja");
  _memBaja = memoizable ? { sello: selloBaja(meta), indice, meta, ...fuente } : { sello: null, indice: null, meta: null };
  anotarLecturaBaja(true, Object.keys((indice && indice.entidad) || {}).length, null, fuente);
  logDev(`índice de baja leído (${fuente.fuente || "redis"}): ${indice ? Object.keys(indice.entidad || {}).length : 0} entidades`);
  return { indice, meta, leido: true, error: null };
}

/* Conocimiento aprendido del corpus histórico: equivalencias funcionales entre
   clases UNSPSC y vocabulario distintivo por familia. Los dos son OPCIONALES —
   sin backfill histórico no existen y la cascada simplemente no dispara esas
   dos capas. Memoizado por instancia caliente contra el sello de su meta.
   Dos GET por instancia fría, cero por petición caliente. */
let _memConocimiento = { sello: null, conocimiento: null, meta: null };
async function cargarConocimiento(redis) {
  let metaEq = null;
  try { metaEq = await leerEquivalenciasMeta(redis); } catch { /* opcional */ }
  let metaVoc = null;
  try { metaVoc = await leerJSON(redis, CLAVES.vocabularioMeta); } catch { /* opcional */ }
  const sello = `${(metaEq && metaEq.construido) || "-"}|${(metaVoc && metaVoc.construido) || "-"}`;
  if (_memConocimiento.sello === sello && _memConocimiento.conocimiento) {
    return { conocimiento: _memConocimiento.conocimiento, meta: _memConocimiento.meta };
  }
  let equivalencias = null, vocabRedis = null;
  if (metaEq && !metaEq.vacio) {
    try { equivalencias = await leerEquivalencias(redis); } catch { /* opcional */ }
  }
  if (metaVoc) {
    try { vocabRedis = await leerJSONComprimido(redis, CLAVES.vocabulario); } catch { /* opcional */ }
  }
  const vocabulario = vocabularioActivo(vocabRedis); // cae a la semilla del repo
  const conocimiento = { equivalencias, vocabulario };
  const meta = {
    equivalencias: metaEq
      ? { construido: metaEq.construido, clases_con_equivalente: metaEq.clases_con_equivalente || 0, pares: metaEq.pares || 0 }
      : null,
    vocabulario: { fuente: vocabulario.fuente, familias: vocabulario.indice.size, derivadas_del_historico: vocabulario.derivadas },
  };
  _memConocimiento = { sello, conocimiento, meta };
  logDev(`conocimiento: equivalencias=${equivalencias ? Object.keys(equivalencias).length : 0} vocabulario=${vocabulario.fuente}/${vocabulario.indice.size}`);
  return { conocimiento, meta };
}

/* Dispara la sincronización en segundo plano (mejor esfuerzo; la web también
   reintenta por su cuenta al recibir el 503). Si hay meta de una carga previa
   pero cero chunks, la caché quedó inconsistente → recarga full, no delta. */
/* Borradores de APU del perfil y la baja máxima por proceso viven en
   lib/baja_maxima (los comparte la vista `probabilidad` del desglose). */

async function dispararSync(req, modo) {
  try {
    // el pase del muro de Vercel, el Bearer del cron y la anotación de cómo le fue: lib/autollamada
    await require("../../autollamada.js").autoLlamar(req, `/api/procesos?op=sync&modo=${modo}`, { origen: "listado" });
  } catch { /* la web reintenta */ }
}

/* La última medición del listado servida por ESTA instancia (op=salud la
   repite sin gastar un comando; null si la instancia aún no sirvió ninguna). */
let _ultimaMedicion = null;

module.exports = async function handler(req, res) {
  const q = req.query || {};
  const t0 = Date.now();
  res.setHeader("Cache-Control", "no-store");

  /* PROTEGIDO con el mismo HISTORICO_TOKEN que el resto de endpoints con datos
     sensibles (lib/auth). Va ANTES que cualquier otra comprobación: sin token
     no se confirma ni se niega nada, ni siquiera qué perfiles existen.
     Por qué: cada resultado lleva `rup` con k_cop, crpc_cop, tope_cop y
     co_estimado, que se derivan del patrimonio, la utilidad operacional y la
     liquidez de una PERSONA NATURAL identificada por nombre completo
     (lib/perfiles). La clave 231105 de public/app.js es una barrera de
     cortesía en el cliente: no protege la API, y quien conociera la ruta veía
     esas cifras sin credencial alguna. */
  /* EL TOKEN ES OPCIONAL AQUÍ (ago 2026), y solo aquí. Los clientes entran por
     la web pública y lo único que necesitan es ver a qué presentarse; exigirles
     una credencial convertía la herramienta en inservible para ellos. Lo que NO
     puede salir sin credencial son las cifras del perfil, así que:

       sin token   → se sirve todo, con las finanzas redactadas (lib/publico)
       con token   → se sirve todo, con las finanzas

     Un token PRESENTE pero inválido responde 401 en vez de degradar en
     silencio: quien se molestó en mandarlo tiene que enterarse de que está mal
     —normalmente es un error de copiado— y no quedarse creyendo que su
     despliegue sirve las finanzas cuando no lo hace.

     El resto de endpoints NO cambia: /api/diagnostico, /api/resumen,
     /api/competencia-detalle, /api/admin/rup y /api/sync/historico siguen
     exigiendo el token, porque exponen el corpus, el panel o la escritura. */
  const tokenPresente = hayCredencial(req, q);   // la llave o la cookie de sesión del dueño
  let conFinanzas = false;
  if (tokenPresente) {
    const permiso = await autorizarToken(req, q);
    if (!permiso.ok) {
      return res.status(permiso.status).json({
        ok: false, error: permiso.error,
        ...(permiso.como_autenticar ? { como_autenticar: permiso.como_autenticar } : {}),
      });
    }
    conFinanzas = true;
  }

  /* Aquí solo se valida el FORMATO del perfil (alias, fijo, `rup_…`, `cons_…`):
     un id malformado es un 400 como cualquier perfil inexistente, no un viaje
     a Redis. La carga contra Redis va más adelante, cuando ya hay cliente. */
  const idPerfil = validarIdPerfil(q.perfil);
  if (!idPerfil.ok) return res.status(idPerfil.status).json({ ok: false, error: idPerfil.error });
  const perfil = idPerfil.perfil;
  /* la base desde la que se mide la zona es del PERFIL (lib/perfil_resolver):
     Bogotá/Ibagué solo para los del dueño; un RUP subido o un consorcio a la
     medida no la tienen y su distancia viaja declarada «sin calcular» */
  const baseZona = baseDelPerfil(perfil);
  if (!hayCredenciales()) {
    return res.status(503).json({ ok: false, error: "Faltan credenciales de Upstash Redis en el despliegue." });
  }

  const redis = crearRedis({});
  let meta, progresoSync = null, filas, indice = null, indiceMeta = null, indiceBaja = null, indiceBajaMeta = null, conocimiento = {}, conocimientoMeta = null;
  // ¿se pudieron LEER los dos índices? (un fallo ya no se disfraza de «no construido»)
  let lecturaComp = { leido: true, error: null }, lecturaBaja = { leido: true, error: null };
  const medicionCorpus = {};
  try {
    // el RUP que el dueño haya cargado (POST /api/admin/rup) manda sobre los
    // datos del repositorio. Es UN GET del sello: solo si cambió se baja la
    // configuración entera. Va antes de evaluar nada — si no, esta petición
    // juzgaría con el RUP anterior y el «efecto inmediato» sería mentira.
    await recargarPerfiles(redis);
    /* el perfil dinámico y el consorcio se releen en CADA petición (un GET de
       un valor pequeño): así re-subir un RUP tiene efecto inmediato y un perfil
       caducado deja de servirse ya — con un 404 que dice qué hacer, no con
       una lista vacía inexplicable. */
    const cargado = await cargarPerfilResuelto(redis, idPerfil);
    if (!cargado.ok) return res.status(cargado.status).json({ ok: false, perfil_caducado: true, error: cargado.error });
    // meta y progreso en UN comando: el progreso solo sirve para decir si el
    // sync respondería «al día» (remate B3b-H1) y no puede costar un GET más
    [meta, progresoSync] = await leerVariosJSON(redis, [CLAVES.meta, CLAVES.progreso]);
    filas = await cargarCorpus(redis, meta, medicionCorpus);
    if (filas) {
      ({ indice, meta: indiceMeta, ...lecturaComp } = await cargarIndice(redis));
      ({ indice: indiceBaja, meta: indiceBajaMeta, ...lecturaBaja } = await cargarIndiceBaja(redis));
      ({ conocimiento, meta: conocimientoMeta } = await cargarConocimiento(redis));
    }
  } catch (e) {
    return res.status(502).json({ ok: false, error: `Redis: ${e.message}` });
  }
  /* Borradores de APU del perfil (SCAN + MGET, unos pocos comandos): SOLO CON
     TOKEN —de ahí sale la baja máxima que el dueño soporta en cada proceso
     (A4: `b_max` del APU manda sobre la declarada)—. Sin credencial no se leen
     siquiera: además de las cifras, el conjunto de borradores revela EN QUÉ
     procesos está trabajando el dueño. `ordenar_por=margen` sin token queda
     inerte más abajo. Un fallo de lectura deja `costos` en null: la lista
     sirve igual, sin b_max del APU. */
  let costos = null;
  if (filas && conFinanzas) {
    try { costos = await cargarCostosPorProceso(redis, perfil); } catch { costos = null; }
  }

  if (!filas) {
    await dispararSync(req, meta && meta.last_full ? "full" : "auto");
    return res.status(503).json({
      ok: false,
      error: "Datos no disponibles. Sincronización iniciada. Intente en unos minutos.",
      sincronizando: true,
    });
  }

  /* competencia histórica de la entidad, memoizada por fila dentro de la
     petición (el orden consulta el nivel n·log n veces) */
  const _comp = new Map();
  const compDe = (l) => {
    let c = _comp.get(l);
    if (!c) { c = competenciaDe(indice, l, { comprobacion: indiceMeta && indiceMeta.comprobacion }); _comp.set(l, c); }
    return c;
  };

  /* baja de mercado de la entidad, memoizada igual: el orden `?ordenar_por=baja`
     la consulta n·log n veces */
  const _baja = new Map();
  const bajaDe = (l) => {
    let b = _baja.get(l);
    if (!b) { b = bajaDeMercado(indiceBaja, l); _baja.set(l, b); }
    return b;
  };

  /* ---------- filtros ---------- */
  const anticipoMin = q.anticipo_min !== undefined ? parseFloat(q.anticipo_min) : ANTICIPO_MIN_DEFAULT;
  /* `?baja_max=` (A4): baja máxima en % que el dueño puede aceptar sin perder
     plata. Opcional; un valor ilegible o negativo es INERTE (null), nunca 400 —
     un enlace guardado no puede vaciar la lista. */
  const bajaMaxCrudo = q.baja_max !== undefined && q.baja_max !== "" ? parseFloat(q.baja_max) : NaN;
  /* SOLO CON CREDENCIAL: la mediana de baja de la entidad es la cifra que
     `lib/publico` tapa, y un cliente sin token que pudiera mover `baja_max` y
     mirar dónde empieza a caer `p` la bisecaría en veinte peticiones. Sin token
     el parámetro es inerte y `baja_max_ignorada` lo dice. */
  const bajaMax = conFinanzas && Number.isFinite(bajaMaxCrudo) && bajaMaxCrudo >= 0 && bajaMaxCrudo <= 100
    ? bajaMaxCrudo : null;
  const bajaMaxIgnorada = !conFinanzas && Number.isFinite(bajaMaxCrudo);
  /* `?administracion_pct=` `?imprevistos_pct=` `?utilidad_pct=`
     `?contribucion_en_administracion=1` — LA ESTRUCTURA DE PRECIO QUE EL USUARIO
     DECLARA en el detalle de «lo que deja este contrato». Misma doctrina que
     `?baja_max=`: solo con credencial (son las cifras del negocio del dueño) y
     un valor ilegible o fuera de [0, 100] es INERTE, jamás un 400 — un enlace
     guardado no puede vaciarle la lista a nadie.
     Viajan por la URL y no por una clave nueva de Redis a propósito: así la
     cuenta que el usuario acaba de ajustar en el detalle y la que ORDENA la
     lista son la misma, calculada en un solo sitio. Guardarlas en el servidor
     habría creado un segundo estado que se desincroniza con el del navegador. */
  const pctDeclarado = (v) => {
    if (v === undefined || v === "") return null;
    const n = parseFloat(v);
    return conFinanzas && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
  };
  const aiuDeclarado = {
    administracion_pct: pctDeclarado(q.administracion_pct),
    imprevistos_pct: pctDeclarado(q.imprevistos_pct),
    utilidad_pct: pctDeclarado(q.utilidad_pct),
  };
  const hayAiuDeclarado = Object.values(aiuDeclarado).some((v) => v != null);
  /* «Declarada» significa que RESPONDIÓ, no que respondiera que sí: es la misma
     distinción «sin dato vs cero» de todo el repositorio, y aquí decide si la
     tarjeta puede AFIRMAR una pérdida o tiene que decir «depende». */
  const contribEnAdmin = conFinanzas && (q.contribucion_en_administracion === "1" || q.contribucion_en_administracion === "true");
  const contribDeclarada = conFinanzas && q.contribucion_en_administracion !== undefined && q.contribucion_en_administracion !== "";
  const fCuantia = ["bajo", "medio", "alto"].includes(q.cuantia_rango) ? q.cuantia_rango : null;
  const fEntidad = NIVELES_ENTIDAD.includes(q.competencia_entidad) ? q.competencia_entidad : null;
  /* Lista blanca en las DOS direcciones: `?ubicacion_valida=zzz` (o «TRUE», o
     un «si» de un enlace viejo) se leía como `false` = «fuera de mi zona» y
     escondía filas sin ficha ni aviso (1-sep-2026). Lo desconocido es inerte. */
  const vUbicacion = String(q.ubicacion_valida ?? "").toLowerCase();
  const fUbicacion = ["true", "1"].includes(vUbicacion) ? true : ["false", "0"].includes(vUbicacion) ? false : null;
  // ?zona=facil → solo zonas de fácil acceso (cerca de la base o de un
  // aeropuerto, sin difícil acceso ni alertas). Cualquier otro valor es inerte:
  // un enlace guardado con un valor viejo no puede vaciarle la lista a nadie.
  const fZonaFacil = q.zona === "facil";
  const soloAbiertas = q.incluir_cerradas !== "1";
  // ?match=clase|familia|equivalente|texto → ver solo los de esa solidez
  const fTier = ["clase", "familia", "equivalente", "texto"].includes(q.match) ? q.match : null;
  /* Toggle «Incluir procesos sin código UNSPSC» (apagado por defecto). Sin él,
     un proceso rescatado SOLO por el objeto tiene que llegar a pertinencia
     VERDE para verse: sin código del RUP y sin vocabulario claro de obra no
     hay evidencia de nada (en el corpus real esa ruta metía software, equipos
     y servicios de salud). Ver lib/filtros.evaluarObjeto. */
  const opciones = { incluirTextoDebil: ["1", "true"].includes(String(q.incluir_sin_unspsc)) };
  /* ?solo_viables=false → enseña también lo que NO pasa las puertas, atenuado y
     con el motivo. Encendido por defecto: la lista es para decidir, y un
     proceso que no se puede tomar estorba más de lo que informa. */
  const soloViables = !["0", "false", "no"].includes(String(q.solo_viables || "").toLowerCase());

  /* ---------- LA CASCADA (una sola implementación, en lib/filtros) ----------
     Modalidad → estado → objeto → capacidad K → tope → anticipo. Vive en
     lib/filtros.filtrarProcesosVisibles y la llaman TAMBIÉN /api/resumen: si
     estuviera escrita aquí, el panel tendría que copiarla y las dos copias
     divergirían a la primera corrección que se aplicara solo a una.
     El veredicto de cada fila vuelve memoizado (`veredictos`): el filtro lo
     necesita para decidir y la tarjeta para pintarse; calcularlo dos veces
     duplicaría el trabajo caro de la cascada. */
  const { visibles, veredictos, noViables, conSocio, misma_obra: mismaObra, otrasVersiones } = filtrarProcesosVisibles(filas, perfil, conocimiento, {
    soloAbiertas, anticipoMin, incluirTextoDebil: opciones.incluirTextoDebil,
    retenerNoViables: !soloViables,
  });
  const rupDe = (l) => veredictos.get(l) || evaluarRup(l, perfil, conocimiento, opciones);
  /* El consejo de socio solo tiene sentido para el perfil del DUEÑO: a un
     proponente plural no se le pregunta con quién se asocia, y un perfil de
     onboarding (`rup_…`) no tiene socios que ofrecerle. */
  const socioAplica = perfil === ID_DUENO && CANDIDATOS_CONSORCIO.length > 0;
  /* Qué socio rescató esta fila. Lo decidió la CASCADA, que es quien puede
     hacerlo una sola vez para el listado, el panel y el conteo del pulso. */
  const alcanzaConSocio = (l) => (conSocio && conSocio.get(l)) || null;

  /* ---------- LAS CUATRO PUERTAS, P(ganar) y VALOR ESPERADO ----------
     Sustituyen al `puntaje_ponderado` como criterio de decisión (lib/puertas,
     lib/probabilidad, docs/ATRACTIVIDAD.md). Se calculan AQUÍ y no en la
     ingesta: dependen del perfil consultado y de los datos derivados del
     histórico, así que sellarlos en el chunk daba el mismo orden a los tres
     perfiles y hasta 30 días de deriva hasta la siguiente full.
     Los dos índices auxiliares se derivan del corpus que ya está en memoria:
     cero comandos de Redis, una pasada cada uno. */
  const promediosDepto = promediosPorDepartamento(filas, compDe);
  const colisiones = indiceColisionCierres(filas);
  /* Piso/techo del proceso con el APU guardado (lib/apu/piso_techo, la MISMA
     función del panel), memoizado por fila: lo consumen el orden por margen y
     la baja máxima del factor de precio. Sin borrador con costo, null. */
  const _pt = new Map();
  const pisoTechoDe = (l) => {
    if (_pt.has(l)) return _pt.get(l);
    const r = pisoTechoDeBorrador(l, costos, { baja: bajaDe(l), competencia: compDe(l) });
    _pt.set(l, r);
    return r;
  };
  /* Baja máxima que el dueño soporta en ESTE proceso (lib/baja_maxima): del
     APU guardado si lo hay, si no la declarada por `?baja_max=`; sin ninguna,
     null ⇒ factor de precio neutro. Reutiliza el piso/techo memoizado. */
  const bajaMaximaDe = (l) => bajaMaximaDesdePisoTecho(l, pisoTechoDe(l), bajaMax);
  const _eval = new Map(); // memo por fila dentro de la petición
  const evalDe = (l) => {
    let e = _eval.get(l);
    if (e) return e;
    const competencia = compDe(l);
    const baja = bajaDe(l);
    const bmax = bajaMaximaDe(l);
    const depto = String(l.departamento_entidad || "").trim().toUpperCase();
    const clave = claveColision(l);
    const detalle = estimarPDetalle(l, {
      competencia,
      baja,
      promedio_departamento: depto ? promediosDepto.get(depto) : null,
      colision_cierres: clave ? (colisiones.get(clave) || 0) : 0,
      /* A4: la baja máxima que el dueño soporta — del APU guardado de este
         proceso si lo hay, si no la DECLARADA (`?baja_max=`). Sin ninguna, el
         factor de precio es neutro: penalizar por no saber sería inventar. */
      baja_maxima_pct: bmax.valor,
      baja_maxima_origen: bmax.origen,
      /* §3.3: para el factor de precio la mediana de la celda va ENCOGIDA hacia
         la referencia de su modalidad (lib/indice_baja.encogerBaja); la tarjeta
         sigue enseñando la mediana medida (`baja`). Sin meta con encogimiento,
         la misma baja con peso 1. */
      baja_para_precio: encogerBaja(baja, indiceBajaMeta),
      // A7: el factor de colisión sale de la medición del índice (respaldo 1,15 sin ella)
      colision_medida: indiceMeta && indiceMeta.colision ? indiceMeta.colision : null,
      prorroga_medida: indiceMeta && indiceMeta.prorroga ? indiceMeta.prorroga : null,
    });
    const puertas = evaluarPuertas(l, perfil, {
      rup: rupDe(l), competencia, conocimiento, incluirTextoDebil: opciones.incluirTextoDebil,
    });
    e = {
      puertas, p_ganar: detalle.p, p_ganar_detalle: detalle, ve: valorEsperado(l, detalle.p), baja,
      // cota inferior del VE (A6): solo cuando hay banda; null, jamás 0
      ve_conservador: detalle.p_lo != null ? valorEsperado(l, detalle.p_lo) : null,
      baja_maxima: bmax,
      // el nivel de la entidad viaja en el contexto porque `?ordenar_por=competencia`
      // ordena por él (y no por el `nivel_competencia` de la fila, que es ex-post)
      competencia_nivel: (competencia && competencia.nivel) || "sin_dato",
      // el anuncio por modalidad y tamaño (PLAN_X20, tanda 1); null sin él, jamás 0
      competencia_poca: competencia && competencia.por_tamano ? competencia.por_tamano.poca_anunciada : null,
      /* accesibilidad de la zona (lib/accesibilidad): corre al SERVIR — afinar
         la tabla tiene efecto inmediato, sin full. Alimenta la cubeta del
         orden por defecto, el filtro `?zona=facil` y el chip de la tarjeta. */
      zona: evaluarZona(l, baseZona),
    };
    _eval.set(l, e);
    return e;
  };

  /* EL VEREDICTO DE SOCIO, UNA VEZ POR FILA (27-oct-2026): lo leen el rescate por la
     caja, el orden, el conteo y la tarjeta. Calcularlo en cada sitio sería cuatro veces
     el trabajo y, a la primera corrección, cuatro respuestas distintas. */
  const _socio = new Map();
  const socioDe = (l) => {
    if (!socioAplica) return null;
    if (_socio.has(l)) return _socio.get(l);
    const v = socioPorProceso({
      fila: l, base: perfil, candidatos: CANDIDATOS_CONSORCIO,
      ctx: { rup: rupDe(l), puertas: evalDe(l).puertas, conocimiento, competencia: compDe(l), incluirTextoDebil: opciones.incluirTextoDebil },
    });
    _socio.set(l, v);
    return v;
  };
  /* el rescate por la caja (`rescatePorCaja`, arriba): el recomendador solo corre en
     las filas que únicamente deja fuera la caja */
  const rescatadaPorCaja = (l) => socioAplica && soloFallaLaCaja(evalDe(l).puertas) && rescatePorCaja(evalDe(l).puertas, socioDe(l));
  /* EL VEREDICTO QUE DECIDE EL ORDEN Y EL CONTEO ES EL DE LA TARJETA, en TODA fila que el
     dueño no toma solo (revisión adversaria, 27-oct-2026). Limitarlo a las que rescató la
     cascada o a las que solo deja fuera la caja contaba «sin socio» filas cuya tarjeta decía
     «Con PRODIAC se acerca» (con «solo_viables» apagado, que es lo que pide la pantalla).
     Y la que pasa las cuatro puertas pero supera su tope estratégico tampoco la toma solo:
     las puertas no miran el tope y la cascada sí (`rup.dentro_de_tope`); el recomendador le
     busca socio, y el conteo la contaba «solo». Medido en la lista de producción del 27-oct:
     36 filas de 762 no pasan, a 6,3 ms por fila. */
  const necesitaSocio = (l) => !evalDe(l).puertas.pasa_todas || rupDe(l).dentro_de_tope === false;
  const veredictoDeOrden = (l) => (socioAplica && necesitaSocio(l) ? socioDe(l) : null);

  /* ---------- estrechamiento por lo que ELIGE quien consulta ----------
     Estos filtros NO son parte del juicio: son la pantalla del dueño. Por eso
     van aquí y no dentro de la cascada compartida — si entraran allí,
     `totales.visibles` del panel dependería de lo que hubiera marcado en los
     desplegables. Todos son conjunciones, así que el orden no altera el
     resultado. */
  const estrecha = (l) => {
    if (fCuantia && l.cuantia_rango !== fCuantia) return false;
    if (fUbicacion !== null && l.ubicacion_valida !== fUbicacion) return false;
    if (fEntidad && compDe(l).nivel !== fEntidad) return false;
    if (fTier && (rupDe(l).tier || "ninguno") !== fTier) return false;
    /* `zona=facil` retira lo lejano, lo de difícil acceso y lo de orden
       público por verificar (puntos < 2). El «sin dato» tiene puntos 2 y se
       QUEDA: no saber dónde es la obra no puede excluirla (R1). El filtro es
       OPT-IN: por defecto la zona solo ordena y etiqueta, jamás esconde. */
    if (fZonaFacil && evaluarZona(l, baseZona).puntos < 2) return false;
    return true;
  };

  let lista = visibles.filter(estrecha);
  /* La caja (P3) es una puerta NUEVA: la cascada compartida no la conoce, así
     que un proceso que pasa objeto, K y tope puede seguir siendo inviable por
     no poder financiarlo. Con `solo_viables` encendido se retira aquí; apagado,
     se conserva y se marca — junto con los que la cascada apartó por RUP o por
     capacidad, que vuelven desde `noViables`. */
  if (soloViables) {
    /* UN PROCESO QUE SE ALCANZA CON SOCIO NO SE ESCONDE (11-sep-2026, encargo
       del dueño). Antes se retiraba todo lo que el dueño solo no pasaba, y ahí
       se iban justamente las obras para las que existe un consorcio. Ahora se
       queda lo que pasa solo Y lo que pasa con alguna de sus combinaciones; la
       tarjeta dice con cuál. Lo que no alcanza NI con socio sigue fuera: eso no
       es esconder, es no ofrecer lo que no se puede tomar. */
    lista = lista.filter((l) => evalDe(l).puertas.pasa_todas || !!alcanzaConSocio(l) || rescatadaPorCaja(l));
  } else {
    lista = lista.concat(noViables.map((n) => n.fila).filter(estrecha));
  }

  /* LO QUE USTED QUITÓ CON «NO ES OBRA» (6-nov-2026, lib/handlers/perfil/no_es_obra): es la pantalla del dueño,
     no el juicio, así que va aquí, después de la cascada y de las puertas, y antes de los siete filtros (la base de
     «23 de 312» ya va sin ellos). Nunca en silencio: `quitados_por_usted` dice cuántos de esta lista quitó, y con
     `ver_quitados=1` vuelven, marcados, para devolverlos. Si no se puede leer lo guardado, no se quita nada. */
  const verQuitados = ["1", "true", "si"].includes(String(q.ver_quitados || "").toLowerCase());
  let quitadosPorUsted = 0;
  try {
    const NoEsObra = require("../perfil/no_es_obra.js");
    const { esQuitado, tamano } = NoEsObra.indice(await NoEsObra.leerQuitados(redis, perfil));
    if (tamano > 0) {
      const marcados = new Set(lista.filter(esQuitado));
      quitadosPorUsted = marcados.size;
      lista = verQuitados ? lista.map((l) => (marcados.has(l) ? { ...l, quitado_por_usted: true } : l)) : lista.filter((l) => !marcados.has(l));
    }
  } catch (e) {
    logDev(`no-es-obra: no se pudo leer lo quitado (${e && e.message}); la lista sale entera`);
  }

  /* ---------- LOS SIETE FILTROS (Fase 8) ----------
     Corren sobre la lista que ya pasó la cascada, las puertas y los filtros
     de siempre: `totalSinFiltros` es esa base y `total` lo que queda tras lo
     que eligió el usuario — el contador «23 de 312» sale de aquí. Con cero
     resultados se prueba quitar cada filtro y se dice cuál recupera más y
     cuántos (contados de verdad). Las facetas se cuentan sobre la BASE para
     que el navegador pinte «Obra (312)» y no ofrezca opciones vacías. */
  const estadoFiltros = Filtros.leerEstado(q);
  const ahora = Date.now();
  /* PELDAÑO 1 DE LA MANIFESTACIÓN: las fechas límite REALES leídas de pliegos
     (`manifestacion:cronograma`, escritas por /api/pliego?op=cronograma). UN
     comando, y solo si el corpus trae alguna de menor cuantía — en un listado
     sin manifestaciones sería una lectura que no cambia nada. Con la fecha del
     pliego la tarjeta dice el día exacto en vez de la ventana calculada; sin
     ella todo sigue exactamente igual que antes. */
  const Manif = require("../../manifestacion.js");
  const fechasCronograma = lista.some((l) => Manif.exigeManifestacion(l))
    ? await Manif.leerFechasCronograma(redis) : {};
  const clasificar = FiltrosLista.crearClasificador({ rupDe, ahora, fechasCronograma });
  const base = lista;
  const totalSinFiltros = base.length;
  lista = FiltrosLista.aplicar(base, estadoFiltros, clasificar);
  /* `totalPorDefecto` = la base con SOLO los filtros por defecto (suministro
     apagado): es la N que enseña el pulso y la que la lista tiene al abrirse
     sin tocar nada. «126 de 827» decía una base que nadie ve; «126 de 771» es
     la lista contra la que el usuario acaba de filtrar. */
  const totalPorDefecto = FiltrosLista.aplicar(base, Filtros.leerEstado({}), clasificar).length;
  const filtrosAplicados = Filtros.fichas(estadoFiltros);
  const sugerencia = lista.length === 0 && filtrosAplicados.length ? FiltrosLista.sugerirAflojar(base, estadoFiltros, clasificar) : null;
  const facetas = FiltrosLista.facetas(base, clasificar);

  /* ---------- orden ---------- */
  /* `ordenar_por=margen` SOLO CON CREDENCIAL, por el mismo motivo que
     `?baja_max=`: su cifra (`margen_estimado`) lleva dentro el piso rentable
     —derivado del costo directo del APU guardado del dueño— y el techo
     competitivo, del que se despeja EXACTA la mediana de baja de la entidad
     que `lib/publico` acaba de tapar en la misma respuesta. Sin token el orden
     es INERTE (cae al default) y `margen_ignorado` lo dice: un enlace guardado
     no puede vaciar la lista ni quedarse mudo. */
  const margenIgnorado = !conFinanzas && q.ordenar_por === "margen";
  /* Y `ganancia` es su hermano (1-sep-2026): sin credencial `gananciaDe` da null
     en TODAS las filas, el comparador caía al desempate por VE y la respuesta
     seguía diciendo `ordenado_por: "ganancia"` — un orden que no existía, mudo. */
  const gananciaIgnorada = !conFinanzas && q.ordenar_por === "ganancia";
  const ordenarPor = !margenIgnorado && !gananciaIgnorada && Object.prototype.hasOwnProperty.call(ORDEN_CAMPOS, q.ordenar_por)
    ? q.ordenar_por : ORDEN_DEFAULT;
  const campo = ORDEN_CAMPOS[ordenarPor];
  const dir = q.orden === "asc" ? 1 : -1;
  /* Margen estimado (solo con `ordenar_por=margen`): techo competitivo − piso
     rentable, con la MISMA función pura del panel Piso/Techo (lib/apu/
     piso_techo) sobre el costo directo del borrador guardado y la baja de la
     entidad. Nada de esto se recalcula: es la Fase 3 aplicada a la lista. */
  const margenDe = (l) => {
    if (!costos) return null;
    const r = pisoTechoDe(l);
    if (!r) {
      return { valor: null, piso: null, techo: null, motivo: "Sin referencia — todavía no ha calculado el costo de este proceso en Precios." };
    }
    const c = r.borrador, pt = r.pt;
    /* administración por tiempo (10-nov-2026): la A la deriva Precios con sus parámetros y aquí no se repite esa cuenta
       (lib/baja_maxima.pisoTechoDeBorrador); se dice por qué no hay margen en vez de un «sin techo» que no es la causa */
    if (r.motivo === "administracion_por_tiempo") {
      return { valor: null, piso: null, techo: null, borrador: c.id, motivo: "Sin referencia — su análisis calcula la administración por tiempo: el margen se ve en Precios, con el análisis abierto." };
    }
    const cif = (pt && pt.cifras) || {};
    /* LA AUSENCIA SE DESCARTA ANTES DE CONVERTIR. `Number(null)` es 0 y
       `Number.isFinite(0)` es true, así que un `techo_competitivo: null` —lo
       que publica `pisoTecho` cuando la entidad no llega a 5 adjudicaciones
       conocidas, o sea el caso NORMAL mientras nadie reconstruya el índice—
       entraba como techo CERO: la guarda de abajo no disparaba, su mensaje no
       salía nunca y la tarjeta afirmaba «el techo al que suele adjudicar esta
       entidad ($0) está POR DEBAJO de su piso: aquí no da». Un «no sé»
       convertido en un go/no-go. Es la trampa que `lib/probabilidad` y
       `lib/apu/normativa` ya documentan, aquí sin resolver. */
    const cifra = (v) => {
      if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const piso = cifra(cif.piso_rentable);
    const techo = cifra(cif.techo_competitivo);
    if (piso == null || techo == null) {
      /* la baja que NO SE PUDO LEER (24-sep-2026) no es «no hay techo con base»:
         `pisoTecho` lo publica en `baja_motivo` y aquí se propaga con la frase del
         índice (lib/indice_baja.SIN_LECTURA_BAJA), la misma del panel */
      const fraseNoLeida = techo == null && cif.baja_motivo === "no_se_leyo" && pt.frases && pt.frases.baja;
      return { valor: null, piso, techo, borrador: c.id, motivo: fraseNoLeida
        ? `Sin referencia — ${fraseNoLeida.charAt(0).toLowerCase()}${fraseNoLeida.slice(1)}`
        : techo == null
        ? "Sin referencia — no hay techo de mercado con base suficiente para esta entidad (hacen falta 5 adjudicaciones conocidas)."
        : "Sin referencia — el borrador no tiene costo directo calculado." };
    }
    /* `donde` sale de la MISMA derivación que la tarjeta (`dondeSeMidio`, 22-sep-2026):
       la cascada de la baja baja de la entidad al departamento sin avisar, y el
       recorrido decía «esta entidad» sobre un techo de todo el departamento */
    // `techo_es_referencia` (28-oct-2026): en licitación y menor cuantía la tarjeta no dice «aquí no da» (lib/apu/piso_techo)
    // `con_tres_o_mas` (28-dic-2026): en licitación de obra el techo es el centro de las ofertas cuando llegan tres o más, contado en todo el país
    return { valor: Math.round(techo - piso), piso, techo, borrador: c.id, motivo: null, donde: pt.dos_precios ? "el país" : dondeSeMidio(cif.baja_granularidad), techo_es_referencia: !!pt.techo_es_referencia, con_tres_o_mas: !!pt.dos_precios,
      // su mínimo no cabe en el presupuesto (rechazo, o duda por el IVA de la utilidad): la tarjeta lo dice en rojo, como Precios
      minimo_sobre_presupuesto: pt.estado === "no_presentarse_supera_presupuesto" || pt.estado === "confirmar_iva" };
  };
  const _margen = new Map();
  const margenMemo = (l) => { if (!_margen.has(l)) _margen.set(l, margenDe(l)); return _margen.get(l); };

  /* ---------- GANANCIA ESTIMADA DEL CONTRATO (lib/ganancia) ----------
     La tercera cifra de la tarjeta. Reemplaza al valor esperado, que era
     correcto y se leía al revés: el contratista lo tomaba por «lo que me
     queda». Aquí lo que se sirve ES lo que le queda.

     Tres entradas y ninguna inventada:
     · el costo directo MEDIDO del borrador de este proceso, si lo costeó;
     · su estructura de precio — la del borrador de ESTE proceso si existe, si
       no la del último borrador que guardó (`config_reciente`), y solo si no
       hay ninguno, el defecto documentado, que se DECLARA como supuesto;
     · el tipo de trabajo ya clasificado, porque la contribución del 5 % es de
       los contratos de obra pública y no de una interventoría.

     Sale gratis: reutiliza el piso/techo y la baja ya memoizados por fila, y
     los borradores ya están leídos para `b_max`. Solo con credencial: la
     estructura de precio y el costo son del dueño (lib/publico lo vuelve a
     anular como defensa en profundidad). */
  // la configuración «más reciente» se lee como la del borrador del proceso: como la lee Precios (una sola lectura)
  const cfgReciente = costos && costos.config_reciente ? configComoPrecios(costos.config_reciente) : null;
  const gananciaDe = (l) => {
    if (!conFinanzas) return null;
    const r = pisoTechoDe(l);
    const cfg = (r && r.borrador && r.borrador.config) || cfgReciente || {};
    const declarada = !!(r && r.borrador && r.borrador.config) || !!cfgReciente || hayAiuDeclarado;
    const e = evalDe(l);
    return gananciaDeProceso({
      /* el MISMO presupuesto con que se midieron el margen y la baja máxima de esta tarjeta (el más bajo entre SECOP II
         y la cuantía que guardó su análisis): con dos, la tarjeta se contradecía (revisión adversaria, 10-nov-2026) */
      presupuesto_oficial: r && r.presupuesto != null ? r.presupuesto : presupuestoOficialDe(l),
      administracion_por_tiempo: !!(r && r.motivo === "administracion_por_tiempo"),
      tipo_trabajo: clasificar(l).tipo,
      baja: e.baja,
      competencia: compDe(l),
      // el costo medido, lo que ese análisis lleva a costo (el mismo que su mínimo) y su id: una función, la de la prueba
      ...gananciaDesdeBorrador(r),
      /* Lo DECLARADO en el detalle manda sobre el borrador: es la respuesta más
         reciente del usuario a la misma pregunta, y es la que acaba de ver en
         pantalla. Lo que no declaró conserva lo del borrador. */
      aiu: {
        administracion_pct: aiuDeclarado.administracion_pct ?? cfg.aiu_pct,
        imprevistos_pct: aiuDeclarado.imprevistos_pct ?? cfg.imprevistos_pct,
        utilidad_pct: aiuDeclarado.utilidad_pct ?? cfg.utilidad_pct,
        modo: cfg.modo_aiu,
      },
      aiu_origen: declarada ? "suyo" : null,
      deducciones_pct: cfg.deducciones_pct ?? null,
      contribucion_en_administracion: contribEnAdmin || !!cfg.contribucion_en_administracion,
      contribucion_declarada: contribDeclarada || !!cfg.contribucion_en_administracion,
      p_ganar: e.p_ganar,
      modalidad: modalidadDeFila(l),
      /* la variante del pliego SOLO del borrador de este proceso: la del último
         borrador guardado es de otro pliego (R-01b) */
      variante_iva: r && r.borrador && r.borrador.config ? r.borrador.config.variante_iva || null : null,
    });
  };
  const _ganancia = new Map();
  const gananciaMemo = (l) => { if (!_ganancia.has(l)) _ganancia.set(l, gananciaDe(l)); return _ganancia.get(l); };

  const ctxDe = (l) => {
    const e = evalDe(l);
    if (e.grupo === undefined) {
      const v = veredictoDeOrden(l);
      e.grupo = grupoDeOrden(e.puertas, v);
      // sin credencial, sin la parte: el orden la dejaría despejar fila a fila (lib/publico)
      e.ve_orden = conFinanzas ? veParaOrden(e.ve, v) : e.ve;
    }
    if (ordenarPor === "cierre" && e.dias_cierre === undefined) e.dias_cierre = clasificar(l).dias;
    if (ordenarPor === "margen" && e.margen === undefined) e.margen = margenMemo(l);
    if (ordenarPor === "ganancia" && e.ganancia === undefined) e.ganancia = gananciaMemo(l);
    return e;
  };
  lista.sort((a, b) => {
    const ea = ctxDe(a), eb = ctxDe(b);
    // la viabilidad manda sobre cualquier criterio y sobre `orden`: lo que no
    // se puede tomar va al final, siempre — y lo que cierra con socio SÍ se puede
    // tomar (`grupoDeOrden`, 27-oct-2026)
    const va = ea.grupo, vb = eb.grupo;
    if (va !== vb) return vb - va;
    /* En el orden POR DEFECTO, la ZONA es la segunda cubeta (encargo ago
       2026): entre dos viables gana el que queda cerca de la base o de un
       aeropuerto y sin alertas — el costo de LLEGAR es plata operativa que el
       valor esperado no modela. Dentro de cada cubeta sigue decidiendo el VE.
       Solo aplica a `atractividad`: quien pide otro orden pidió ESE orden. */
    if (ordenarPor === "atractividad" && ea.zona.puntos !== eb.zona.puntos) {
      return eb.zona.puntos - ea.zona.puntos;
    }
    /* ⚠️ UN TRÁMITE QUE VENCE HOY NO PUEDE ESTAR EN LA PÁGINA 3 (15-sep-2026).
       El orden por defecto miraba viabilidad, zona y valor esperado, y nada
       más. La selección abreviada de MENOR cuantía es, por definición de la
       modalidad, el escalón bajo de presupuesto, así que su valor esperado es
       pequeño y toda la clase se hundía por debajo de las licitaciones grandes:
       medido con 60 procesos, el único cuyo plazo para avisar vencía al día
       siguiente salía en la posición 60 — página 3 de 3, con `por_pagina = 20`.
       Y avisar que le interesa es el trámite SIN EL CUAL NO SE PUEDE OFERTAR:
       perderlo no cuesta una oportunidad peor, cuesta la oportunidad entera.
       La urgencia se lee con `esUrgente`, que ya existe en lib/manifestacion y
       ya la usan las facetas y los avisos: aquí no se inventa un segundo
       criterio de urgencia, se llama al que hay. Solo mueve `atractividad`
       —quien pide otro orden pidió ESE orden— y solo entre procesos igual de
       viables y con la misma zona, así que no puede subir algo que no se puede
       tomar. */
    if (ordenarPor === "atractividad") {
      const ua = Manif.esUrgente(clasificar(a).manifestacion) ? 1 : 0;
      const ub = Manif.esUrgente(clasificar(b).manifestacion) ? 1 : 0;
      if (ua !== ub) return ub - ua;
    }
    /* LO QUE NO TIENE EL DATO VA AL FINAL TAMBIÉN AL REVÉS (9-nov-2026). Los campos marcan el «sin dato» con un
       centinela por debajo de todo (−1e9 sin fecha de cierre, −1e18 sin costo, −1 sin baja, 0 sin valor o sin
       base de competencia) para que el sentido normal lo deje abajo; `orden=asc` multiplicaba también el centinela
       y lo subía al primer puesto: medido en la suite, «Las que cierran antes» al revés abría con 100 procesos sin
       fecha de cierre, como si fueran los que cierran más tarde. El «no sé» no se ordena como una cifra. */
    const d = compararCampo(ordenarPor, campo(a, ea), campo(b, eb), dir);
    if (d) return d;
    const v = (ea.ve_orden || 0) - (eb.ve_orden || 0); // desempate estable por valor esperado (su parte, con socio)
    if (v) return -v;
    return String(b.fecha_de_publicacion_del || "").localeCompare(String(a.fecha_de_publicacion_del || ""));
  });

  /* ---------- paginación ---------- */
  const porPagina = Math.min(Math.max(parseInt(q.por_pagina, 10) || POR_PAGINA_DEFAULT, 1), POR_PAGINA_MAX);
  const pagina = Math.max(parseInt(q.pagina, 10) || 1, 1);
  const total = lista.length;
  const resultados = lista.slice((pagina - 1) * porPagina, (pagina - 1) * porPagina + porPagina)
    // sinAdjudicacion: defensa en profundidad — el corpus activo no guarda
    // datos de adjudicación, y si una fila vieja los trajera, no salen de aquí
    .map((l) => {
      const e = evalDe(l);
      const fila = sinAdjudicacion(l);
      /* `puntaje_ponderado` SIGUE viajando, y a propósito. Ya no es criterio de
         decisión —lo sustituyen las puertas, la probabilidad y el valor
         esperado, y la tarjeta no lo pinta— pero retirarlo del contrato de la
         API cierra la puerta al A/B por URL (`ordenar_por=puntaje` contra el
         orden nuevo), que es justo lo que permite promover el orden nuevo con
         evidencia en vez de por decreto. Se conserva también porque
         /api/resumen lo calcula: dos consumidores del mismo campo no pueden
         discrepar sobre si existe. */
      const salida = {
        ...fila,
        rup: rupDe(l),
        competencia_entidad: compDe(l),
        /* Inteligencia de precio. `baja_mercado` es el objeto completo con su
           cascada y su origen; `baja_entidad` y `baja_segmento` son los dos
           escalares que pide el contrato del encargo. Los tres se anulan sin
           token en lib/publico. */
        baja_mercado: e.baja,
        baja_entidad: e.baja && e.baja.baja_mediana != null ? e.baja.baja_mediana : null,
        baja_segmento: bajaSegmentoDe(indiceBaja, l),
        /* «Cómo se adjudica en su departamento» (M-COMP-01, 6-sep-2026): la
           lectura del hash de departamento, que solo se ENSEÑA junto a la baja
           que decide (no entra en su cascada). Null sin departamento en el
           proceso; se anula sin token con los otros tres (lib/publico). */
        baja_departamento: bajaDepartamentoDe(indiceBaja, l),
        puertas: e.puertas,
        p_ganar: e.p_ganar,
        p_ganar_detalle: e.p_ganar_detalle,
        ve: e.ve,
        viable: e.puertas.pasa_todas,
        /* Accesibilidad de la zona: etiqueta y mensaje ya redactados en
           lenguaje de personas (lib/accesibilidad declara estimaciones y
           advertencias como lo que son). Derivada de datos públicos: viaja
           también sin token. */
        zona: e.zona,
        /* Forma de pago detectada en el texto del objeto (lib/negocio):
           «unitarios» = las mayores cantidades se reconocen; «global» = el
           riesgo de cantidades es del contratista; null = el objeto no lo
           dice (o dice las dos) y no se adivina. Al SERVIR, no en ingesta:
           afinar la detección tiene efecto inmediato sin relanzar la full. */
        tipo_precio: tipoPrecio(`${l.nombre_del_procedimiento || ""} ${l.descripci_n_del_procedimiento || ""}`),
        /* Fase 8: la clasificación por la que filtra el usuario viaja en cada
           fila, para que el navegador pueda pintar la ficha sin re-clasificar
           (dos clasificadores divergirían). `dias_cierre` es la misma cuenta
           que el chip de la tarjeta. */
        filtro: (() => { const c = clasificar(l); return { tipo: c.tipo, modalidad: c.modalidad, departamento: c.departamento, rango: c.rango, dias_cierre: c.dias, ventana: c.ventana, admite_ofertas: c.admite_ofertas }; })(),
        /* Avisar que le interesa (selección abreviada de menor cuantía): la
           VENTANA en la que el plazo puede cerrar y su estado. La ley fija un
           MÁXIMO de 3 días hábiles desde la apertura (D. 1082/2015 art.
           2.2.1.2.1.2.20), no un plazo: quien lo fija es la entidad, en el
           pliego. Con la fecha del pliego ya leída (`fechasCronograma`) el
           estado pasa a confirmado y sí hay cuenta atrás. null cuando la
           modalidad no la exige. Misma regla que la portada y Mis procesos. */
        manifestacion: clasificar(l).manifestacion,
        /* POR QUÉ SALIÓ (5-nov-2026, proceso 2): si la fila salió por el oficio de la búsqueda («vías» → «pavimentación») y
           no por la palabra literal, la palabra del objeto que casó y el tipo de obra (lib/filtros_lista) */
        ...(() => { const x = estadoFiltros.q ? FiltrosLista.coincidenciaDeConsulta(l, estadoFiltros.q) : null; return x ? { coincidencia: x } : {}; })(),
        /* EL CAPITAL DE TRABAJO DE LOS PLIEGOS TIPO (27-sep-2026, N31): solo cuando con
           la fórmula del Documento Tipo el del perfil NO alcanzaría. Aviso ámbar, no
           decide nada ni esconde la fila; sin credencial viaja sin la cifra de la
           empresa (lib/publico). Sin aviso no viaja. */
        ...(() => { const a = avisoCapitalTarjeta(l, PERFILES[perfil] || null, clasificar(l)); return a.estado === "no_alcanza" ? { aviso_capital_trabajo: a } : {}; })(),
        ...(ordenarPor === "margen" ? { margen_estimado: margenMemo(l) } : {}),
        /* Lo que deja el contrato si lo gana (lib/ganancia): la cifra que la
           tarjeta enseña en la tercera celda. Viaja con su nivel (`apu` =
           costeado por el usuario · `estructura_de_precio` = cerrado por su AIU
           declarado), su precio de referencia, sus descuentos y sus supuestos,
           para que se pueda auditar sin abrir otra pantalla. Sin credencial es
           `null`: sale del costo y de la estructura de precio del dueño. */
        // con socio, además su parte (`parte_suya`, 27-oct-2026)
        ganancia: gananciaConParteSuya(gananciaMemo(l), socioDe(l)),
        /* A4: la baja máxima con la que se calculó el factor de precio de esta
           fila (apu | declarada | null). Solo existe con token —los borradores
           solo se leen con credencial— así que sin token viaja null/null. */
        baja_maxima: { valor: e.baja_maxima.valor, origen: e.baja_maxima.origen, borrador: e.baja_maxima.borrador },
        /* Fase 5 · vigía de adendas (dataset): si el proceso se reescribió y
           cambió cierre, presupuesto, plazo, objeto o modalidad, viaja «la
           entidad cambió las reglas» con «le afecta / no le afecta»
           reevaluado contra ESTE perfil. Sin cambios no viaja. */
        // sin credencial, sin la cifra del anticipo (lib/adendas, `conCifras`)
        ...(l._cambios ? { adendas: evaluarAdendas(l, perfil, { conocimiento, incluirTextoDebil: opciones.incluirTextoDebil, conCifras: conFinanzas }) } : {}),
        /* CON CUÁL DE MIS SOCIOS CONVIENE ESTE PROCESO (11-sep-2026). Solo
           para el perfil del dueño: preguntarle a un plural con qué socio se
           asocia no tiene sentido, y a un perfil de onboarding tampoco (no
           tiene socios). Reaprovecha el veredicto y las puertas ya calculadas
           de esta misma fila: no vuelve a evaluar el perfil base. */
        /* `alcanzable_con_socio` se retiró el 27-oct-2026: nombraba la primera socia
           que alcanzaba a partes iguales CONTANDO con un anticipo, y en 14 de 28 filas
           de producción no era la que recomendaba `socio`. Un solo «con quién». */
        /* LAS OTRAS PUBLICACIONES DE ESTA OBRA (27-sep-2026): las que la lista fundió en
           esta tarjeta, de la más vigente a la menos, con su número, fase, estado, cierre, si
           el público puede abrirla y su código tal cual. Solo para que la tarjeta lo DIGA
           (la fecha de ofertas de un Borrador, el código que publicó la gemela) y reconozca
           la obra guardada por su otra versión: no entra en ningún cálculo ni filtro de
           arriba, que ya corrieron con la fila de su REQ. Sin gemelas no viaja. */
        ...(otrasVersiones && otrasVersiones.has(l)
          ? { otras_versiones: otrasVersiones.get(l).slice().sort(compararVigencia).map(fichaDeOtraVersion) } : {}),
        /* EL VEREDICTO COMPLETO YA NO VIAJA POR FILA (11-sep-2026, encargo del
           dueño: «para que sea más sencillo, pon que cuando lo guarde el proceso
           me diga con quién conviene más»). La lista contesta a «¿a qué me
           puedo presentar?» y por eso sigue enseñando TODO lo alcanzable, solo o
           con cualquiera de las dos socias; el CON QUIÉN se lee despacio en el
           expediente, donde el navegador entra justo al guardar, y allí llega
           congelado del servidor (lib/handlers/perfil/seguimiento.congelarSocio).
           Aquí queda lo mínimo para que la tarjeta pueda explicar por qué se
           enseña un proceso que el dueño solo no alcanza — sin eso la fila sale
           con el chip rojo de «no viable» y sin motivo, que es el falso negativo
           que en oportunidades cuesta caro.
           Medido sobre 210 filas servidas: el veredicto entero pesaba 1.220 B
           por fila (14,4 % del cuerpo; 15,0 % ya comprimido) y este resumen pesa
           30 B. */
        ...(socioAplica ? { socio: resumenParaLista(socioDe(l), { conCifras: conFinanzas }) } : {}),
      };
      // sin token, el veredicto viaja SIN las cifras que lo sostienen: el K, el
      // CRPC y el patrimonio derivan de las finanzas de una persona natural
      // identificada (lib/publico explica qué se redacta y qué no)
      return conFinanzas ? salida : sinFinanzas(salida);
    });

  /* Reparto por solidez del match: le dice al dueño cuántas de las que ve son
     suyas de plano y cuántas hay que verificar en el pliego. `con_socio` es la
     casilla NUEVA (11-sep-2026): filas que su registro no cubre y que están en
     la lista porque las alcanza una de sus combinaciones. Tiene que existir
     como casilla propia —y no repartirse entre las otras— porque el reparto
     SUMA EXACTAMENTE el total, y sin ella la cuenta quedaría corta y muda. */
  /* `no_encaja` (23-sep-2026): con «Solo las que cumplen» desmarcado vuelven, atenuadas,
     filas que su registro no cubre y que NINGÚN socio alcanza; `con_socio` las contaba
     igual, y con PRODIAC —que no tiene socios— salía «con_socio: 2». Casilla propia: la
     suma sigue cuadrando con el total sin decir que un socio las alcanza. */
  const por_match = { clase: 0, familia: 0, equivalente: 0, texto: 0, con_socio: 0, no_encaja: 0 };
  for (const l of lista) {
    /* El reparto es por TIER, y tiene que seguir cuadrando con el filtro
       `?match=…`, que también filtra por tier: si aquí se contara otra cosa,
       «clase: 351» y la lista de `?match=clase` dirían cifras distintas de lo
       mismo. `con_socio` recoge lo que no tiene tier propio —el registro del
       dueño no cubre ese objeto— y está en la lista porque lo alcanza un socio;
       lo que no tiene tier y ningún socio alcanza va a `no_encaja`. */
    const t = rupDe(l).tier;
    if (t in por_match && t !== "con_socio" && t !== "no_encaja") por_match[t]++;
    else if (alcanzaConSocio(l)) por_match.con_socio++;
    else por_match.no_encaja++;
  }

  // cuántas de las servidas pasan las cuatro puertas: es la cifra que dice si
  // la lista es de trabajo o de lectura
  let viables = 0;
  for (const l of lista) if (evalDe(l).puertas.pasa_todas) viables++;

  /* CON QUIÉN, CONTADO (27-oct-2026): suma exactamente `total`, para que el resumen
     diga cuántas van solo, solo con condición, con socio que cierra, con socio que se
     acerca y sin socio (estas solo con «solo_viables» apagado). Los «solo» se reparten
     con la MISMA regla que el recomendador (`condicionesDeSolo`) sin correrlo en cada
     fila; el recomendador entero solo corre donde un socio podría abrir. `viables` no
     cambia: sigue contando lo que el dueño pasa SOLO. */
  let conteoSocio = null;
  if (socioAplica) {
    conteoSocio = { solo: 0, solo_con_condicion: 0, con_socio: 0, se_acerca: 0, sin_socio: 0 };
    for (const l of lista) {
      const p = evalDe(l).puertas;
      if (!necesitaSocio(l)) { conteoSocio[condicionesDeSolo(p).alguna ? "solo_con_condicion" : "solo"]++; continue; }
      const r = (veredictoDeOrden(l) || {}).recomendacion;
      if (r && r.tipo === "con_socio") conteoSocio[r.cierra_todo ? "con_socio" : "se_acerca"]++;
      // lo que diga la tarjeta: si el recomendador la ve «solo», se cuenta «solo»
      else if (r && r.tipo === "solo") conteoSocio[r.solo_con_anticipo || r.solo_si_no_la_piden ? "solo_con_condicion" : "solo"]++;
      else conteoSocio.sin_socio++;
    }
  }
  /* sin credencial no sale: «solo con condición» cuenta las filas que pasan solo con un
     anticipo, y eso acota la capacidad y el patrimonio del perfil (lib/publico) */
  if (!conFinanzas) conteoSocio = null;

  logDev(`perfil=${perfil} corpus=${filas.length} filtradas=${total} viables=${viables} página=${pagina} orden=${ordenarPor}`);
  /* MEDICIÓN DEL LISTADO (6-sep-2026, M-INF-04): filas del corpus, chunks
     escaneados, duración e instancia caliente — cero comandos extra. Nombres
     distintos de `total`/`totalSinFiltros` a propósito: son tamaños del corpus
     y de la petición, no conteos de la lista. Se guarda en la instancia para
     que op=salud la repita. */
  const medicion = {
    filas_corpus: filas.length,
    chunks: Number.isInteger(medicionCorpus.chunks) ? medicionCorpus.chunks : null,
    duracion_ms: Date.now() - t0,
    instancia_caliente: medicionCorpus.instancia_caliente === true,
  };
  _ultimaMedicion = { ...medicion, ts: new Date().toISOString() };
  /* ¿EL SYNC RESPONDERÍA «AL DÍA»? (6-sep-2026, M-INF-10 y remate B3b-H1). El
     navegador disparaba op=sync&modo=auto tras CADA búsqueda —cargar, cambiar
     de perfil, cada filtro, cada página— y el servidor tomaba y soltaba el
     candado —y tras «al día» corría además el índice de baja: decenas de
     comandos de Redis, la suite imprime la cifra— solo para responder «al
     día». Se publica el HECHO con la MISMA decisión que ejecuta el sync
     (`decidirAuto`, llamada, no copiada: copiar solo la rama del corte fresco
     decía «al día» con una full a medias, con el año cambiado o con la full de
     higiene vencida, y el sync las lanzaba igual): true = respondería alDia;
     false = toca disparar; null = sin corte conocido o ilegible (el navegador
     dispara como hasta hoy). Require diferido: servir el listado no carga el
     módulo de sincronización hasta que hace falta. */
  const instanteCorte = meta && meta.last_sync ? Date.parse(meta.last_sync) : NaN;
  const { decidirAuto } = require("./sync.js");
  const sincronizadoFresco = Number.isFinite(instanteCorte) ? decidirAuto({ meta, progreso: progresoSync }) === "al_dia" : null;
  /* medir el uso (lib/uso): un conteo, con espera acotada; nunca estorba la respuesta */
  await require("../../uso.js").anotarUso(redis, perfil, "lista");
  return res.status(200).json({
    ok: true, total, resultados, pagina, por_pagina: porPagina, perfil,
    quitados_por_usted: quitadosPorUsted, ver_quitados: verQuitados,
    sincronizado: meta ? meta.last_sync : null,
    sincronizado_fresco: sincronizadoFresco,
    /* el último intento de sincronizar FALLÓ (lo escribe sync.js y lo borra la
       siguiente corrida buena): la barra lo dice en vez de un ámbar mudo */
    ultimo_error: meta && meta.ultimo_error ? meta.ultimo_error : null,
    medicion,
    ordenado_por: ordenarPor,
    /* desde dónde se midió la zona de cada fila: «Bogotá / Ibagué» para los
       perfiles del dueño; null cuando el perfil no ha dicho desde dónde opera
       (la pantalla rotula con eso el filtro «Solo cerca de mi zona») */
    zona_base: nombreDeBase(baseZona),
    /* Fase 8 · los siete filtros. `totalSinFiltros` es la base (cascada +
       puertas + filtros de siempre), `total` lo que queda; `filtrosAplicados`
       son las fichas legibles; `sugerencia` solo llega con cero resultados y
       dice qué filtro quitar y cuántos aparecerían (contados). `facetas` se
       cuenta sobre la base. Con `ordenar_por=margen`, `margen` dice cuántos
       borradores hay y cuántos no sirven porque se guardaron sin costo. */
    totalSinFiltros,
    totalPorDefecto,
    filtrosAplicados,
    sugerencia,
    facetas,
    ...(costos ? { margen: { procesos_con_costo: costos.porProceso.size, borradores: costos.borradores, borradores_sin_costo: costos.sin_costo,
      con_margen: lista.filter((l) => margenMemo(l).valor != null).length } } : {}),
    solo_viables: soloViables, viables, no_viables: total - viables,
    /* cuántas van solo, solo con condición, con socio que cierra, con socio que se acerca
       y sin socio; suma `total`. null para un perfil sin socios (27-oct-2026) */
    conteo_socio: conteoSocio,
    // ¿se están sirviendo las cifras financieras? Sin token, no.
    finanzas_visibles: conFinanzas,
    // A4: la baja máxima aplicada al factor de precio (null = neutro)
    baja_max_aplicada: bajaMax,
    ...(bajaMaxIgnorada ? { baja_max_ignorada: "requiere credencial: sin ella el factor de precio es neutro" } : {}),
    ...(margenIgnorado ? { margen_ignorado: "requiere credencial: el margen sale del costo directo de sus presupuestos guardados" } : {}),
    ...(gananciaIgnorada ? { ganancia_ignorada: "requiere credencial: la ganancia sale de su costo y de su estructura de precio" } : {}),
    por_match, incluye_sin_unspsc: opciones.incluirTextoDebil,
    /* UNA TARJETA POR OBRA (26-sep-2026): cuántas publicaciones de una misma obra
       (otro REQ del mismo portafolio y el mismo objeto) se fundieron en su versión
       vigente y cuántos portafolios siguen con más de una fila porque sus objetos
       son distintos. Se cuenta en la cascada compartida (lib/filtros), antes de los
       filtros de pantalla: es lo mismo que ven el panel y el pulso. */
    misma_obra: mismaObra || null,
    /* LOS DOS ÍNDICES DICEN SI SE LEYERON (23-sep-2026). null solo cuando no hay
       índice construido Y la lectura fue bien; si falló, el objeto viaja con
       `leido: false` y el texto del fallo aunque no se haya podido leer ni la meta
       —es lo que el dueño mira pegando esta dirección en Chrome—. La meta es la
       de ESTA petición, no la de la memoria del módulo: tras un fallo la memoria
       puede guardar la de otra. */
    indice_baja: indiceBajaMeta || !lecturaBaja.leido
      ? {
        generado: campoDe(indiceBajaMeta, "generado"),
        entidades: campoDe(indiceBajaMeta, "entidades_clasificadas"),
        min_procesos: campoDe(indiceBajaMeta, "min_procesos"),
        leido: lecturaBaja.leido,
        error_lectura: lecturaBaja.error,
      }
      : null,
    /* `entidades` conserva lo que publicó siempre —las CLASIFICADAS— para no
       romper a quien ya lo lea; pero en la meta y en op=historico «entidades»
       son las que tienen algún proceso contado, así que las dos cifras viajan
       además con nombres que no se confunden. */
    indice_competencia: indiceMeta || !lecturaComp.leido
      ? {
        construido: campoDe(indiceMeta, "construido"),
        entidades: campoDe(indiceMeta, "clasificadas"),
        clasificadas: campoDe(indiceMeta, "clasificadas"),
        entidades_con_procesos: campoDe(indiceMeta, "entidades"),
        min_procesos: campoDe(indiceMeta, "min_procesos"),
        leido: lecturaComp.leido,
        error_lectura: lecturaComp.error,
      }
      : null,
    conocimiento: conocimientoMeta,
  });
};

/* La puerta de entrada (lib/handlers/perfil/entrada) cuenta con el MISMO
   conocimiento (equivalencias + vocabulario) que el listado: si cargara otro,
   «hoy hay 47» y el «Ver las 47» servirían dos cifras distintas. */
module.exports.cargarConocimiento = cargarConocimiento;
module.exports.cargarCorpus = cargarCorpus;
module.exports.selloCorpus = selloCorpus;
module.exports.guardarConteoCorpus = guardarConteoCorpus;
// la guía de Mis procesos (lib/guia_proceso) reutiliza los DOS índices memoizados:
// una segunda lectura del hash por petición sería pagar dos veces lo mismo
module.exports.cargarIndice = cargarIndice;
module.exports.cargarIndiceBaja = cargarIndiceBaja;
// op=salud repite la última medición del listado de esta instancia (null si no hubo)
module.exports.ultimaMedicion = () => _ultimaMedicion;
// …y cómo salió la última vez que esta instancia necesitó el índice de competencia
module.exports.ultimaLecturaIndice = () => _ultimaLecturaIndice;
// …y la del índice de baja, con la misma forma (26-sep-2026)
module.exports.ultimaLecturaIndiceBaja = () => _ultimaLecturaIndiceBaja;
// el texto de un fallo de Redis que viaja en una respuesta: op=baja usa la misma regla
module.exports.textoDeFallo = textoDeFallo;
// el orden y la ganancia con socio, puros, para que la suite los ejecute (27-oct-2026)
module.exports.grupoDeOrden = grupoDeOrden;
module.exports.veParaOrden = veParaOrden;
module.exports.gananciaConParteSuya = gananciaConParteSuya;
module.exports.rescatePorCaja = rescatePorCaja;
// los campos del orden y su comparación, puros, para que la suite los ejecute (9-nov-2026)
module.exports.ORDEN_CAMPOS = ORDEN_CAMPOS;
module.exports.SIN_DATO_EN_EL_ORDEN = SIN_DATO_EN_EL_ORDEN;
module.exports.compararCampo = compararCampo;
// el valor de «Las menos peleadas» con el anuncio por tamaño (PLAN_X20, tanda 1)
module.exports.valorOrdenCompetencia = valorOrdenCompetencia;
