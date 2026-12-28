/* lib/handlers/pliego/documentos.js · /api/pliego?op=documentos (3-sep-2026)
   ─────────────────────────────────────────────────────────────────────────────
   LOS DOCUMENTOS DE UN PROCESO, LEÍDOS SOLOS. El navegador es quien lee (pdf.js,
   como en todo el módulo APU); el servidor lista, guarda e interpreta.

     GET  ?id_proceso=X[&refrescar=1] → el índice de archivos del proceso (datos.gov.co
          dmgg-8hin por el id_del_portafolio de p6dx), clasificado (lib/documentos_proceso),
          con el plan de lectura y los `pendientes` (los que el navegador tiene que
          bajar con op=descargar, leer con pdf.js y devolver aquí). El índice se
          guarda 12 h; `refrescar=1` lo vuelve a pedir (adendas nuevas).
     POST {id_proceso, id_documento, texto, perfil?}          → guarda el texto leído
          (pliego:{id}:doc:{id_documento}), saca sus HECHOS y los deja en el índice
          (pliego:{id}:docs). Si el documento es el pliego, registra ADEMÁS la
          versión en el vigía de adendas (lib/diff.registrarVersion): así el
          dictamen, el cronograma y las deducciones lo leen sin que nadie cargue nada.
     POST {id_proceso, id_documento, ilegible:true, motivo, definitivo?, saturado?} → el
          navegador no pudo leerlo. `definitivo:true` (escaneado sin capa de texto) no se
          reintenta nunca; sin él (la descarga falló, el proxy cortó) se reintenta
          cuando el usuario pide «volver a buscar» (`refrescar=1` los suelta), y con
          `saturado:true` (el OCR no atendió) además solo, pasada la espera que
          guarda `reintentar_desde` (lib/documentos_proceso.reintentoTrasSaturacion).

   Con token: la lista es pública, pero los hechos se comparan con el perfil y el
   guardado es del usuario. La red va con tiempo acotado y NUNCA tumba la
   respuesta: sin índice se responde ok:true con `estado:"sin_archivos"` y motivo.
   EL id_del_portafolio SALE DEL CORPUS (M-DGF-05, 6-sep-2026): `lib/proyeccion`
   lo conserva, así que un proceso ingerido desde entonces no cuesta ninguna
   consulta previa a p6dx. Un registro ANTERIOR a esa full no lo trae, y ahí se
   sigue pidiendo a p6dx por id_del_proceso: el respaldo no se retira, porque
   desplegar no puede exigir reconstruir el corpus. El índice guardado declara de
   dónde salió la llave (`id_del_portafolio_desde`). */
"use strict";

const { crearRedis, hayCredenciales } = require("../../redis.js");
const { autorizarToken } = require("../../auth.js");
const { leerCuerpo } = require("../../cuerpo.js");
const { leerJSONComprimido, escribirJSONComprimido } = require("../../almacen.js");
const { crearCliente, escSoQL } = require("../../socrata.js");
const Docs = require("../../documentos_proceso.js");
const Causa = require("../../causa_descarga.js");
const MAX_FALLOS_GUARDADOS = 5;   // la serie de fallos de un documento: los últimos cinco bastan para ver si se repiten y cómo
const D = require("../../diff.js");
const { ID_RE } = require("./diff.js");
const { filaDe } = require("./cronograma.js");

const MAX_BYTES = 3 * 1024 * 1024;           // el mismo tope que op=diff: ~120 páginas son 0,34 MB
const INDICE_TTL_MS = 12 * 3600 * 1000;      // el índice de datos.gov.co va ~3 días por detrás: pedirlo más seguido no trae nada
const DOC_TTL_SEG = 90 * 86400;              // el texto de cada documento caduca solo; el índice (pequeño) no
const TIEMPO_MAX_MS = parseInt(process.env.DOCUMENTOS_TIEMPO_MS, 10) || 8000;
const MAX_FILAS_INDICE = 400;
const MAX_PAGINAS_INDICE = 5;                // hasta 2.000 archivos desde el más viejo, más los 400 más nuevos; con más, el índice lo dice (`cortado`)
const { ARCHIVOS, conjuntosDeArchivos } = require("../../conjuntos_por_anio.js");
const BASES = {
  procesos: () => process.env.SECOP_BASE_URL || "https://www.datos.gov.co/resource/p6dx-8zbt.json",
  archivos: (conjunto = ARCHIVOS.vivo) => process.env.ARCHIVOS_BASE_URL || `https://www.datos.gov.co/resource/${conjunto}.json`,
};
const conTiempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`tiempo agotado (${ms} ms)`)), ms))]);
const vacio = (id) => ({ version: Docs.VERSION, id_proceso: id, indice: null, leidos: {}, ilegibles: {}, formularios: {}, fallos: {}, relecturas: {} });

/* UNA LECTURA QUE FALLA NO ES UN REGISTRO VACÍO (revisión adversaria, 28-oct-2026, reproducido): con el GET fallido,
   el handler escribía el vacío encima y lo ya leído se perdía (el navegador lo volvía a bajar y a pasar por OCR). Un
   valor ausente o ilegible sí da el vacío (`descomprimir` devuelve null); la falla de la base sube y el router la
   responde, sin escribir nada. */
async function leerDocs(redis, id) {
  const d = await leerJSONComprimido(redis, Docs.claveDocs(id));
  return d && typeof d === "object" ? { ...vacio(id), ...d } : vacio(id);
}
/* Y CON EL ÍNDICE, SUS FECHAS (3-nov-2026): el mismo guardado publica en `cronograma:hitos`
   las fechas que dicen los documentos leídos (Docs.hitosDeDocumentos), que es lo que Mis
   procesos lee con UN comando para su línea de tiempo, sus avisos y «lo próximo que vence».
   Se publica AQUÍ, en el único punto por el que pasa todo guardado del índice, para que
   las fechas no puedan quedarse de una lectura anterior. Es lo que se gana, no lo que se
   protege: si falla, el guardado del índice ya está hecho y no se tumba. */
const escribirDocs = async (redis, id, docs) => {
  /* LA FECHA DE CARGA DE LO LEÍDO ES LA DEL ÍNDICE (27-dic-2026): cada lectura guarda su copia, y al corregirse el día
     (documentos_proceso.diaDeCarga) dos documentos del mismo día quedaban con fechas distintas, el leído con la vieja: el
     dictamen habría dicho «SECOP II publicó después…» de un archivo subido a la vez. */
  const cargadoEl = new Map(((docs.indice && docs.indice.archivos) || []).filter((a) => a && a.fecha_carga).map((a) => [String(a.id_documento), a.fecha_carga]));
  for (const leido of [docs.leidos, docs.cronogramas, docs.formularios]) for (const [k, x] of Object.entries(leido || {})) if (x && cargadoEl.has(k)) x.fecha_carga = cargadoEl.get(k);
  await escribirJSONComprimido(redis, Docs.claveDocs(id), docs);
  try { await require("../../manifestacion.js").guardarHitosCronograma(redis, id, Docs.hitosDeDocumentos(docs)); } catch { /* las fechas son una mejora de Mis procesos */ }
};

/* Los hechos guardados con una versión anterior de las reglas se rehacen desde el
   texto guardado (pliego:{id}:doc:{idDoc}); si ese texto ya caducó, el documento sale
   de «leídos» y el navegador lo vuelve a bajar. Devuelve cuántos cambió. */
/* TOPE DE TIEMPO (27-sep-2026): con textos de hasta 1,5 millones de caracteres, rehacer
   doce documentos en una sola petición puede pasar del tiempo de la función; lo que no
   cupo se queda «por actualizar» y lo rehace la petición siguiente. */
const PRESUPUESTO_REHACER_MS = 5000;
async function actualizarHechos(redis, docs, { ahora = Date.now } = {}) {
  let cambios = 0;
  const inicio = ahora();
  for (const [idDoc, x] of Object.entries(docs.leidos || {})) {
    if (x && x.hechos && x.hechos.version === Docs.hechosVersion()) continue;
    if (cambios && ahora() - inicio > PRESUPUESTO_REHACER_MS) break;
    let guardado = null;
    try { guardado = await leerJSONComprimido(redis, Docs.claveDoc(docs.id_proceso, idDoc)); } catch { guardado = null; }
    if (guardado && typeof guardado.texto_normalizado === "string" && guardado.texto_normalizado.length) {
      docs.leidos[idDoc] = { ...x, hechos: Docs.hechosDeTexto(guardado.texto_normalizado, { tipo: (x && x.tipo) || guardado.tipo || "otro" }), hechos_rehechos_el: new Date().toISOString() };
    } else delete docs.leidos[idDoc];
    cambios++;
  }
  return cambios;
}

/* La fecha de cierre, para separar lo de la entidad de lo de las ofertas: la
   fila del corpus (lib/negocio.fechaCierre) o, si el proceso no está, la que
   trae p6dx. Un dato publicado; sin él, `null` (y la regla por fecha no aplica). */
function cierreDe(fila, filaP6dx) {
  try { const c = fila ? require("../../negocio.js").fechaCierre(fila) : null; if (c) return String(c).slice(0, 10); } catch { /* sin cierre del corpus */ }
  const p = filaP6dx && (filaP6dx.fecha_de_recepcion_de || filaP6dx.fecha_de_apertura_de_respuesta);
  return p ? String(p).slice(0, 10) : null;
}

/* LA LLAVE DEL EXPEDIENTE (`id_del_portafolio`, CO1.BDOS…) de un proceso: del
   corpus si la fila la trae y, si no, de p6dx por id_del_proceso (M-DGF-05,
   6-sep-2026). Vivía escrita dentro de `consultarIndice`; desde el 27-sep-2026
   (R-11) la necesitan también las ofertas de wi7w-2nvm, que se piden con la
   MISMA llave, y dos formas de «conseguir la llave» divergirían a la primera
   corrección. `fila` puede llegar ya leída (undefined = se lee aquí); una llave
   que el llamador ya conoce (la foto guardada) llega en `conocida`.
   Devuelve {ok:true, portafolio|null, desde, fila, filaP} o {ok:false, motivo}. */
async function portafolioDe(redis, id, { log = () => {}, fila, conocida = null } = {}) {
  const cli = (b) => crearCliente({ baseUrl: b, log });
  /* LA LLAVE, DEL CORPUS PRIMERO. La fila guardada ya se leía para saber la
     fecha de cierre; se lee ANTES, porque si trae `id_del_portafolio` sobra la
     consulta a p6dx entera. Un registro sin la llave —los anteriores a la full—
     cae al respaldo de siempre; un corpus viejo tiene que seguir sirviendo
     igual, y hay prueba de las dos vías. */
  if (fila === undefined) fila = await filaDe(redis, id).catch(() => null);
  const delCorpus = (fila && String(fila.id_del_portafolio || "").trim()) || "";
  if (delCorpus) return { ok: true, portafolio: delCorpus, desde: "corpus", fila, filaP: null };
  const suya = conocida && String(conocida.portafolio || "").trim();
  if (suya) return { ok: true, portafolio: suya, desde: conocida.desde || "guardado", fila, filaP: null };
  let filaP = null;
  try {
    const r = await conTiempo(cli(BASES.procesos()).pedir({ "$select": "id_del_proceso,id_del_portafolio,fecha_de_publicacion_del,fecha_de_recepcion_de,fecha_de_apertura_de_respuesta,fecha_adjudicacion", "$where": `id_del_proceso='${escSoQL(id)}'`, "$limit": "1" }, "id_del_portafolio", { plazoMs: TIEMPO_MAX_MS }), TIEMPO_MAX_MS);
    filaP = Array.isArray(r) && r[0] ? r[0] : null;
  } catch (e) { return { ok: false, motivo: `no se pudo consultar el proceso en datos.gov.co: ${String((e && e.message) || e)}` }; }
  const portafolio = (filaP && String(filaP.id_del_portafolio || "").trim()) || "";
  return { ok: true, portafolio: portafolio || null, desde: portafolio ? "p6dx" : null, fila, filaP };   // null = no hay llave, no «corpus» por omisión
}

/** Pide el índice a datos.gov.co. Devuelve {ok, indice} o {ok:false, motivo}.
    `sinCorpus` (1-nov-2026): la llave y las fechas salen de p6dx sin buscar la fila en el corpus del año, que se lee
    ENTERO (unos 22 MB de Upstash) para encontrar una fila. Lo pide la evaluación de un proceso ya adjudicado, que
    muchas veces ni está en el corpus activo: p6dx trae el mismo `id_del_portafolio` y las fechas del cierre y de la
    adjudicación. `sinTope`: todos los archivos, no los 150 que se enseñan (`planDeLectura`). */
/* EL ÍNDICE ENTERO, POR PÁGINAS (15-nov-2026). Se pedía una sola página de 400 archivos en orden de carga ascendente:
   en un proceso con más de 400, lo más nuevo —las adendas, el informe de evaluación, la resolución— quedaba fuera sin
   aviso. Pedir en orden descendente habría dejado fuera lo más viejo (el pliego y los estudios previos), igual de malo.

   Orden de las consultas, pensado para los procesos enormes (medido el 15-nov-2026: 7 de obra y 116 en total pasan de
   2.000 archivos; uno de menor cuantía tiene 4.013, casi todos de proponentes):
     1. la primera página (lo más viejo). Si llega incompleta, ya está todo: UNA consulta, como siempre;
     2. si llegó llena, LA COLA: los 400 más nuevos, en orden descendente. Si la cola se cruza con la primera página,
        ya está todo (hasta 800 archivos, dos consultas);
     3. si no, las páginas del medio, hasta que una se cruce con la cola o llegue incompleta.
   Así, pase lo que pase con el plazo o con el tope, el índice tiene SIEMPRE lo más viejo y lo más nuevo, y lo que
   puede faltar es el medio, que se dice con `cortado: true`.

   UN SOLO PLAZO para todo (revisión adversaria): cada consulta lleva como tiempo máximo lo que quede del plazo, no su
   propio plazo entero. La primera página manda: si falla, falla la consulta, como antes. Si falla o no alcanza una
   posterior, se devuelve lo leído con `cortado`. Un documento repetido ENTRE páginas cuenta una vez; dentro de una
   página las filas van como llegan (el índice de un proceso de siempre no cambia ni en su conteo).
   `pedirPagina(desde, ms)` y `pedirCola(ms)` devuelven las filas; `reloj` es para las pruebas. */
const llaveDe = (f) => (f && f.id_documento != null && String(f.id_documento).trim() !== "" ? String(f.id_documento) : null);
const PLAZO_INDICE_MS = 2 * TIEMPO_MAX_MS;
const MARGEN_INDICE_MS = 1000;               // con menos de esto no se empieza otra consulta
async function filasDelIndice(pedirPagina, { pedirCola = null, plazoMs = PLAZO_INDICE_MS, reloj = Date.now } = {}) {
  const inicio = reloj();
  const queda = () => plazoMs - (reloj() - inicio);
  const lista = (x) => (Array.isArray(x) ? x : []);
  const adelante = [], deAntes = new Set();
  const sumar = (tanda) => {
    const nuevas = [];
    for (const f of tanda) { const k = llaveDe(f); if (k && deAntes.has(k)) continue; if (k) nuevas.push(k); adelante.push(f); }
    for (const k of nuevas) deAntes.add(k);
  };
  const primera = lista(await pedirPagina(0, Math.min(TIEMPO_MAX_MS, plazoMs)));
  sumar(primera);
  if (primera.length < MAX_FILAS_INDICE) return { filas: adelante, cortado: false };
  let cola = [], idsCola = new Set();
  if (pedirCola && queda() > MARGEN_INDICE_MS) {
    try { cola = lista(await pedirCola(Math.min(TIEMPO_MAX_MS, queda()))).slice().reverse(); } catch { cola = []; }
    idsCola = new Set(cola.map(llaveDe).filter(Boolean));
  }
  const cruza = (tanda) => tanda.some((f) => { const k = llaveDe(f); return k != null && idsCola.has(k); });
  let cortado = !cruza(primera);
  for (let pagina = 1; cortado && pagina < MAX_PAGINAS_INDICE; pagina++) {
    if (queda() <= MARGEN_INDICE_MS) break;
    let tanda;
    try { tanda = lista(await pedirPagina(pagina * MAX_FILAS_INDICE, Math.min(TIEMPO_MAX_MS, queda()))); } catch { break; }
    sumar(tanda);
    if (tanda.length < MAX_FILAS_INDICE || cruza(tanda)) cortado = false;
  }
  return { filas: [...adelante, ...cola.filter((f) => { const k = llaveDe(f); return !(k && deAntes.has(k)); })], cortado };
}

/* LOS ARCHIVOS DE UN PROCESO PUEDEN ESTAR REPARTIDOS (27-dic-2026): datos.gov.co los parte por año de carga
   (lib/conjuntos_por_anio.js). Se pregunta a la vez a los que le tocan por sus fechas y se juntan del más viejo al más
   nuevo; uno que está en dos conjuntos cuenta una vez. Si UNO no responde, falla la consulta entera: un índice sin el
   año del pliego, guardado encima del bueno, lo escondería doce horas. */
const FECHAS_DE_PUBLICACION = ["fecha_de_publicacion_del", "fecha_de_publicacion", "fecha_de_publicacion_fase_2", "fecha_de_publicacion_fase_3"];
async function filasDeLosConjuntos(conjuntos, filasDe) {
  const partes = await Promise.all(conjuntos.map(filasDe)), vistos = new Set(), filas = [];
  for (const p of partes) {
    filas.push(...p.filas.filter((f) => !vistos.has(llaveDe(f))));   // contra los conjuntos ANTERIORES: dentro de uno, las filas van como llegan
    for (const f of p.filas) if (llaveDe(f)) vistos.add(llaveDe(f));
  }
  return { filas, cortado: partes.some((p) => p.cortado) };
}

async function consultarIndice(redis, id, { log = () => {}, sinCorpus = false, sinTope = false } = {}) {
  const ahora = new Date().toISOString();
  const cli = (b) => crearCliente({ baseUrl: b, log });
  const llave = await portafolioDe(redis, id, sinCorpus ? { log, fila: null } : { log });
  if (!llave.ok) return { ok: false, motivo: llave.motivo };
  const { portafolio, desde, fila, filaP } = llave;
  if (!portafolio) return { ok: true, indice: { version: Docs.VERSION, consultado_el: ahora, fuente: ARCHIVOS.vivo, id_del_portafolio: null, id_del_portafolio_desde: null, archivos: [], plan: [], resumen: null, motivo: "SECOP II no publica este proceso en datos.gov.co con su id de portafolio: sus archivos no se pueden consultar (pasa con los de SECOP I y la tienda virtual)." } };
  let filas, cortado = false;
  const conjuntos = conjuntosDeArchivos([fila, filaP].flatMap((f) => (f ? FECHAS_DE_PUBLICACION.map((c) => f[c]) : []))), fuente = conjuntos.join(" y ");
  try {
    /* el orden lleva el identificador de desempate: sin él, dos archivos cargados a la misma hora podrían cambiar de
       sitio entre una página y la siguiente. La primera página viaja sin `$offset`, como siempre. */
    const filasDe = (conjunto) => {
      const pedir = (extra, ms) => conTiempo(cli(BASES.archivos(conjunto)).pedir({ "$select": "id_documento,nombre_archivo,tamanno_archivo,extensi_n,fecha_carga,url_descarga_documento", "$where": `proceso='${escSoQL(portafolio)}'`, "$limit": String(MAX_FILAS_INDICE), ...extra }, "archivos del proceso", { plazoMs: ms }), ms);
      const pedirPagina = (desde, ms) => pedir({ "$order": "fecha_carga,id_documento", ...(desde > 0 ? { "$offset": String(desde) } : {}) }, ms);
      const pedirCola = (ms) => pedir({ "$order": "fecha_carga DESC,id_documento DESC" }, ms);
      return filasDelIndice(pedirPagina, { pedirCola });
    };
    ({ filas, cortado } = await filasDeLosConjuntos(conjuntos, filasDe));
  } catch (e) { return { ok: false, fuente, motivo: `no se pudo consultar el índice de archivos: ${String((e && e.message) || e)}` }; }
  const cierre = cierreDe(fila, filaP);
  const plan = Docs.planDeLectura(Array.isArray(filas) ? filas : [], { cierre, sinTope });
  /* `adjudicado` va FUERA del índice, que se guarda: solo lo usa quien busca la evaluación */
  return { ok: true, adjudicado: String((filaP || fila || {}).fecha_adjudicacion || "").slice(0, 10) || null, indice: { version: Docs.VERSION, consultado_el: ahora, fuente, id_del_portafolio: portafolio, id_del_portafolio_desde: desde, cierre_usado: cierre, archivos: plan.archivos, plan: plan.plan, resumen: plan.resumen,
    ...(cortado ? { cortado: true } : {}),   // solo cuando pasa: un índice de siempre no cambia de forma
    motivo: plan.archivos.length ? null : "datos.gov.co todavía no publica archivos de este proceso (el índice va unos días por detrás de SECOP II)." } };
}

/* EL REFRESCO DEL ÍNDICE, UNA SOLA REGLA (4-nov-2026). Lo usan el GET de la pantalla y la revisión de adendas de cada
   mañana (lib/handlers/perfil/avisos.revisarAdendas): dos copias de «cuándo está viejo» y «qué se hace al refrescar»
   divergirían a la primera corrección. Viejo = sin índice, planeado con otra versión del plan o con 12 h o más; `forzar`
   es el «Volver a buscar» a mano. La edad se mide con el reloj real, el mismo con que se escribe `consultado_el`. */
function indiceViejo(docs, { forzar = false, ahoraMs = Date.now() } = {}) {
  const edad = docs.indice && docs.indice.consultado_el ? ahoraMs - Date.parse(docs.indice.consultado_el) : Infinity;
  return !docs.indice || forzar || !(edad < INDICE_TTL_MS) || docs.indice.version !== Docs.VERSION;
}
/* Pide el índice y lo guarda (con las fechas de `cronograma:hitos`, por escribirDocs). Al cambiar de versión suelta los
   ilegibles NO definitivos: lo que falló con el plan viejo (un PDF de más de 3 MB, un Word) se vuelve a intentar sin
   esperar a que el usuario pulse. Si datos.gov.co falla, lo guardado se queda como está y `aviso` dice por qué; sin nada
   guardado, `docs.indice` queda con un índice provisional que NO se escribe. Una falla de la base sube (no se traga).
   `sinCorpus` lo pide la revisión de la mañana: la llave y el cierre salen de p6dx en vez de leer el corpus del año
   (unos 22 MB de Upstash por lectura en frío). Lo de «Volver a buscar» a mano (soltar todos los ilegibles no
   definitivos, marcar relecturas de escaneos) se queda en el GET: la tarea de la mañana no lo hace nunca.
   `desatendido` (la revisión de la mañana, donde nadie mira) añade dos guardas que la revisión adversaria del 4-nov-2026
   reprodujo:
   · un índice nuevo que dice MENOS que el guardado no se cree: p6dx sin la llave, o dmgg-8hin sin ningún archivo de un
     proceso que sí tenía, dejaban un índice vacío encima de uno bueno y el registro de fechas borrado;
   · se escribe sobre lo que hay en la base AL TERMINAR la consulta, no sobre lo leído antes de esperar hasta 16 s a
     datos.gov.co: un documento que la pantalla guardó mientras tanto se perdía (y un escaneo volvía a pagar OCR). Si en
     ese rato otro pedido ya refrescó el índice, no se toca nada (`otro`).
   Devuelve {ok, aviso, docs, otro?}: `docs` es el registro que quedó (en el GET, el mismo objeto). */
async function refrescarIndice(redis, id, docs, { sinCorpus = false, desatendido = false } = {}) {
  const soltarDeOtraVersion = (d) => { if (d.indice && d.indice.version !== Docs.VERSION) for (const [k, v] of Object.entries(d.ilegibles || {})) if (!(v && v.definitivo)) delete d.ilegibles[k]; };
  const anterior = docs.indice || null;
  if (!desatendido) soltarDeOtraVersion(docs);
  const r = await consultarIndice(redis, id, { sinCorpus });
  if (r.ok && desatendido) {
    const teniaLlave = !!(anterior && anterior.id_del_portafolio);
    const teniaArchivos = !!(anterior && Array.isArray(anterior.archivos) && anterior.archivos.length);
    if ((teniaLlave && !r.indice.id_del_portafolio) || (teniaArchivos && !(Array.isArray(r.indice.archivos) && r.indice.archivos.length))) {
      return { ok: false, docs, aviso: `datos.gov.co respondió sin los documentos que este proceso ya tenía, así que se conserva el índice guardado el ${String(anterior.consultado_el || "").slice(0, 10)}` };
    }
    const enLaBase = await leerDocs(redis, id);
    const antes = anterior ? String(anterior.consultado_el || "") : null;
    const ahoraEnLaBase = enLaBase.indice ? String(enLaBase.indice.consultado_el || "") : null;
    if (antes !== ahoraEnLaBase) return { ok: false, otro: true, docs: enLaBase, aviso: "otro pedido actualizó su índice mientras tanto" };
    soltarDeOtraVersion(enLaBase);
    enLaBase.indice = r.indice;
    await escribirDocs(redis, id, enLaBase);
    return { ok: true, aviso: null, docs: enLaBase };
  }
  if (r.ok) { docs.indice = r.indice; await escribirDocs(redis, id, docs); return { ok: true, aviso: null, docs }; }
  if (!docs.indice) {
    if (!desatendido) docs.indice = { version: Docs.VERSION, consultado_el: new Date().toISOString(), fuente: ARCHIVOS.vivo, id_del_portafolio: null, id_del_portafolio_desde: null, archivos: [], plan: [], resumen: null, motivo: r.motivo, transitorio: true };
    return { ok: false, aviso: r.motivo, docs };
  }
  return { ok: false, aviso: `se usa el índice guardado el ${String(docs.indice.consultado_el).slice(0, 10)}: ${r.motivo}`, docs };
}

/* un archivo del índice que se lee con el lector del cronograma en hoja de cálculo: el cronograma en .xlsx/.xlsm y el de una adenda
   en Excel (lib/documentos_proceso.clasificarArchivo lo marca `cronograma_excel`; lo decide el índice, que arma el servidor) */
const esCronogramaExcel = (a) => !!a && a.cronograma_excel === true;

function respuesta(docs, extra = {}) {
  const r = Docs.resumenLectura(docs);
  return { ok: true, id_proceso: docs.id_proceso, ...r, indice: docs.indice, leidos: docs.leidos, ilegibles: docs.ilegibles, formularios: docs.formularios || {}, max_caracteres: Docs.MAX_TEXTO_DOC, ...extra,
    como_leerlo: "«pendientes» son los documentos que el navegador tiene que bajar (op=descargar), leer con pdf.js y devolver aquí por POST; «leidos» trae los hechos de cada documento (con página) que la guía de Mis procesos enseña. Lo no legible (hojas de cálculo, comprimidos) se lista con su motivo: no se inventa." };
}

module.exports = async function handler(req, res) {
  const q = req.query || {};
  res.setHeader("Cache-Control", "no-store");
  const permiso = await autorizarToken(req, q);
  if (!permiso.ok) return res.status(permiso.status).json({ ok: false, error: permiso.error, como_autenticar: permiso.como_autenticar });
  if (!hayCredenciales()) return res.status(503).json({ ok: false, error: "Faltan credenciales de Upstash Redis en el despliegue." });
  const redis = crearRedis({});
  const metodo = String(req.method || "GET").toUpperCase();

  if (metodo === "GET") {
    const id = String(q.id_proceso || "").trim();
    if (!ID_RE.test(id)) return res.status(400).json({ ok: false, error: "Falta ?id_proceso= (el id del proceso en SECOP II, p. ej. CO1.REQ.123)." });
    const docs = await leerDocs(redis, id);
    /* LOS ÍTEMS DEL FORMULARIO 1 LEÍDO (19-oct-2026): `?formulario=<id_documento>` devuelve lo que la puerta dejó
       pasar (lib/formulario_excel) para llevarlo a Precios. Solo lee lo guardado: no consulta el índice ni SECOP II.
       Sin resumen publicable no hay ítems, aunque la llave siga en Redis: el resumen es lo que decide. */
    if (q.formulario !== undefined) {
      const idForm = String(q.formulario || "").trim();
      if (!/^\d{1,12}$/.test(idForm)) return res.status(400).json({ ok: false, error: "formulario debe ser el número del archivo en el índice (id_documento)." });
      const resumen = docs.formularios && docs.formularios[idForm];
      /* …y solo si el archivo SIGUE en el índice: la entidad que reemplaza un archivo le da un id nuevo, y el Formulario del id viejo es de otra versión */
      const enIndice = !!(docs.indice && Array.isArray(docs.indice.archivos) && docs.indice.archivos.some((a) => a.id_documento === idForm));
      if (!enIndice || !resumen || resumen.publicable !== true || !Docs.formularioVigente(resumen)) return res.status(404).json({ ok: false, error: "Este documento no tiene un Formulario 1 leído y comprobado: cárguelo en Precios." });
      let f1 = null;
      try { f1 = await leerJSONComprimido(redis, Docs.claveF1(id, idForm)); } catch { f1 = null; }
      if (!f1 || !Array.isArray(f1.filas) || !f1.filas.length) return res.status(404).json({ ok: false, error: "El Formulario 1 leído ya no está guardado (caduca solo): vuelva a buscar los documentos del proceso." });
      return res.status(200).json({ ok: true, id_proceso: id, id_documento: idForm, nombre: f1.nombre || resumen.nombre || null, hoja: f1.hoja || null, total: f1.total != null ? f1.total : null, fila_total: f1.fila_total || null, filas: f1.filas,
        valores_fijos: Array.isArray(f1.valores_fijos) ? f1.valores_fijos : [] });   // los valores fijos fuera de los ítems (PMT, PGIO): Precios los avisa, no los mete a la tabla (25-oct-2026)
    }
    /* un índice planeado con otra versión se vuelve a planear: la 7 (27-sep-2026)
       mete en el plan los PDF de más de 3 MB y los .docx que las anteriores dejaban fuera */
    const viejo = indiceViejo(docs, { forzar: String(q.refrescar || "") === "1" });
    let aviso = null;
    if (viejo) {
      /* al volver a buscar a mano se sueltan los ilegibles NO definitivos (una
         descarga que falló ayer puede funcionar hoy); los escaneados se quedan.
         Al cambiar de versión también, y eso lo hace refrescarIndice (lo comparte la tarea de la mañana) */
      if (String(q.refrescar || "") === "1") for (const [k, v] of Object.entries(docs.ilegibles)) if (!(v && v.definitivo)) delete docs.ilegibles[k];
      /* «Volver a buscar» a mano también vuelve a leer los ESCANEOS guardados a medias (20-oct-2026), SIN borrar su texto: la relectura queda marcada y, si falla, el texto
         de antes se conserva (ver el POST ilegible). No se hace solo en cada visita: cada relectura son N páginas de OCR. */
      if (String(q.refrescar || "") === "1") {
        docs.relecturas = docs.relecturas || {};
        let marcadas = 0;
        /* una marca de un documento que ya no está entre los leídos no apunta a nada: se poda (si no, volvería a dispararse una relectura con OCR que nadie pidió) */
        for (const k of Object.keys(docs.relecturas)) if (!docs.leidos[k]) { delete docs.relecturas[k]; marcadas++; }
        for (const [k, x] of Object.entries(docs.leidos || {})) if (Docs.escaneoAMedias(x)) { docs.relecturas[k] = new Date().toISOString(); marcadas++; }
        /* se guarda AHORA, no con el índice: si la consulta del índice falla, una relectura que luego falle tiene que encontrar la marca para CONSERVAR el texto */
        if (marcadas) await escribirDocs(redis, id, docs);
      }
      ({ aviso } = await refrescarIndice(redis, id, docs, {}));
    }
    let rehechos = 0;
    try { rehechos = await actualizarHechos(redis, docs); if (rehechos) await escribirDocs(redis, id, docs); } catch { rehechos = 0; }
    return res.status(200).json(respuesta(docs, { cache: !viejo, aviso, hechos_rehechos: rehechos }));
  }
  if (metodo !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ ok: false, error: "Use GET ?id_proceso= o POST {id_proceso, id_documento, texto}." }); }

  const cuerpo = await leerCuerpo(req, { maxBytes: MAX_BYTES });
  if (!cuerpo.ok) return res.status(cuerpo.status).json({ ok: false, error: cuerpo.error });
  const d = cuerpo.datos || {};
  const id = String(d.id_proceso || "").trim();
  const idDoc = String(d.id_documento || "").trim();
  if (!ID_RE.test(id)) return res.status(400).json({ ok: false, error: "Falta id_proceso (el id del proceso en SECOP II)." });
  if (!/^\d{1,12}$/.test(idDoc)) return res.status(400).json({ ok: false, error: "Falta id_documento (el número del archivo en el índice)." });
  const docs = await leerDocs(redis, id);
  if (!docs.indice || !Array.isArray(docs.indice.archivos)) return res.status(400).json({ ok: false, error: "Primero pida el índice de archivos (GET ?id_proceso=…): solo se guardan documentos que estén en él." });
  let archivo = docs.indice.archivos.find((a) => a.id_documento === idDoc);
  if (!archivo) return res.status(404).json({ ok: false, error: "Ese id_documento no está en el índice de archivos de este proceso." });
  const ahora = new Date().toISOString();

  if (d.ilegible === true) {
    /* UNA RELECTURA QUE FALLA NO BORRA EL TEXTO YA GUARDADO (revisión adversaria, 20-oct-2026, reproducido: un pliego escaneado de 300 páginas guardado con 299, releído por
       «Volver a buscar» y fallado otra vez, perdía su texto y el dictamen se quedaba sin pliego). El documento sigue «leído» con el motivo de por qué no se pudo volver a leer. */
    if (docs.relecturas && docs.relecturas[idDoc] && docs.leidos[idDoc]) {
      const causaR = Causa.saneada(d.causa);
      const saturadoR = d.saturado === true && d.definitivo !== true;
      /* el motivo se dice para quien lo lee en la lista, no el que escribió el navegador («no se da por leído, porque un escaneo a medias…» contradice «Leído a medias») */
      const motivoR = causaR && causaR.clase === "ocr_parcial" && causaR.pag_leidas != null && causaR.pag_total != null ? `el reconocimiento de texto solo pudo leer ${causaR.pag_leidas} de ${causaR.pag_total} páginas`
        : saturadoR ? "el servicio de reconocimiento de texto no estaba atendiendo" : String(d.motivo || "no se pudo volver a leer").replace(/^es un escaneo y /, "").slice(0, 200);
      docs.leidos[idDoc] = { ...docs.leidos[idDoc], relectura_fallida: { el: ahora, motivo: motivoR, clase: causaR ? causaR.clase : null } };
      /* con el servicio saturado la relectura SIGUE pendiente (se reintenta en la próxima pasada, como un escaneo saturado); con cualquier otro fallo termina aquí y no hay bucle */
      if (!saturadoR) delete docs.relecturas[idDoc];
      await escribirDocs(redis, id, docs);
      return res.status(200).json(respuesta(docs, { id_documento: idDoc, ilegible: false, relectura_fallida: true }));
    }
    /* `saturado:true` (el OCR no atendió: 429/5xx) guarda cuándo se reintenta solo
       (Docs.reintentoTrasSaturacion); un definitivo nunca */
    const saturado = d.saturado === true && d.definitivo !== true;
    /* LA CAUSA REAL (19-oct-2026, lib/causa_descarga): el navegador la manda y aquí NO se cree, se sanea a una lista blanca;
       y se lleva la SERIE de fallos del documento (`docs.fallos`, que «volver a buscar» no suelta: lo que borra son los
       ilegibles, y sin la serie dos fallos iguales seguidos no se distinguen de uno). */
    const causa = Causa.saneada(d.causa);
    const previos = docs.fallos && docs.fallos[idDoc];
    docs.fallos = docs.fallos || {};
    docs.fallos[idDoc] = { n: Math.min(((previos && Number.isInteger(previos.n) && previos.n > 0) ? previos.n : 0) + 1, 999), desde: (previos && previos.desde) || ahora,
      ultimas: [...(previos && Array.isArray(previos.ultimas) ? previos.ultimas : []), { el: ahora, clase: causa ? causa.clase : "desconocida", codigo: causa ? causa.codigo : null, http: causa ? causa.http : null, parte: causa ? causa.parte : null }].slice(-MAX_FALLOS_GUARDADOS) };
    /* UN CRONOGRAMA EN EXCEL NO QUEDA ILEGIBLE PARA SIEMPRE (3-nov-2026): una pestaña abierta con el app.js de antes lo manda al lector del
       Formulario 1, que no lo reconoce, y lo marca «definitivo». Se guarda como un fallo que «volver a buscar» suelta: el lector bueno lo lee luego. */
    const cronogramaExcel = esCronogramaExcel(archivo);
    docs.ilegibles[idDoc] = { nombre: archivo.nombre, tipo: archivo.tipo, tipo_legible: archivo.tipo_legible, motivo: String(d.motivo || "sin capa de texto").slice(0, 200), definitivo: d.definitivo === true && !cronogramaExcel, intentado_el: ahora,
      ...(causa ? { causa } : {}),
      ...(saturado ? Docs.reintentoTrasSaturacion(docs.ilegibles[idDoc], Date.parse(ahora)) : {}) };
    delete docs.leidos[idDoc];
    /* un documento que ahora NO se pudo leer no puede seguir figurando como Formulario leído, ni dejar sus ítems servibles (19-oct-2026) */
    if (docs.formularios && docs.formularios[idDoc]) { delete docs.formularios[idDoc]; await redis.del(Docs.claveF1(id, idDoc)).catch(() => {}); }
    /* …ni como cronograma leído: sus fechas dejan de hablar por ese archivo (3-nov-2026) */
    if (docs.cronogramas) delete docs.cronogramas[idDoc];
    await escribirDocs(redis, id, docs);
    return res.status(200).json(respuesta(docs, { id_documento: idDoc, ilegible: true }));
  }
  /* EL CRONOGRAMA EN EXCEL (3-nov-2026). El navegador lo pidió a op=descargar con formato «cronograma» (lib/cronograma_excel)
     y lo devuelve aquí. Solo para un archivo que el índice marca `cronograma_excel` (el cronograma en .xlsx/.xlsm o el de una adenda en
     Excel); lo que diga `publicable`
     NO se cree: las filas se pasan otra vez por la misma puerta (Docs.cronogramaDeExcel). Si no pasa, queda el motivo y
     ninguna fecha; si pasa, las fechas se publican con el índice (`escribirDocs` → `cronograma:hitos`). */
  if (d.cronograma_excel !== undefined) {
    if (!esCronogramaExcel(archivo)) return res.status(400).json({ ok: false, error: "Ese archivo no es un cronograma en Excel (.xlsx o .xlsm) según el índice: no se guarda como cronograma. Si el índice es de antes, pulse «Volver a buscar los documentos»." });
    const r = Docs.cronogramaDeExcel(d.cronograma_excel);
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
    docs.cronogramas = docs.cronogramas || {};
    docs.cronogramas[idDoc] = { nombre: archivo.nombre, tipo: archivo.tipo, tipo_legible: archivo.tipo_legible, fecha_carga: archivo.fecha_carga || null, ...r.resumen, leido_el: ahora, version: require("../../cronograma_excel.js").VERSION_LECTOR };
    delete docs.ilegibles[idDoc];
    if (docs.fallos) delete docs.fallos[idDoc];   // leído: la serie de fallos empieza de cero
    await escribirDocs(redis, id, docs);
    const { filas, ...sinFilas } = docs.cronogramas[idDoc];
    return res.status(200).json(respuesta(docs, { id_documento: idDoc, tipo: archivo.tipo, cronograma: sinFilas }));
  }
  if (d.formulario_excel !== undefined) {
    /* un cronograma que llega por la vía del Formulario es una pestaña con el app.js de antes del 3-nov-2026: no se
       guarda como «Formulario 1 que no se da por leído»; queda por leer para el lector de cronogramas */
    if (esCronogramaExcel(archivo)) return res.status(409).json({ ok: false, error: "Este archivo es un cronograma y esta pestaña tiene una versión anterior de la aplicación: recargue la página y pulse «Volver a buscar los documentos»." });
    /* EL FORMULARIO 1 EN EXCEL (19-oct-2026). El navegador lo pidió a op=descargar (que lo leyó en el servidor
       con lib/formulario_excel) y lo devuelve aquí. Lo que diga `publicable` NO se cree: se vuelve a pasar por
       la misma puerta (public/xlsx_lectura.verificarFormulario) con lo que llegó, porque un cliente puede
       mandar cualquier cosa. Solo si pasa se guardan los ítems; si no, queda el motivo y ninguna cifra. */
    const r = Docs.formularioDeExcel(d.formulario_excel);
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
    if (r.resumen.publicable) await escribirJSONComprimido(redis, Docs.claveF1(id, idDoc), { nombre: archivo.nombre, hoja: r.resumen.hoja, total: r.resumen.total, fila_total: r.resumen.fila_total, filas: r.filas, valores_fijos: r.resumen.valores_fijos || [], leido_el: ahora }, { ttl: DOC_TTL_SEG });
    /* una lectura nueva que NO pasa la puerta borra los ítems de la anterior: si la entidad cambió el archivo
       (una adenda), el Formulario viejo no puede seguir publicado bajo el mismo documento */
    else await redis.del(Docs.claveF1(id, idDoc)).catch(() => {});
    docs.formularios = docs.formularios || {};
    docs.formularios[idDoc] = { nombre: archivo.nombre, tipo: archivo.tipo, tipo_legible: archivo.tipo_legible, fecha_carga: archivo.fecha_carga || null, ...r.resumen, leido_el: ahora, version: Docs.VERSION };
    delete docs.ilegibles[idDoc];
    if (docs.fallos) delete docs.fallos[idDoc];   // leído: la serie de fallos empieza de cero
    await escribirDocs(redis, id, docs);
    return res.status(200).json(respuesta(docs, { id_documento: idDoc, tipo: archivo.tipo, formulario: docs.formularios[idDoc] }));
  }
  const texto = String(d.texto || "");
  if (texto.trim().length < 50) return res.status(400).json({ ok: false, error: "El texto del documento llegó vacío o demasiado corto. Si el PDF es un escaneo, mándelo con {ilegible:true, motivo}." });
  const normalizado = D.normalizarConPaginas(texto);
  /* el tope de los documentos es el suyo (Docs.MAX_TEXTO_DOC), no el de las versiones
     del vigía; el navegador puede haber cortado ya (`recortado_en_origen`) y dice cuántas
     páginas tenía el documento entero (`paginas_total`) */
  const recortado = normalizado.length > Docs.MAX_TEXTO_DOC || d.recortado_en_origen === true;
  const guardable = normalizado.length > Docs.MAX_TEXTO_DOC ? normalizado.slice(0, Docs.MAX_TEXTO_DOC) : normalizado;
  const paginasContadas = Docs.contarPaginas(normalizado);
  const paginasTotal = Number.isInteger(d.paginas_total) && d.paginas_total >= paginasContadas && d.paginas_total <= 100000 ? d.paginas_total : paginasContadas || null;
  /* las páginas de un escaneo que el servicio PROCESÓ y no traían texto (en blanco, un plano, una portada): un entero que cabe en el documento, o nada */
  const sinTexto = d.origen === "ocr" && Number.isInteger(d.paginas_sin_texto) && d.paginas_sin_texto > 0 && paginasTotal != null && d.paginas_sin_texto < paginasTotal ? d.paginas_sin_texto : 0;
  const tiempos = Docs.tiemposSaneados(d.tiempos);   // lo que el navegador midió de cada etapa (20-oct-2026)
  const hash = D.hashDe(D.normalizarTexto(texto));
  /* LEER POR CONTENIDO (PLAN_X20 tanda 12, D9): un «Otro documento» que el plan leyó porque el proceso no tenía pliego por nombre
     es lo que diga el título de su primera página; si no dice ser el pliego, queda «otro» */
  if (archivo.tipo === "otro") {
    const t = Docs.tipoPorContenido(guardable);
    if (t) archivo = { ...archivo, tipo: t, tipo_legible: Docs.TIPOS[t].legible, tipo_por_contenido: true };
  }
  const hechos = Docs.hechosDeTexto(guardable, { tipo: archivo.tipo });
  let versionPliego = null, cambio = false;
  if ((archivo.tipo === "pliego" || archivo.tipo === "pliego_borrador") && Docs.esVersionDelPliego(archivo)) {
    /* el pliego entra en el vigía: es la MISMA versión que leerían el dictamen, el
       cronograma y las deducciones si el usuario lo hubiera cargado a mano. Un anexo o unas
       observaciones con «pliego» en el nombre NO (18-oct-2026): quedaban de última versión y el
       vigía comparaba el pliego contra ellas (Docs.esVersionDelPliego, la regla de textoGuardado) */
    try {
      const r = await D.registrarVersion(redis, { idProceso: id, texto, origen: `documentos:${String(archivo.nombre || "").slice(0, 40)}`, perfilId: String(d.perfil || "").trim() || null });
      versionPliego = r.version == null ? null : r.version; cambio = !!r.cambio;
    } catch { versionPliego = null; }
  }
  await escribirJSONComprimido(redis, Docs.claveDoc(id, idDoc), { nombre: archivo.nombre, tipo: archivo.tipo, texto_normalizado: guardable, hash, leido_el: ahora, recortado }, { ttl: DOC_TTL_SEG });
  docs.leidos[idDoc] = { nombre: archivo.nombre, tipo: archivo.tipo, tipo_legible: archivo.tipo_legible, ...(archivo.tipo_por_contenido ? { tipo_por_contenido: true } : {}), fecha_carga: archivo.fecha_carga || null, paginas: hechos.paginas, paginas_total: paginasTotal, ...(sinTexto ? { paginas_sin_texto: sinTexto } : {}), ...(tiempos ? { tiempos } : {}), caracteres: hechos.caracteres, tope_caracteres: Docs.MAX_TEXTO_DOC,
    // el texto de un escaneo lo sacó el OCR: la guía pide confirmar sus cifras (27-sep-2026)
    origen: d.origen === "ocr" ? "ocr" : "texto", hash, leido_el: ahora, recortado, version_pliego: versionPliego, hechos };
  delete docs.ilegibles[idDoc];
  if (docs.fallos) delete docs.fallos[idDoc];   // leído: la serie de fallos empieza de cero
  if (docs.relecturas) delete docs.relecturas[idDoc];   // y la relectura pedida ya se hizo
  await escribirDocs(redis, id, docs);
  return res.status(200).json(respuesta(docs, { id_documento: idDoc, tipo: archivo.tipo, paginas: hechos.paginas, recortado, version_pliego: versionPliego, cambio,
    hechos_n: Object.keys(hechos.detecciones).length + Object.keys(hechos.requisitos_numericos).length + (hechos.anticipo.estado === "sin_dato" ? 0 : 1) }));
};
module.exports.consultarIndice = consultarIndice;
module.exports.filasDelIndice = filasDelIndice;
module.exports.MAX_FILAS_INDICE = MAX_FILAS_INDICE;
module.exports.MAX_PAGINAS_INDICE = MAX_PAGINAS_INDICE;
module.exports.PLAZO_INDICE_MS = PLAZO_INDICE_MS;
module.exports.portafolioDe = portafolioDe;
module.exports.leerDocs = leerDocs;
module.exports.escribirDocs = escribirDocs;
module.exports.actualizarHechos = actualizarHechos;
module.exports.indiceViejo = indiceViejo;
module.exports.refrescarIndice = refrescarIndice;
