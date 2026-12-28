/* lib/handlers/perfil/seguimiento.js · /api/perfil?op=seguimiento (ago 2026)
   ─────────────────────────────────────────────────────────────────────────────
   MIS PROCESOS del perfil (token: es información del dueño):
     GET    ?perfil=X                → los guardados, enriquecidos con la fila
                                       VIVA del corpus (estado, hitos, avisos) y
                                       su GUÍA (lib/guia_proceso: qué es la obra,
                                       qué necesita, paso a paso, consejos)
     GET    ?perfil=X&detalle=<id>   → quiénes se presentaron a ESE proceso y la
                                       ficha de cada uno (veces ante la entidad,
                                       ganadas, último adjudicado, contratos
                                       vigentes con firmas y valor) y, en
                                       `ofertas`, con cuánto ofertó cada uno
                                       (wi7w-2nvm, R-11); caché 1 h
     GET    ?perfil=X&ics=<id>       → el cronograma del proceso en .ics
     POST   {perfil, id, estado, notas, foto?}   → guardar / actualizar
     DELETE ?perfil=X&id=<id>        → quitar
   Almacenamiento: `seguimiento:{perfil}` (un JSON por perfil, ≤ 200 procesos).
   Toda secuencia leer → modificar → escribir de ese JSON va bajo el candado
   corto lock:seguimiento:{perfil} (lib/almacen.conCandado, 6-sep-2026): dos
   guardados a la vez respondían «ok» los dos y sobrevivía uno. Lo PESADO
   (la fila viva del corpus, la predicción, la guía) se calcula FUERA del
   candado, que solo cubre dos comandos de Redis; si no se obtiene, 409 con
   qué hacer, jamás «guardado» sin escritura.
   La red (hgi6, p6dx, jbjy) va con tiempo acotado y NUNCA tumba la respuesta:
   una fuente caída viaja como `ok:false` con motivo. La lógica pura vive en
   lib/seguimiento.js. */
"use strict";

const { crearRedis, hayCredenciales } = require("../../redis.js");
const { autorizarToken } = require("../../auth.js");
const { leerCuerpo } = require("../../cuerpo.js");
const { CLAVES, leerJSON, leerJSONComprimido, escribirJSON, conCandado, esCandadoOcupado, cuerpoCandadoOcupado, CANDADO_CORTO_TTL_SEG } = require("../../almacen.js");
const { crearCliente, escSoQL } = require("../../socrata.js");
const S = require("../../seguimiento.js");
/* Los predicados de la manifestación salen de su módulo: dos definiciones de
   «todavía se puede avisar» divergirían a la primera corrección. */
const { sigueValiendoLaPena: manifVigente, esUrgente: manifUrgente, leerFechasCronograma } = require("../../manifestacion.js");
/* El «hoy» del casillero lo fija el SERVIDOR, en hora Colombia: es la misma
   doctrina del calendario de cierres (el reloj del aparato corre la fecha). */
const { hoyColombia } = require("../../habiles.js");
const { guiaDe } = require("../../guia_proceso.js");

const MAX_BYTES = 64 * 1024;
const PERFIL_RE = /^[a-z0-9_-]{2,60}$/i;
const ID_RE = /^[A-Za-z0-9._-]{3,60}$/;
const TIEMPO_MAX_MS = parseInt(process.env.SEGUIMIENTO_TIEMPO_MS, 10) || 6000;
const TTL_DETALLE_SEG = 3600;
const TOP_PROPONENTES = 12;
const clave = (perfil) => `seguimiento:${perfil}`;
const claveCandado = (perfil) => `lock:seguimiento:${perfil}`;
/* POR PERFIL desde el 27-sep-2026 (R-11): el detalle lleva «la suya» (la oferta
   que anotó ESE perfil) y la llave del expediente de SU foto; con la clave por
   proceso, el perfil B veía la oferta del perfil A durante una hora (revisión
   adversaria, reproducido). */
const claveDetalle = (perfil, id) => `seguimiento:detalle:v2:${perfil}:${id}`;
const BASES = {
  proponentes: () => process.env.PROPONENTES_BASE_URL || "https://www.datos.gov.co/resource/hgi6-6wh3.json",
  adjudicaciones: () => process.env.SECOP_BASE_URL || "https://www.datos.gov.co/resource/p6dx-8zbt.json",
  contratos: () => process.env.EJECUCION_BASE_URL || "https://www.datos.gov.co/resource/jbjy-vk9h.json",
  ofertas: () => process.env.OFERTAS_BASE_URL || "https://www.datos.gov.co/resource/wi7w-2nvm.json",
};
const conTiempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`tiempo agotado (${ms} ms)`)), ms))]);
const num = (v) => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
/* Contratos vigentes que se piden por NIT (los más recientes por fecha de firma);
   la consulta única de jbjy multiplica este tope por los NIT que pregunta. */
const TOPE_VIGENTES_POR_NIT = 200;
/* De las filas vigentes de UN NIT (ya ordenadas por firma, la más reciente
   primero) a lo que la ficha del competidor publica. */
function resumirVigentes(l) {
  let valor = 0, conValor = 0; const ents = new Set();
  for (const f of l) { const v = num(f.valor_del_contrato); if (v != null && v > 0) { valor += v; conValor++; } if (f.nombre_entidad) ents.add(String(f.nombre_entidad).trim()); }
  return { contratos: l.length, valor_cop: conValor ? Math.round(valor) : null, entidades: ents.size,
    firmas: l.slice(0, 5).map((f) => ({ fecha_firma: String(f.fecha_de_firma || "").slice(0, 10) || null, valor_cop: num(f.valor_del_contrato), entidad: String(f.nombre_entidad || "").slice(0, 80) || null, fin: String(f.fecha_de_fin_del_contrato || "").slice(0, 10) || null, estado: String(f.estado_contrato || "") })) };
}

async function leerGuardados(redis, perfil) {
  const j = await leerJSON(redis, clave(perfil));
  return j && typeof j === "object" && j.procesos && typeof j.procesos === "object" ? j : { procesos: {} };
}
/* Las carpetas del perfil, saneadas, SIEMPRE por aquí (7-sep-2026): un perfil de
   producción anterior al casillero no trae el campo y tiene que abrir igual. */
const carpetasDe = (g) => S.normalizarCarpetas(g && g.carpetas);
/* `portafolios` (opcional, 6-nov-2026): Map id → { portafolio, nombre } de la foto guardada, para encontrar la publicación
   vigente aunque la fila del número guardado ya no esté en el corpus, y no confundirla con otra obra del mismo
   expediente (lib/seguimiento.vigenteDelExpediente). */
const refDeFoto = (f) => ({ portafolio: String((f && f.id_del_portafolio) || "").trim(), nombre: String((f && f.nombre) || "").trim() });
const portafoliosDe = (g, ids) => new Map((ids || []).map((id) => [id, refDeFoto(g && g.procesos && g.procesos[id] && g.procesos[id].foto)]));
async function filaViva(redis, ids, portafolios = null) {
  try {
    const { cargarCorpus } = require("../procesos/listar.js");
    const meta = await leerJSON(redis, CLAVES.meta);
    const filas = await cargarCorpus(redis, meta);
    const buscados = new Set(ids);
    const out = new Map();
    for (const l of filas || []) if (buscados.has(l.id_del_proceso)) out.set(l.id_del_proceso, l);
    /* LA PUBLICACIÓN VIGENTE DEL EXPEDIENTE (6-nov-2026): el definitivo tiene otro número; se elige con la MISMA regla
       que la lista (lib/seguimiento.vigenteDelExpediente). Una pasada más por el corpus ya cargado, solo si hay expedientes. */
    const pfDe = (id) => String((out.get(id) && out.get(id).id_del_portafolio) || (portafolios && portafolios.get(id) && portafolios.get(id).portafolio) || "").trim();
    const pfs = new Set((ids || []).map(pfDe).filter(Boolean));
    if (pfs.size) {
      const porPf = new Map();
      for (const l of filas || []) {
        const pf = String((l && l.id_del_portafolio) || "").trim();
        if (pfs.has(pf)) { if (!porPf.has(pf)) porPf.set(pf, []); porPf.get(pf).push(l); }
      }
      for (const id of ids) {
        const pf = pfDe(id);
        if (!pf || !porPf.has(pf)) continue;
        const v = S.vigenteDelExpediente(id, out.get(id) || null, { ...((portafolios && portafolios.get(id)) || {}), portafolio: pf }, porPf.get(pf));
        if (v) out.set(id, v);
      }
    }
    return out;
  } catch { return new Map(); }
}

/* ═══ LAS FILAS VIVAS SIN LEER EL CORPUS (5-nov-2026, plan «Detekta a otro nivel», proceso 11) ═══
   `filaViva` lee el corpus del año ENTERO (unos 22 MB de Upstash en frío) para encontrar unas decenas de procesos
   guardados. La pantalla lo paga una vez por instancia caliente; el aviso de cada mañana lo pagaría cada día (0,65 GB
   al mes del plan gratis, docs/MEMORIA.md § «Lo que no sale tampoco se calcula: los avisos sin correo, la baja como mucho un ciclo al día y el cupo del lector en documentos leídos (2-nov-2026)»). Esta vía pide a p6dx SOLO esos
   procesos y les aplica la MISMA proyección que la sincronización (`repartirDelta(...).activo`, lib/proyeccion).
   QUÉ DEVUELVE, Y QUÉ NO DECIDE: las filas tal como las proyecta la sincronización, sin elegir cuáles se usan. Quién
   puede usarlas sin romper el espejo con la pantalla lo decide `vivasParaAviso` (abajo).
   · De una re-publicación gana el `:updated_at` más reciente, como en el dedup del corpus, llegue en el orden que llegue.
   · PÁGINAS ENTERAS O NADA (revisión adversaria, reproducido contra datos.gov.co: CO1.REQ.10280132 tiene 288 filas
     idénticas en p6dx). Un `$limit` fijo sin paginar se llenaba con los duplicados de un proceso y dejaba a los otros
     39 del lote sin fila, con `ok:true`. Se pagina por `:id` hasta una página corta; si el lote pasa de MAX_PAGINAS
     páginas, o se agota el PRESUPUESTO_MS total, la respuesta es {ok:false} y quien llama vuelve al corpus: un
     resultado a medias nunca se presenta como completo.
   · Las señales que solo existen entre versiones guardadas (`_cambios`, `_versiones`, prórroga) no salen de p6dx.
     `alertasDe` no las usa (lo comprueba la suite); el vigía de adendas del listado sí, y sigue leyendo el corpus. */
const LOTE_FILAS_VIVAS = 40;
const PAGINA_FILAS_VIVAS = 1000;
const MAX_PAGINAS_FILAS_VIVAS = 5;
const PRESUPUESTO_FILAS_VIVAS_MS = 10000;
/* `campo` (6-nov-2026): «id_del_proceso» (lo de siempre) o «id_del_portafolio», para traer TODAS las publicaciones de
   los expedientes guardados y elegir la vigente (lib/seguimiento.vigenteDelExpediente). Un valor desconocido es inerte. */
const CAMPOS_FILAS_VIVAS = new Set(["id_del_proceso", "id_del_portafolio"]);
async function filaVivaSinCorpus(ids, { fetchImpl, plazoMs = 8000, lote = LOTE_FILAS_VIVAS, pagina = PAGINA_FILAS_VIVAS, maxPaginas = MAX_PAGINAS_FILAS_VIVAS, presupuestoMs = PRESUPUESTO_FILAS_VIVAS_MS, reloj = Date.now, campo = "id_del_proceso" } = {}) {
  const col = CAMPOS_FILAS_VIVAS.has(campo) ? campo : "id_del_proceso";
  const { crearCliente, escSoQL } = require("../../socrata.js");
  const { repartirDelta } = require("../../proyeccion.js");
  const base = process.env.SECOP_BASE_URL || "https://www.datos.gov.co/resource/p6dx-8zbt.json";
  const cli = crearCliente({ baseUrl: base, fetchImpl });
  const inicio = reloj();
  const unicos = [...new Set((ids || []).map(String).filter(Boolean))];
  const out = new Map();
  let consultas = 0;
  for (let i = 0; i < unicos.length; i += lote) {
    const parte = unicos.slice(i, i + lote);
    const where = `${col} in (${parte.map((x) => `'${escSoQL(x)}'`).join(",")})`;
    for (let pag = 0; ; pag++) {
      if (pag >= maxPaginas) return { ok: false, motivo: `un grupo de procesos guardados trae más de ${maxPaginas * pagina} filas en datos.gov.co: no se leyó a medias`, consultas };
      const restante = presupuestoMs - (reloj() - inicio);
      if (restante <= 0) return { ok: false, motivo: "datos.gov.co tardó más del tiempo que tiene el aviso para los procesos guardados", consultas };
      let filas;
      try {
        consultas++;
        filas = await cli.pedir({ "$select": "*,:id,:updated_at", "$where": where, "$order": ":id", "$limit": String(pagina), "$offset": String(pag * pagina) }, "procesos guardados", { plazoMs: Math.min(plazoMs, restante) });
      } catch (e) {
        return { ok: false, motivo: `datos.gov.co no respondió la consulta de los procesos guardados: ${String((e && e.message) || e).slice(0, 200)}`, consultas };
      }
      if (!Array.isArray(filas)) return { ok: false, motivo: "datos.gov.co respondió algo que no es una lista de procesos", consultas };
      for (const r of repartirDelta(filas).activo) {
        const id = r.id_del_proceso;
        if (!id) continue;
        const previa = out.get(id);
        if (!previa || String(r[":updated_at"] || "") > String(previa[":updated_at"] || "")) out.set(id, r);
      }
      if (filas.length < pagina) break;
    }
  }
  return { ok: true, filas: out, consultas };
}

/* QUÉ FILAS PUEDE USAR EL AVISO SIN DECIR ALGO QUE MIS PROCESOS NO DICE (revisión adversaria, 5-nov-2026: una regla de
   «cerrado hace menos de 35 días» fallaba en los dos sentidos — callaba la adjudicación que el delta ya había escrito en
   el corpus, y anunciaba un cambio de un cerrado que la compactación ya había retirado de la pantalla).
   · Un proceso que p6dx da por ABIERTO está en el corpus activo (la carga completa y el delta guardan todo lo abierto y
     admisible) y sale de la misma carga diaria de p6dx (se reemplaza entera, medido el 5-nov-2026): se usa la de p6dx.
   · Uno CERRADO o que p6dx no trae es DUDOSO: que siga en el corpus depende de la historia de la sincronización y de la
     compactación, que desde aquí no se ve. Para esos se lee el corpus (`filaViva`), exactamente como la pantalla. Así el
     corpus solo se lee los días en que hay un guardado vigente cerrado; `dudosos` lo cuenta.
   · Los procesos que ya son historia no se piden: `alertasDe` no avisa nada de ellos.
   Devuelve {vivas: Map, via, dudosos, consultas, motivo}. Si p6dx falla, todo sale del corpus (via «corpus»). */
/* lo que dice `filas_vivas.via`, en palabras de quien lo lee (sin jerga: «corpus» no va en una respuesta) */
const VIA_FILAS = Object.freeze({ datos: "datos.gov.co", base: "la base de datos de Detekta", mixta: "datos.gov.co y la base de datos de Detekta", ninguna: "ninguna: no hay procesos guardados vigentes" });
async function vivasParaAviso(redis, guardadosDe, opciones = {}) {
  const ids = [];
  for (const g of guardadosDe.values()) for (const [id, v] of Object.entries((g && g.procesos) || {})) if (v && !S.esHistoria(v.estado)) ids.push(id);
  const unicos = [...new Set(ids)];
  if (!unicos.length) return { vivas: new Map(), via: VIA_FILAS.ninguna, dudosos: 0, consultas: 0, motivo: null };
  /* el expediente de cada guardado, de su foto (6-nov-2026): con él se pide la publicación vigente */
  const pfGuardado = new Map();
  for (const g of guardadosDe.values()) for (const [id, v] of Object.entries((g && g.procesos) || {})) {
    const ref = refDeFoto(v && v.foto);
    if (ref.portafolio && !pfGuardado.has(id)) pfGuardado.set(id, ref);
  }
  const reloj = opciones.reloj || Date.now, inicio = reloj();
  const r = await filaVivaSinCorpus(unicos, opciones);
  if (!r.ok) return { vivas: await filaViva(redis, unicos, pfGuardado), via: VIA_FILAS.base, dudosos: unicos.length, consultas: r.consultas, motivo: r.motivo };
  /* LA PUBLICACIÓN VIGENTE DEL EXPEDIENTE (6-nov-2026): una consulta más a p6dx por expediente, no al corpus. Si falla,
     se sigue con la fila de cada número guardado, como antes (no se inventa la vigente). */
  let consultas = r.consultas;
  const pfDe = (id) => String((r.filas.get(id) && r.filas.get(id).id_del_portafolio) || (pfGuardado.get(id) && pfGuardado.get(id).portafolio) || "").trim();
  const pfs = [...new Set(unicos.map(pfDe).filter(Boolean))];
  const porPf = new Map();
  let expedientesSinLeer = null;
  if (pfs.length) {
    /* UN presupuesto para las dos consultas (revisión adversaria: la segunda reiniciaba el reloj) */
    const restante = (opciones.presupuestoMs || PRESUPUESTO_FILAS_VIVAS_MS) - (reloj() - inicio);
    const rp = restante > 0 ? await filaVivaSinCorpus(pfs, { ...opciones, campo: "id_del_portafolio", presupuestoMs: restante })
      : { ok: false, motivo: "no quedó tiempo para pedir los expedientes a datos.gov.co", consultas: 0 };
    consultas += rp.consultas || 0;
    if (rp.ok) for (const l of rp.filas.values()) { const pf = String(l.id_del_portafolio || "").trim(); if (!porPf.has(pf)) porPf.set(pf, []); porPf.get(pf).push(l); }
    else expedientesSinLeer = rp.motivo || "datos.gov.co no devolvió los expedientes";
  }
  const vivas = new Map();
  const dudosos = [];
  for (const id of unicos) {
    const pf = pfDe(id);
    const f = porPf.has(pf) ? S.vigenteDelExpediente(id, r.filas.get(id) || null, { ...(pfGuardado.get(id) || {}), portafolio: pf }, porPf.get(pf)) : r.filas.get(id);
    if (f && f.proceso_abierto === true) vivas.set(id, f); else dudosos.push(id);
  }
  if (dudosos.length) for (const [id, f] of await filaViva(redis, dudosos, pfGuardado)) vivas.set(id, f);
  return { vivas, via: !dudosos.length ? VIA_FILAS.datos : dudosos.length === unicos.length ? VIA_FILAS.base : VIA_FILAS.mixta, dudosos: dudosos.length, consultas, motivo: null, expedientes_sin_leer: expedientesSinLeer };
}

/* ═══ F0-7 · CONGELAR LA PREDICCIÓN QUE SE LE ENSEÑÓ ═══════════════════════
   `P(ganar)` no es falsable hoy: el corpus dice quién GANÓ, no a qué se
   presentó nadie. El estado del seguimiento (ganado/perdido) es justamente la
   etiqueta que falta — pero sin la predicción de AQUEL momento no hay nada
   contra qué compararla. Cada día sin guardarla es un día de datos que no
   vuelve, y es la ventaja defendible del producto: los datos de SECOP los baja
   cualquiera; el registro de qué decidió el contratista y cómo le fue, no.

   TRES DECISIONES QUE NO HAY QUE RE-APRENDER:

   · NO ES UN SEGUNDO CÁLCULO. Se llama a `desgloseDeProceso`, que ya arma el
     contexto (índices de competencia y de baja, promedios por departamento,
     colisiones, b_max de los borradores) y que YA tiene prueba de reproducir
     EXACTAMENTE el `p_ganar` del listado. Reconstruir aquí ese contexto sería
     una segunda derivación de la probabilidad: divergiría a la primera
     corrección aplicada a una sola — es `total_procesos`/`procesos_contados`
     otra vez, en la cifra con la que se decide a qué presentarse.
   · LA CALCULA EL SERVIDOR, jamás el cliente. La `foto` sí puede venir del
     cuerpo (es lo que el usuario tenía en pantalla), pero una `p` propuesta por
     el cliente envenenaría el único registro con el que se podrá validar el
     modelo, y un frontend viejo o cacheado mandaría la cifra de otro momento
     sin que nadie lo notara. Mismo criterio que `visto`, que se toma del corpus.
   · SOLO AL CREAR. Es la cifra del día en que DECIDIÓ, no la última: si se
     recalculara al actualizar el estado, cambiar «interesa» por «presentado»
     reescribiría la predicción con el modelo de hoy y se perdería justo lo que
     esto existe para conservar.

   Best-effort: si el desglose falla, se guarda `null` con su motivo y el guardado
   sigue. Perder el proceso guardado por no poder calcular una cifra de
   calibración sería cambiar el producto por su instrumentación. */
async function congelarPrediccion(redis, perfil, id) {
  const enBlanco = (motivo) => ({ p_ganar: null, motivo, congelada_el: new Date().toISOString(), desenlace: null });
  try {
    const { desgloseDeProceso } = require("../../probabilidad_desglose.js");
    const r = await desgloseDeProceso(redis, id, { perfil });
    if (!r || r.estado !== 200 || !r.cuerpo) return enBlanco("el proceso no está en el corpus");
    const c = r.cuerpo, ctx = c.contexto || {};
    if (c.probabilidad_final == null) return enBlanco("sin probabilidad calculable");
    return {
      p_ganar: c.probabilidad_final,
      /* A5: la cifra SIN el factor de precio viaja aparte — son dos preguntas
         («¿con qué opción salgo?» y «¿cuánto de eso lo pone mi precio?») y sin
         las dos no se puede diagnosticar POR QUÉ falló una predicción. */
      p_sin_precio: c.probabilidad_sin_precio == null ? null : c.probabilidad_sin_precio,
      banda_90: c.banda_90 || null,
      peso_datos_entidad: c.peso_datos_entidad == null ? null : c.peso_datos_entidad,
      rivales_esperados: ctx.rivales_esperados == null ? null : ctx.rivales_esperados,
      fuente_del_promedio: ctx.fuente_del_promedio || null,
      valor_esperado_cop: ctx.valor_esperado_cop == null ? null : ctx.valor_esperado_cop,
      baja_maxima: c.baja_maxima || null,
      congelada_el: new Date().toISOString(),
      /* El par (predicción, desenlace) es lo que hace falsable el modelo. Nace
         en null y solo lo fijan «ganado» y «perdido» (S.desenlaceDe): un
         guardado sin desenlace NO cuenta como derrota. */
      desenlace: null,
      motivo: null,
    };
  } catch (e) { return enBlanco(`no se pudo calcular: ${e.message}`); }
}

/* ═══ CON QUIÉN CONVIENE IR, CONGELADO AL GUARDAR (11-sep-2026) ═══
   Encargo del dueño: «que al momento de dar guardar en mis procesos me diga con
   quién conviene más y la justificación técnica simple». La lista sigue
   enseñando TODO lo alcanzable —solo o con cualquiera de las dos socias—; el
   VEREDICTO, que es lo que hay que leer despacio, se calcula aquí y viaja al
   expediente, que es donde el navegador entra justo después de guardar.

   SE CONGELA, por el mismo motivo que la predicción (F0-7): es el consejo del
   día en que DECIDIÓ. Si se recalculara en cada lectura, cargar mañana el
   registro de otra socia —o corregir un tope— cambiaría en silencio el consejo
   de un proceso que ya estudió, y no habría forma de saber sobre qué decidió.
   Lleva su fecha para que se vea.

   NO CUESTA UNA SOLA LECTURA DE MÁS: la fila viva del corpus ya está en la mano
   en el mismo punto donde se congela la predicción, y el módulo es puro (0,239
   ms por fila, medido). Por eso va FUERA del candado, como aquella.

   Best-effort con la misma regla: si falla, `null` CON su motivo y el guardado
   sigue. Perder el proceso por no poder calcular un consejo sería cambiar el
   producto por su adorno. */
/* CON EL MISMO CONTEXTO QUE LA LISTA (27-oct-2026, revisión adversaria): sin el
   conocimiento del corpus (equivalencias y vocabulario) el registro se juzgaba con menos
   que en la lista, y el consejo congelado podía contradecir la línea «Con PRODIAC…» que el
   dueño acababa de ver. `ctx` es el de `contextoGuia`, que el guardado ya cargaba para la
   guía: se carga ANTES y se usa dos veces, así que no cuesta una lectura de más. */
function congelarSocio(perfilId, viva, ctx = null) {
  const enBlanco = (motivo) => ({ recomendacion: null, frase: null, motivo, congelado_el: new Date().toISOString() });
  try {
    const { ID_DUENO, CANDIDATOS_CONSORCIO } = require("../../perfiles.js");
    /* solo para el perfil del dueño: un visitante con su RUP subido no tiene
       socias que ofrecerle, y suponerle unas sería inventarle un consorcio */
    if (perfilId !== ID_DUENO || !CANDIDATOS_CONSORCIO.length) return null;
    if (!viva) return enBlanco("el proceso no está en el corpus");
    const { socioPorProceso } = require("../../socio_por_proceso.js");
    const competencia = ctx && typeof ctx.compDe === "function" ? ctx.compDe(viva) : null;
    const r = socioPorProceso({ fila: viva, base: perfilId, candidatos: CANDIDATOS_CONSORCIO,
      ctx: { conocimiento: (ctx && ctx.conocimiento) || {}, competencia } });
    if (!r || !r.recomendacion) return enBlanco("no se pudo decidir con la información del proceso");
    return { ...r, motivo: null, congelado_el: new Date().toISOString() };
  } catch (e) { return enBlanco(`no se pudo calcular: ${e.message}`); }
}

/* EL CONSEJO CONGELADO FRENTE AL PLIEGO LEÍDO (revisión adversaria,
   26-sep-2026). El consejo no se reescribe; si los códigos que pide el pliego
   lo desmienten, viaja al lado `contraste_pliego` con la frase y la cifra
   (lib/reparto.consejoFrenteAlPliego). Best-effort: sin pliego o si algo
   falla, null y el consejo sale como siempre. */
function socioFrenteAlPliego(socio, viva, documentos) {
  try {
    if (!socio || !socio.recomendacion || !viva || !documentos) return null;
    const D = require("../../documentos_proceso.js");
    const codigos = D.participacionDe(documentos).codigos;
    if (!codigos || !Array.isArray(codigos.codigos) || !codigos.codigos.length) return null;
    const { PERFILES, ID_DUENO } = require("../../perfiles.js");
    const { salariosDelProceso, presupuestoEnSalarios } = require("../../salario_minimo.js");
    const { presupuestoDe } = require("../../rup.js");
    const { consejoFrenteAlPliego } = require("../../reparto.js");
    // este contraste solo niega: con el salario mínimo que menos pide (lib/salario_minimo)
    const { bajo } = presupuestoEnSalarios(presupuestoDe(viva), salariosDelProceso(viva));
    // la ESPECÍFICA primero, como el recomendador (lib/consorcio.recomendarReparto)
    const hechos = D.loQueDicen(documentos).hechos;
    const conCifra = (clave) => hechos.find((h) => h.clave === clave && h.tipo_valor === "smmlv" && Number.isFinite(Number(h.valor))) || null;
    const exp = conCifra("requisito_experiencia_especifica") || conCifra("requisito_experiencia_general");
    const r = socio.recomendacion;
    return consejoFrenteAlPliego({ recomendacion: r, dueno: PERFILES[ID_DUENO], socio: r.socio ? PERFILES[r.socio] || null : null,
      presupuestoSMMLV: bajo || 0, exigidaSMMLV: exp ? Number(exp.valor) : null, tipoContrato: viva.tipo_de_contrato || null, codigos });
  } catch { return null; }
}

/* ═══ La guía «Don Héctor» de cada guardado ═══
   Todo lo que hace falta para presentarse a ESE proceso con ESTE perfil
   (lib/guia_proceso). El contexto —perfil dinámico o consorcio cargado en
   PERFILES, conocimiento del matching, índice de competencia y de baja— se
   arma UNA vez por petición con las MISMAS funciones memoizadas del listado, y
   todo es best-effort: si algo falla, la guía sale sin ese dato y lo dice
   (`completa`, `sin_dato`), nunca tumba la respuesta de Mis procesos. */
async function contextoGuia(redis, perfil) {
  const ctx = { conocimiento: {}, compDe: () => null, bajaDe: () => null };
  try {
    const { recargarPerfiles } = require("../../perfiles.js");
    await recargarPerfiles(redis);
    const { esPerfilDinamico, cargarPerfilDinamico } = require("../../perfil_dinamico.js");
    const { esConsorcio, cargarConsorcio } = require("../../consorcio.js");
    if (esPerfilDinamico(perfil)) await cargarPerfilDinamico(redis, perfil);
    else if (esConsorcio(perfil)) await cargarConsorcio(redis, perfil);
  } catch { /* sin perfil cargado la guía sale sin juicio del registro */ }
  try {
    const L = require("../procesos/listar.js");
    const { competenciaDe } = require("../../indice_competencia.js");
    const { bajaDeMercado } = require("../../indice_baja.js");
    const [{ conocimiento }, { indice }, { indice: indiceBaja }] = await Promise.all([L.cargarConocimiento(redis), L.cargarIndice(redis), L.cargarIndiceBaja(redis)]);
    ctx.conocimiento = conocimiento || {};
    ctx.compDe = (l) => { try { return competenciaDe(indice, l); } catch { return null; } };
    ctx.bajaDe = (l) => { try { return bajaDeMercado(indiceBaja, l); } catch { return null; } };
  } catch { /* sin índices: la guía no cita competencia ni cuánto suelen bajar */ }
  return ctx;
}
function guiaPara(guardado, fila, perfil, ctx, ahoraMs, fechaManifestacionCronograma = null, documentos = null) {
  try {
    /* la ETAPA del guardado entra a la guía (22-sep-2026): a quien ya avisó que le
       interesa no se le pide avisar, y el requisito del sorteo se juzga por ella */
    return guiaDe({ fila: fila || null, foto: guardado.foto || null, perfil, ctx: { conocimiento: ctx.conocimiento, competencia: fila ? ctx.compDe(fila) : null, baja: fila ? ctx.bajaDe(fila) : null, ahoraMs, fechaManifestacionCronograma, documentos, etapa: guardado.estado || null } });
  } catch (e) { return { version: null, completa: false, error: `no se pudo generar la guía: ${String((e && e.message) || e)}` }; }
}
/* Los documentos del proceso que el navegador ya leyó (op=documentos): el índice
   con los HECHOS de cada uno vive en pliego:{id}:docs (3-sep-2026). Es lo que
   convierte la guía en una guía de ESE proceso. Best-effort: sin índice, la
   guía dice que los documentos están por leer y el navegador los pide. */
/* LOS CONSORCIOS CON QUE SE PUEDE PRESENTAR (5-nov-2026): los de config:consorcios, con su nombre y sus integrantes con
   su participación —para el selector y el filtro de Mis procesos—; ninguna cifra financiera (esas viven en op=consorcio).
   Sin la base, lista vacía: el selector ofrece solo «él solo» */
async function consorciosParaElegir(redis, perfil) {
  try {
    const todos = await require("../../consorcio.js").leerConsorcios(redis);
    // solo los consorcios de los que hace parte este perfil
    return Object.entries(todos).filter(([, c]) => (Array.isArray(c && c.integrantes) ? c.integrantes : []).some((i) => i && i.perfilId === perfil)).map(([id, c]) => ({ id, nombre: String((c && c.nombre) || id).slice(0, 120),
      integrantes: (Array.isArray(c && c.integrantes) ? c.integrantes : []).map((i) => ({ perfil: String(i.perfilId || ""), participacion: Number(i.participacion) })) }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es-CO"));
  } catch { return []; }
}

async function documentosDe(redis, ids) {
  const out = new Map();
  try {
    const { leerDocs } = require("../pliego/documentos.js");
    await Promise.all(ids.map(async (id) => { try { const d = await leerDocs(redis, id); if (d && d.indice) out.set(id, d); } catch { /* sin documentos */ } }));
  } catch { /* sin módulo de documentos */ }
  return out;
}

/* Los perfiles que TIENEN procesos guardados (6-sep-2026, M-COMP-03). Es un
   CENSO por la clave, no la lista de los perfiles fijos: un perfil
   creado por el onboarding también guarda procesos y una lista lo dejaría sin
   aviso. `seguimiento:detalle:…` es la caché de la ficha del competidor y no es
   un perfil — la misma frontera que ya declara lib/copia_datos. */
async function perfilesGuardados(redis) {
  const claves = await redis.scan(`${clave("")}*`);
  const out = new Set();
  for (const k of claves || []) {
    const m = new RegExp(`^${clave("([^:]+)")}$`).exec(String(k));
    if (m && PERFIL_RE.test(m[1])) out.add(m[1]);
  }
  return [...out].sort();
}

/* ═══ EL CAMINO «guardados → fila viva → enriquecido → alertas», UNA sola vez
   (6-sep-2026, M-COMP-03) ═══════════════════════════════════════════════════
   Lo recorren DOS llamadores: el GET de Mis procesos (esta misma pantalla) y el
   aviso diario por correo (lib/handlers/perfil/avisos.js). Copiarlo habría
   dejado dos derivaciones de lo que cierra y de lo que cambió, y el correo tiene
   que decir EXACTAMENTE lo que la pantalla dice: a la primera corrección de
   `alertasDe` una de las dos se quedaría atrás. `S.alertasDe` y `avisosDe` no se
   tocan: se llaman.
   · `ahora` se INYECTA (el correo lo necesita para poder probarse con una hora
     fija; la pantalla pasa Date.now()).
   · `conGuia` es lo caro (la guía de cada proceso, con índices y documentos) y
     solo lo pide la pantalla: el correo no la enseña.
   · `guardados` se pasa cuando el llamador ya los leyó, para no gastar un
     segundo GET de Redis en el mismo camino. */
/* EL ORDEN DE MIS PROCESOS: primero lo que cierra antes y sigue abierto; después lo cerrado, lo más reciente primero.
   Una sola definición (1-nov-2026): la lista entera y la vista ligera de entidades. El lector de la madrugada recorre
   las entidades en ese orden y para en su cupo, así que la entidad del proceso que cierra el martes va primero. */
function ordenDeLaLista(a, b) {
  const ca = a.dias_para_cierre, cb = b.dias_para_cierre;
  const aa = ca != null && ca >= 0, ab = cb != null && cb >= 0;
  if (aa !== ab) return aa ? -1 : 1;
  if (aa) return ca - cb;
  return String(b.actualizado || "").localeCompare(String(a.actualizado || ""));
}
/* la clave del resumen del dictamen para la lista de lo que hay que entregar (require diferido: lib/dictamen es grande) */
const claveEntregarDictamen = (id, perfil) => require("../../dictamen.js").claveEntregar(id, perfil);
async function alertasDelPerfil(redis, perfil, ahora, { conGuia = false, guardados = null, ligero = false, soloId = null, vivas: vivasDadas = null } = {}) {
  const g = guardados || await leerGuardados(redis, perfil);
  const ids = Object.keys(g.procesos);
  /* `vivas`: las filas ya pedidas por quien llama (el aviso de la mañana, sin corpus: `filaVivaSinCorpus`). */
  const vivas = vivasDadas instanceof Map ? vivasDadas : await filaViva(redis, ids, portafoliosDe(g, ids));
  /* UN comando para todas las fechas límite leídas de pliegos (peldaño 1): con
     ella la alerta dice «vence el martes 18» en vez de «verifique HOY». */
  const cron = await leerFechasCronograma(redis);
  /* LAS FECHAS QUE DICEN LOS DOCUMENTOS (3-nov-2026): UN comando (HMGET de los guardados) sobre
     `cronograma:hitos`, que op=documentos escribe al guardar cada índice. Se piden los ids de este
     perfil, no el hash entero. Una base que no responde da {} y cada proceso sigue con las fechas
     de SECOP II, como antes. */
  const hitosDocs = await require("../../manifestacion.js").leerHitosCronograma(redis, soloId ? ids.filter((x) => x === soloId) : ids);
  /* LO CARO SE PAGA UNA VEZ Y SOLO PARA QUIEN LO PIDE (7-sep-2026). La guía de
     un proceso cuesta los índices del listado, los documentos leídos y ~18 KiB
     de respuesta. Servirla para los 200 guardados en cada apertura de la
     pestaña era el grueso del gasto: `soloId` la calcula para UN proceso —el
     expediente que el usuario abrió— y la lista no la pide. */
  const idsGuia = conGuia ? (soloId ? ids.filter((x) => x === soloId) : ids) : [];
  const ctxG = idsGuia.length ? await contextoGuia(redis, perfil) : null;
  /* «SU PRECIO» (10-nov-2026): solo en el EXPEDIENTE de un proceso (soloId), los borradores de Precios del perfil de la
     petición —el mismo con que Precios los guarda—, leídos con la MISMA función que la lista (lib/baja_maxima). La
     petición ya pasó `autorizarToken`: son las cifras del dueño con su credencial. Un fallo no tumba el expediente: el
     precio dice que no se pudo leer (`no_se_leyo`), nunca «sin calcular». */
  let costosExp = null;
  if (soloId && idsGuia.includes(soloId)) {
    try { costosExp = await require("../../baja_maxima.js").cargarCostosPorProceso(redis, perfil); } catch { costosExp = null; }
  }
  /* CON QUÉ SE PRESENTA (5-nov-2026): la guía, lo que tiene que entregar y el dictamen de ESE proceso salen del perfil con que
     se presenta (un consorcio `cons_…` se arma con sus integrantes vivos). Si ya no existe —se borró en Mi empresa— vale el de
     la petición, y el proceso lo dice (`presentado_con_caducado`) */
  const perfilDeGuia = new Map();
  for (const id of idsGuia) {
    const pc = g.procesos[id] && g.procesos[id].presentado_con;
    if (!pc || pc === perfil) continue;
    let ok = false;
    try { const R = require("../../perfil_resolver.js"); const info = R.validarIdPerfil(pc); ok = !!(info.ok && (await R.cargarPerfilResuelto(redis, info)).ok); } catch { ok = false; }
    perfilDeGuia.set(id, ok ? pc : null);
  }
  const perfilGuia = (id) => (perfilDeGuia.has(id) ? perfilDeGuia.get(id) || perfil : perfil);
  const docsPorId = idsGuia.length ? await documentosDe(redis, idsGuia) : new Map();
  const conGuiaDe = new Set(idsGuia);
  const carpetas = carpetasDe(g);
  /* «LO QUE TIENE QUE ENTREGAR» (3-nov-2026, lib/entregar): solo en el EXPEDIENTE de un proceso (soloId), que es
     donde se pinta; la lista y el correo no la piden. Las filas del dictamen salen de su resumen pequeño
     (`dictamen:entregar:{id}:{perfil}`, lo escribe el dictamen al guardarse): leer el dictamen entero exigiría el
     texto del pliego en cada apertura */
  let resumenDictamen = null;
  if (soloId && conGuiaDe.has(soloId)) { try { resumenDictamen = await leerJSON(redis, claveEntregarDictamen(soloId, perfilGuia(soloId))); } catch { resumenDictamen = null; } }
  const procesos = ids.map((id) => {
    /* el expediente ya trae los documentos del proceso: sus fechas salen de ellos con la MISMA regla
       (Docs.hitosDeDocumentos) y no del registro, que puede ser de una lectura anterior */
    const docsDe = conGuiaDe.has(id) ? docsPorId.get(id) : null;
    let regDocs = hitosDocs[id] || null;
    if (docsDe) { try { regDocs = require("../../documentos_proceso.js").hitosDeDocumentos(docsDe); } catch { /* el del registro */ } }
    const e = S.enriquecer(g.procesos[id], vivas.get(id) || null, ahora, { fechaManifestacionCronograma: cron[id] || null, carpetas, hitosDocumentos: regDocs });
    if (!conGuiaDe.has(id)) return e;
    const contraste = e.socio ? socioFrenteAlPliego(e.socio, vivas.get(id) || null, docsPorId.get(id) || null) : null;
    const guia = guiaPara(g.procesos[id], vivas.get(id) || null, perfilGuia(id), ctxG, ahora, cron[id] || null, docsPorId.get(id) || null);
    if (perfilDeGuia.has(id)) { e.perfil_de_la_guia = perfilGuia(id); if (perfilDeGuia.get(id) == null) e.presentado_con_caducado = true; }
    let entregar = null;
    if (soloId === id) {
      try {
        entregar = require("../../entregar.js").listaParaEntregar({ docs: docsPorId.get(id) || null, guia, dictamen: resumenDictamen, documentos: e.documentos || [],
          hoy: hoyColombia(ahora), cierre: (e.proceso && e.proceso.fecha_cierre) || null });
      } catch { entregar = null; }
    }
    let precio = null;
    if (soloId === id) {
      // la fila viva o, si el corpus ya no la trae, la foto con los nombres del corpus: la MISMA conversión de la guía
      const filaP = vivas.get(id) || require("../../guia_proceso.js").filaDesdeFoto((g.procesos[id] && g.procesos[id].foto) || null);
      try {
        /* el techo del pliego definitivo leído (la guía de este proceso): el que Precios recibe desde Mis procesos */
        const tope = guia && guia.tope_oferta && guia.tope_oferta.fuente === "pliego" ? guia.tope_oferta.valor : null;
        precio = require("../../baja_maxima.js").precioDelExpediente(filaP, id, costosExp,
          { baja: filaP && ctxG ? ctxG.bajaDe(filaP) : null, competencia: filaP && ctxG ? ctxG.compDe(filaP) : null, techoPliego: tope });
      } catch { precio = { estado: "no_se_leyo" }; }
    }
    return { ...e, ...(contraste ? { socio: { ...e.socio, contraste_pliego: contraste } } : {}), guia, ...(soloId === id ? { entregar, precio } : {}) };
  }).sort(ordenDeLaLista);
  const hoy = hoyColombia(ahora);
  const alertas = S.alertasDe(procesos, { dias: 7, hoy });
  const porEstado = Object.fromEntries(S.ESTADOS.map((e) => [e, procesos.filter((p) => p.estado === e).length]));
  /* Cuántos hay en cada carpeta, contados AQUÍ y no en el navegador: la carpeta
     borrada ya cayó a null en `enriquecer`, así que «Sin carpeta» es exacto. */
  const porCarpeta = Object.fromEntries(carpetas.map((c) => [c.id, procesos.filter((p) => p.carpeta === c.id).length]));
  porCarpeta.sin_carpeta = procesos.filter((p) => !p.carpeta).length;
  const resumen = { total: procesos.length, abiertos: procesos.filter((p) => p.cerrado === false).length, cerrados: procesos.filter((p) => p.cerrado === true).length,
    presentados: porEstado.presentado, por_estado: porEstado, por_carpeta: porCarpeta,
    /* dónde gana: las mismas presentadas por entidad, tipo de obra y modalidad (lib/seguimiento.resultadosPor) */
    resultados_por: S.resultadosPor(procesos),
    tareas_pendientes: procesos.reduce((n, p) => n + ((p.tareas_resumen && p.tareas_resumen.pendientes) || 0), 0),
    tareas_vencidas: procesos.reduce((n, p) => n + ((p.tareas_resumen && p.tareas_resumen.vencidas) || 0), 0),
    /* el papeleo del expediente: lo que falta y lo que caduca antes del cierre */
    documentos_por_conseguir: procesos.reduce((n, p) => n + ((p.documentos_resumen && p.documentos_resumen.por_conseguir) || 0), 0),
    documentos_vencidos: procesos.reduce((n, p) => n + ((p.documentos_resumen && p.documentos_resumen.vencidos) || 0), 0),
    documentos_vencen_antes_del_cierre: procesos.reduce((n, p) => n + ((p.documentos_resumen && p.documentos_resumen.vencen_antes_del_cierre) || 0), 0),
    avisos_proximos: S.contarAvisosProximos(procesos, { dias: 7, hoy }),
    cambios_pendientes: procesos.reduce((n, p) => n + (p.cambios_pendientes || 0), 0),
    /* `abiertas` = todavía vale la pena avisar (con certeza abiertas + las que
       están dentro de la ventana); `urgentes` ⊂ `abiertas` = hay que entrar a
       SECOP II HOY. Los predicados salen de lib/manifestacion: dos definiciones
       de «todavía se puede» divergirían. */
    manifestaciones_abiertas: procesos.filter((p) => manifVigente(p.manifestacion)).length,
    manifestaciones_urgentes: procesos.filter((p) => manifUrgente(p.manifestacion)).length,
    /* lo que enciende la insignia de la pestaña: cambios sin ver + alertas de urgencia alta */
    atencion: alertas.filter((a) => a.urgencia === "alta").length };
  return { procesos, alertas, resumen, carpetas: carpetas.map((c) => ({ ...c, n_procesos: porCarpeta[c.id] || 0 })), hoy };
}

/* ═══ CON CUÁNTO OFERTARON TODOS (27-sep-2026, R-11) ═══════════════════════
   Las ofertas de wi7w-2nvm se piden por la llave del EXPEDIENTE (CO1.BDOS…),
   que sale de la regla única de lib/handlers/pliego/documentos (`portafolioDe`:
   la fila viva, la foto guardada o p6dx), y se agrupan en lib/ofertas.
   Al lado, las fases del mismo expediente en p6dx dicen quién ganó, con cuánto,
   cuántos respondieron y el presupuesto contra el que se miden. TRES REGLAS:
   · la consulta va AGRUPADA por identificador de oferta: la fuente repite cada
     oferta (1.836 filas para 99 ofertas; 192.740 para 39, medido) y en crudo
     las primeras 5.000 filas de ese segundo proceso eran UNA sola oferta. En
     esos procesos gigantes SECOP II no alcanza a agrupar a tiempo (ni con
     DISTINCT ni ordenando: más de 45 s, medido): se dice que no se pudo y
     jamás se lee a medias, porque «1 de 39» sería una lista creíble y falsa;
   · si el expediente tiene más de una fase o lote con ofertas, las ofertas de
     wi7w no dicen a cuál pertenecen: no se calcula «por debajo del
     presupuesto» ni la cobertura (un presupuesto de un lote contra ofertas de
     otro es una cifra creíble y falsa), y se dice;
   · una fuente que no responde es null con su motivo, jamás una lista vacía:
     «nadie ofertó» y «no se pudo consultar» son cosas distintas. */
const TOPE_OFERTAS = 1000;
/* Los NIT de un perfil: el suyo y, si es un consorcio, los de sus integrantes. Sin NIT en el registro, ninguno (la
   oferta propia se sigue reconociendo por el valor anotado, como antes). */
function nitsDelPerfil(perfilId) {
  try {
    const { PERFILES } = require("../../perfiles.js");
    const p = Object.prototype.hasOwnProperty.call(PERFILES, perfilId) ? PERFILES[perfilId] : null;
    if (!p) return [];
    const out = [p.nit, ...(Array.isArray(p.integrantes) ? p.integrantes.map((i) => (i && i.perfil ? i.perfil.nit : i && i.nit)) : [])];
    return [...new Set(out.filter((x) => typeof x === "string" && /\d{6,}/.test(x.replace(/\D/g, ""))))];
  } catch { return []; }
}
async function ofertasDelProceso(idProceso, guardado, { log = () => {}, fila = null, nitsPropios = [], leerCaptura = null } = {}) {
  const base = { ok: false, fuente: "wi7w-2nvm", id_del_portafolio: null, ofertas: [], motivo: null };
  const foto = (guardado && guardado.foto) || {};
  const cli = (b) => crearCliente({ baseUrl: b, log });
  const { portafolioDe } = require("../pliego/documentos.js");
  const llave = await portafolioDe(null, idProceso, { log, fila: fila || null, conocida: foto.id_del_portafolio ? { portafolio: foto.id_del_portafolio, desde: "guardado" } : null });
  if (!llave.ok) return { ...base, motivo: llave.motivo };
  if (!llave.portafolio) return { ...base, ok: true, motivo: "SECOP II no publica este proceso en datos.gov.co con su número de expediente: sus ofertas no se pueden consultar (pasa con los de SECOP I y la tienda virtual)." };
  const pf = llave.portafolio;
  let filas = null, motivo = null, fases = null;
  await Promise.all([
    conTiempo(cli(BASES.ofertas()).pedir({
      "$select": "identificador_de_la_oferta,nombre_proveedor,nit_del_proveedor,valor_de_la_oferta,moneda,count(*) as filas",
      "$where": `id_del_proceso_de_compra='${escSoQL(pf)}'`,
      "$group": "identificador_de_la_oferta,nombre_proveedor,nit_del_proveedor,valor_de_la_oferta,moneda", "$limit": String(TOPE_OFERTAS),
    }, "ofertas del proceso", { plazoMs: TIEMPO_MAX_MS }), TIEMPO_MAX_MS).then((r) => { filas = Array.isArray(r) ? r : []; })
      .catch((e) => { log(`seguimiento/ofertas: ${e && e.message}`); motivo = "no se pudo consultar las ofertas del proceso: SECOP II no respondió a tiempo. En los procesos grandes la fuente repite cada oferta miles de veces y a veces no alcanza; vuelva a intentarlo más tarde."; }),
    conTiempo(cli(BASES.adjudicaciones()).pedir({
      "$select": "id_del_proceso,adjudicado,nombre_del_proveedor,valor_total_adjudicacion,precio_base,respuestas_al_procedimiento,numero_de_lotes",
      "$where": `id_del_portafolio='${escSoQL(pf)}'`, "$limit": "50",
    }, "fases del proceso", { plazoMs: TIEMPO_MAX_MS }), TIEMPO_MAX_MS).then((r) => { fases = Array.isArray(r) ? r : []; })
      .catch((e) => log(`seguimiento/fases: ${e.message}`)),
  ]);
  if (filas == null) return { ...base, id_del_portafolio: pf, motivo };
  /* en el tope, la lista está CORTADA (sin orden, por dónde sea): «la más baja»
     y el puesto saldrían de un pedazo, y «faltan N» culparía a la fuente */
  if (filas.length >= TOPE_OFERTAS) return { ...base, id_del_portafolio: pf, motivo: `no se pudo consultar las ofertas del proceso completas: SECOP II devuelve más de ${TOPE_OFERTAS} registros y leer una parte daría una lista falsa. Consulte las ofertas en SECOP II.` };
  /* las fases que recibieron ofertas: las que publican respuestas (el 0 de esa
     columna es sin dato) o las adjudicadas. p6dx repite la fila de un proceso
     con VARIOS adjudicatarios cruzando nombres y valores (medido: CO1.REQ.10672613,
     dos lotes, cuatro filas con los dos nombres por los dos valores), así que
     «varios lotes» se lee por nombres y por valores distintos, y un valor
     adjudicado solo se atribuye cuando hay UN adjudicatario y UN valor. Y
     ANTES de adjudicar la fila es una sola: los lotes se leen de
     `numero_de_lotes`, que p6dx publica («0» = un solo lote; medido
     CO1.REQ.10221135: «2», sin adjudicar, 72 ofertas, y sin esa columna la más
     baja salía «56,7 % por debajo» del presupuesto de los dos lotes juntos).
     Un expediente que p6dx no devuelve (fases vacías) es «no se sabe», no «un
     lote». */
  const esSi = (f) => String(f.adjudicado || "").trim().toLowerCase() === "si";
  const conOfertas = (fases || []).filter((f) => num(f.respuestas_al_procedimiento) > 0 || esSi(f));
  const { agruparOfertas, normNombre } = require("../../ofertas.js");
  const adj = (fases || []).filter((f) => esSi(f) && S.nitONull(f.nombre_del_proveedor));
  const nombresGan = new Map();
  for (const f of adj) { const k = normNombre(f.nombre_del_proveedor); if (!nombresGan.has(k)) nombresGan.set(k, String(f.nombre_del_proveedor).trim()); }
  const valoresGan = new Set(adj.map((f) => num(f.valor_total_adjudicacion)).filter((v) => v != null && v > 0).map(Math.round));
  const reqs = new Set(conOfertas.map((f) => String(f.id_del_proceso || "").trim()));
  const conLotes = (fases || []).some((f) => num(f.numero_de_lotes) > 1);
  const varias = fases == null || !fases.length ? null : reqs.size > 1 || nombresGan.size > 1 || valoresGan.size > 1 || conLotes;
  const valorUnico = !varias && valoresGan.size === 1 ? [...valoresGan][0] : null;
  const ganadores = [...nombresGan.values()].map((nombre) => ({ nombre, valor_cop: valorUnico }));
  const fase = varias === false && conOfertas.length ? conOfertas[0] : null;
  /* el presupuesto de la fase que recibió las ofertas (publicado); sin ella, el de
     la foto; con varias fases o lotes —o sin saberlo, porque p6dx no respondió—,
     ninguno: un presupuesto total contra la oferta de un lote es un «por debajo»
     creíble y falso */
  const presupuesto = varias !== false ? null : (fase && num(fase.precio_base) > 0 ? num(fase.precio_base) : foto.presupuesto_cop || null);
  const g = agruparOfertas(filas, {
    presupuestoCop: presupuesto,
    suOferta: guardado && guardado.oferta,
    respuestas: fase ? fase.respuestas_al_procedimiento : null,
    ganadores: ganadores.map((x) => ({ nombre: x.nombre, valor: x.valor_cop })),
    mezcla: varias !== false,
    nitsPropios,
  });
  /* POR QUÉ QUEDÓ ASÍ (proceso 14.2): las ofertas y, si la aplicación ya leyó la evaluación de este expediente, lo que
     ella dice de la oferta del usuario (lib/ofertas.explicarResultado). Una evaluación que no se pudo leer no tumba nada */
  let captura = null;
  if (typeof leerCaptura === "function") { try { captura = await leerCaptura(pf); } catch (e) { log(`seguimiento/evaluacion: ${e && e.message}`); captura = null; } }
  const explicacion = require("../../ofertas.js").explicarResultado(g, captura);
  return {
    ...base, ok: true, id_del_portafolio: pf, id_del_portafolio_desde: llave.desde,
    ...g,
    presupuesto_cop: presupuesto,
    ganadores,
    /* true = el expediente tiene varias fases o lotes con ofertas y no se sabe a
       cuál va cada una; null = p6dx no respondió o no trae el expediente (ni
       lotes ni ganador): las dos cosas apagan el puesto, la del medio y el
       «por debajo» */
    varias_fases_o_lotes: varias,
    ...(explicacion ? { explicacion } : {}),
    motivo: g.distintas ? null : filas.length && g.hay_confidenciales ? "Las ofertas de este proceso están marcadas como confidenciales en SECOP II: no se publica ni quién ni cuánto."
      : "datos.gov.co todavía no publica las ofertas de este proceso (aparecen después de la apertura de ofertas; en los que no cierran en SECOP II, nunca).",
    consultado_el: new Date().toISOString(),
  };
}

/* ═══ La ficha de los competidores de UN proceso ═══
   Quiénes se presentaron (hgi6) y, en paralelo, con cuánto ofertó cada uno
   (wi7w, R-11): una fuente caída no tumba a la otra. */
async function detalleCompetencia(idProceso, guardado, { log = () => {}, fila = null, nitsPropios = [], leerCaptura = null } = {}) {
  const [comp, ofertas] = await Promise.all([
    competidoresDelProceso(idProceso, guardado, { log }),
    ofertasDelProceso(idProceso, guardado, { log, fila, nitsPropios, leerCaptura }).catch((e) => ({ ok: false, fuente: "wi7w-2nvm", ofertas: [], motivo: `no se pudo consultar las ofertas del proceso: ${String((e && e.message) || e)}` })),
  ]);
  return { ...comp, ofertas };
}

async function competidoresDelProceso(idProceso, guardado, { log = () => {} } = {}) {
  const base = { ok: false, id: idProceso, fuente: "hgi6-6wh3", proponentes: [], motivo: null };
  const cli = (b) => crearCliente({ baseUrl: b, log });
  let filas;
  try {
    filas = await conTiempo(cli(BASES.proponentes()).pedir({
      "$select": "proveedor,nit_proveedor,codigo_entidad,nit_entidad,entidad_compradora,fecha_publicaci_n",
      "$where": `id_procedimiento='${escSoQL(idProceso)}'`, "$limit": "200",
    }, "proponentes del proceso", { plazoMs: TIEMPO_MAX_MS }), TIEMPO_MAX_MS);
  } catch (e) { return { ...base, motivo: `no se pudo consultar la lista de proponentes del proceso: ${String((e && e.message) || e)}` }; }
  if (!filas || !filas.length) {
    return { ...base, ok: true, motivo: "datos.gov.co no publica proponentes para este proceso todavía (aparecen tras la apertura de ofertas; en procesos que no cierran en SECOP II, nunca)." };
  }
  const codigoEntidad = String(filas[0].codigo_entidad || "").trim() || null;
  const nitEntidad = S.nitONull(filas[0].nit_entidad);
  const props = new Map();
  for (const f of filas) {
    const nombre = String(f.proveedor || "").trim(); if (!nombre) continue;
    const nit = S.nitONull(f.nit_proveedor);
    const k = nit ? `nit:${nit}` : `n:${nombre.toUpperCase()}`;
    if (!props.has(k)) props.set(k, { nombre, nit });
  }
  const lista = [...props.values()].slice(0, TOP_PROPONENTES);
  const nits = lista.map((p) => p.nit).filter(Boolean);
  const enLista = nits.map((n) => `'${escSoQL(n)}'`).join(",");

  const veces = new Map(), ganadas = new Map(), vigentes = new Map();
  /* Si la consulta RESPONDIÓ, un proponente con NIT que no aparece en ella
     tiene CERO (veces / ganadas): la fuente lo dice. Si la consulta FALLÓ, no
     se sabe y viaja null. Son dos cosas distintas y se distinguen (R1). */
  const respondio = { veces: false, ganadas: false };
  const tareas = [];
  if (codigoEntidad && nits.length) {
    tareas.push(conTiempo(cli(BASES.proponentes()).pedir({
      "$select": "nit_proveedor,count(*) as veces,max(fecha_publicaci_n) as ultima",
      "$where": `codigo_entidad='${escSoQL(codigoEntidad)}' AND nit_proveedor in (${enLista})`,
      "$group": "nit_proveedor", "$limit": "100",
    }, "veces ante la entidad", { plazoMs: TIEMPO_MAX_MS }), TIEMPO_MAX_MS).then((r) => { respondio.veces = true; for (const g of r || []) veces.set(String(g.nit_proveedor), { veces: num(g.veces), ultima: String(g.ultima || "").slice(0, 10) || null }); })
      .catch((e) => log(`seguimiento/veces: ${e.message}`)));
  }
  if (nitEntidad && nits.length) {
    tareas.push(conTiempo(cli(BASES.adjudicaciones()).pedir({
      "$select": "nit_del_proveedor_adjudicado,count(*) as ganadas,max(fecha_adjudicacion) as ultima,sum(valor_total_adjudicacion) as valor",
      "$where": `nit_entidad='${escSoQL(nitEntidad)}' AND adjudicado='Si' AND nit_del_proveedor_adjudicado in (${enLista})`,
      "$group": "nit_del_proveedor_adjudicado", "$limit": "100",
    }, "ganadas ante la entidad", { plazoMs: TIEMPO_MAX_MS }), TIEMPO_MAX_MS).then((r) => { respondio.ganadas = true; for (const g of r || []) ganadas.set(String(g.nit_del_proveedor_adjudicado), { ganadas: num(g.ganadas), ultima: String(g.ultima || "").slice(0, 10) || null, valor: num(g.valor) != null && num(g.valor) > 0 ? Math.round(num(g.valor)) : null }); })
      .catch((e) => log(`seguimiento/ganadas: ${e.message}`)));
  }
  /* CONTRATOS VIGENTES EN UNA SOLA CONSULTA (6-sep-2026, M-DGF-04). Era un
     `pedir` por NIT: 3 + P peticiones a datos.gov.co por proceso guardado (con
     P = 8, once), y el cupo sin token —que Socrata no publica— se agota entre
     varias personas. Ahora una sola `documento_proveedor in (…)`, con el tope por
     NIT multiplicado por los NIT, y el reparto se hace aquí; la salida por NIT
     (cuántos, valor, entidades, las 5 firmas más recientes) no cambia. NO va con
     `$group`: el agregado del servidor no devuelve ni las firmas ni las entidades
     que la pantalla enseña. La regla «si la consulta respondió, el NIT que no
     aparece tiene cero» se conserva: todos los NIT reciben su entrada. */
  if (nits.length) {
    tareas.push(conTiempo(cli(BASES.contratos()).pedir({
      "$select": "documento_proveedor,nombre_entidad,valor_del_contrato,fecha_de_firma,fecha_de_fin_del_contrato,estado_contrato",
      "$where": `documento_proveedor in (${enLista}) AND estado_contrato in ('En ejecución','Modificado','Suspendido','Prorrogado')`,
      "$order": "fecha_de_firma desc", "$limit": String(TOPE_VIGENTES_POR_NIT * nits.length),
    }, "contratos vigentes", { plazoMs: TIEMPO_MAX_MS }), TIEMPO_MAX_MS).then((r) => {
      const porNit = new Map(nits.map((n) => [n, []]));
      for (const f of r || []) { const l = porNit.get(String(f.documento_proveedor ?? "").trim()); if (l) l.push(f); }
      for (const [nit, l] of porNit) vigentes.set(nit, resumirVigentes(l));
    }).catch((e) => log(`seguimiento/vigentes: ${e.message}`)));
  }
  await Promise.all(tareas);
  return {
    ...base, ok: true,
    entidad: { codigo: codigoEntidad, nit: nitEntidad, nombre: String(filas[0].entidad_compradora || (guardado && guardado.foto && guardado.foto.entidad) || "").trim() || null },
    proponentes_totales: props.size,
    proponentes: lista.map((p) => S.fichaCompetidor(p, {
      veces: p.nit ? (veces.get(p.nit) || (respondio.veces ? { veces: 0, ultima: null } : null)) : null,
      ganadas: p.nit ? (ganadas.get(p.nit) || (respondio.ganadas ? { ganadas: 0, ultima: null, valor: null } : null)) : null,
      vigentes: p.nit ? vigentes.get(p.nit) : null,
    })),
    fuentes_consultadas: { veces_ante_entidad: codigoEntidad ? "hgi6-6wh3 por codigo_entidad" : "sin código de entidad", ganadas: nitEntidad ? "p6dx-8zbt por nit_entidad (los NIT se comparten entre regionales: puede sumar hermanas)" : "sin NIT de entidad", vigentes: "jbjy-vk9h por documento_proveedor" },
    lectura: "Quiénes se presentaron a este proceso y qué dicen las fuentes abiertas de cada uno. La inhabilidad se verifica por NIT con «Verificar» (SIRI + multas). Lo que no está, no se inventa.",
    consultado_el: new Date().toISOString(),
  };
}

module.exports = async function handler(req, res) {
  const q = req.query || {};
  res.setHeader("Cache-Control", "no-store");
  const permiso = await autorizarToken(req, q);
  if (!permiso.ok) return res.status(permiso.status).json({ ok: false, error: permiso.error, como_autenticar: permiso.como_autenticar });
  if (!hayCredenciales()) return res.status(503).json({ ok: false, error: "Faltan credenciales de Upstash Redis en el despliegue." });
  const redis = crearRedis({});
  const metodo = String(req.method || "GET").toUpperCase();
  const perfil = String(q.perfil || "").trim();

  if (metodo === "POST") {
    const cuerpo = await leerCuerpo(req, { maxBytes: MAX_BYTES });
    if (!cuerpo.ok) return res.status(cuerpo.status).json({ ok: false, error: cuerpo.error });
    const d = cuerpo.datos || {};
    const p = String(d.perfil || perfil || "").trim();
    const id = String(d.id || "").trim();
    if (!PERFIL_RE.test(p)) return res.status(400).json({ ok: false, error: "Falta «perfil»." });

    /* ══ LAS CARPETAS DEL CASILLERO (7-sep-2026) ══════════════════════════════
       Tres acciones —crear, cambiar el nombre y quitar— plegadas en ESTE MISMO
       POST: un endpoint nuevo sería un archivo nuevo en `api/` y la suite fija
       ese conteo. Van ANTES de exigir `id` porque una carpeta no es un proceso.
       Todas dentro del candado corto del perfil: dos carpetas creadas a la vez
       dejaban una sola, que es el defecto que ya costó el candado de los
       guardados (M-INF, 6-sep-2026).
       QUITAR UNA CARPETA NO BORRA NI UN PROCESO: los suelta a «Sin carpeta» y la
       respuesta dice cuántos quedaron sueltos — una acción destructiva silenciosa
       sobre veinte procesos guardados es exactamente lo que esta pestaña no puede
       permitirse. */
    const accion = String(d.accion || "").trim();
    if (accion.startsWith("carpeta_")) {
      const ahoraC = new Date().toISOString();
      let rc;
      try {
        rc = await conCandado(redis, claveCandado(p), CANDADO_CORTO_TTL_SEG, async () => {
          const g = await leerGuardados(redis, p);
          const carpetas = carpetasDe(g);
          const mismoNombre = (a, b) => String(a).toLocaleLowerCase("es-CO") === String(b).toLocaleLowerCase("es-CO");
          if (accion === "carpeta_crear") {
            const nombre = S.textoLimpio(d.nombre, S.LARGO_CARPETA);
            if (!nombre) return { status: 400, cuerpo: { ok: false, error: "Escriba un nombre para la carpeta." } };
            /* Un nombre repetido no es un error que deje al usuario sin salida:
               se le devuelve la carpeta que ya tenía y la pantalla la abre. */
            const ya = carpetas.find((c) => mismoNombre(c.nombre, nombre));
            if (ya) return { status: 200, cuerpo: { ok: true, perfil: p, carpeta: ya, ya_existia: true, carpetas } };
            if (carpetas.length >= S.MAX_CARPETAS) return { status: 400, cuerpo: { ok: false, error: `Ya tiene ${S.MAX_CARPETAS} carpetas, que es el tope. Quite alguna que no use y vuelva a intentarlo.` } };
            const nueva = { id: S.idNuevo("c", new Set(carpetas.map((c) => c.id)), Date.parse(ahoraC) || Date.now()), nombre, creada: ahoraC };
            g.carpetas = [...carpetas, nueva];
            await escribirJSON(redis, clave(p), g);
            return { status: 200, cuerpo: { ok: true, perfil: p, carpeta: nueva, ya_existia: false, carpetas: g.carpetas } };
          }
          /* la acción se comprueba ANTES de buscar la carpeta: con una acción
             inventada el 404 «esa carpeta ya no existe» mandaba a mirar donde
             no estaba el problema */
          if (accion !== "carpeta_renombrar" && accion !== "carpeta_quitar") {
            return { status: 400, cuerpo: { ok: false, error: "Acción de carpeta desconocida: use carpeta_crear, carpeta_renombrar o carpeta_quitar." } };
          }
          const idC = S.textoLimpio(d.carpeta, 40);
          const cual = carpetas.find((c) => c.id === idC) || null;
          if (!cual) return { status: 404, cuerpo: { ok: false, error: "Esa carpeta ya no existe en este perfil." } };
          if (accion === "carpeta_renombrar") {
            const nombre = S.textoLimpio(d.nombre, S.LARGO_CARPETA);
            if (!nombre) return { status: 400, cuerpo: { ok: false, error: "Escriba un nombre para la carpeta." } };
            g.carpetas = carpetas.map((c) => (c.id === idC ? { ...c, nombre } : c));
            await escribirJSON(redis, clave(p), g);
            return { status: 200, cuerpo: { ok: true, perfil: p, carpeta: { ...cual, nombre }, carpetas: g.carpetas } };
          }
          let sueltos = 0;
          for (const k of Object.keys(g.procesos)) {
            if (g.procesos[k] && g.procesos[k].carpeta === idC) { g.procesos[k].carpeta = null; sueltos++; }
          }
          g.carpetas = carpetas.filter((c) => c.id !== idC);
          await escribirJSON(redis, clave(p), g);
          return { status: 200, cuerpo: { ok: true, perfil: p, quitada: cual, procesos_sueltos: sueltos, carpetas: g.carpetas } };
        }, { accion: "organizar las carpetas" });
      } catch (e) {
        if (esCandadoOcupado(e)) return res.status(409).json(cuerpoCandadoOcupado(e));
        throw e;
      }
      return res.status(rc.status).json(rc.cuerpo);
    }

    if (!ID_RE.test(id)) return res.status(400).json({ ok: false, error: "Falta «id» del proceso (id_del_proceso, p. ej. CO1.REQ.123)." });
    const ahora = new Date().toISOString();
    /* LO PESADO, FUERA DEL CANDADO: la fila viva del corpus (una vez, para todos
       los usos) y la predicción a congelar. Se lee el guardado una primera vez
       solo para saber si hay que calcularla; la decisión final la toma la
       lectura de DENTRO del candado, que es la que vale. */
    /* el guardado se lee ANTES para pasar su expediente a `filaViva` (revisión adversaria del 6-nov-2026: sin él, con la
       fila del borrador fuera del corpus, «Enterado» no veía la publicación vigente y el aviso se repetía cada mañana) */
    const gPrevio = await leerGuardados(redis, p);
    const vivas = await filaViva(redis, [id], portafoliosDe(gPrevio, [id]));
    const viva = vivas.get(id) || null;
    const pre = d.enterado === true ? null : (gPrevio.procesos[id] || null);
    /* las adendas del registro del proceso (fuera del candado: es una lectura), para «Enterado» y para el primer guardado.
       null = el registro no existe o es de antes de las adendas: «sin dato», no «ninguna» */
    let adendasHoy = null;
    try { const reg = (await require("../../manifestacion.js").leerHitosCronograma(redis, [id]))[id]; adendasHoy = reg && Array.isArray(reg.adendas) ? reg.adendas : null; } catch { adendasHoy = null; }
    const prediccionNueva = d.enterado === true || pre ? null : await congelarPrediccion(redis, p, id);
    const ctxNuevo = d.enterado === true || pre ? null : await contextoGuia(redis, p);
    const socioNuevo = d.enterado === true || pre ? null : congelarSocio(p, viva, ctxNuevo);
    /* los consorcios del dueño (config:consorcios), para validar `presentado_con`: una lectura, fuera del candado */
    let consorciosG = {};
    if (Object.prototype.hasOwnProperty.call(d, "presentado_con")) { try { consorciosG = await require("../../consorcio.js").leerConsorcios(redis); } catch { consorciosG = {}; } }
    let r;
    try {
      r = await conCandado(redis, claveCandado(p), CANDADO_CORTO_TTL_SEG, async () => {
        const g = await leerGuardados(redis, p);
        const existente = g.procesos[id] || null;
        if (!existente && Object.keys(g.procesos).length >= S.MAX_GUARDADOS) return { status: 400, cuerpo: { ok: false, error: `Tope de ${S.MAX_GUARDADOS} procesos guardados por perfil.` } };
        /* «Enterado»: el usuario vio los cambios → la foto VIVA del corpus pasa a
           ser la referencia (`visto`); no toca la foto original ni el estado. Se
           toma del SERVIDOR (corpus), no del cliente: es lo que se va a comparar. */
        if (d.enterado === true) {
          if (!existente) return { status: 404, cuerpo: { ok: false, error: "Ese proceso no está guardado en este perfil." } };
          const fotoViva = viva ? S.fotoViva(viva) : null;
          existente.visto = fotoViva || existente.visto || existente.foto;
          existente.visto_el = ahora;
          /* …y las adendas (4-nov-2026). Se dan por vistas las que ya no eran nuevas y las que la pantalla ENSEÑÓ (`adendas_vistas`,
             los ids del aviso que tenía delante): una adenda que entró al registro entre que se pintó la lista y se pulsó —la lectura
             de documentos corre justo después de abrir Mis procesos— sigue pendiente (revisión adversaria, reproducido). Una pantalla
             vieja que no las manda da por vistas todas las de hoy, como antes. Sin registro no se toca: «sin dato» no es «ninguna». */
          if (adendasHoy) {
            const nuevasAhora = new Set(S.adendasNuevas(adendasHoy, existente).map((a) => String(a.id)));
            const ids = adendasHoy.map((a) => String(a.id));
            const ensenadas = Array.isArray(d.adendas_vistas) ? new Set(d.adendas_vistas.map(String)) : new Set(ids);
            existente.visto_adendas = ids.filter((x) => !nuevasAhora.has(x) || ensenadas.has(x)).slice(0, 30);
          }
          await escribirJSON(redis, clave(p), g);
          return { status: 200, cuerpo: { ok: true, perfil: p, id, enterado: true, visto_el: ahora, en_corpus: !!viva } };
        }
        // la foto viene del cliente (la fila que tenía en pantalla) o se toma del corpus
        let foto = d.foto && typeof d.foto === "object" ? S.fotoDe({ ...d.foto, id_del_proceso: id }) : (existente ? existente.foto : null);
        if (!existente && viva) {
          /* al guardar por primera vez, la referencia para «cambió» es la fila VIVA
             del corpus (con su estado en SECOP II), no la que el cliente tenía en
             pantalla: así un cambio de estado desde el día de guardar se detecta */
          foto = S.fotoAlGuardar(foto, viva);   // una sola regla, con prueba (lib/seguimiento)
        }
        if ((!foto || !foto.nombre) && viva) foto = S.fotoDe(viva);
        const estado = S.normalizarEstado(d.estado || (existente && existente.estado) || "interesa");
        /* F0-7 · la predicción se congela al CREAR y NO se vuelve a calcular: es la
           cifra del día en que decidió. Lo único que se actualiza después es su
           DESENLACE, cuando el estado lo fija (ganado/perdido). Un guardado
           anterior a esta versión no tiene predicción y se queda sin ella:
           recalcularla hoy y etiquetarla con la fecha de entonces sería inventar el
           dato que esto existe para conservar. Una predicción que venga en el
           cuerpo se IGNORA: la calcula el servidor (ver congelarPrediccion). Si
           el guardado apareció entre la lectura previa y esta, manda la suya. */
        let prediccion = existente ? (existente.prediccion || null) : (prediccionNueva || await congelarPrediccion(redis, p, id));
        /* el veredicto de socio sigue la MISMA regla: solo al crear, y lo que
           venga del cliente se ignora — lo calcula el servidor */
        const socio = existente ? (existente.socio || null) : (socioNuevo || congelarSocio(p, viva, ctxNuevo));
        if (prediccion) {
          const des = S.desenlaceDe(estado);
          if (des !== prediccion.desenlace) prediccion = { ...prediccion, desenlace: des, desenlace_el: des == null ? null : ahora };
        }
        /* EL CASILLERO (7-sep-2026) · UNA SOLA REGLA PARA LOS TRES CAMPOS DEL
           USUARIO. Se toca lo que VIENE en el cuerpo: la clave PRESENTE fija el
           valor (y `null` significa «déjelo vacío»); la clave ausente conserva
           lo que había. Un POST que solo cambia la etapa no puede borrar las
           notas, la lista de verificación ni la carpeta.
           `notas` no seguía esa regla —`!= null` conservaba con `null` mientras
           `carpeta: null` tenía que vaciar—: dos campos hermanos en los que el
           mismo `null` significaba lo contrario. Es la regla de los hermanos
           vivos, y se unifica antes de que el tercero llegue.
           Una carpeta que ya no existe cae a null —el proceso sale en «Sin
           carpeta»— en vez de 400: es la regla del valor de filtro desconocido. */
        const trae = (k) => Object.prototype.hasOwnProperty.call(d, k);
        const carpetasG = carpetasDe(g);
        const carpeta = trae("carpeta")
          ? S.carpetaDe(carpetasG, d.carpeta)
          : (existente ? S.carpetaDe(carpetasG, existente.carpeta) : null);
        const tareasPedidas = trae("tareas") && Array.isArray(d.tareas) ? d.tareas.length : null;
        const tareas = trae("tareas") ? S.normalizarTareas(d.tareas, { ahora }) : S.normalizarTareas(existente && existente.tareas);
        const docsPedidos = trae("documentos") && Array.isArray(d.documentos) ? d.documentos.length : null;
        const documentos = trae("documentos") ? S.normalizarDocumentos(d.documentos, { ahora }) : S.normalizarDocumentos(existente && existente.documentos);
        /* R-03 · con cuánto ofertó: la misma regla de los campos del usuario */
        const ofertaPedida = trae("oferta") ? S.normalizarOferta(d.oferta, { ahora }) : null;
        /* CON QUÉ SE PRESENTA (5-nov-2026): el perfil de la petición (se presenta solo) o uno de SUS consorcios guardados
           (config:consorcios); vacío o null = sin elegir. Un valor que no es ninguno de esos es INERTE: se conserva lo
           que había y la respuesta lo dice (la regla del valor de filtro desconocido) */
        let presentadoCon = existente && existente.presentado_con ? existente.presentado_con : null;
        let presentadoNoValido = false;
        if (trae("presentado_con")) {
          const v = d.presentado_con == null ? "" : String(d.presentado_con).trim();
          if (!v) presentadoCon = null;
          /* un consorcio SUYO: que el perfil de la petición sea uno de sus integrantes (revisión adversaria: Génesis podía
             elegir un consorcio de Helder y PRODIAC, y su guía se calculaba con él) */
          else if (v === p || (Object.prototype.hasOwnProperty.call(consorciosG, v) && (consorciosG[v].integrantes || []).some((i) => i && i.perfilId === p))) presentadoCon = v;
          else presentadoNoValido = true;
        }
        /* una cifra que no se entendió NO borra la que había: se conserva y se avisa */
        const oferta = ofertaPedida && ofertaPedida.valido ? ofertaPedida.oferta : (existente ? S.normalizarOferta(existente.oferta).oferta : null);
        g.procesos[id] = {
          id, estado, oferta,
          notas: trae("notas") ? (d.notas == null ? null : String(d.notas).slice(0, S.MAX_NOTAS) || null) : (existente ? existente.notas || null : null),
          foto: foto || { id }, guardado: existente ? existente.guardado : ahora, actualizado: ahora,
          visto: existente ? existente.visto || null : null, visto_el: existente ? existente.visto_el || null : null,
          /* las adendas que ya vio (4-nov-2026): sin esta línea, cambiar la etapa o una nota las borraba y volvían a avisar. Al guardar
             por PRIMERA vez, las que el registro ya trae cuentan como vistas: estaban antes de guardarlo (revisión adversaria: con solo la
             fecha, la que el índice trajo días tarde no avisaba nunca) */
          ...(existente && Array.isArray(existente.visto_adendas) ? { visto_adendas: existente.visto_adendas.slice(0, 30) }
            : !existente && adendasHoy ? { visto_adendas: adendasHoy.map((a) => String(a.id)).slice(0, 30) } : {}),
          prediccion, socio, carpeta, tareas, documentos,
          ...(presentadoCon ? { presentado_con: presentadoCon } : {}),
        };
        await escribirJSON(redis, clave(p), g);
        /* medir el uso (lib/uso): QUÉ contar se decide aquí; se anota FUERA del candado, abajo */
        const usos = [
          ...(!existente ? ["guardar"] : []),
          ...(estado === "presentado" && (!existente || existente.estado !== "presentado") ? ["presentado"] : []),
          ...(ofertaPedida && ofertaPedida.valido && ofertaPedida.oferta ? ["oferta"] : []),
        ];
        /* UN TOPE ALCANZADO SE DICE. Si la lista llegó con más de las que caben,
           o con alguna sin texto, se guarda lo que cabe y la respuesta lo dice:
           recortar en silencio le haría creer al usuario que apuntó algo que no
           está. La cifra sale de comparar lo pedido con lo guardado. */
        const cuerpoOk = { ok: true, perfil: p, id, guardado: g.procesos[id], total: Object.keys(g.procesos).length, guia: null };
        /* una cifra de oferta que no se entendió se DICE: no se guarda un $0 */
        if (ofertaPedida && !ofertaPedida.valido) {
          cuerpoOk.oferta_no_guardada = true;
          cuerpoOk.aviso = `No se entendió la cifra de la oferta: escríbala en pesos (por ejemplo 1.234.567.890 o 1.234 millones); por debajo de ${Math.round(S.OFERTA_MINIMA_COP).toLocaleString("es-CO")} pesos no es una oferta de obra.`;
        }
        if (presentadoNoValido) {
          cuerpoOk.presentado_con_no_valido = true;
          cuerpoOk.aviso = "Eso no es uno de sus consorcios de Mi empresa (o ya no existe): se dejó el que tenía. Ármelo en «Crear consorcio» y vuelva a elegirlo.";
        }
        if (tareasPedidas != null && tareasPedidas > tareas.length) {
          cuerpoOk.tareas_no_guardadas = tareasPedidas - tareas.length;
          cuerpoOk.aviso = `Se guardaron ${tareas.length} de las ${tareasPedidas} anotaciones: el tope por proceso es ${S.MAX_TAREAS} y una anotación sin texto no se guarda.`;
        }
        if (docsPedidos != null && docsPedidos > documentos.length) {
          cuerpoOk.documentos_no_guardados = docsPedidos - documentos.length;
          cuerpoOk.aviso = `Se guardaron ${documentos.length} de los ${docsPedidos} documentos: el tope por proceso es de ${S.MAX_DOCUMENTOS} documentos suyos y ${S.MAX_MARCAS} marcas de la lista de lo que tiene que entregar; un documento sin nombre ni tipo, o una marca repetida o ilegible, no se guarda.`;
        }
        return { status: 200, creado: !existente, cuerpo: cuerpoOk, usos };
      }, { accion: "guardar el proceso" });
    } catch (e) {
      if (esCandadoOcupado(e)) return res.status(409).json(cuerpoCandadoOcupado(e));
      throw e;
    }
    /* medir el uso FUERA del candado (revisión adversaria, 27-sep-2026): dentro,
       un Upstash lento alargaba el candado de 5 s y el guardado siguiente del
       mismo perfil recibía «otra acción estaba en curso» */
    if (r && r.usos && r.usos.length) await require("../../uso.js").anotarUsos(redis, p, r.usos);
    /* la oferta anotada cambia «la suya» del detalle: su caché de una hora se tira
       (R-11), o el usuario seguiría viendo el puesto de la cifra que corrigió */
    if (r.status === 200 && d.oferta !== undefined) { try { await redis.del(claveDetalle(p, id)); } catch { /* caché opcional: caduca sola */ } }
    if (r.status !== 200 || !r.creado) return res.status(r.status).json(r.cuerpo);
    /* la guía viaja en la MISMA respuesta del guardado: es lo que hace que «al
       guardar, la plataforma le diga qué necesita» sea automático y no una
       segunda pulsación. Solo al crear (al cambiar de etapa no hace falta), y
       FUERA del candado: el guardado ya está escrito y la guía es lo pesado. */
    const ctxG = ctxNuevo || await contextoGuia(redis, p);
    let cronG = {}; try { cronG = await leerFechasCronograma(redis); } catch { cronG = {}; }
    const docsG = await documentosDe(redis, [id]);
    const guia = guiaPara(r.cuerpo.guardado, viva, p, ctxG, Date.now(), cronG[id] || null, docsG.get(id) || null);
    return res.status(200).json({ ...r.cuerpo, guia });
  }

  if (!PERFIL_RE.test(perfil)) return res.status(400).json({ ok: false, error: "Falta ?perfil=…" });

  if (metodo === "DELETE") {
    const id = String(q.id || "").trim();
    if (!ID_RE.test(id)) return res.status(400).json({ ok: false, error: "Falta ?id= del proceso a quitar." });
    let r;
    try {
      r = await conCandado(redis, claveCandado(perfil), CANDADO_CORTO_TTL_SEG, async () => {
        const g = await leerGuardados(redis, perfil);
        const habia = !!g.procesos[id];
        delete g.procesos[id];
        await escribirJSON(redis, clave(perfil), g);
        return { habia, total: Object.keys(g.procesos).length };
      }, { accion: "quitar el proceso" });
    } catch (e) {
      if (esCandadoOcupado(e)) return res.status(409).json(cuerpoCandadoOcupado(e));
      throw e;
    }
    return res.status(200).json({ ok: true, perfil, id, quitado: r.habia, total: r.total });
  }
  if (metodo !== "GET") { res.setHeader("Allow", "GET, POST, DELETE"); return res.status(405).json({ ok: false, error: "Use GET, POST o DELETE." }); }

  const g = await leerGuardados(redis, perfil);

  /* `solo=entidades` (1-nov-2026): SOLO las entidades de los procesos guardados, sacadas de la FOTO que se guardó con
     cada uno (`entidad`, `nit_entidad`), sin la fila viva del corpus. El lector de evaluaciones de la madrugada
     (tests/capturar_evaluaciones.js) no necesita más, y la lista entera lee el corpus del año: unos 22 MB de Upstash
     por llamada. Un proceso guardado sin foto, o con una foto sin entidad, se cuenta en `sin_foto`, para que quien
     llama sepa que la lista quedó corta y pida la entera. Otro valor de `solo` es inerte: la lista de siempre. */
  if (q.solo === "entidades") {
    const vistas = new Map();
    let sinFoto = 0;
    /* en el ORDEN de la lista entera, con la fecha de cierre de la foto (sin la fila viva no hay prórroga que mirar) */
    const ahoraE = Date.now(), carpetasE = carpetasDe(g);
    const enOrden = Object.keys(g.procesos).map((id) => ({ v: g.procesos[id], e: S.enriquecer(g.procesos[id], null, ahoraE, { carpetas: carpetasE }) }))
      .sort((x, y) => ordenDeLaLista(x.e, y.e));
    for (const { v } of enOrden) {
      const f = v && v.foto, entidad = f ? String(f.entidad || "").trim() : "", nit = f ? String(f.nit_entidad || "").trim() : "";
      if (!entidad) { sinFoto++; continue; }
      if (!vistas.has(`${entidad}|${nit}`)) vistas.set(`${entidad}|${nit}`, { entidad, nit: nit || null });
    }
    return res.status(200).json({ ok: true, perfil, entidades: [...vistas.values()], guardados: Object.keys(g.procesos).length, sin_foto: sinFoto,
      como_leerlo: "Las entidades de los procesos guardados en Mis procesos, una vez cada una y en el orden de la lista (primero la del proceso abierto que cierra antes), tal como quedaron en la foto que se guardó con cada proceso. `guardados`: cuántos procesos hay guardados; `sin_foto`: cuántos no traen la entidad en su foto (si no es 0, la lista entera, sin `solo`, los resuelve con el corpus)." });
  }

  /* `solo=abiertos` (12-nov-2026, PLAN_X20 tanda 12): los procesos guardados que NO han cerrado, de la FOTO de cada uno y sin
     el corpus (como `solo=entidades`), en el orden de la lista. Los pide la lectura de documentos sin pestaña
     (tests/leer_documentos.js): leer el pliego de un proceso ya cerrado no le sirve al dueño para ofertar. */
  if (q.solo === "abiertos") {
    const ahoraA = Date.now(), carpetasA = carpetasDe(g);
    const enOrden = Object.keys(g.procesos).map((id) => ({ id, e: S.enriquecer(g.procesos[id], null, ahoraA, { carpetas: carpetasA }) }))
      .sort((x, y) => ordenDeLaLista(x.e, y.e));
    const abiertos = enOrden.filter(({ e }) => !e.es_historia && e.cerrado !== true).map(({ id, e }) => ({ id, estado: e.estado, dias_para_cierre: Number.isFinite(e.dias_para_cierre) ? e.dias_para_cierre : null }));
    return res.status(200).json({ ok: true, perfil, procesos: abiertos, guardados: Object.keys(g.procesos).length,
      como_leerlo: "Los procesos guardados en Mis procesos que no han cerrado, en el orden de la lista, según la foto que se guardó con cada uno (sin la fila viva: una prórroga reciente no se ve aquí)." });
  }
  /* `solo=plazos` (13-nov-2026, encargo del dueño: «que la lista de la mañana muestre el próximo plazo de cada proceso suyo»):
     por cada proceso guardado que no es historia (ni ganado, ni perdido, ni descartado), su PRÓXIMO plazo según su etapa
     —la misma regla de la lista y del calendario (lib/seguimiento.proximoVencimiento, con las fechas leídas de sus documentos
     y el fin del traslado calculado)—, de la FOTO y sin el corpus, como `solo=abiertos`. Lo copia el vigilante de las 7:00.
     El que no tiene plazo próximo conocido sale igual, y lo dice: la ausencia no es «nada que hacer». */
  if (q.solo === "plazos") {
    const ahoraP = Date.now(), carpetasP = carpetasDe(g), idsP = Object.keys(g.procesos);
    let cronP = {}, hitosP = {};
    try { cronP = await leerFechasCronograma(redis); } catch { cronP = {}; }
    try { hitosP = idsP.length ? await require("../../manifestacion.js").leerHitosCronograma(redis, idsP) : {}; } catch { hitosP = {}; }
    const { fechaLegible: legibleP } = require("../../habiles.js");
    const enLista = idsP.map((id) => ({ id, e: S.enriquecer(g.procesos[id], null, ahoraP, { fechaManifestacionCronograma: cronP[id] || null, carpetas: carpetasP, hitosDocumentos: hitosP[id] || null }) }))
      .filter(({ e }) => !e.es_historia).sort((x, y) => ordenDeLaLista(x.e, y.e));
    const cuando = (d) => (d === 0 ? "hoy" : d === 1 ? "mañana" : `en ${d} días`);
    const plazos = enLista.map(({ id, e }) => {
      const pv = e.proximo_vencimiento;
      const frase = pv ? `${pv.corta || pv.etiqueta}: ${legibleP(pv.fecha)}${pv.hora_legible ? ` a las ${pv.hora_legible}` : ""} (${cuando(pv.dias)})${pv.origen === "calculado" ? ". Fecha calculada: confírmela en el cronograma" : ""}${pv.verificar ? `. ${require("../../cronograma.js").notaVerificar({ verificar: pv.verificar }).replace(/\.$/, "")}` : ""}.`
        : "Sin plazo próximo conocido para su etapa en lo guardado: mírelo en el cronograma del proceso.";
      return { id, nombre: String((e.proceso && e.proceso.nombre) || "").slice(0, 90) || null, entidad: (e.proceso && e.proceso.entidad) || null, etapa: e.estado_etiqueta,
        proximo: pv ? { que: pv.etiqueta, fecha: pv.fecha, hora: pv.hora || null, dias: pv.dias, origen: pv.origen } : null, frase };
    }).sort((a, b) => (a.proximo ? 0 : 1) - (b.proximo ? 0 : 1) || (a.proximo && b.proximo ? a.proximo.fecha.localeCompare(b.proximo.fecha) : 0));
    return res.status(200).json({ ok: true, perfil, procesos: plazos, guardados: idsP.length,
      como_leerlo: "Por cada proceso suyo que sigue en curso, su próximo plazo según la etapa en que lo tiene, primero el que vence antes. Sale de la foto guardada y de las fechas leídas de sus documentos, sin la fila viva de SECOP II: una prórroga publicada hoy puede no verse aquí." });
  }

  if (q.ics) {
    const id = String(q.ics).trim();
    /* TODA LA AGENDA EN UN ARCHIVO (`?ics=todos`, 7-sep-2026): con veinte
       procesos guardados, bajar veinte calendarios no es una agenda. Mismo
       constructor de eventos que el de uno solo (lib/cronograma.icsDeGrupos):
       dos armadores del .ics divergirían a la primera corrección. */
    if (id === "todos") {
      const { procesos } = await alertasDelPerfil(redis, perfil, Date.now(), { guardados: g });
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="detekta_mis_procesos.ics"');
      return res.status(200).send(S.icsDeTodos(procesos));
    }
    const gu = g.procesos[id];
    if (!gu) return res.status(404).json({ ok: false, error: "Ese proceso no está guardado en este perfil." });
    const vivas = await filaViva(redis, [id], portafoliosDe(g, [id]));
    /* la fecha límite REAL para avisar que le interesa, si alguien ya leyó el
       pliego de este proceso: manda sobre la ventana calculada (peldaño 1) */
    const cronIcs = await leerFechasCronograma(redis);
    /* con las fechas de sus documentos, como el expediente que tiene al lado el botón (revisión adversaria, 3-nov-2026) */
    const hitosIcs = await require("../../manifestacion.js").leerHitosCronograma(redis, [id]);
    const e = S.enriquecer(gu, vivas.get(id) || null, Date.now(), { fechaManifestacionCronograma: cronIcs[id] || null, carpetas: carpetasDe(g), hitosDocumentos: hitosIcs[id] || null });
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="detekta_${id.replace(/[^A-Za-z0-9._-]/g, "_")}.ics"`);
    return res.status(200).send(S.icsDe(e));
  }
  if (q.detalle) {
    const id = String(q.detalle).trim();
    const gu = g.procesos[id];
    if (!gu) return res.status(404).json({ ok: false, error: "Ese proceso no está guardado en este perfil." });
    if (String(q.refrescar || "") !== "1") {
      try { const c = await leerJSON(redis, claveDetalle(perfil, id)); if (c && c.consultado_el) return res.status(200).json({ ...c, cache: true }); } catch { /* sin caché */ }
    }
    const vivaDet = (await filaViva(redis, [id], portafoliosDe(g, [id]))).get(id) || null;
    /* los NIT del perfil (la empresa y, en un consorcio, cada integrante) para reconocer su oferta publicada, y la
       evaluación leída de ese expediente (lib/evaluacion.claveCaptura) para explicar el resultado */
    const nitsPropios = nitsDelPerfil(perfil);
    const E = require("../../evaluacion.js");
    const leerCaptura = (pf) => leerJSONComprimido(redis, E.claveCaptura(pf));
    const det = await detalleCompetencia(id, gu, { fila: vivaDet, nitsPropios, leerCaptura });
    /* una consulta de ofertas que FALLÓ —o a medias: sin saber si hay lotes— no se
       guarda una hora: el siguiente intento la repite */
    if (det.ok && det.ofertas && det.ofertas.ok && det.ofertas.varias_fases_o_lotes !== null) { try { await redis.set(claveDetalle(perfil, id), JSON.stringify(det), { ex: TTL_DETALLE_SEG }); } catch { /* caché opcional */ } }
    return res.status(200).json({ ...det, cache: false });
  }

  /* ══ EL EXPEDIENTE DE UN PROCESO (7-sep-2026) ══════════════════════════════
     Encargo del dueño: «poder ENTRAR al proceso». Lo caro —la guía, con sus
     índices y los documentos leídos— se calcula para ESE proceso y para ninguno
     más: la lista ya no la pide. Medido con el perfil al tope: la lista pesaba
     7,85 MiB con la guía de cada uno y 0,47 MiB sin ella; un expediente
     completo, 0,04 MiB.
     La respuesta trae el proceso COMPLETO (cuaderno, papeleo, guía) y, al lado,
     lo que el expediente necesita para pintarse sin una segunda petición: las
     carpetas, los topes y el día de Colombia. */
  if (q.expediente) {
    const idExp = String(q.expediente).trim();
    if (!ID_RE.test(idExp)) return res.status(400).json({ ok: false, error: "Falta ?expediente= con el id del proceso." });
    // propio del objeto: «constructor» o «toString» pasan ID_RE y no son procesos guardados (revisión adversaria, 17-oct-2026)
    if (!Object.prototype.hasOwnProperty.call(g.procesos, idExp)) return res.status(404).json({ ok: false, error: "Ese proceso no está guardado en este perfil." });
    /* `solo=tope` (17-oct-2026): solo el techo de la oferta para la tarjeta de Licitaciones, con la fila viva y los
       documentos de ESTE proceso, sin los índices de la guía (lib/guia_proceso.topeOfertaDe). Otro valor de `solo` es
       inerte: el expediente completo de siempre */
    if (q.solo === "tope") {
      const t0 = Date.now();
      const vivas = await filaViva(redis, [idExp], portafoliosDe(g, [idExp]));
      const docs = await documentosDe(redis, [idExp]);
      const d = docs.get(idExp) || null;
      /* la garantía de las Mipyme depende de CON QUÉ se presenta: el consorcio elegido para este proceso, si sigue existiendo */
      let perfilPP = perfil;
      const pcPP = g.procesos[idExp].presentado_con;
      if (pcPP && pcPP !== perfil) { try { const R = require("../../perfil_resolver.js"); const info = R.validarIdPerfil(pcPP); if (info.ok && (await R.cargarPerfilResuelto(redis, info)).ok) perfilPP = pcPP; } catch { /* el de la petición */ } }
      const pp = require("../../guia_proceso.js").paraPreciosDe({ fila: vivas.get(idExp) || null, foto: g.procesos[idExp].foto || null, documentos: d, perfil: perfilPP });
      return res.status(200).json({ ok: true, perfil, id: idExp, tope_oferta: pp.tope_oferta, garantia_precios: pp.garantia_precios, documentos_leidos: d ? Object.keys(d.leidos || {}).length : 0,
        medicion: { ms: Date.now() - t0 },
        como_leerlo: "El techo de la oferta de UN proceso guardado: la cifra más baja entre la de SECOP II y la del pliego definitivo leído (`fuente`), la misma que trae la guía del expediente; null si SECOP II no publica presupuesto. `documentos_leidos` = 0: el pliego aún no se ha leído, así que el techo es el de SECOP II sin contrastar. `garantia_precios` = {pct, clase}: el % de la garantía de seriedad que el pliego fija para este perfil (la misma elección de la guía), con el que Precios calcula el costo de preparar la oferta; null si el pliego no lo fija o no se leyó. `medicion.ms`: lo que tardó." });
    }
    const uno = await alertasDelPerfil(redis, perfil, Date.now(), { conGuia: true, guardados: g, soloId: idExp });
    const proceso = uno.procesos.find((p) => p.id === idExp) || null;
    return res.status(200).json({ ok: true, perfil, proceso, carpetas: uno.carpetas, hoy: uno.hoy, consorcios: await consorciosParaElegir(redis, perfil),
      estados: S.ESTADO_ETIQUETA, orden_estados: S.ESTADOS, estados_documento: S.ESTADO_DOC_ETIQUETA,
      topes: { carpetas: S.MAX_CARPETAS, tareas: S.MAX_TAREAS, notas: S.MAX_NOTAS, procesos: S.MAX_GUARDADOS, documentos: S.MAX_DOCUMENTOS, marcas: S.MAX_MARCAS, nombre_carpeta: S.LARGO_CARPETA, texto_tarea: S.LARGO_TAREA, nombre_documento: S.LARGO_DOC },
      como_leerlo: "El expediente de UN proceso: todo lo que la aplicación sabe de esa contratación con este perfil. `guia` es qué necesita para presentarse; `documentos` es su papeleo (de cada uno se guarda su REGISTRO —qué es, cómo va, cuándo vence, cómo se llamaba el archivo, cuántas páginas tenía y si traía texto—: ni el archivo ni lo que dice salen del computador del usuario); `tareas` y `notas` son su cuaderno; `hitos` el cronograma y `fechas_suyas` las que puso usted." });
  }

  const { procesos, alertas, resumen, carpetas, hoy } = await alertasDelPerfil(redis, perfil, Date.now(), { conGuia: false, guardados: g });
  /* LA LISTA VIAJA LIGERA (7-sep-2026). Las alertas y el resumen se calculan con
     el proceso COMPLETO —si no, no verían ni un aviso ni una anotación— y solo
     al escribir la respuesta se quita lo que la FILA no pinta: el cuaderno, el
     papeleo, los avisos y la guía. Lo completo se pide al ENTRAR al expediente,
     y de un proceso. Es también el techo de Vercel resuelto en la raíz: la
     función corta en 4,5 MB y, medido con el perfil al tope (200 procesos, el
     cuaderno y el papeleo llenos), la respuesta pesaba 7,85 MiB con la guía
     dentro —se cortaba, y la pestaña moría entera y en silencio— y pesa
     0,47 MiB sin ella (1,19 MiB desde el 28-oct-2026, con las palabras de las
     notas para la búsqueda). La cifra la mide la suite, no este comentario. */
  return res.status(200).json({ ok: true, perfil, resumen, alertas, procesos: procesos.map(S.aLigero), carpetas, hoy, consorcios: await consorciosParaElegir(redis, perfil),
    estados: S.ESTADO_ETIQUETA, orden_estados: S.ESTADOS, estados_documento: S.ESTADO_DOC_ETIQUETA,
    topes: { carpetas: S.MAX_CARPETAS, tareas: S.MAX_TAREAS, notas: S.MAX_NOTAS, procesos: S.MAX_GUARDADOS, documentos: S.MAX_DOCUMENTOS, marcas: S.MAX_MARCAS, nombre_carpeta: S.LARGO_CARPETA, texto_tarea: S.LARGO_TAREA, nombre_documento: S.LARGO_DOC },
    como_leerlo: "Sus procesos guardados con la versión VIVA del corpus, en la forma que pinta la LISTA: etapa (`orden_estados` es el recorrido: me interesa → avisé que me interesa, en espera del sorteo → preparando la oferta → me presenté → ganado o perdido; «no salí en el sorteo» y «descartado» son salidas), días para el cierre, hitos del cronograma (incluida la manifestación de interés calculada en menor cuantía), lo que cambió desde la última vez que lo dio por visto (`cambios`; se cierra con POST {id, enterado:true}), en qué carpeta está y CUÁNTO hay en su cuaderno y en su papeleo (`tareas_resumen`, `documentos_resumen`) más las fechas que puso usted (`fechas_suyas`), que son las que el calendario de la pestaña sitúa. Lo pesado —la guía del pliego, el cuaderno entero y el papeleo entero— NO viaja aquí: se pide con `?expediente=<id>` al entrar a un proceso, que es cuando se mira. `alertas` es el centro de alertas de los próximos 7 días; `carpetas`, cómo tiene organizado el casillero; `hoy`, el día en Colombia según el servidor. Cuando el proceso cierra, «detalle» trae quiénes se presentaron y, en `ofertas`, con cuánto ofertó cada uno." });
};
module.exports.detalleCompetencia = detalleCompetencia;
module.exports.ofertasDelProceso = ofertasDelProceso;
/* el aviso diario por correo (op=avisos, M-COMP-03) recorre EXACTAMENTE este
   camino: una sola definición de qué cierra y qué cambió */
module.exports.alertasDelPerfil = alertasDelPerfil;
module.exports.filaVivaSinCorpus = filaVivaSinCorpus;
module.exports.vivasParaAviso = vivasParaAviso;
module.exports.VIA_FILAS = VIA_FILAS;
module.exports.MAX_PAGINAS_FILAS_VIVAS = MAX_PAGINAS_FILAS_VIVAS;
// el consejo congelado frente al pliego leído (tests/e2e.js, «unidad códigos de la experiencia» y el expediente)
module.exports.socioFrenteAlPliego = socioFrenteAlPliego;
module.exports.congelarSocio = congelarSocio;
module.exports.perfilesGuardados = perfilesGuardados;
/* la referencia de las entidades en Precios (lib/handlers/apu/editor, 1-nov-2026)
   lee los procesos guardados por AQUÍ: una sola fuente de la clave `seguimiento:{perfil}` */
module.exports.leerGuardados = leerGuardados;
/* la restauración de una copia (lib/copia_datos, 6-sep-2026) escribe
   `seguimiento:{perfil}` bajo ESTE candado: una sola fuente de la clave */
module.exports.claveCandado = claveCandado;
module.exports.nitsDelPerfil = nitsDelPerfil;
