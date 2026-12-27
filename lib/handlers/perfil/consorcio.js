/* lib/handlers/perfil/consorcio.js · /api/perfil?op=consorcio | op=consorcio-simular (Fase 10)
   ─────────────────────────────────────────────────────────────────────────────
     GET    ?op=consorcio                    → los consorcios guardados y `candidatos`:
                                               los perfiles individuales con los que se
                                               puede armar uno (el dueño y sus socias).
                                               La barra ofrece SOLO al dueño, así que el
                                               armador no puede sacarlos de ahí.
     POST   ?op=consorcio  {nombre, integrantes:[{perfilId, participacion}]}
                                             → valida (suma EXACTA 100), guarda en
                                               config:consorcios, devuelve {id, perfil}
     DELETE ?op=consorcio&id=cons_…          → lo borra
     POST   ?op=consorcio-simular {integrantes, proceso?, origen?, recomendar?}
                                             (con `recomendar: true` y dos integrantes
                                               sin partes: la simulación en el reparto
                                               que más le deja al primero, con
                                               `recomendacion` —frontera, motivos y
                                               avisos—, lib/consorcio.recomendarReparto)
                                             → indicadores del pliego tipo (truncados a 2),
                                               capacidad (suma de CRP), unión UNSPSC,
                                               contratos, procesosAdicionales, cumple:null,
                                               advertencias. Caché 1 h en consorcio:sim:{hash}.
                                               Con `proceso`, además `exigencias`: las ocho
                                               casillas del pliego pasadas con el perfil del
                                               consorcio (lib/guia_proceso, con los documentos
                                               ya leídos del proceso). `origen` («guia»,
                                               «mi_empresa» o «presentarse») solo se anota en el registro del
                                               servidor para poder contar desde dónde se simula.
   TODO CON TOKEN (lib/auth): las respuestas llevan liquidez, patrimonio y
   capacidad de personas identificadas — las «cifras del perfil» que nunca
   salen sin llave. Los perfiles `rup_…` de los integrantes se cargan antes de
   validar, para que un visitante con dos RUP subidos también pueda simular.
   No dispara sincronizaciones ni escribe fuera de config:consorcios y su caché.
   Art. 410A: aquí no entra ningún precio de oferta. */
"use strict";

const { crearRedis, hayCredenciales } = require("../../redis.js");
const { autorizarToken } = require("../../auth.js");
const { leerCuerpo } = require("../../cuerpo.js");
const { recargarPerfiles } = require("../../perfiles.js");
const { esPerfilDinamico, cargarPerfilDinamico } = require("../../perfil_dinamico.js");
const { esCandadoOcupado, cuerpoCandadoOcupado } = require("../../almacen.js");
const C = require("../../consorcio.js");

const MAX_BYTES = 64 * 1024;

async function cargarIntegrantesDinamicos(redis, integrantes) {
  for (const i of Array.isArray(integrantes) ? integrantes : []) {
    const id = String((i && i.perfilId) || "");
    if (esPerfilDinamico(id)) await cargarPerfilDinamico(redis, id).catch(() => null);
  }
}

/* `expediente` ({ portafolio, nombre } de lo guardado en Mis procesos): SECOP II le da OTRO número al pliego definitivo, así
   que se busca la publicación vigente con la MISMA regla que Mis procesos (lib/seguimiento.vigenteDelExpediente). Sin
   ella, el proceso guardado desde el borrador salía «ya no está en la lista viva» con 33 días para presentar la oferta. */
async function procesoDe(redis, idProceso, expediente = null) {
  if (!idProceso) return null;
  const { cargarCorpus } = require("../procesos/listar.js");
  const { CLAVES, leerJSON } = require("../../almacen.js");
  const meta = await leerJSON(redis, CLAVES.meta);
  const medicion = {};
  const filas = await cargarCorpus(redis, meta, medicion);
  // sin lista no se puede decir que el proceso «no está»: se lanza, y el manejador lo cuenta como «no se pudo comprobar»
  if (!filas || !filas.length) throw new Error("No hay lista de procesos que leer.");
  const texto = (v, n) => String(v || "").trim().slice(0, n);
  const ref = expediente && typeof expediente === "object" ? { portafolio: texto(expediente.portafolio, 60), nombre: texto(expediente.nombre, 200) } : null;
  const exacta = filas.find((l) => l.id_del_proceso === idProceso) || null;
  // sin la fila del número y sin el nombre, el expediente solo no basta: saldría otra compra del mismo expediente
  const fila = exacta || (ref && ref.nombre)
    ? require("../../seguimiento.js").vigenteDelExpediente(idProceso, exacta, ref, filas)   // diferido: no cerrar ciclo
    : null;
  if (!fila && medicion.ilegibles) throw new Error("La lista de procesos se leyó incompleta.");
  return fila || null;
}

module.exports = async function handler(req, res, { op = "consorcio" } = {}) {
  const q = req.query || {};
  res.setHeader("Cache-Control", "no-store");
  const permiso = await autorizarToken(req, q);
  if (!permiso.ok) return res.status(permiso.status).json({ ok: false, error: permiso.error });
  if (!hayCredenciales()) return res.status(503).json({ ok: false, error: "Faltan credenciales de Upstash Redis en el despliegue." });
  const redis = crearRedis({});
  const metodo = String(req.method || "GET").toUpperCase();
  try { await recargarPerfiles(redis); } catch { /* respaldo */ }

  if (op === "consorcio-simular") {
    if (metodo !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ ok: false, error: "La simulación se pide por POST con {integrantes:[{perfilId, participacion}], proceso?}." }); }
    const cuerpo = await leerCuerpo(req, { maxBytes: MAX_BYTES });
    if (!cuerpo.ok) return res.status(cuerpo.status).json({ ok: false, error: cuerpo.error });
    const datos = cuerpo.datos || {};
    await cargarIntegrantesDinamicos(redis, datos.integrantes);
    let proceso = null, sinLista = false;
    try { proceso = await procesoDe(redis, datos.proceso ? String(datos.proceso) : null, datos.expediente); } catch { proceso = null; sinLista = true; }
    /* `proceso_encontrado` (27-dic-2026): true = está en la lista viva; false = se leyó la lista y no está; null = no se
       pudo leer. Con `false` la pantalla dice que ya no está y no ofrece reintentar; con `null`, sí. */
    const encontrado = proceso ? true : sinLista ? null : false;
    /* los documentos del proceso que el navegador ya leyó (pliego:{id}:docs), para
       que las ocho casillas del pliego se pasen con el perfil del consorcio;
       best-effort: sin ellos la simulación sale con las casillas «por leer» */
    let documentos = null;
    if (proceso) {
      try { const d = await require("../pliego/documentos.js").leerDocs(redis, proceso.id_del_proceso); if (d && d.indice) documentos = d; } catch { documentos = null; }
    }
    /* desde dónde se pidió (M-COMP-02): un valor desconocido es INERTE, y solo
       queda en el registro del servidor; no hay contador */
    const origen = ["guia", "mi_empresa", "presentarse"].includes(String(datos.origen || "")) ? String(datos.origen) : null;
    if (origen) console.log(`[consorcio-simular] origen=${origen} proceso=${proceso ? "si" : "no"}`);
    const { contarOportunidades } = require("./entrada.js");
    /* EL MISMO CONOCIMIENTO QUE EL LISTADO (12-sep-2026). El simulador juzgaba
       con `conocimiento: {}` en duro, así que las capas 6 (equivalencias) y 7
       (vocabulario) de la cascada no disparaban y el MISMO consorcio ante el
       MISMO proceso daba un veredicto OPUESTO al de la tarjeta. Se carga con la
       MISMA función memoizada por sello que ya reutiliza la puerta de entrada
       (`cargarConocimiento` de listar.js): cero cálculo nuevo. Require diferido
       como el de `procesoDe`, para no cerrar un ciclo. Si no se puede cargar, se
       sigue sin él —igual que el listado—: es opcional por construcción. */
    let conocimiento = {};
    try {
      const { cargarConocimiento } = require("../procesos/listar.js");
      conocimiento = (await cargarConocimiento(redis)).conocimiento || {};
    } catch { conocimiento = {}; }
    /* `recomendar: true` (25-sep-2026): los dos integrantes sin partes, y el
       servidor devuelve la simulación en el reparto que más le deja al dueño,
       con la frontera y sus motivos (lib/consorcio.recomendarReparto). */
    if (datos.recomendar === true) {
      const ids = (Array.isArray(datos.integrantes) ? datos.integrantes : []).map((i) => String((i && i.perfilId) || ""));
      if (ids.length !== 2) return res.status(400).json({ ok: false, error: "Para recomendar el reparto hacen falta exactamente dos integrantes: usted y el socio." });
      /* el proceso pedido ya no está en la lista viva: la misma respuesta que la
         simulación con número (`proceso_encontrado: false`), que la pantalla sabe
         decir, en vez de un «elija un proceso» a quien sí eligió uno */
      if (!proceso) return res.status(200).json({ ok: true, integrantes: [], exigencias: null, recomendacion: null, proceso: datos.proceso || null, proceso_encontrado: encontrado, origen,
        ...(sinLista ? { exigencias_motivo: "No se pudo leer la lista de procesos abiertos." } : {}) });
      const rr = await C.recomendarReparto(redis, { dueno: ids[0], socio: ids[1], proceso, documentos, conocimiento });
      if (!rr.ok) return res.status(rr.status || 400).json({ ok: false, error: rr.error });
      return res.status(200).json({ ...rr, proceso: datos.proceso || null, proceso_encontrado: encontrado, origen });
    }
    const r = await C.simular(redis, { integrantes: datos.integrantes, proceso, documentos, conocimiento, contar: contarOportunidades });
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error });
    return res.status(200).json({ ...r, proceso: datos.proceso || null, proceso_encontrado: encontrado, origen });
  }

  if (metodo === "GET") {
    const todos = await C.leerConsorcios(redis);
    /* CON QUIÉN SE PUEDE IR, servido aparte de DESDE QUIÉN SE NAVEGA (11-sep-2026).
       La barra ofrece un solo perfil —el dueño— porque es el único que es
       nuestro; las socias son un RECURSO, no una identidad desde la que mirar
       el mercado. Pero el armador de consorcios y el simulador «¿y con un
       socio?» leían sus nombres de esa misma barra, así que al podarla se
       quedaban sin candidatas y decían «cargue el registro del socio» teniendo
       dos cargadas. Van aquí, en una respuesta QUE YA PIDE LLAVE (autorizarToken
       arriba): son las socias del dueño, y un visitante no tiene por qué verlas
       en el fuente de la página. Se incluye al dueño para que la lista se baste
       a sí misma. */
    const { PERFILES, ID_DUENO, CANDIDATOS_CONSORCIO } = require("../../perfiles.js");
    const candidatos = [ID_DUENO, ...CANDIDATOS_CONSORCIO]
      .filter((id) => PERFILES[id])
      .map((id) => ({ id, nombre: PERFILES[id].nombre || id }));
    return res.status(200).json({
      ok: true,
      consorcios: Object.values(todos).sort((a, b) => String(b.guardado).localeCompare(String(a.guardado))),
      candidatos,
    });
  }
  if (metodo === "DELETE") {
    const id = String(q.id || "").trim();
    if (!C.esConsorcio(id)) return res.status(400).json({ ok: false, error: "Falta ?id=cons_… del consorcio a borrar." });
    let habia;
    /* si el candado de config:consorcios no se obtiene, la respuesta lo dice
       (409) y no afirma «borrado» sin escritura */
    try { habia = await C.borrarConsorcio(redis, id); }
    catch (e) { if (esCandadoOcupado(e)) return res.status(409).json(cuerpoCandadoOcupado(e)); throw e; }
    /* Sus cachés POR PERFIL se van con él: la rama de caché del pulso responde
       ANTES de resolver el perfil, así que sin esto el consorcio borrado seguía
       titulando «Para su empresa, hoy: 54 licitaciones» hasta 10 minutos
       mientras el listado ya respondía 404 `perfil_caducado`. El DELETE de RUP
       ya hacía esta misma purga. */
    try { await redis.del(`pulso:${id}`, `resumen:${id}`); } catch { /* la caché caduca sola */ }
    return res.status(200).json({ ok: true, id, borrado: habia });
  }
  if (metodo !== "POST") { res.setHeader("Allow", "GET, POST, DELETE"); return res.status(405).json({ ok: false, error: "Use GET (listar), POST (crear) o DELETE (borrar)." }); }

  const cuerpo = await leerCuerpo(req, { maxBytes: MAX_BYTES });
  if (!cuerpo.ok) return res.status(cuerpo.status).json({ ok: false, error: cuerpo.error });
  const datos = cuerpo.datos || {};
  await cargarIntegrantesDinamicos(redis, datos.integrantes);
  const v = C.validarIntegrantes(datos.integrantes);
  if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
  /* Sin nombre, «Consorcio N»: lo numera lib/consorcio DENTRO del candado (la
     regla y su motivo viven allí). La composición y las participaciones siguen
     en `rol` (tooltip). */
  const nombre = String(datos.nombre || "").trim().slice(0, 140) || null;
  const id = C.generarId();
  /* si el candado de config:consorcios no se obtiene, la respuesta lo dice
     (409, con qué hacer) y jamás afirma «guardado» sin escritura */
  try { await C.guardarConsorcio(redis, { id, nombre, integrantes: v.integrantes }); }
  catch (e) { if (esCandadoOcupado(e)) return res.status(409).json(cuerpoCandadoOcupado(e)); throw e; }
  const perfil = await C.cargarConsorcio(redis, id);
  return res.status(200).json({
    ok: true, id, nombre: perfil.nombre, integrantes: v.integrantes,
    indicadores: C.resumenIndicadores(perfil), clasesUnspsc: perfil.unspsc.size, contratos: perfil.contratosRup,
    url_lista: `/?perfil=${id}#/licitaciones`,
    advertencias: [C.ADVERTENCIA_PARTICIPACION_MINIMA, C.ADVERTENCIA_K],
  });
};
