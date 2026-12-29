/* ============================================================================
   /api/apu/[accion] · Editor de APU: catálogo, inferencia, cálculo y borradores
   ----------------------------------------------------------------------------
     GET  /api/apu/catalogo    ítems + insumos + regiones  (PÚBLICO)
       …?insumo=cemento_gris_50kg   los precios de UN insumo
       …?region=costa_atlantica     los factores de UNA región
       …?bloque=items|insumos|regiones
     POST /api/apu/inferir     objeto del proceso → tipología + ítems sugeridos
     POST /api/apu/calcular    presupuesto completo con desglose por ítem
     POST /api/apu/rentabilidad  margen, caja, VEG, payback **y el OPTIMIZADOR
                               DE PRECIO**: el precio que maximiza el valor
                               esperado, con la curva entera para graficar
     POST /api/apu/guardar     guarda el borrador (TTL 30 días)
     GET  /api/apu/cargar?id=  recupera un borrador
     GET  /api/apu/listar      borradores vigentes del perfil
     GET/POST /api/apu?op=ia   precios buscados por una SESIÓN de Claude Code
                               (lib/apu/precios_ia, 4-sep-2026): POST {solicitar}
                               encola el borrador; GET &pendientes=1 lista la
                               cola; GET &expediente=1&id= da el expediente a la
                               sesión; POST {motor:"sesion", propuesta} la
                               verifica y la guarda; GET &id= da el estado y la
                               propuesta para pintarla.

   POR QUÉ UNA SOLA FUNCIÓN Y NO SEIS ARCHIVOS
   -------------------------------------------
   El plan Hobby de Vercel admite **12 Serverless Functions por despliegue** y
   el repositorio ya está en 12. Un archivo más y falla el despliegue ENTERO, no
   el endpoint nuevo. Una ruta DINÁMICA (`[accion].js`) cuenta como UNA sola y
   conserva exactamente las URL de todas las acciones, sin reescrituras en
   `vercel.json`.

   `/api/apu/catalogo` vivía en su propio archivo y se plegó aquí por eso mismo.
   **Su contrato no cambia**: misma URL, mismos parámetros, mismas respuestas y
   —lo importante— sigue siendo PÚBLICO.

   `accion` se lee de `req.query` (que es de donde la saca Vercel) Y, si falta,
   del PATH. Lo segundo no es adorno: la suite de pruebas invoca los handlers
   directamente y no hay enrutador que rellene el parámetro. Un handler que solo
   funcione detrás del enrutador es un handler que no se puede probar.

   ── AUTORIZACIÓN: `catalogo` PÚBLICO, el resto con token ──────────────────
   No es una excepción a la regla del proyecto, es la regla. Lo que no sale sin
   llave son las CIFRAS DEL PERFIL —patrimonio, K, CRPC, tope— y lo derivado del
   histórico del dueño. El catálogo son precios de referencia de mercado, los
   mismos que publica cualquier revista de construcción; escribirlos sí exige
   llave (`/api/admin/apu/cargar-catalogo`).

   Las otras cinco acciones sí la exigen: `inferir` y `calcular` son la máquina
   de armar una oferta, y `guardar`/`cargar`/`listar` tocan los borradores de un
   perfil concreto. El gate 231105 de la web es una cortesía del navegador y no
   protege ninguna API.
   ========================================================================== */
"use strict";

const { crearRedis, hayCredenciales } = require("../../redis.js");
const { autorizarToken, hayCredencial } = require("../../auth.js");
/* El lector del cuerpo vive en lib/cuerpo: era la MISMA función copiada en tres
   endpoints y ESTA era la copia que había derivado —le faltaba comprobar el tope
   en la rama de cuerpo ya parseado como cadena, así que su límite documentado de
   2 MB no se cumplía por ahí—. Aquí un cuerpo vacío sigue siendo `{}` y no un
   400: varias acciones se disparan con un POST sin cuerpo. */
const { leerCuerpo } = require("../../cuerpo.js");
const { CLAVES, APU_TTL_SEG, PERFIL_DINAMICO_TTL_SEG, escribirJSONComprimido, leerJSONComprimido, descomprimir } = require("../../almacen.js");
/* El perfil se resuelve por la MISMA vía que el listado y el dictamen (alias,
   fijos, rup_… dinámicos y cons_… consorcios): lib/perfil_resolver. Aquí no
   se copia ni la expresión del id ni la lectura de Redis. */
const { validarIdPerfil, cargarPerfilResuelto, perfilesFijos } = require("../../perfil_resolver.js");
const {
  SEMILLA, obtenerCatalogo, obtenerPreciosInsumo, obtenerFactoresRegion,
} = require("../../apu/catalogo.js");
const { inferir } = require("../../apu/inferencia.js");
const { mapearFilasImportadas } = require("../../apu/importar.js");
const { calcularPresupuesto, normalizarCatalogo } = require("../../apu/calculo.js");
/* UMD del navegador, requerido también aquí: `estadoComposicion` y
   `clasificarOrigen` tienen que ser LAS MISMAS en pantalla, en el Excel y en la
   respuesta de la API — el patrón de `lib/costos.js`. */
const APULibro = require("../../../public/apu_libro.js");
const {
  desdePresupuesto, contextoDePresupuesto, ajusteCompetitivo, precioPiso, fraseAjuste, reglaDePrecio, pctSeriedadLegible, SIN_PROBABILIDAD, NO_CUBRE_PRESENTARSE,
} = require("../../apu/rentabilidad.js");
const { optimizarPrecioOferta } = require("../../apu/optimizador.js");
const { pisoTecho } = require("../../apu/piso_techo.js");
const { aplicaContribucion, CONTRIBUCION_PCT } = require("../../ganancia.js");
const { bajaDeMercado } = require("../../indice_baja.js");
const { competenciaDe } = require("../../indice_competencia.js");
const { estimarPDetalle } = require("../../probabilidad.js");
const {
  departamentosConocidos, departamentosConRegion, meta: metaTipologias,
} = require("../../apu/tipologias.js");
const { normativaAplicada } = require("../../apu/normativa.js");

const MAX_BYTES = 2 * 1024 * 1024;   // 2 MB de cuerpo; el tope de Vercel es 4,5
const MAX_ITEMS = 400;               // un presupuesto de obra menor no pasa de ~150
const MAX_PRESUPUESTOS = 100;        // tope del listado
/* «extraer-texto» y «descargar» son el LECTOR DE PLIEGOS y viven aquí por una
   razón dura, no estética: el plan Hobby de Vercel admite 12 funciones por
   despliegue y con dos ficheros propios eran 14 — el despliegue entero se
   rechazaba. Su lógica está en lib/apu_extraer.js y lib/apu_descargar.js; este
   despachador solo las llama. Las dos son AJENAS al catálogo de precios: no leen
   Redis ni el catálogo, así que se despachan ANTES de tocarlo. */
/* `cotizar` entra aquí y NO como `api/apu/cotizar.js`: el plan Hobby admite 12
   funciones serverless y el repositorio está EXACTAMENTE en 12. Un archivo más
   bajo `api/` no falla el endpoint nuevo — falla el sitio entero. */
const ACCIONES = ["catalogo", "inferir", "calcular", "cotizar", "rentabilidad", "guardar", "cargar", "listar",
  "importar", "extraer-texto", "descargar", "parametros", "ia", "grupo"];
/* `parametros` es pública en LECTURA (son normas y porcentajes de ley, no cifras
   del perfil: la vista de metodología los enseña a cualquiera) y exige token
   para ESCRIBIR, como el catálogo. Se resuelve por método más abajo. */
/* `inferir` y `calcular` SON PÚBLICAS (ago 2026, decisión del dueño). Ninguna de
   las dos lee las finanzas del perfil ni el histórico: `inferir` clasifica el
   texto de un objeto y `calcular` es aritmética sobre el catálogo, que ya era
   público. Exigir credencial dejaba la parte más útil de Precios tras un muro
   para quien acaba de subir su RUP en la landing.
   CONDICIÓN DEL DUEÑO, cumplida en la respuesta: los precios se declaran DE
   REFERENCIA y se dice DE DÓNDE salen (`fuentes`, con la URL de cada banco
   oficial). Un precio sin su origen no se puede discutir — la misma regla que
   `granularidad_utilizada` en el índice de baja.
   LO QUE NO SE ABRE, y es la diferencia importante: los PRECIOS QUE EL DUEÑO YA
   CORRIGIÓ (`leerPreciosUsuario`). Eso no es «información del APU», es su
   trabajo acumulado —lo único que mejora la aplicación con el uso— y el `perfil`
   viaja en la petición, así que sin esta guarda cualquiera pediría
   `perfil=helder` y se llevaría sus correcciones dentro del costo. Sin token el
   cálculo sale con el catálogo a secas y la respuesta LO DICE. */
const PUBLICAS = ["catalogo", "inferir", "calcular"];

const AVISO = "Precios de REFERENCIA regionalizada, no cotizaciones. Verifique contra cotización real "
  + "antes de presentar oferta. El costo directo NO incluye AIU ni los costos ocultos "
  + "(contribución del 5 %, estampillas, pólizas, financiación).";

const NO_CARGADO = {
  ok: false,
  cargado: false,
  error: "El catálogo de precios todavía no está cargado.",
  siguiente_paso: "Un administrador debe llamar POST /api/admin/apu/cargar-catalogo con el token, "
    + "o pulsar «Cargar catálogo APU» en Precios, apartado «Catálogo y cómo calculamos».",
};

/* El id lo propone el cliente; se sanea aquí porque forma parte de una clave de
   Redis. Sin esto, un id con «:» o «*» podría escribir fuera de su keyspace o
   hacer que el patrón del listado devuelva de más. */
const ID_RE = /^[a-zA-Z0-9_-]{1,48}$/;

// una sola copia, compartida con la puerta de api/apu.js
const { accionDe } = require("./accion.js");

/* ══ EL PERFIL DEL EDITOR SE RESUELVE COMO EN EL LISTADO Y EL DICTAMEN (6-sep-2026) ══
   Hasta hoy `perfilDe` caía a «helder» sin perfil y devolvía null para todo id
   fuera de PERFILES. Medido con el handler real: quien entraba con su RUP
   (rup_…) guardaba sus borradores y sus precios corregidos BAJO EL PERFIL DEL
   DUEÑO (apu:precios:helder contenía el precio tecleado por el visitante, que
   es el nivel 1 de la cascada: «manda sobre todo lo demás»), y si el cliente
   mandaba el perfil correcto, la instancia fría respondía 400 «Perfil
   desconocido» y la caliente 200 según qué handler hubiera inyectado antes el
   perfil — no determinista. Ahora se LLAMA a lib/perfil_resolver
   (validarIdPerfil + cargarPerfilResuelto): la misma regla, por la misma vía,
   releída de Redis en cada petición como manda «Onboarding: RUP en PDF».

   · Las acciones que ESCRIBEN o leen borradores de un perfil (guardar, cargar,
     listar, cotizar, ia) exigen perfil EXPLÍCITO: sin él, 400 que dice qué
     mandar; con forma inválida, 400; caducado, 404 `perfil_caducado` con el
     mensaje de perfil_resolver (la web sabe olvidarlo).
   · EXCEPCIÓN DECLARADA: `calcular` y `rentabilidad` siguen cayendo a «helder»
     sin perfil y no van a Redis por él. No leen las finanzas del perfil
     (`grep -n perfil lib/apu/rentabilidad.js` → vacío): el perfil solo es la
     CLAVE de los precios corregidos, que sin credencial no se leen. Con un id
     de forma inválida se calcula con el catálogo a secas (un valor desconocido
     es inerte, la regla de `?zona=`), como hacía la versión anterior.
   · `fijo` distingue los perfiles fijos del dueño de los que pueden desaparecer
     (rup_… caduca a los 45 días; cons_… se borra): sus precios corregidos
     llevan TTL (ver `guardar`). */
const ACCIONES_CON_DEFECTO_HELDER = ["calcular", "rentabilidad"];
const ERROR_SIN_PERFIL = "Falta el perfil con el que está trabajando: elija uno en la barra de Licitaciones "
  + "(o entre con su RUP) y vuelva a intentarlo.";
/* Cómo viaja el perfil va en un campo APARTE del texto de usuario (remate V-B2a-03,
   6-sep-2026): «cuerpo» y «dirección» son la petición HTTP, y quien opera pegando
   URL en Chrome no puede hacer nada con esa frase; quien llama a la API a mano (la
   skill /precios, un curl) la lee aquí. */
const COMO_MANDAR_PERFIL = "«perfil» en el cuerpo JSON de la petición o como ?perfil= en la dirección";
async function resolverPerfil(redis, q, cuerpo, accion) {
  const crudo = String((cuerpo && cuerpo.perfil) || (q && q.perfil) || "").trim();
  const conDefecto = ACCIONES_CON_DEFECTO_HELDER.includes(accion);
  if (!crudo) {
    if (conDefecto) return { ok: true, perfil: "helder", fijo: true };
    return { ok: false, status: 400, error: ERROR_SIN_PERFIL, como_mandar: COMO_MANDAR_PERFIL, perfiles: perfilesFijos() };
  }
  const info = validarIdPerfil(crudo);
  if (!info.ok) return conDefecto ? { ok: true, perfil: null, fijo: true } : info;
  const fijo = !info.dinamico && !info.consorcio;
  if (conDefecto) return { ok: true, perfil: info.perfil, fijo };
  const cargado = await cargarPerfilResuelto(redis, info);
  if (!cargado.ok) return cargado;
  return { ok: true, perfil: info.perfil, fijo };
}

/* EL PORCENTAJE DE CONTRIBUCIÓN SE RESUELVE UNA SOLA VEZ, AQUÍ (12-sep-2026).
   `lib/ganancia.aplicaContribucion` decide por TIPO DE TRABAJO (el art. 120 de
   la Ley 418/1997 grava los contratos de OBRA PÚBLICA: una interventoría es
   consultoría) y el usuario puede declarar que su administración ya la lleva
   dentro. Hasta hoy esta regla solo llegaba al panel Piso/Techo: `lib/apu/calculo`
   cobraba el 5 % SIEMPRE y `lib/apu/rentabilidad` lo sumaba a τ tal cual, así
   que la MISMA respuesta servía dos pisos distintos ($308.500.000 y
   $324.736.842) y el veredicto cambiaba de «ningún precio rentable» a uno que sí
   lo era. Se calcula una vez y se PASA a los dos motores.
   Sin `tipo_trabajo` (una llamada a mano, sin el enlace de la tarjeta) se degrada
   a cobrarla, que es el comportamiento anterior y el prudente. */
function contribucionPctDe(datos) {
  const cfg = (datos && datos.config && typeof datos.config === "object") ? datos.config : {};
  return (aplicaContribucion(datos && datos.tipo_trabajo) && !cfg.contribucion_en_administracion)
    ? CONTRIBUCION_PCT : 0;
}

/* El catálogo con el que se calcula: Redis si está cargado, la semilla del
   repositorio si no. La VÍA viaja siempre en la respuesta — un precio sin su
   origen no se puede discutir, que es la misma regla de `granularidad_utilizada`
   del índice de baja. */
async function catalogoParaCalcular(redis) {
  try {
    const c = await obtenerCatalogo(redis);
    if (c && c.cargado) return normalizarCatalogo(c);
  } catch { /* Redis caído: la semilla sirve igual y la respuesta lo dirá */ }
  return null;
}

/* EL PRESUPUESTO SE ARMA UNA SOLA VEZ, PARA LAS DOS ACCIONES (ago 2026).
   `calcular` lo hacía con precios propios y parámetros normativos y
   `rentabilidad` sin ellos, así que el panel Piso/Techo y el optimizador
   decidían sobre un costo directo que NO era el de la pantalla. Medido: un
   presupuesto mixto (3 ítems del catálogo + 3 filas importadas con precio del
   archivo) daba $201.092.650 en «Calcular APU» y $32.712.650 en el panel — el
   veredicto pasaba de «No se presente» a «Preséntese entre $43M y $260M», que
   es la peor forma posible de equivocarse en el único sitio donde se fija un
   precio de oferta. Es `total_procesos`/`procesos_contados` otra vez, en pesos:
   dos cálculos «equivalentes» divergen a la primera diferencia de entrada. */
/* LOS PRECIOS CORREGIDOS CON QUE SE COSTEA UN PERFIL (3-nov-2026, decisión del dueño):
   los suyos y, si es un consorcio con Helder de integrante, los de Helder para lo que
   el consorcio no ha corregido (lib/consorcio.integranteDuenoDe + lib/apu/precios
   .conHerencia; el del consorcio manda sobre el heredado). Una sola función para
   `calcular`, `rentabilidad` y `cotizar`: dos lecturas «iguales hoy» divergirían.
   `herencia` dice qué pasó, y la pantalla lo repite: null (no aplica), { de } (se
   heredó), { fallo: true } (no se pudo consultar, que NO es «no hereda»: los ítems
   sin precio del consorcio caerían al catálogo en silencio). */
async function preciosCorregidosDe(redis, perfil) {
  const P = require("../../apu/precios.js");
  const px = await P.leerPreciosUsuario(redis, perfil);
  const C = require("../../consorcio.js");
  if (!C.esConsorcio(perfil) || !px.mapa) return { ...px, herencia: null };
  let de;
  try { de = await C.integranteDuenoDe(redis, perfil); }
  catch { return { ...px, herencia: { de: null, fallo: true } }; }
  if (!de) return { ...px, herencia: null };
  const her = await P.leerPreciosUsuario(redis, de.perfil);
  if (!her.mapa) return { ...px, herencia: { de, fallo: true } };
  return { ...px, mapa: P.conHerencia(px.mapa, her.mapa, de), herencia: { de, fallo: false } };
}

/* LO QUE UNA RESPUESTA DICE DE LOS PRECIOS CORREGIDOS (3-nov-2026). Una sola redacción para
   `calcular` y `rentabilidad`, que la pantalla repite en el mensaje que queda:
   · `precios_propios_fallo`: los del perfil no se pudieron leer (Redis caído). Antes `calcular`
     lo callaba y el presupuesto salía del catálogo como si no hubiera precios corregidos: «no se
     pudo» no es «no hay» (revisión adversaria del 3-nov-2026).
   · `precios_heredados`: null si no aplica; { de, fallo } si es un consorcio. `de: null` con
     `fallo` es que no se pudo saber si el consorcio tiene a Helder de integrante. */
function estadoDePreciosCorregidos(px) {
  return { precios_propios_fallo: !!(px && px.error), precios_heredados: (px && px.herencia) || null };
}

async function presupuestoDe(redis, datos, perfil, { conCredencial = true } = {}) {
  const catalogo = await catalogoParaCalcular(redis);
  /* Los precios que este contratista ya corrigió. Se leen AQUÍ y no dentro del
     motor: el motor es aritmética pura y no toca la red.
     SIN CREDENCIAL NO SE LEEN: `perfil` llega en la petición, así que con
     `calcular` abierto cualquiera pediría `perfil=helder` y sus correcciones
     entrarían en el costo devuelto. El cálculo sale igual —con el catálogo, que
     es público— y `precios_propios` lo declara: quien vea otro número tiene que
     poder saber por qué. */
  const px = conCredencial
    ? await preciosCorregidosDe(redis, perfil)
    : { mapa: {}, sin_credencial: true, herencia: null };
  /* Los parámetros normativos (jornada, EPP): con Redis caído sirven los
     DEFAULTS y la respuesta lo declara en `parametros_costo.fuente`. */
  const par = await parametrosParaMotor(redis);
  /* los APU que este perfil ya aceptó (lib/apu/biblioteca), con la MISMA regla de credencial que los precios
     corregidos; sin poder leerlos el cálculo sale igual sin ellos y lo declara */
  let biblioteca = null, bibliotecaFallo = false;
  if (conCredencial) {
    try { biblioteca = await require("../../apu/biblioteca.js").paraFilas(redis, perfil, Array.isArray(datos.items) ? datos.items : []); }
    catch { bibliotecaFallo = true; }
  }
  const presupuesto = calcularPresupuesto({
    preciosUsuario: px.mapa,
    biblioteca,
    items: Array.isArray(datos.items) ? datos.items : [],
    departamento: String(datos.departamento || ""),
    /* El porcentaje de contribución viaja DENTRO de la configuración del
       presupuesto: es el único sitio por el que `calcularPresupuesto` puede
       enterarse de que este contrato no la causa. */
    config: { ...(datos.config || {}), contribucion_pct: contribucionPctDe(datos) },
    catalogo,
    parametros: par,
  });
  return { presupuesto, catalogo, px, par, bibliotecaFallo };
}

/* ══════════════════ lo que presupuestaron las entidades (1-nov-2026) ══════════════════
   Los Formularios 1 en Excel que pasaron la puerta en los procesos GUARDADOS de
   este perfil, juntados por ítem del catálogo y unidad (lib/apu/referencia_entidades).
   Es una REFERENCIA al lado de cada ítem, por decisión del dueño (1-nov-2026): no
   entra en la cascada ni cambia una sola cifra de `presupuesto`.
   SOLO CON CREDENCIAL: qué procesos guardó el dueño es dato del perfil, y `calcular`
   está abierto.
   QUÉ SE LEE EN CADA CONSULTA (revisión adversaria del 1-nov-2026). La primera
   versión guardaba el índice entero 10 minutos por instancia, y durante ese plazo
   seguía enseñando procesos que el dueño ya había quitado de Mis procesos y
   Formularios que la puerta había invalidado. Ahora:
   · la lista de procesos guardados se lee SIEMPRE (una lectura): quitar un proceso
     se nota en la consulta siguiente;
   · qué Formulario vale en cada proceso se recuerda 10 minutos (`REF_DOCS_TTL_MS`):
     un Formulario recién leído o invalidado se nota, a más tardar, en ese plazo. No
     es menos porque el límite que llenó Upstash en octubre es el ANCHO DE BANDA y
     noviembre va justo (MEMORIA, 1-nov-2026): son hasta 200 expedientes por lectura;
   · lo que dice cada Formulario se recuerda por su FIRMA (proceso, documento y
     cuándo se leyó): un Formulario releído tiene otra firma y se vuelve a leer.
   No se guarda nada en Redis: la base ya está al límite de su plan (MEMORIA, 28-oct-2026). */
const REF_DOCS_TTL_MS = 10 * 60 * 1000;
const MAX_RECORDADOS = 1000;
const refDocsCache = new Map();        // id del proceso → { en, entrada: {documento, firma} | null }
const refObsCache = new Map();         // firma del Formulario → observaciones (no depende del perfil)
const recordar = (mapa, k, v) => {
  if (mapa.size >= MAX_RECORDADOS && !mapa.has(k)) mapa.delete(mapa.keys().next().value);
  mapa.set(k, v);
};
async function indiceDeEntidades(redis, perfil) {
  const ahora = Date.now();
  const { descomprimir } = require("../../almacen.js");
  const Docs = require("../../documentos_proceso.js");
  const RE = require("../../apu/referencia_entidades.js");
  const { leerGuardados } = require("../perfil/seguimiento.js");
  /* MGET por tandas, con la posición respetada: una respuesta que no es una lista
     deja `null` en cada hueco, nunca corre los demás valores a la clave de al lado */
  const leerComprimidos = async (ks) => {
    const out = [];
    for (let i = 0; i < ks.length; i += 50) {
      const tanda = ks.slice(i, i + 50);
      const vs = await redis.mget(tanda);
      for (let j = 0; j < tanda.length; j++) {
        const v = Array.isArray(vs) ? vs[j] : null;
        try { out.push(v == null ? null : descomprimir(v)); } catch { out.push(null); }
      }
    }
    return out;
  };
  const g = await leerGuardados(redis, perfil);
  const procesos = (g && g.procesos) || {};
  const ids = Object.keys(procesos).slice(0, 200);
  const obras = RE.obrasDe(ids.map((id) => {
    const foto = (procesos[id] && procesos[id].foto) || {};
    return { id, portafolio: foto.id_del_portafolio || null, nombre: foto.nombre || null };
  }));
  // qué Formulario vale en cada proceso: lo recordado de hace menos de 10 minutos, o se lee
  const viejos = ids.filter((id) => { const c = refDocsCache.get(id); return !c || ahora - c.en >= REF_DOCS_TTL_MS; });
  const expedientes = await leerComprimidos(viejos.map((id) => Docs.claveDocs(id)));
  viejos.forEach((id, i) => {
    const forms = expedientes[i] && expedientes[i].formularios;
    const doc = RE.formularioDelProceso(forms, Docs.formularioVigente);
    const f = doc ? forms[doc] : null;
    recordar(refDocsCache, id, { en: ahora, entrada: doc ? { documento: doc, firma: `${id}|${doc}|${f.leido_el || ""}|${f.version || ""}` } : null });
  });
  const lista = ids.map((id) => ({ id, c: refDocsCache.get(id) })).filter((x) => x.c && x.c.entrada)
    .map(({ id, c }) => ({ id_proceso: id, documento: c.entrada.documento, firma: c.entrada.firma }));
  const { porProceso, pendientes } = await RE.observacionesDeProcesos(lista, {
    cache: { get: (k) => refObsCache.get(k), set: (k, v) => recordar(refObsCache, k, v) },
    leerF1s: (tanda) => leerComprimidos(tanda.map((p) => Docs.claveF1(p.id_proceso, p.documento))),
  });
  const indice = RE.construirIndice(lista.filter((p) => porProceso.has(p.id_proceso))
    .map((p) => ({ id_proceso: p.id_proceso, obra: obras.get(String(p.id_proceso).toUpperCase()), obs: porProceso.get(p.id_proceso) })), { pendientes });
  indice.procesos_guardados = ids.length;
  indice.obras = obras;
  return indice;
}
/* El perfil cuyos procesos guardados se leen: el mismo `perfil` de los precios
   propios. Desde el 2-nov-2026 (visto bueno del dueño) la pantalla manda `perfil`
   en «Calcular», como en «Guardar» y Piso/Techo, y este campo aparte ya no lo
   manda nadie de la casa. Nació el 1-nov-2026 porque la pantalla no mandaba
   `perfil` y `calcular` cae a «helder» sin él (excepción declarada arriba): leer
   de ahí los procesos daba la referencia de otro perfil. Se conserva para una
   pestaña abierta con la versión anterior de la pantalla, que manda solo
   `perfil_procesos` hasta que se recarga, y para quien llame a mano. */
function perfilDeLosProcesos(datos, perfil) {
  const crudo = String((datos && datos.perfil_procesos) || "").trim();
  if (!crudo) return perfil;
  const info = validarIdPerfil(crudo);
  return info.ok ? info.perfil : null;
}
/* Añade `referencia_entidades` a cada ítem y devuelve el resumen de la consulta.
   Un fallo de lectura NO tumba el cálculo: se declara, y los ítems salen sin la referencia. */
async function conReferenciaDeEntidades(redis, perfil, items, { conCredencial, excluir }) {
  if (!conCredencial) return { items, resumen: { consultada: false, motivo: "sin sesión: los procesos guardados son del perfil" } };
  if (!perfil) return { items, resumen: { consultada: false, motivo: "el perfil de sus procesos guardados no se reconoce" } };
  if (!redis) return { items, resumen: { consultada: false, motivo: "la base de datos no está configurada en este despliegue" } };
  const RE = require("../../apu/referencia_entidades.js");
  try {
    const indice = await indiceDeEntidades(redis, perfil);
    /* el proceso que se cotiza fuera, y con él su OBRA: si él no tiene Formulario y otra
       publicación guardada de la misma obra sí, esa otra sería compararse consigo mismo */
    const id = String(excluir || "").trim().toUpperCase();
    const fuera = id ? [id, indice.obras.get(id)].filter(Boolean) : null;
    return {
      items: items.map((it) => ({ ...it, referencia_entidades: RE.referenciaDe(indice, RE.itemDelCatalogo(it.descripcion, it.unidad), it.unidad, { excluir: fuera }) })),
      resumen: {
        consultada: true, minimo_procesos: RE.MINIMO_PROCESOS,
        procesos_guardados: indice.procesos_guardados, procesos_con_formulario: indice.procesos_con_formulario,
        obras_con_formulario: indice.obras_con_formulario,
        renglones_leidos: indice.renglones_leidos, renglones_firmes: indice.renglones_firmes,
        pendientes: indice.pendientes, recortado: indice.recortado,
      },
    };
  } catch (e) {
    return { items, resumen: { consultada: false, fallo: true, motivo: `no se pudieron leer los presupuestos de sus procesos guardados (${String(e && e.message || e).slice(0, 120)})` } };
  }
}

/* ══════════════════ parámetros normativos (Fase 1) ══════════════════ */
async function parametrosParaMotor(redis) {
  const P = require("../../parametros.js");
  const l = await P.leer(redis);
  return { ...P.paraMotor(l.parametros), fuente: l.fuente, error: l.error || null };
}

async function parametrosHandler(req, res, q, metodo) {
  const P = require("../../parametros.js");
  const C = require("../../costos.js");
  if (!hayCredenciales()) {
    if (metodo === "POST") return res.status(503).json({ ok: false, error: "Faltan credenciales de Upstash Redis en el despliegue." });
    // sin Redis la lectura sirve los defaults y LO DICE
    return res.status(200).json(respuestaParametros(P, C, { parametros: P.DEFAULTS, fuente: "defaults", error: "sin credenciales de Redis" }, null));
  }
  const redis = crearRedis({});
  if (metodo === "POST") {
    const cuerpo = await leerCuerpo(req, { maxBytes: MAX_BYTES });
    if (!cuerpo.ok) return res.status(cuerpo.status).json({ ok: false, error: cuerpo.error });
    const datos = cuerpo.datos || {};
    const entrada = datos.parametros && typeof datos.parametros === "object" ? datos.parametros : datos;
    let g;
    try { g = await P.guardar(redis, entrada); } catch (e) {
      return res.status(502).json({ ok: false, error: `No se pudieron guardar los parámetros: ${e.message}` });
    }
    if (!g.ok) return res.status(400).json({ ok: false, error: "Parámetros inválidos.", errores: g.errores });
    return res.status(200).json({ ok: true, guardado: true, version: g.version, guardado_el: g.guardado_el,
      ...respuestaParametros(P, C, { parametros: g.parametros, fuente: "redis", error: null }, null) });
  }
  const l = await P.leer(redis);
  const hist = q.historial ? await P.historial(redis) : null;
  return res.status(200).json(respuestaParametros(P, C, l, hist));
}

/* La respuesta lleva, además de los valores, (1) el estado de verificación de
   cada parámetro, (2) lo que el motor deriva de ellos y (3) un ejemplo
   calculado con las MISMAS funciones que usa la pantalla (lib/costos.js): el
   costo-hora de un trabajador con salario mínimo, con y sin exoneración. Es
   la vista pública de la metodología (§6.1.4): quien reciba una objeción de
   un evaluador tiene con qué responder. */
function respuestaParametros(P, C, lectura, historial) {
  const p = lectura.parametros;
  let ejemplo = null;
  try {
    ejemplo = {
      salario: p.smmlv,
      con_exoneracion: C.explicarCostoHora({ ...p, exoneracionParafiscales: true }, p.smmlv),
      sin_exoneracion: C.explicarCostoHora({ ...p, exoneracionParafiscales: false }, p.smmlv),
      horas_dia: Math.round(C.horasDia(p) * 100) / 100,
    };
  } catch (e) { ejemplo = { error: e.message }; }
  return {
    ok: true,
    fuente: lectura.fuente,                 // "redis" | "defaults"
    guardado_el: lectura.guardado_el || null,
    aviso: lectura.error || lectura.aviso || null,
    parametros: p,
    verificacion: P.VERIFICACION,
    motor: P.paraMotor(p),
    ejemplo,
    historial: historial ? historial.versiones : undefined,
    como_leerlo: {
      motor: "El catálogo cotiza la mano de obra POR DÍA (jornales calibrados con un contrato adjudicado) y no divide "
        + "por ninguna jornada. La Ley 2101 entra como `factor_jornada` = horas de calibración ÷ horas vigentes sobre "
        + "los días de mano de obra por unidad; el EPP como % de la mano de obra.",
      verificacion: "«verificado» = contrastado con la norma o con la fuente primaria (Base de Precios del IDU, APU "
        + "Regionalizados del INVIAS, contraste del 16-ago-2026); «referencia» = metodología sectorial de fuentes "
        + "secundarias que NO aparece en esas fuentes primarias (TPNL, MVP, EPP); «supuesto» = decisión declarada.",
      exoneracion: "El E.T. art. 114-1 exonera de salud patronal, SENA e ICBF a las personas jurídicas y a las "
        + "naturales con dos o más trabajadores, para salarios inferiores a 10 salarios mínimos. Una persona natural "
        + "con un solo empleado NO está cobijada: desactive la casilla.",
    },
  };
}

/* La cascada de precios (lib/apu/precios) sobre una lista de ítems, con los
   precios propios del perfil y los parámetros del motor. UNA definición para
   `cotizar` y para el expediente de `ia`: dos unitarios distintos del mismo
   ítem es el defecto que este proyecto ya pagó. */
async function cotizacionDe(redis, perfil, items, departamento) {
  const precios = require("../../apu/precios.js");
  const { regionDeDepartamento } = require("../../apu/tipologias.js");
  let cat = null;
  try { cat = normalizarCatalogo(await obtenerCatalogo(redis)); } catch { /* la semilla responde igual */ }
  const reg = regionDeDepartamento(String(departamento || ""));
  const regionId = reg.estado === "mapeado" ? reg.region : null;
  const { mapa, ilegibles, error, herencia } = await preciosCorregidosDe(redis, perfil);
  const par = await parametrosParaMotor(redis);
  const r = precios.cotizar({
    items, catalogo: cat, region: regionId, preciosUsuario: mapa,
    opcionesCosto: { factor_jornada: par.factor_jornada, epp_pct: par.epp_pct },
    // el APU de referencia INVIAS se resuelve por DEPARTAMENTO, no por región del catálogo
    departamento: String(departamento || "") || null,
  });
  return { r, reg, mapa, ilegibles, error, par, herencia };
}

module.exports = async function handler(req, res) {
  const q = req.query || {};
  const accion = accionDe(req, q);

  if (!ACCIONES.includes(accion)) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(404).json({ ok: false, error: `Acción «${accion}» desconocida.`, acciones: ACCIONES });
  }

  /* El lector de pliegos se despacha aquí, antes de cualquier cosa del catálogo:
     no toca Redis, no necesita el catálogo de precios y trae su propia
     autorización (el mismo HISTORICO_TOKEN, vía lib/auth). */
  if (accion === "extraer-texto") return require("../../apu_extraer.js")(req, res);
  if (accion === "descargar") return require("../../apu_descargar.js")(req, res);

  const metodoCrudo = String(req.method || "GET").toUpperCase();
  const publica = PUBLICAS.includes(accion) || (accion === "parametros" && metodoCrudo === "GET");
  if (accion === "parametros") {
    // los parámetros se editan y el efecto tiene que ser inmediato: sin caché
    res.setHeader("Cache-Control", "no-store");
    if (metodoCrudo === "POST") {
      const permiso = await autorizarToken(req, q);
      if (!permiso.ok) {
        return res.status(permiso.status).json({ ok: false, error: permiso.error, como_autenticar: permiso.como_autenticar });
      }
    } else if (metodoCrudo === "GET") {
      /* TOKEN PRESENTE E INVÁLIDO = 401, TAMBIÉN AQUÍ (12-sep-2026). Esta rama
         retornaba ANTES del bloque de token opcional de más abajo y era la ÚNICA
         lectura del árbol que se saltaba la regla: con un token malo respondía
         200 byte a byte igual que sin token, mientras `catalogo`, `listar` y
         `pulso` respondían 401. Quien se molestó en mandarlo tiene que enterarse
         de que está mal. Sin token la lectura sigue abierta: los parámetros
         normativos son públicos. */
      const hayToken = hayCredencial(req, q);   // la llave o la cookie de sesión del dueño
      if (hayToken) {
        const permiso = await autorizarToken(req, q);
        if (!permiso.ok) {
          return res.status(permiso.status).json({ ok: false, error: permiso.error, como_autenticar: permiso.como_autenticar });
        }
      }
    } else {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ ok: false, error: "«parametros» se lee por GET y se guarda por POST." });
    }
    return parametrosHandler(req, res, q, metodoCrudo);
  }
  /* TOKEN OPCIONAL en las acciones públicas que pueden aprovecharlo. Es la MISMA
     regla que `/api/oportunidades`, y por los mismos motivos:
     · ausente        → modo público: el catálogo a secas, sin los precios que el
                        dueño ya corrigió, y la respuesta lo declara.
     · presente y OK  → además sus precios propios.
     · presente y MAL → 401, JAMÁS degradación silenciosa: quien se molestó en
                        mandarlo tiene que enterarse de que está mal.
     `catalogo` no lo necesita (no hay nada que enriquecer), pero pasar por aquí
     no le cuesta nada y evita una segunda regla de autorización. */
  let conCredencial = false;
  if (publica) {
    const hayToken = hayCredencial(req, q);   // la llave o la cookie de sesión del dueño
    if (hayToken) {
      const permiso = await autorizarToken(req, q);
      if (!permiso.ok) {
        return res.status(permiso.status).json({
          ok: false, error: permiso.error, como_autenticar: permiso.como_autenticar,
        });
      }
      conCredencial = true;
      // con credencial la respuesta lleva datos del perfil: no se cachea
      res.setHeader("Cache-Control", "no-store");
    } else {
      // el catálogo solo cambia cuando alguien lo recarga: cachear es correcto
      res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=3600");
    }
  } else {
    res.setHeader("Cache-Control", "no-store");
    const permiso = await autorizarToken(req, q);
    if (!permiso.ok) {
      return res.status(permiso.status).json({
        ok: false, error: permiso.error, como_autenticar: permiso.como_autenticar,
      });
    }
    conCredencial = true;
  }

  const metodo = String(req.method || "GET").toUpperCase();
  // `cotizar` recibe la lista de ítems en el cuerpo: una lista de 300 ítems no
  // cabe en una query, y además leería el perfil desde la URL
  const esPost = ["inferir", "calcular", "cotizar", "rentabilidad", "guardar", "importar"].includes(accion)
    || (accion === "ia" && metodo === "POST");   // «ia» se lee por GET y se escribe por POST
  if (esPost && metodo !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: `«${accion}» exige POST.` });
  }
  if (!esPost && metodo !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: `«${accion}» exige GET.` });
  }

  if (!hayCredenciales()) {
    return res.status(503).json({ ok: false, error: "Faltan credenciales de Upstash Redis en el despliegue." });
  }
  const redis = crearRedis({});

  const cuerpo = esPost ? await leerCuerpo(req, { maxBytes: MAX_BYTES }) : { ok: true, datos: {} };
  if (!cuerpo.ok) return res.status(cuerpo.status).json({ ok: false, error: cuerpo.error });
  const datos = cuerpo.datos || {};

  /* ══════════════════ catálogo (PÚBLICO) ══════════════════
     Mismo contrato que tenía en su archivo propio: los tres cortes por
     parámetro y el catálogo entero. Un 503 con `siguiente_paso` cuando no está
     cargado, nunca un 200 con listas vacías — un `[]` afirmaría «no hay
     insumos», que es distinto de «no lo he cargado». */
  if (accion === "catalogo") {
    try {
      if (q.insumo) {
        const i = await obtenerPreciosInsumo(redis, q.insumo);
        if (!i) {
          return res.status(404).json({
            ok: false,
            error: `No existe el insumo «${q.insumo}» en el catálogo cargado.`,
            nota: "Consulte GET /api/apu/catalogo?bloque=insumos para ver los identificadores disponibles.",
          });
        }
        return res.status(200).json({ ok: true, insumo: i, aviso: AVISO });
      }

      if (q.region) {
        const r = await obtenerFactoresRegion(redis, q.region);
        if (!r) {
          return res.status(404).json({
            ok: false,
            error: `No existe la región «${q.region}» en el catálogo cargado.`,
            nota: "Consulte GET /api/apu/catalogo?bloque=regiones para ver las regiones disponibles.",
          });
        }
        return res.status(200).json({ ok: true, region: r, aviso: AVISO });
      }

      const cat = await obtenerCatalogo(redis);
      if (!cat || !cat.cargado) return res.status(503).json(NO_CARGADO);

      /* LA META DEL CATÁLOGO VIAJA CON LOS PRECIOS (6-sep-2026, M-DGF-15). El
         panel «Catálogo de precios de referencia» pinta los tres conteos, la
         base de precios y el reajuste del DANE desde ESTA respuesta, y solo
         recibía `version` y `generado`: enseñaba «—» en los conteos y «sin
         ajuste sectorial» —una afirmación falsa con maquetación creíble—
         mientras el fuente parecía decir «ICOCIV Marzo 2026». Son datos del
         catálogo, no cifras del perfil: no hay nada que redactar. Sin meta
         (lectura por hashes de una carga vieja) viaja null, jamás 0. */
      const m = cat.meta || {};
      const entero = (v) => (Number.isInteger(v) ? v : null);
      const base = {
        ok: true, cargado: true, via: cat.via,
        version: m.version ?? null,
        generado: m.generado ?? null,
        version_catalogo: m.version_catalogo ?? null,
        cargado_el: m.cargado_el ?? null,
        base_precios: m.base_precios ?? null,
        icociv: m.icociv ?? null,
        totales: { insumos: entero(m.insumos), items: entero(m.items), regiones: entero(m.regiones) },
        /* ¿EL CATÁLOGO DE REDIS QUEDÓ ATRÁS? (12-sep-2026). La comparación ya
           existía —`lib/handlers/admin/cargar_catalogo` la hace igual— pero vivía
           en un endpoint que la pantalla NUNCA consulta por GET (`public/app.js`
           solo llama a admin por POST), así que un catálogo viejo cotizaba en
           silencio: medido, Redis en 2.0.0 servía un `precio_base` de 16.752
           donde la semilla desplegada dice 33.504. Es un dato del CATÁLOGO, no
           una cifra del perfil: no hay nada que redactar y viaja sin credencial.
           Sin versión en Redis (una carga vieja, leída por hashes) viaja `null`:
           «no sé qué versión hay» no es «está desactualizado». */
        version_semilla: SEMILLA._meta.version,
        desactualizado: m.version_catalogo == null ? null : m.version_catalogo !== SEMILLA._meta.version,
        aviso: AVISO,
        // la procedencia viaja CON los precios, no en otra petición
        fuentes: require("../../apu/fuentes.js").fuentes(),
      };
      const bloque = String(q.bloque || "").toLowerCase();
      if (bloque === "items") return res.status(200).json({ ...base, items: cat.items });
      if (bloque === "insumos") return res.status(200).json({ ...base, insumos: cat.insumos });
      if (bloque === "regiones") return res.status(200).json({ ...base, regiones: cat.regiones });

      const InviasItems = require("../../apu/invias_items.js");
      return res.status(200).json({
        ...base,
        regiones: cat.regiones, insumos: cat.insumos, items: cat.items,
        /* Los 526 APU de referencia del INVIAS con la forma de un ítem del
           catálogo (ago 2026): el buscador del editor los ofrece junto a los del
           catálogo y `calcular` los costea con el costo directo oficial del
           departamento. Van en un campo APARTE —`items` sigue siendo el catálogo
           de precios— y el navegador los junta para buscar. */
        items_invias: InviasItems.comoItemsDeCatalogo(),
        invias_apu: InviasItems.meta(),
        // …los 440 APU de EPC (acueducto y alcantarillado de Cundinamarca),
        // que traen composición como los del INVIAS, y…
        items_epc: require("../../apu/epc_items.js").comoItemsDeCatalogo(),
        epc_apu: require("../../apu/epc_items.js").meta(),
        // …los 3 172 precios de referencia del IDU (Bogotá), mismo criterio…
        items_idu: require("../../apu/idu_items.js").comoItemsDeCatalogo(),
        idu_apu: require("../../apu/idu_items.js").meta(),
        // …y los 1 042 precios TOPE de edificación del FFIE, que son los únicos
        // con cobertura de los 33 departamentos
        items_ffie: require("../../apu/ffie_items.js").comoItemsDeCatalogo(),
        ffie_apu: require("../../apu/ffie_items.js").meta(),
        // …y los 1 234 del ICCU (Cundinamarca), los más granulares: por municipio
        items_iccu: require("../../apu/iccu_items.js").comoItemsDeCatalogo(),
        iccu_apu: require("../../apu/iccu_items.js").meta(),
        // lo que el editor necesita además del catálogo de precios y que no
        // vive en Redis: el vocabulario de tipologías y el mapa de departamentos
        tipologias: metaTipologias().tipologias_n,
        departamentos: departamentosConocidos(),
        departamentos_con_region: departamentosConRegion(),
        /* La NORMATIVA que hay detrás de los factores (ago 2026). Viaja con el
           catálogo y no en una acción propia: es la explicación de unos números
           que ya van en esta respuesta, y son 12 funciones el tope del plan
           Hobby. El factor que se APLICA lo sigue poniendo el catálogo; este
           bloque solo lo desglosa y cita su norma — `lib/apu/normativa` recibe
           el catálogo, no lo importa, para no volverse una segunda fuente. */
        normativa: normativaAplicada(cat, cat.meta ? cat.meta.region_base : null),
      });
    } catch (e) {
      return res.status(503).json({ ok: false, error: `No se pudo leer el catálogo: ${e.message}` });
    }
  }

  /* ══════════════════ inferir (objeto → ítems) ══════════════════ */
  if (accion === "inferir") {
    const objeto = String(datos.objeto || datos.descripcion || "");
    const r = inferir(objeto, { codigos_unspsc: String(datos.codigos_unspsc || "") });

    // los códigos que devuelve la inferencia se enriquecen con el catálogo:
    // `lib/apu/inferencia` es hoja y no puede leer precios por su cuenta
    const cat = (await catalogoParaCalcular(redis)) || SEMILLA;
    const items = (r.items || []).map((codigo) => {
      const def = (cat.items || []).find((i) => String(i.codigo) === String(codigo)) || null;
      return {
        codigo,
        descripcion: def ? def.descripcion : null,
        unidad: def ? def.unidad : null,
        en_catalogo: !!def,
        cantidad: null,
      };
    });

    return res.status(200).json({ ...r, ok: true, items });
  }

  /* ══════════════════ importar (filas de un Excel → ítems mapeados) ═══════
     El archivo se parsea en el NAVEGADOR (public/xlsx_lectura.js): aquí llegan
     filas estructuradas {descripcion, unidad, cantidad, precio_archivo}. Este
     paso solo MAPEA contra el catálogo de precios y resuelve la política de
     precios (el del archivo manda y se declara); el cálculo lo dispara después
     el editor por el MISMO camino de siempre (`calcular`) — dos rutas de
     cálculo se desincronizan a la primera corrección que se aplique a una. */
  if (accion === "importar") {
    const filas = Array.isArray(datos.filas) ? datos.filas : [];
    if (!filas.length) {
      return res.status(400).json({ ok: false, error: "El cuerpo debe traer «filas»: [{descripcion, unidad, cantidad, precio_archivo?}]." });
    }
    if (filas.length > MAX_ITEMS) {
      return res.status(400).json({ ok: false, error: `Demasiadas filas (${filas.length}). El tope es ${MAX_ITEMS}.` });
    }
    try {
      const deRedis = await catalogoParaCalcular(redis);
      const cat = deRedis || SEMILLA;
      /* `departamento` afina el precio de tienda de cada fila a su capital
         (Homecenter regionaliza); sin él la referencia sale de Bogotá y lo
         declara en su `ambito` — jamás disfrazada de precio local. */
      const r = mapearFilasImportadas(filas, cat, { departamento: datos.departamento || null });
      return res.status(200).json({
        ok: true,
        ...r,
        catalogo: {
          fuente: deRedis ? "redis" : "semilla",
          items_en_catalogo: (cat.items || []).length,
        },
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: `No se pudo mapear: ${e.message}` });
    }
  }

  /* El PERFIL se resuelve aquí, ANTES del despacho de acciones. Vivía en el
     bloque de borradores —o sea DESPUÉS de `calcular`—, así que consultarlo
     desde el cálculo caía en la zona muerta temporal del `const` y devolvía un
     500 opaco. Es la lección de R4 («el arranque va AL FINAL») aplicada al
     revés: lo que TODOS necesitan va arriba. */
  /* La cola que atiende la sesión de Claude Code (`ia&pendientes=1`) es de TODOS
     los perfiles por diseño («Tercera pasada del 4-sep-2026»): no pide perfil y
     por eso se despacha ANTES de resolverlo — la skill /precios la llama sin él. */
  if (accion === "ia" && metodo === "GET" && String(q.pendientes || "") === "1") {
    let claves = [];
    try { claves = await redis.scan(CLAVES.patronApuIaSolicitudes); }
    catch (e) { return res.status(503).json({ ok: false, error: `No se pudo listar la cola: ${e.message}` }); }
    const solicitudes = [];
    for (let i = 0; i < claves.length; i += 8) {
      const lote = claves.slice(i, i + 8);
      let valores = [];
      try { valores = await redis.mget(lote); } catch { continue; }
      for (const v of valores) { const s = v == null ? null : descomprimir(v); if (s && s.id) solicitudes.push(s); }
    }
    solicitudes.sort((a, b) => String(a.solicitado_el).localeCompare(String(b.solicitado_el)));
    return res.status(200).json({ ok: true, total: solicitudes.length, en_cola: solicitudes.filter((s) => s.estado === "en_cola").length, solicitudes,
      como_atender: "Por cada solicitud «en_cola»: GET /api/apu?op=ia&expediente=1&perfil=<perfil>&id=<id>, buscar los precios y devolverlos con POST {perfil, id, motor:\"sesion\", propuesta}." });
  }

  /* ══════════════════ su precio frente al grupo (PLAN_X20, D4, 11-nov-2026) ══════════════════
     GET ?accion=grupo&entidad_nit=…&modalidad=…&precio_pct=…: en cuántos procesos anteriores de la entidad, en esta
     modalidad y con tres o más ofertas, un precio así habría quedado por encima de todas las ofertas y de la mitad
     (lib/grupo_ofertas). Va APARTE de `rentabilidad` porque datos.gov.co tarda en agrupar las ofertas (decenas de
     segundos la primera vez; luego, 24 h de memoria): el cálculo de Precios no puede esperarlo. Un hecho contado:
     no mueve el precio, ni el veredicto, ni el mínimo. Va ANTES de resolver el perfil: no lee nada de él (son
     datos abiertos de la entidad), y exigirlo dejaba la línea en «elija un perfil» sin motivo. */
  if (accion === "grupo") {
    /* CUÁNTOS FUERON INVITADOS A OFERTAR (docs/PLAN_PRECIO.md, tanda 1, 15-nov-2026): `solo=invitados&id_proceso=…`
       responde solo ese hecho (lib/invitados), sin esperar la consulta lenta del grupo ni exigir un precio: es del
       proceso, no de la entidad. No mueve ninguna cifra. Otro valor de `solo` es inerte y sigue al grupo de siempre. */
    if (String(q.solo || "").trim() === "invitados") {
      const I = require("../../invitados.js");
      return res.status(200).json({ ok: true, invitados: I.paraPantalla(await I.leerInvitados(redis, { idProceso: q.id_proceso, log: () => {} })) });
    }
    const G = require("../../grupo_ofertas.js"), DP = require("../../dos_precios_licitacion.js");
    const pctCrudo = q.precio_pct == null || String(q.precio_pct).trim() === "" ? NaN : Number(String(q.precio_pct).trim());
    if (!Number.isFinite(pctCrudo) || pctCrudo <= 0 || pctCrudo > 200) {
      return res.status(200).json({ ok: true, frente_al_grupo: null, motivo: "sin_precio", motivo_texto: "Sin un precio en porcentaje del presupuesto no hay nada que comparar." });
    }
    /* SUS OFERTAS EN ESTA ENTIDAD (PLAN_X20 tanda 13): de la consulta GUARDADA de «Sus ofertas en SECOP II» (Mi empresa), sin
       preguntar otra vez a datos.gov.co; sin consulta guardada, se dice dónde hacerla. Un perfil que no es un nombre válido: nada. */
    let suyas = null;
    const perfilQ = String(q.perfil || "").trim();
    if (/^[a-z0-9_-]{2,60}$/i.test(perfilQ)) {
      try {
        const v = await redis.get(require("../perfil/ofertas_propias.js").clave(perfilQ));
        const j = v ? (typeof v === "string" ? JSON.parse(v) : v) : null;
        suyas = j ? require("../../ofertas_propias.js").suyasEnLaEntidad(j, q.entidad_nit) : { ofertas: [], sin_consultar: true, frase: "Para ver aquí sus ofertas anteriores en esta entidad, consúltelas una vez en Mi empresa, en «Sus ofertas en SECOP II»." };
      } catch { suyas = null; }
    }
    const g = await G.leerGrupo(redis, { nit: q.entidad_nit, literalModalidad: q.modalidad, log: () => {} });
    if (!g.ok) return res.status(200).json({ ok: true, frente_al_grupo: null, suyas, motivo: g.motivo, motivo_texto: G.MOTIVO_TEXTO[g.motivo] || null });
    const f = G.precioFrenteAlGrupo(g.procesos, pctCrudo);
    return res.status(200).json({
      ok: true, frente_al_grupo: f, desde: g.desde || null, suyas,
      // a cuánto se adjudicó en la entidad con pocas y con muchas ofertas (pieza 6.5): un hecho, no un precio sugerido
      // en licitación de obra no (28-dic-2026): el panel ya dice los dos precios del país (lib/dos_precios_licitacion), y otro
      // «con tres o más» al lado, de otra población y sin límite de fecha, serían dos cifras distintas con el mismo nombre
      por_competencia: DP.tabla() && DP.esLicitacionDeObra({ modalidad: q.modalidad, tipo_trabajo: DP.tipoDelProceso(q) }) ? null : G.referenciaPorCompetencia(g.adjudicados),
      motivo: f && f.frase ? null : "pocos_procesos",
      motivo_texto: f && f.frase ? null : `Esta entidad tiene ${f ? f.procesos_contados : 0} procesos anteriores comparables en esta modalidad (hacen falta ${G.MIN_PROCESOS}): no se dice dónde quedaría su precio.`,
    });
  }

  let perfil = null, perfilFijo = true;
  {
    let r;
    /* un Redis caído en instancia fría NO es un perfil caducado (lib/perfil_dinamico
       propaga el error a propósito): se responde 502, no 404 */
    try { r = await resolverPerfil(redis, q, datos, accion); }
    catch (e) { return res.status(502).json({ ok: false, error: `No se pudo comprobar el perfil. Reintente. (${e.message})` }); }
    if (!r.ok) {
      return res.status(r.status).json({ ok: false, error: r.error, perfil_caducado: !!r.perfil_caducado, ...(r.como_mandar ? { como_mandar: r.como_mandar } : {}), ...(r.perfiles ? { perfiles: r.perfiles } : {}) });
    }
    perfil = r.perfil; perfilFijo = r.fijo !== false;
  }

  /* ══════════════════ calcular ══════════════════ */
  if (accion === "calcular") {
    const items = Array.isArray(datos.items) ? datos.items : [];
    if (items.length > MAX_ITEMS) {
      return res.status(400).json({ ok: false, error: `Demasiados ítems (${items.length}). El tope es ${MAX_ITEMS}.` });
    }
    try {
      /* El MISMO constructor que usa `rentabilidad` (ver `presupuestoDe`): si
         Redis falla, el cálculo sale igual con el catálogo — quedarse sin
         precios propios en SILENCIO haría que el usuario viera otro número sin
         saber por qué, así que la respuesta lo declara en `precios_propios`. */
      const { presupuesto: r, catalogo, px, bibliotecaFallo } = await presupuestoDe(redis, datos, perfil, { conCredencial });
      /* La normativa viaja con el cálculo y para la región QUE SE USÓ, no para
         la región base. Hoy las cinco regiones comparten el mismo factor
         prestacional y la diferencia no se nota; el día que se regionalicen, un
         panel cableado a la base diría «55 %» mientras el motor aplicó otro —
         dos payloads con nombres parecidos y cifras distintas, que es el
         defecto `total_procesos`/`procesos_contados` otra vez. */
      const region = (r.ajuste_regional && r.ajuste_regional.region_utilizada) || null;
      /* DE DÓNDE SALE CADA PRECIO, con su URL y su vigencia. Es la condición con
         la que se abrió esta acción sin credencial: los precios son DE
         REFERENCIA y hay que poder ver la página de la que salieron. Se arma
         desde el `meta()` de cada banco (`lib/apu/fuentes`), nunca con una lista
         de enlaces transcrita, que se desincronizaría al re-capturar una
         vigencia y acabaría citando un documento que no es el que se usó.
         `precios_propios_aplicados` distingue las dos formas del cálculo: sin
         token sale del catálogo a secas, y quien vea otro número tiene que poder
         saber por qué. */
      /* medir el uso (lib/uso): solo un perfil que EXISTE en la instancia (fijo o ya cargado).
         `calcular` es público y acepta cualquier `rup_…` sin comprobarlo: contar un id inventado
         dejaba claves de trece meses por cada valor (revisión adversaria, 27-sep-2026) */
      if (perfil && Object.prototype.hasOwnProperty.call(require("../../perfiles.js").PERFILES, perfil)) await require("../../uso.js").anotarUso(redis, perfil, "calculo");
      /* lo que presupuestaron las entidades (1-nov-2026): una referencia AL LADO de cada
         ítem que no toca ninguna cifra de `r` (la composición se sigue derivando de `r.items`) */
      const ref = await conReferenciaDeEntidades(redis, perfilDeLosProcesos(datos, perfil), Array.isArray(r.items) ? r.items : [], {
        conCredencial, excluir: String(datos.id_proceso || "").trim().slice(0, 120) || null,
      });
      return res.status(200).json({
        ...r,
        items: ref.items,
        referencia_entidades: ref.resumen,
        normativa: normativaAplicada(catalogo, region),
        fuentes: require("../../apu/fuentes.js").fuentes(),
        precios_propios_aplicados: conCredencial,
        /* lo que este presupuesto no pudo leer de los precios corregidos (3-nov-2026) */
        ...estadoDePreciosCorregidos(px),
        // los APU de su biblioteca no se pudieron leer: el cálculo salió sin ellos, y se dice
        ...(bibliotecaFallo ? { biblioteca_fallo: true } : {}),
        /* ¿QUÉ ÍTEMS PUEDEN LLEVAR HOJA DE APU? Un pliego exige el anexo
           DESGLOSADO, y medido sobre los seis orígenes solo 1.134 de 6.588
           ítems (17,2 %) pueden producirlo: IDU, FFIE e ICCU publican precio
           total sin composición. Se presupuesta igual —el precio es bueno, lo
           que falta es el desglose— pero hay que decirlo ANTES de exportar, no
           después: quien entrega una oferta sin el anexo que el pliego exige se
           entera en la evaluación.
           Se DERIVA de los campos que el propio cálculo ya publica, con la
           función que comparten pantalla y Excel (`public/apu_libro.js`), no
           con una segunda cuenta. */
        composicion: APULibro.resumenComposicion(r.items),
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: `No se pudo calcular: ${e.message}` });
    }
  }

  /* ══════════════════ rentabilidad ══════════════════
     Lo que `calcular` NO responde: cuánto vale la oportunidad y si la empresa
     puede ejecutarla. Va aparte y no dentro de `calcular` porque necesita
     RED —el índice de baja y el de competencia— mientras que `calcular` es
     aritmética pura: fundirlas obligaría a pagar dos lecturas de Redis en cada
     tecla del editor.

     EL PUENTE DEL NIT Y SU LÍMITE. El encargo pide que `entidad_nit` dispare la
     consulta del índice de baja, pero ese índice está indexado por NOMBRE
     canónico: la propia Colombia Compra Eficiente advierte que las entidades
     COMPARTEN NIT entre dependencias. Cuando solo llega el NIT se intenta
     resolver el nombre por el alias del índice de competencia, que únicamente
     publica alias para NITs NO ambiguos. Si el NIT está compartido no hay
     alias, no hay puente y sale `sin_dato` — que es la respuesta correcta:
     devolver la baja de la entidad hermana es el defecto que se corrigió en
     ago 2026. */
  if (accion === "rentabilidad") {
    const items = Array.isArray(datos.items) ? datos.items : [];
    if (items.length > MAX_ITEMS) {
      return res.status(400).json({ ok: false, error: `Demasiados ítems (${items.length}). El tope es ${MAX_ITEMS}.` });
    }
    let presupuesto, pxR = null, bibliotecaFalloR = false;
    try {
      /* EL MISMO presupuesto que sirve `calcular` (precios propios y parámetros
         normativos incluidos). Ver `presupuestoDe`: calcularlo aquí con otra
         entrada ponía a decidir al panel Piso/Techo y al optimizador sobre un
         costo directo que no era el de la pantalla. */
      ({ presupuesto, px: pxR, bibliotecaFallo: bibliotecaFalloR } = await presupuestoDe(redis, datos, perfil, { conCredencial }));
    } catch (e) {
      return res.status(500).json({ ok: false, error: `No se pudo calcular: ${e.message}` });
    }

    const lic = {
      entidad: String(datos.entidad || "").trim(),
      nit_entidad: String(datos.entidad_nit || "").replace(/\D/g, ""),
      departamento_entidad: String(datos.departamento || ""),
      codigo_principal_de_categoria: String(datos.unspsc || ""),
      /* La MODALIDAD viaja hasta aquí a propósito (ago 2026). Desde que el
         índice de baja se abre por modalidad, `bajaDeMercado` la lee del propio
         proceso: si este `lic` sintético no la trajera, /api/apu/rentabilidad
         respondería con la baja MEZCLADA de la entidad mientras
         /api/oportunidades responde con la de licitación pública para EL MISMO
         proceso — dos cifras distintas del mismo hecho, que es justo lo que la
         normalización del multiplicador existe para evitar. Sin ella (llamada a
         mano, sin el enlace del panel) se degrada a la mezclada, que es el
         comportamiento anterior. */
      modalidad_de_contratacion: String(datos.modalidad || "").trim(),
    };
    let baja = null, competencia = null, pBase = null, nombrePorNit = null;
    let mercado = { disponible: false, motivo: "sin credenciales de Redis" };
    if (redis) {
      try {
        /* LA REGLA DE LECTURA DEL LISTADO (24-sep-2026), la misma que ya llama el desglose: un
           `Promise.all` con un solo `catch` perdía la baja (que sí se había leído) cuando fallaba
           la competencia, y las dos llegaban en null SIN `motivo`: el panel decía «no hay
           procesos anteriores comparables» y «menos de 5 procesos con oferentes contados» sobre
           una entidad cuya tarjeta, en la misma carga, decía «3 % bajaron los que ganaron» (medido
           en Chromium). Cada índice que no se pudo leer viaja como su centinela y responde su
           registro «no se leyó»; sin meta no hay índice, como en la tarjeta. `require` diferido:
           el listado es un handler y carga medio proyecto. */
        const L = require("../procesos/listar.js");
        const { INDICE_NO_LEIDO } = require("../../indice_competencia.js");
        const [lecturaComp, lecturaBaja] = await Promise.all([L.cargarIndice(redis), L.cargarIndiceBaja(redis)]);
        const iComp = lecturaComp.leido ? lecturaComp.indice : INDICE_NO_LEIDO;
        const iBaja = lecturaBaja.leido ? lecturaBaja.indice : INDICE_NO_LEIDO;
        if (!lic.entidad && lic.nit_entidad && iComp) {
          const alias = iComp[`nit:${lic.nit_entidad}`];
          const reg = alias && alias.ref ? iComp[alias.ref] : alias;
          if (reg && reg.nombre) { nombrePorNit = reg.nombre; lic.entidad = reg.nombre; }
        }
        baja = bajaDeMercado(iBaja, lic);
        /* LA TABLA DE LA MÍNIMA CUANTÍA viaja con la baja (30-sep-2026): así llega, sin otra
           lectura de Redis, a la probabilidad y al sugeridor de precio, que la leen con
           `frecuenciaMinimaCuantia`. Solo donde la regla del precio es la de la mínima cuantía;
           un índice anterior no la trae y todo sigue como antes. */
        if (reglaDePrecio(lic.modalidad_de_contratacion || null).clave === "minima" && lecturaBaja.meta && lecturaBaja.meta.minima_cuantia) {
          baja = { ...baja, curva_minima_cuantia: lecturaBaja.meta.minima_cuantia };
        }
        competencia = competenciaDe(iComp, lic);
        pBase = estimarPDetalle(lic, { competencia, baja });
        mercado = {
          disponible: true, entidad_consultada: lic.entidad || null,
          no_se_leyo: [lecturaComp.leido ? null : "competencia", lecturaBaja.leido ? null : "baja"].filter(Boolean),
          nombre_resuelto_por_nit: nombrePorNit,
          nit_sin_puente: !!(lic.nit_entidad && !lic.entidad),
        };
      } catch (e) { mercado = { disponible: false, motivo: `Redis: ${e.message}` }; }
    }

    const cuantia = Number(datos.cuantia);
    /* EL IVA DE LA UTILIDAD (R-01b, 27-sep-2026): la fracción medida en este
       presupuesto y la variante del pliego (configuración `variante_iva`),
       sacadas UNA vez de la misma traducción que usa el bloque de rentabilidad,
       para que las seis cifras de esta respuesta comparen con el presupuesto
       oficial el mismo total. */
    const ivaUtilidad = contextoDePresupuesto(presupuesto).iva_utilidad;
    const tipoObra = require("../../frecuencia_precio.js").tipoDeObra(String(datos.objeto || "").slice(0, 4000));
    /* el % de la garantía que fija el pliego (lib/guia_proceso.garantiaParaPrecios, viaja desde Mis procesos): con él, el
       costo de preparar la oferta es la póliza de ESTE pliego; ilegible o ausente, null y vale el 10 % de los documentos
       tipo, dicho así en la pantalla */
    const pctSeriedad = pctSeriedadLegible(datos.pct_seriedad);
    const r = desdePresupuesto(presupuesto, {
      presupuesto_oficial: Number.isFinite(cuantia) && cuantia > 0 ? cuantia : null,
      pct_seriedad: pctSeriedad,
      plazo_meses: Number(datos.plazo_meses) || 12,
      dso_dias: Number(datos.dso_dias) || undefined,
      /* A5 (ago 2026): el editor consume `p_sin_precio`, NO `p`. `p` del
         listado ya lleva el factor de precio (neutro sin baja máxima
         declarada, pero factor al fin), y aquí `pGanarPorPrecio` vuelve a
         modular por el precio que el dueño está ofertando de verdad: con `p`
         el precio se cobraría DOS VECES (docs/PROBABILIDAD_MEJORADA.md §2.5c). */
      p_base: pBase ? pBase.p_sin_precio : null,
      competencia, baja,
      /* la modalidad decide si hay sorteo del método (lib/guia_proceso.comoSeGanaElPrecio):
         en mínima cuantía gana el menor precio y la probabilidad no se modula con esa curva */
      modalidad: lic.modalidad_de_contratacion || null,
      /* el tipo de obra por el objeto del proceso (28-oct-2026): la referencia de precio de licitación y menor
         cuantía es la de su tipo (una vía y un acueducto se adjudican a precios distintos, medido) */
      tipo_obra: tipoObra,
      /* el NIT de la entidad (28-oct-2026): donde una entidad concentra el tramo, la referencia es la del tramo sin ella o
         la de ella, según de quién sea el proceso (lib/frecuencia_precio.poblacionDe) */
      entidad_nit: String(datos.entidad_nit || "").slice(0, 20) || null,
    });
    const oferentes = competencia && competencia.nivel !== "sin_dato" ? competencia.promedio_oferentes : null;
    /* lo que el precio lleva A COSTO (la casilla de lo subcontratado apagada): el piso del optimizador y el del panel
       lo usan igual que el precio (10-nov-2026, decisión del dueño). Una regla: `costoACostoDe`. */
    /* También con la administración POR TIEMPO: desde el 10-nov-2026 el motor reparte esa administración sobre la base
       del AIU (decisión del dueño, «haz el 1 y 2»), así que la base del mínimo es la del precio y la administración entra
       entera. (Antes la A se derivaba sobre TODO el costo y cargarla solo sobre la base dejaba el mínimo 20,57 M por
       debajo del costo real: la revisión adversaria lo reprodujo y por eso aquí hubo una guarda.) */
    const costoACosto = require("../../apu/piso_techo.js").costoACostoDe(presupuesto.resumen);
    const piso = precioPiso({
      costo_directo: presupuesto.resumen.costo_directo_total,
      costo_a_costo: costoACosto,
      administracion_pct: presupuesto.configuracion.aiu_pct,
      imprevistos_pct: presupuesto.configuracion.imprevistos_pct,
      tau_ingreso_pct: r.costos.impuestos && presupuesto.resumen.precio_final
        ? Math.round(r.costos.impuestos * 1000 / presupuesto.resumen.precio_final) / 10 : 0,
      garantias: r.costos.garantias, costo_financiero: r.costos.financiero,
      oferentes, presupuesto_oficial: Number.isFinite(cuantia) && cuantia > 0 ? cuantia : null,
      iva_utilidad: ivaUtilidad,
    });

    /* ── OPTIMIZADOR DE PRECIO ──────────────────────────────────────────
       El paso que faltaba: hasta aquí la app publicaba los datos (baja mediana,
       competencia, probabilidad, margen) y el contratista decidía a ojo cuánto
       descontar. Esto barre el rango de bajas plausibles y devuelve el precio
       que MAXIMIZA el valor esperado de la ganancia, con la curva entera para
       que la recomendación se pueda discutir en vez de creer.

       Va DENTRO de esta acción y no en una nueva: el plan Hobby de Vercel
       admite 12 funciones y el repositorio está exactamente en 12 (hay prueba
       que las cuenta). Además aquí ya están leídos el índice de baja, el de
       competencia y la `p` del proceso: en su propia acción habría que pagar
       otra vez esas dos lecturas de Redis para responder lo mismo.

       El contexto sale de `contextoDePresupuesto`, la MISMA traducción que usa
       `desdePresupuesto` para el bloque de rentabilidad de arriba. Copiarla
       aquí habría creado dos estructuras fiscales del mismo presupuesto, y la
       recomendación de precio se calcularía con una y el margen que se enseña
       al lado con la otra.

       `id_proceso` viaja y se devuelve, pero NO condiciona el cálculo: es una
       etiqueta. Lo que hace falta de verdad es la cuantía, el costo directo y
       un centro de mercado, y esconder la respuesta a quien escribió la cuantía
       pero no el id sería negarle el dato por no haber rellenado un rótulo. */
    const ctxPres = contextoDePresupuesto(presupuesto);
    const opt = datos.optimizador && typeof datos.optimizador === "object" ? datos.optimizador : {};
    const optimizador = optimizarPrecioOferta(
      {
        id_proceso: String(datos.id_proceso || "").slice(0, 120) || null,
        entidad: lic.entidad || null,
        presupuesto_oficial: Number.isFinite(cuantia) && cuantia > 0 ? cuantia : null,
        baja, competencia,
        p_base: pBase ? pBase.p_sin_precio : null, // la misma p SIN precio (A5)
        modalidad: lic.modalidad_de_contratacion || null, // en mínima cuantía no hay precio óptimo que sugerir
        precio_venta: presupuesto.resumen.precio_venta,
        precio_actual: presupuesto.resumen.precio_final,
        // con ítems sin costear el sugeridor de la mínima no recomienda baja (30-sep-2026)
        items_totales: presupuesto.resumen.items_totales,
        items_costeados: presupuesto.resumen.items_costeados,
      },
      /* El costo directo entra como PARÁMETRO, salido del presupuesto que se
         acaba de calcular. El encargo admite recibirlo del cliente; aquí no se
         acepta, y es a propósito: un `costo_directo_total` del cuerpo sería una
         segunda fuente de verdad del costo y podría recomendar un precio que no
         corresponde a los ítems que se están viendo en pantalla. */
      presupuesto.resumen.costo_directo_total,
      {
        aiu: ctxPres.aiu,
        fiscal: ctxPres.fiscal,
        anticipo_pct: ctxPres.anticipo_pct,
        anticipo_es_dato: ctxPres.anticipo_es_dato,
        plazo_meses: Number(datos.plazo_meses) || 12,
        dso_dias: Number(datos.dso_dias) || undefined,
        precio_piso: piso.precio_piso_decision,
        paso_pp: opt.paso_pp, desde_pp: opt.desde_pp, hasta_pp: opt.hasta_pp,
        tolerancia_pct: opt.tolerancia_pct, costo_preparacion: opt.costo_preparacion, pct_seriedad: pctSeriedad,
        iva_utilidad: ivaUtilidad,
      },
    );
    /* DÓNDE OFERTARON LOS QUE GANARON va en la sección «Precio de su oferta» (28-oct-2026): donde el sugeridor no
       sugiere porque el precio no predice, la referencia medida de su tipo de obra y su modalidad. Se calcula UNA vez,
       en la rentabilidad (con el total que la entidad compara), y aquí solo se pasa: dos cálculos darían dos «su oferta
       va al X %». */
    if (optimizador && optimizador.motivo === "el_precio_no_predice") {
      optimizador.rango_ganadores = (r.p_ganar_detalle && r.p_ganar_detalle.rango_ganadores) || null;
    }

    /* ── PANEL PISO / TECHO (Fase 3, ago 2026) ─────────────────────────
       La respuesta de una frase a «¿me presento o no, y a cuánto?». Es una
       capa PURA sobre lo que esta acción ya tiene en la mano: no reimplementa
       la cascada de baja (que exige 5 procesos y devuelve `sin_dato` por
       debajo), no recalcula el costo directo y no vuelve a leer Redis. Sin
       cuantía publicada responde `aplicable:false` con motivo; sin baja con
       base responde el piso y «Sin referencia», jamás un techo inventado. La
       utilidad mínima la declara el usuario (`config.utilidad_minima_pct`);
       sin declararla se usa la U del AIU y se dice. */
    const cfgPT = (datos.config && typeof datos.config === "object") ? datos.config : {};
    /* LA MISMA función que ya usó `presupuestoDe` para calcular el presupuesto:
       el piso del panel y el margen del presupuesto tienen que descontar la
       contribución con el MISMO porcentaje o son dos cifras del mismo proceso. */
    const contribucionPct = contribucionPctDe(datos);
    const piso_techo = pisoTecho({
      contribucion_pct: contribucionPct,
      presupuesto_oficial: Number.isFinite(cuantia) && cuantia > 0 ? cuantia : null,
      costo_directo: presupuesto.resumen.costo_directo_total,
      aiu: {
        administracion_pct: presupuesto.configuracion.aiu_pct,
        imprevistos_pct: presupuesto.configuracion.imprevistos_pct,
        utilidad_pct: presupuesto.configuracion.utilidad_pct,
        modo: presupuesto.configuracion.modo_aiu,
      },
      utilidad_minima_pct: cfgPT.utilidad_minima_pct ?? datos.utilidad_minima_pct ?? null,
      deducciones_pct: presupuesto.configuracion.deducciones_pct,
      baja, competencia,
      precio_actual: presupuesto.resumen.precio_final,
      modalidad: lic.modalidad_de_contratacion || null,
      /* los dos precios de licitación: que es de obra lo dice la modalidad publicada, y el tipo —el que mandó la tarjeta o Mis
         procesos y, sin él, el que se lee del objeto— solo descarta la interventoría. La contribución de
         arriba NO usa ese respaldo: sin tipo se cobra, como siempre */
      tipo_trabajo: require("../../dos_precios_licitacion.js").tipoDelProceso(datos),
      items_totales: presupuesto.resumen.items_totales,
      items_costeados: presupuesto.resumen.items_costeados,
      iva_utilidad: ivaUtilidad,
      costo_a_costo: costoACosto,
      presupuesto_fuente: presupuesto.configuracion.cuantia_fuente,
    });

    /* Cuántos procesos tienen ya su evaluación completa (quién quedó hábil): la meta de la prueba del % por
       precio, que Precios enseña junto a la frase medida (28-oct-2026). Un HLEN; si falla, «sin dato» (null),
       nunca 0: un cero inventado se pintaría en rojo como si la lectura no hubiera avanzado. */
    let evaluacionesCompletas = null;
    // solo donde se pinta (licitación y menor cuantía): Upstash está al límite y un comando por cálculo suma
    if (r.p_ganar_detalle && r.p_ganar_detalle.sin_modular_por === "el_precio_no_predice") {
      try {
        // la ausencia se descarta ANTES de convertir: Number(null) === 0
        const crudo = await redis.hlen(require("../../evaluacion.js").CLAVE_COMPLETAS);
        const n = crudo == null || crudo === "" ? NaN : Number(crudo);
        evaluacionesCompletas = Number.isSafeInteger(n) && n >= 0 ? n : null;
      } catch { evaluacionesCompletas = null; }
    }

    const DPL = require("../../dos_precios_licitacion.js"), dosCasos = DPL.dosCasos({ modalidad: lic.modalidad_de_contratacion || null, tipo_trabajo: DPL.tipoDelProceso(datos) });
    /* «Lo que deja por intento», en los mismos dos casos. Los dos avisos que salen del porcentaje se quitan: la opción de ganar sí
       está, y si no alcanza a cubrir lo que cuesta presentarse se dice con las cifras que se ven */
    const porIntento = DPL.dejaPorIntento({ utilidad: r.utilidad_esperada, costo_preparacion: r.costo_preparacion }, dosCasos);
    if (dosCasos) {
      r.advertencias = r.advertencias.filter((x) => x !== SIN_PROBABILIDAD && x !== NO_CUBRE_PRESENTARSE);
      if (porIntento && !porIntento.muchas.cubre) r.advertencias.push(porIntento.pocas.cubre
        ? "Si llegan tres o más ofertas, lo que deja por intento no cubre lo que cuesta presentarse."
        : "Lleguen pocas o muchas ofertas, lo que deja por intento no cubre lo que cuesta presentarse.");
    }

    return res.status(200).json({
      ok: true, perfil: perfil || null,
      presupuesto, rentabilidad: r, precio_piso: piso,
      /* LO QUE ESTE PRESUPUESTO NO PUDO LEER (3-nov-2026, revisión adversaria): Piso/Techo vuelve
         a leer los precios corregidos, y una lectura que falla aquí y no en «Calcular» dejaba la
         tabla y el panel con costos distintos sin aviso. Los mismos dos campos que `calcular`. */
      ...estadoDePreciosCorregidos(pxR),
      ...(bibliotecaFalloR ? { biblioteca_fallo: true } : {}),
      evaluaciones_completas: evaluacionesCompletas,
      // el tipo de obra que se leyó del objeto (null: no se dejó clasificar en uno solo)
      tipo_obra: tipoObra ? { clave: tipoObra, nombre: require("../../frecuencia_precio.js").nombreDeTipo(tipoObra) } : null,
      piso_techo,
      mercado, baja_mercado: baja, competencia_entidad: competencia, p_ganar_base: pBase,
      ajuste_competitivo: ajusteCompetitivo({
        baja, presupuesto_oficial: Number.isFinite(cuantia) && cuantia > 0 ? cuantia : null,
        precio_oferta: presupuesto.resumen.precio_final,
        iva_utilidad: ivaUtilidad,
        modalidad: lic.modalidad_de_contratacion || null,
        dos_precios: piso_techo.dos_precios,
      }),
      /* en licitación de obra, la opción de ganar en dos casos y no en un porcentaje (28-dic-2026, lib/dos_precios_licitacion);
         null en lo demás, y la pantalla pinta el de siempre. `rentabilidad.p_ganar` y `rentabilidad.veg` siguen viajando con la
         cuenta de antes, pero donde hay dos casos la pantalla no los usa: la cifra es `deja_por_intento` */
      opcion_de_ganar: dosCasos,
      deja_por_intento: porIntento,
      optimizador,
      como_leerlo: {
        piso_techo: "«piso_techo» es la respuesta de una frase: piso = costo directo × (1 + A + I + U mínima) ÷ (1 − "
          + "contribución y deducciones); techo = presupuesto oficial × (1 − baja mediana), menos el IVA de la utilidad "
          + "cuando la entidad lo incluye o no se sabe (todo el panel habla en SU precio), SOLO con 5 o más procesos "
          + "adjudicados en la cascada entidad+familia → entidad → departamento+familia. Sin esa base no hay techo: "
          + "se dice «Sin referencia». "
          + (piso_techo.dos_precios ? "En licitación de obra no hay un techo sino dos precios («piso_techo.dos_precios»), contados en todo el "
            + "país: el centro de las ofertas cuando llegan tres o más, que va en «techo_competitivo», y al que se suele adjudicar con una o dos. " : "")
          + "El umbral de precio artificialmente bajo es de referencia y depende de la "
          + "modalidad: el de este proceso, con su fuente, va en «piso_techo.fuentes.umbral_temerario».",
        orden: "El indicador de decisión es el VEG, no el margen: es el único que descuenta el costo de "
          + "preparar una oferta, que se paga se gane o no.",
        caja: "K_max decide si la empresa PUEDE; el margen decide si VALE LA PENA. Son dos preguntas "
          + "distintas y ninguna sustituye a la otra.",
        /* la MISMA frase del ajuste, por modalidad (lib/guia_proceso.comoSeGanaElPrecio): en mínima
           cuantía no hay sorteo del método y decir «se sortea en la audiencia» era falso */
        precio: `El ajuste competitivo: ${fraseAjuste(reglaDePrecio(lic.modalidad_de_contratacion || null), piso_techo.dos_precios)}`,
        optimo: "«optimizador» va un paso más allá del ajuste competitivo: aquel dice dónde está el CENTRO "
          + "del mercado y este dice a qué precio el valor esperado es MÁXIMO, que casi nunca es el mismo "
          + "punto. El descuento del optimizador se mide contra el presupuesto oficial; para escribirlo en "
          + "la perilla del editor está «descuento_apu_pct» de cada punto.",
      },
    });
  }

  /* ══════════════════ guardar ══════════════════ */
  if (accion === "guardar") {
    const id = String(datos.id || "").trim() || `pre-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    if (!ID_RE.test(id)) {
      return res.status(400).json({ ok: false, error: "El identificador solo admite letras, números, guion y guion bajo (máx. 48)." });
    }
    const nombre = String(datos.nombre || "").trim().slice(0, 140) || "Presupuesto sin nombre";
    const items = Array.isArray(datos.items) ? datos.items : [];
    if (items.length > MAX_ITEMS) {
      return res.status(400).json({ ok: false, error: `Demasiados ítems (${items.length}). El tope es ${MAX_ITEMS}.` });
    }

    const guardado = new Date().toISOString();
    let versionCatalogo = null;
    try {
      const cat = await obtenerCatalogo(redis);
      versionCatalogo = cat && cat.meta ? cat.meta.version : null;
    } catch { /* sin catálogo el borrador se guarda igual; lo dirá al cargarlo */ }

    const registro = {
      id, perfil, nombre,
      objeto: String(datos.objeto || "").slice(0, 4000),
      departamento: String(datos.departamento || ""),
      entidad: String(datos.entidad || "").slice(0, 300),
      /* El proceso de SECOP al que pertenece el borrador. Es lo que permite al
         panel encender «APU listo» en su fila: el `id` del borrador lo propone
         el cliente y no tiene por qué parecerse al del proceso (de hecho no
         puede serlo — `id_del_proceso` trae puntos y ID_RE no los admite). */
      id_proceso: String(datos.id_proceso || "").slice(0, 120) || null,
      /* la modalidad del proceso: con ella Precios sabe cómo se gana con el precio al reabrirlo */
      modalidad: String(datos.modalidad || "").slice(0, 200) || null,
      /* el resto del contexto del proceso (30-sep-2026): con él, abrir el borrador restituye
         su cuantía y su plazo en vez de heredar los del proceso abierto. Un número que no es
         positivo no se guarda: «sin dato» ≠ 0 */
      cuantia: Number.isFinite(Number(datos.cuantia)) && Number(datos.cuantia) > 0 && datos.cuantia !== null && datos.cuantia !== "" ? Number(datos.cuantia) : null,
      plazo_meses: Number.isFinite(Number(datos.plazo_meses)) && Number(datos.plazo_meses) > 0 && datos.plazo_meses !== null && datos.plazo_meses !== "" ? Number(datos.plazo_meses) : null,
      unspsc: String(datos.unspsc || "").slice(0, 400) || null,
      tipo: String(datos.tipo || "").slice(0, 40) || null,
      entidad_nit: String(datos.entidad_nit || "").replace(/[^0-9-]/g, "").slice(0, 20) || null,
      items,
      config: datos.config || {},
      guardado,
      /* El TOTAL se guarda para que el listado no tenga que recalcular 40
         presupuestos. Es una cifra DERIVADA y por eso viaja con el sello del
         catálogo: si los precios cambian, el guardado deja de coincidir con el
         que saldría hoy, y al cargarlo se dice en vez de fingir que sigue
         vigente. */
      /* «sin dato» no es 0 (10-nov-2026): guardar sin haber calculado manda `total: null`, y `Number(null) === 0`
         lo dejaba en $0 en la lista y como «precio actual» del piso y el techo. La ausencia se descarta ANTES de
         convertir, con la misma regla que el costo directo de abajo. */
      total_guardado: datos.total != null && datos.total !== "" && Number.isFinite(Number(datos.total)) && Number(datos.total) > 0 ? Number(datos.total) : null,
      /* El COSTO DIRECTO del último cálculo (Fase 8): es lo que permite al
         listado ordenar por «Dónde me queda más» (margen = techo − piso, con
         la misma función del panel Piso/Techo) sin recalcular 40 borradores en
         cada petición. Sin él el proceso queda «Sin referencia» en ese orden;
         un borrador viejo se arregla recalculando y guardando otra vez. */
      costo_directo_guardado: Number.isFinite(Number(datos.costo_directo)) && Number(datos.costo_directo) > 0 ? Number(datos.costo_directo) : null,
      /* LA BASE DEL AIU del mismo cálculo (10-nov-2026): con la casilla de lo subcontratado apagada es solo la obra
         propia, y la lista y el expediente la necesitan para leer el mínimo como Precios (`costoACostoDe`). La
         ausencia se descarta ANTES de convertir; fuera de [0, costo directo] no se guarda. */
      base_aiu_guardada: (() => {
        const cd = Number(datos.costo_directo), b = datos.base_aiu == null || datos.base_aiu === "" ? NaN : Number(datos.base_aiu);
        return Number.isFinite(cd) && cd > 0 && Number.isFinite(b) && b >= 0 && b <= cd ? b : null;
      })(),
      /* …y la fracción del IVA de la utilidad MEDIDA en ese cálculo: con lo subcontratado a costo la utilidad es solo
         de la obra propia y la fracción que se deduce del AIU la exagera. Se usa solo cuando hay parte a costo. */
      iva_utilidad_fraccion_guardada: datos.iva_utilidad_fraccion == null || datos.iva_utilidad_fraccion === "" || !Number.isFinite(Number(datos.iva_utilidad_fraccion))
        || Number(datos.iva_utilidad_fraccion) < 0 || Number(datos.iva_utilidad_fraccion) >= 1 ? null : Number(datos.iva_utilidad_fraccion),
      catalogo_version: versionCatalogo,
    };

    try {
      await escribirJSONComprimido(redis, CLAVES.apuPresupuesto(perfil, id), registro, { ttl: APU_TTL_SEG });
    } catch (e) {
      return res.status(503).json({ ok: false, error: `No se pudo guardar. Reintente. (${e.message})` });
    }
    /* ═══ EL SISTEMA APRENDE DE LOS PRECIOS QUE VOS CORREGÍS ═════════════════
       Cada precio tecleado a mano queda en el perfil y MANDA la próxima vez que
       ese ítem aparezca en cualquier presupuesto (nivel 1 de la cascada, ver
       lib/apu/precios). Es la única fuente que mejora sola con el uso, y es
       mejor que cualquier referencia: son los precios de SU proveedor y SU
       región.

       Va DESPUÉS de guardar el borrador y en su propio try: si falla, el
       borrador ya está a salvo y lo único que se pierde es el aprendizaje de
       esta vez. Al revés —abortar el guardado porque no se pudo aprender—
       perdería el trabajo del usuario por un efecto secundario.

       Los precios de los perfiles fijos del dueño NO llevan TTL aunque el
       borrador sí: un borrador es un trabajo en curso y un precio de mercado es
       conocimiento. Los de un perfil que puede desaparecer (rup_… caduca a los
       45 días, cons_… se borra) caducan con él —el TTL del perfil dinámico,
       renovado en cada guardado—: sin eso cada visitante dejaría un hash
       eterno en Redis (6-sep-2026). */
    let aprendidos = null;
    try {
      aprendidos = await require("../../apu/precios.js")
        .guardarPreciosUsuario(redis, perfil, items, { region: String(datos.departamento || "") || null, ttl: perfilFijo ? 0 : PERFIL_DINAMICO_TTL_SEG });
    } catch { /* el borrador ya está guardado: el aprendizaje se reintenta solo la próxima vez */ }
    /* …y los APU COMPLETOS de las filas que los traen (lib/apu/biblioteca, 10-nov-2026): la próxima vez que esa
       actividad aparezca, «Calcular» la costea con su APU. Mismo TTL y mismo try que los precios. */
    let apusAprendidos = null;
    try {
      apusAprendidos = await require("../../apu/biblioteca.js").aprender(redis, perfil, items, { ttl: perfilFijo ? 0 : PERFIL_DINAMICO_TTL_SEG });
    } catch { /* idem */ }

    return res.status(200).json({
      ok: true, guardado: true, id, perfil, nombre,
      expira_en_dias: Math.round(APU_TTL_SEG / 86400),
      precios_aprendidos: aprendidos ? aprendidos.guardados : null,
      apus_aprendidos: apusAprendidos ? apusAprendidos.guardados : null,
      nota: `El borrador caduca en ${Math.round(APU_TTL_SEG / 86400)} días. Exporte a Excel lo que quiera conservar más tiempo.`
        + (aprendidos && aprendidos.guardados
          ? ` Se guardaron ${aprendidos.guardados} precio(s) corregido(s) en su perfil: la próxima vez que use esos ítems, mandan sobre el catálogo.`
          : "")
        + (apusAprendidos && apusAprendidos.guardados
          ? ` Y ${apusAprendidos.guardados} APU completo(s) en su biblioteca: la próxima vez que use esas actividades, «Calcular» las arma con ese APU.`
          : ""),
    });
  }

  /* ══════════════════ cotizar ══════════════════
     La cascada de fuentes de precio (lib/apu/precios), ítem por ítem. Va APARTE
     de `calcular` porque responden preguntas distintas: `calcular` arma el
     presupuesto entero (AIU, margen, alertas) y esto contesta «¿de dónde sale
     el precio de cada uno de estos ítems y qué tan firme es?». Fundirlas
     obligaría a pagar la lectura de los precios del usuario en cada tecla.

     La referencia de MERCADO (histórico SECOP) NO se calcula por defecto: exige
     recorrer el corpus histórico entero y es una respuesta sobre el CONTRATO,
     no sobre los ítems. Se pide con `?con_mercado=1`. */
  if (accion === "cotizar") {
    const items = Array.isArray(datos.items) ? datos.items : [];
    if (items.length > MAX_ITEMS) {
      return res.status(400).json({ ok: false, error: `Demasiados ítems (${items.length}). El tope es ${MAX_ITEMS}.` });
    }
    const { r, reg, mapa, ilegibles, error, par, herencia } = await cotizacionDe(redis, perfil, items, datos.departamento);

    return res.status(200).json({
      ok: true,
      perfil,
      ...r,
      parametros_costo: par,
      ajuste_regional: {
        estado: reg.estado, departamento: reg.departamento,
        region_utilizada: r.region, mensaje: reg.mensaje,
      },
      precios_propios: {
        /* «no se pudo consultar» ≠ «no tenés precios»: con Redis caído, un mapa
           vacío haría que la cotización cayera al catálogo EN SILENCIO y el
           usuario vería otro precio sin saber por qué. */
        consultados: !error,
        // los del perfil: los que hereda un consorcio de Helder van aparte, en `heredados`
        cargados: mapa ? Object.keys(mapa).length : null,
        ilegibles,
        // la herencia del consorcio (3-nov-2026): null si no aplica; { de, fallo } si es un consorcio
        heredados: herencia || null,
        mensaje: error
          ? "No se pudieron leer sus precios guardados: esta cotización salió del catálogo de referencia."
          : herencia && herencia.fallo
            ? (herencia.de
              ? "No se pudieron leer los precios que usted corrigió como Helder: los ítems que este consorcio no ha corregido salieron de las demás fuentes de precio."
              : "No se pudo consultar si este consorcio toma los precios que usted corrigió como Helder: los ítems que no ha corregido salieron de las demás fuentes de precio.")
            : null,
      },
      como_leerlo: {
        cascada: "Cada ítem se cotiza recorriendo las fuentes de la más fuerte a la más débil y quedándose "
          + "con la primera que responde. Se publican TODAS, también las que no respondieron y por qué.",
        total: "«total_cota_inferior» es una COTA INFERIOR: los ítems sin precio no suman, y cuánto valen "
          + "es justamente lo que no se sabe.",
      },
      aviso: AVISO,
    });
  }

  /* ══════════════════ ia · precios buscados por una sesión de Claude Code ══════════════════
     El circuito entero está explicado en lib/apu/precios_ia. Aquí solo el
     cableado: seis entradas sobre un borrador GUARDADO (sin borrador no hay
     nada que buscar ni dónde dejar la respuesta): GET estado · GET expediente
     (la sesión) · GET encargo (el texto para pegar en un chat) · POST solicitar
     (encola y DESPIERTA la rutina si está configurada) · POST motor sesión
     (progreso o propuesta) · POST motor pegado (la respuesta de un chat).
     Exige token: la solicitud y la propuesta son de un perfil concreto. */
  if (accion === "ia") {
    const IA = require("../../apu/precios_ia.js");
    /* la cola de la sesión (`pendientes=1`) ya se despachó antes de resolver el perfil */
    const id = String((metodo === "POST" ? datos.id : q.id) || "").trim();
    if (!ID_RE.test(id)) return res.status(400).json({ ok: false, error: "Falta «id» (el del borrador guardado) o tiene caracteres no admitidos." });
    let registro = null;
    try { registro = await leerJSONComprimido(redis, CLAVES.apuPresupuesto(perfil, id)); }
    catch (e) { return res.status(503).json({ ok: false, error: `No se pudo leer el borrador: ${e.message}` }); }
    if (!registro) return res.status(404).json({ ok: false, error: `No hay ningún borrador «${id}» para el perfil ${perfil}: guarde el presupuesto antes de pedir precios.` });
    const claveSol = CLAVES.apuIaSolicitud(perfil, id), claveProp = CLAVES.apuIaPropuesta(perfil, id);
    const leer = async (k) => { try { return await leerJSONComprimido(redis, k); } catch { return null; } };

    /* el expediente (la sesión) y el encargo (el chat) salen de la MISMA cotización:
       dos unitarios distintos del mismo ítem es el defecto que este proyecto ya pagó */
    const expedienteDe = async () => {
      const items = Array.isArray(registro.items) ? registro.items : [];
      const { r } = await cotizacionDe(redis, perfil, items, registro.departamento);
      return IA.armarExpediente({ presupuesto: registro, cotizacion: r });
    };
    if (metodo === "GET" && String(q.expediente || "") === "1") {
      const exp = await expedienteDe();
      return res.status(200).json({ ok: true, expediente: true, perfil, id, ...exp,
        como_devolver: { metodo: "POST", url: "/api/apu?op=ia", cuerpo: { perfil, id, motor: "sesion", propuesta: "<el objeto con la forma de «esquema»>" }, cabecera: "x-historico-token" } });
    }
    /* ── el ENCARGO para pegar en un chat (13-sep-2026) ──
       El dueño saca los APU pegando su prompt en un chat: aquí va ese prompt
       YA ARMADO (contexto, ítems y esquema) en un solo texto. La respuesta
       vuelve por POST {motor:"pegado", texto} y pasa por la misma verificación
       que la de la sesión. Funciona sin ninguna variable configurada. */
    if (metodo === "GET" && String(q.encargo || "") === "1") {
      const exp = await expedienteDe();
      return res.status(200).json({ ok: true, encargo: true, perfil, id, version: exp.version, texto: IA.encargoDe(exp), resumen: exp.entrada.resumen,
        como_devolver: { metodo: "POST", url: "/api/apu?op=ia", cuerpo: { perfil, id, motor: "pegado", texto: "<la respuesta completa del chat>" }, cabecera: "x-historico-token" } });
    }
    if (metodo === "GET") {
      const [sol, prop] = await Promise.all([leer(claveSol), leer(claveProp)]);
      /* ── La solicitud que ENVEJECE en silencio (5-sep-2026) ──
         La cola la vacía una rutina que corre CADA HORA. Hasta hoy una
         solicitud en cola se veía igual el primer minuto que el día siguiente:
         si la rutina se paraba (cuota, suscripción, un fallo), la solicitud
         envejecía muda y desaparecía a los 30 días con el borrador. Tres
         pasadas perdidas ya no son una espera normal, son un fallo que hay que
         VER: a partir de ahí el estado que se sirve es «sin_atender».

         Se calcula AQUÍ y no en el navegador porque el reloj que marca la edad
         tiene que ser el mismo que escribió `solicitado_el`. Y sin
         `solicitado_el` no hay edad: `null`, jamás 0 — un 0 diría «acaba de
         llegar» sobre una solicitud de fecha desconocida.

         `pendientes=1` (la cola que se atiende con /precios) NO se toca: allí
         sigue valiendo «en_cola», que es lo que esa sesión busca. */
      /* Con la rutina DESPERTADA el plazo es otro (13-sep-2026): la sesión arranca
         en minutos y su primer «progreso {hecho:0}» saca la solicitud de «en_cola»;
         media hora sin esa señal es una sesión que no llegó (red del entorno
         cerrada, cuota agotada, token caducado), no una cola que espera turno. */
      const fueDespertada = !!(sol && sol.despertada && sol.despertada.ok);
      const guardado = sol ? sol.estado : prop ? "listo" : "sin_solicitud";
      /* Y una sesión que ENMUDECIÓ a medio camino (revisión adversaria del 13-sep-2026):
         «buscando» con el último progreso de hace más de SESION_VIVA_MIN también es
         «sin_atender» — si no, la barra se quedaba en «67 %» para siempre y el botón
         Buscar, deshabilitado mientras «buscando», no dejaba pedirlo otra vez. */
      const UMBRAL_SIN_ATENDER_MIN = guardado === "buscando" ? IA.SESION_VIVA_MIN : fueDespertada ? 30 : 180;   // dos horas sin progreso · media hora despertada · tres horas sin nadie
      const t0 = sol && sol.solicitado_el ? Date.parse(sol.solicitado_el) : NaN;
      const edadMin = Number.isFinite(t0) ? Math.max(0, Math.floor((Date.now() - t0) / 60000)) : null;
      const tProg = sol && sol.progreso && sol.progreso.actualizado_el ? Date.parse(sol.progreso.actualizado_el) : NaN;
      const sinSenalMin = Number.isFinite(tProg) ? Math.max(0, Math.floor((Date.now() - tProg) / 60000)) : null;
      const estado = guardado === "en_cola" && edadMin != null && edadMin > UMBRAL_SIN_ATENDER_MIN ? "sin_atender"
        : guardado === "buscando" && sinSenalMin != null && sinSenalMin > UMBRAL_SIN_ATENDER_MIN ? "sin_atender"
        : guardado;
      return res.status(200).json({ ok: true, perfil, id, estado, edad_min: edadMin,
        umbral_sin_atender_min: UMBRAL_SIN_ATENDER_MIN, tope_sin_senal: IA.RUTINA_TOPE_SIN_SENAL, solicitud: sol, propuesta: prop,
        como_leerlo: "«en_cola»: la solicitud espera turno y los precios aparecerán aquí con su fuente; "
          + `«sin_atender»: lleva más de ${UMBRAL_SIN_ATENDER_MIN} minutos en cola (tres revisiones seguidas sin respuesta); `
          + "«listo»: la propuesta está y cada precio se acepta fila a fila." });
    }
    if (datos.solicitar === true) {
      /* la ciudad y las condiciones de sitio las escribe el usuario al pedir: van al
         borrador (el expediente las lee de ahí) y a la solicitud */
      const ciudad = String(datos.ciudad || "").slice(0, 120) || null, condiciones = String(datos.condiciones_sitio || "").slice(0, 300) || null;
      if (ciudad || condiciones) {
        try { await escribirJSONComprimido(redis, CLAVES.apuPresupuesto(perfil, id), { ...registro, ciudad: ciudad || registro.ciudad || null, condiciones_sitio: condiciones || registro.condiciones_sitio || null }, { ttl: APU_TTL_SEG }); } catch { /* el expediente saldrá sin ciudad */ }
      }
      /* CON MODELO ABIERTO CONFIGURADO (lib/apu/modelo_abierto, 10-nov-2026) no se despierta a nadie: la pantalla
         pide las tandas con «motor: "modelo"» y la solicitud queda «buscando» mientras tanto */
      const MA = require("../../apu/modelo_abierto.js");
      if (MA.hayModelo()) {
        /* un «Buscar» nuevo es una RONDA nueva: la propuesta anterior del modelo no se arrastra (una fila que falló
           por algo pasajero se vuelve a pedir; revisión adversaria del 10-nov-2026) */
        try { const p = await leer(claveProp); if (p && String(p.origen || "").startsWith("modelo:")) await redis.del(claveProp); } catch { /* la tanda seguirá desde lo guardado */ }
        const sol = { id, perfil, nombre: registro.nombre || null, departamento: registro.departamento || null, ciudad: ciudad || registro.ciudad || null,
          filas: Array.isArray(registro.items) ? registro.items.length : 0, estado: "buscando", solicitado_el: new Date().toISOString(), respondida_el: null,
          /* el avance de partida, como el primer «progreso {hecho:0}» de la sesión: si la pantalla se cierra antes de
             la primera tanda, a las SESION_VIVA_MIN sin señal la solicitud pasa a «sin_atender» y no queda colgada */
          progreso: IA.verificarProgreso({ hecho: 0, total: Math.max(1, Array.isArray(registro.items) ? registro.items.length : 1), mensaje: "Modelo abierto" }), despertada: null, modelo: MA.nombreModelo() };
        try { await escribirJSONComprimido(redis, claveSol, sol, { ttl: APU_TTL_SEG }); }
        catch (e) { return res.status(503).json({ ok: false, error: `No se pudo registrar la solicitud. Reintente. (${e.message})` }); }
        return res.status(200).json({ ok: true, encolada: true, modelo: MA.nombreModelo(), perfil, id, estado: "buscando", solicitud: sol,
          nota: "Los APU los arma el modelo abierto configurado en este despliegue, por tandas, a partir de los APU reales más parecidos." });
      }
      /* ── DESPERTAR a quien atiende la cola (13-sep-2026) ──
         Hasta hoy la solicitud esperaba a que alguien escribiera /precios a mano.
         Con la rutina configurada (RUTINA_PRECIOS_URL + RUTINA_PRECIOS_TOKEN),
         «Buscar» la dispara por HTTP y la sesión arranca sola. Un segundo «Buscar»
         dentro de RUTINA_REPETIR_MIN sobre una solicitud ya despertada y viva NO
         dispara otra sesión (cada disparo gasta una corrida del día) y devuelve
         la que hay. `despertada` es OBSERVACIÓN: null sin rutina; ok:false con
         motivo cuando no se pudo; nunca la promesa de que alguien vendrá. */
      const previa = await leer(claveSol);
      /* Dos formas de estar VIVA (la segunda la encontró la revisión adversaria del
         13-sep-2026: medir solo el disparo pisaba a una sesión que llevaba 16 min
         trabajando y había mandado progreso hacía 1 min): en cola y despertada hace
         menos de RUTINA_REPETIR_MIN, o «buscando» con progreso más reciente que
         SESION_VIVA_MIN — venga de la rutina o de un /precios a mano. Una fecha
         ilegible o del futuro no cuenta como viva: se dispara, que es el lado seguro. */
      const minDesde = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? (Date.now() - t) / 60000 : null; };
      const enColaDespertada = previa && previa.estado === "en_cola" && previa.despertada && (previa.despertada.ok || previa.despertada.indeterminada) ? minDesde(previa.despertada.el) : null;
      const trabajando = previa && previa.estado === "buscando" && previa.progreso ? minDesde(previa.progreso.actualizado_el) : null;
      const viva = (enColaDespertada != null && enColaDespertada >= 0 && enColaDespertada < IA.RUTINA_REPETIR_MIN)
        || (trabajando != null && trabajando >= 0 && trabajando < IA.SESION_VIVA_MIN);
      if (viva) {
        const hace = Math.floor(trabajando != null && trabajando >= 0 ? trabajando : enColaDespertada);
        return res.status(200).json({ ok: true, encolada: true, repetida: true, perfil, id, estado: previa.estado,
          solicitud: { ...previa, despertada: previa.despertada ? { ...previa.despertada, repetida: true } : null },
          nota: previa.estado === "buscando" ? `Ya hay una sesión trabajando en este borrador (último avance hace ${hace} min): no se abrió otra.`
            : `Ya hay una búsqueda en marcha para este borrador (despertada hace ${hace} min): no se abrió otra.` });
      }
      /* El TOPE de despertares SIN SEÑAL (17-oct-2026). Pasados los 15 min de «repetida», cada
         «Buscar» despertaba otra corrida aunque las anteriores no hubieran mandado nada, y la
         solicitud nueva pisaba la cuenta. Ahora la solicitud guarda cuántas veces se despertó
         seguida sin ningún progreso (`despertadas_sin_senal`; una solicitud vieja sin el campo
         y despertada cuenta 1). «buscando» o «listo» es señal: la cuenta vuelve a cero. Y pasadas
         RUTINA_TOPE_VENTANA_H horas desde la última solicitud, o con una fecha ilegible, se
         vuelve a intentar, que es el lado seguro. Un disparo que no arrancó no suma: no gastó. */
      const desdeUltima = previa ? minDesde(previa.solicitado_el) : null;
      const sinSenalPrevias = previa && previa.estado === "en_cola" && !previa.progreso && desdeUltima != null && desdeUltima >= 0 && desdeUltima < IA.RUTINA_TOPE_VENTANA_H * 60
        ? (Number.isInteger(previa.despertadas_sin_senal) && previa.despertadas_sin_senal >= 0 ? previa.despertadas_sin_senal
          : previa.despertada && (previa.despertada.ok || previa.despertada.indeterminada) ? 1 : 0)
        : 0;
      if (IA.hayRutina() && sinSenalPrevias >= IA.RUTINA_TOPE_SIN_SENAL) {
        return res.status(200).json({ ok: true, encolada: true, tope_alcanzado: true, tope_sin_senal: IA.RUTINA_TOPE_SIN_SENAL, perfil, id, estado: previa.estado, solicitud: previa,
          nota: `La búsqueda automática se despertó ${sinSenalPrevias} veces sin dar señal y no se despertó otra: volver a pulsar Buscar no la arregla y cada intento gasta uno de los del día. Hágalo con su chat de inteligencia artificial (más abajo) o avise a quien atiende la cola.` });
      }
      /* Y el candado ATÓMICO del disparo (revisión adversaria, 13-sep-2026): tres
         «Buscar» simultáneos leían la misma `previa` y abrían tres sesiones. SET NX
         con la ventana de «repetida»; si el disparo falla se suelta para poder
         reintentar; si expira (indeterminado) se conserva. Sin rutina no hay candado. */
      const candado = CLAVES.apuIaDisparo(perfil, id);
      let disparoTomado = true;
      if (IA.hayRutina()) {
        try { disparoTomado = (await redis.set(candado, "1", { nx: true, ex: IA.RUTINA_REPETIR_MIN * 60 })) === "OK"; }
        catch { disparoTomado = true; }   // sin Redis para el candado, mejor disparar que callar
      }
      if (!disparoTomado) {
        const sol = previa || { id, perfil, nombre: registro.nombre || null, estado: "en_cola", solicitado_el: null, respondida_el: null, progreso: null, despertada: null };
        return res.status(200).json({ ok: true, encolada: true, repetida: true, perfil, id, estado: sol.estado,
          solicitud: { ...sol, despertada: { ...(sol.despertada || { ok: true, el: null, motivo: null, sesion_url: null }), repetida: true } },
          nota: "Otra pulsación de «Buscar» acaba de disparar la búsqueda para este borrador: no se abrió otra." });
      }
      const despertada = await IA.despertarRutina({ id, perfil });
      if (despertada && despertada.ok === false && !despertada.indeterminada) { try { await redis.del(candado); } catch { /* el candado caduca solo */ } }
      const sol = { id, perfil, nombre: registro.nombre || null, objeto: String(registro.objeto || "").slice(0, 200) || null, departamento: registro.departamento || null, ciudad: ciudad || registro.ciudad || null,
        filas: Array.isArray(registro.items) ? registro.items.length : 0, estado: "en_cola", solicitado_el: new Date().toISOString(), respondida_el: null, progreso: null, despertada,
        despertadas_sin_senal: sinSenalPrevias + (despertada && (despertada.ok || despertada.indeterminada) ? 1 : 0) };
      try { await escribirJSONComprimido(redis, claveSol, sol, { ttl: APU_TTL_SEG }); }
      catch (e) { return res.status(503).json({ ok: false, error: `No se pudo encolar la solicitud. Reintente. (${e.message})` }); }
      return res.status(200).json({ ok: true, encolada: true, perfil, id, estado: "en_cola", solicitud: sol, despertada,
        nota: despertada && despertada.ok ? "La solicitud quedó en cola y la rutina que la atiende fue despertada: los precios aparecen aquí con su fuente, su fecha y su enlace; usted decide cuáles usar."
          : despertada ? `La solicitud quedó en cola, pero la rutina no se pudo despertar: ${despertada.motivo}.`
          : "La solicitud quedó en cola. Este despliegue no tiene rutina configurada: la atiende una sesión de Claude Code (/precios) o usted mismo con el encargo (op=ia&encargo=1) y la respuesta pegada (motor «pegado»)." });
    }
    /* el progreso de la sesión mientras trabaja: «buscando… completado x %» */
    if (datos.motor === "sesion" && datos.progreso && !datos.propuesta) {
      const prog = IA.verificarProgreso(datos.progreso);
      if (!prog) return res.status(400).json({ ok: false, error: "«progreso» debe traer «hecho» y «total» numéricos." });
      const sol = (await leer(claveSol)) || { id, perfil, solicitado_el: null };
      try { await escribirJSONComprimido(redis, claveSol, { ...sol, estado: "buscando", progreso: prog }, { ttl: APU_TTL_SEG }); }
      catch (e) { return res.status(503).json({ ok: false, error: `No se pudo guardar el progreso. (${e.message})` }); }
      return res.status(200).json({ ok: true, perfil, id, estado: "buscando", progreso: prog });
    }
    /* UNA guardada para los dos orígenes (la sesión y lo pegado de un chat): la
       misma verificación, la misma forma en Redis, el mismo «listo». */
    const guardarPropuesta = async (crudo, origen, queHacer) => {
      const v = IA.verificarPropuesta(crudo, registro);
      if (!v.ok) return { status: 400, cuerpo: { ok: false, motivo: "forma", detalle: v.detalle, error: `La respuesta no tiene la forma del esquema: ${v.detalle.join(" ")}`, que_hacer: queHacer } };
      const guardada = { ...v.propuesta, guardada_el: new Date().toISOString(), origen, apartados: v.apartados, resumen: v.resumen };
      try {
        await escribirJSONComprimido(redis, claveProp, guardada, { ttl: APU_TTL_SEG });
        const sol = (await leer(claveSol)) || { id, perfil, solicitado_el: null };
        await escribirJSONComprimido(redis, claveSol, { ...sol, estado: "listo", respondida_el: guardada.guardada_el }, { ttl: APU_TTL_SEG });
      } catch (e) { return { status: 503, cuerpo: { ok: false, error: `No se pudo guardar la propuesta. Reintente. (${e.message})` } }; }
      return { status: 200, cuerpo: { ok: true, guardado: true, perfil, id, estado: "listo", origen, resumen: v.resumen, apartados: v.apartados } };
    };
    if (datos.motor === "sesion") {
      const r = await guardarPropuesta(datos.propuesta, "sesion:claude-code", "Devuelva un objeto con la forma exacta de «esquema» del expediente.");
      return res.status(r.status).json(r.cuerpo);
    }
    /* la respuesta de un CHAT, pegada tal cual (13-sep-2026): se saca el objeto de
       entre la prosa y las vallas; nada legible es 400 con qué hacer, jamás una
       propuesta a medias */
    if (datos.motor === "pegado") {
      const crudo = IA.extraerJSON(datos.texto);
      if (!crudo) return res.status(400).json({ ok: false, motivo: "ilegible", error: "En lo pegado no hay un objeto con la forma del encargo. Pegue la respuesta completa del chat, desde la primera llave «{» hasta la última «}».", que_hacer: "Si el chat respondió con tablas y no con el objeto, pídale «responda solo con el objeto JSON del esquema» y vuelva a pegar." });
      /* el «qué hacer» le habla al contratista, no a una sesión (revisión adversaria, 13-sep-2026) */
      const r = await guardarPropuesta(crudo, "pegado:chat", "Pídale al chat que responda solo con el objeto del esquema, completo y sin cambiar los nombres de los campos, y vuelva a pegar la respuesta entera.");
      return res.status(r.status).json(r.cuerpo);
    }
    /* EL MODELO ABIERTO (lib/apu/modelo_abierto, 10-nov-2026): una tanda de filas por petición, siguiendo la
       propuesta del modelo ya guardada; lo que vuelve pasa por la MISMA guardada (y el mismo juez) que la sesión y
       el chat. Apagado sin las tres variables: 409 con qué hacer, jamás un intento a ciegas. */
    if (datos.motor === "modelo") {
      const MA = require("../../apu/modelo_abierto.js");
      if (!MA.hayModelo()) return res.status(409).json({ ok: false, motivo: "sin_modelo", error: "Este despliegue no tiene modelo abierto configurado: «Buscar» lo atiende una sesión de Claude Code o su chat.", que_hacer: "Para encenderlo, quien administra el despliegue pone MODELO_APU_URL, MODELO_APU_CLAVE y MODELO_APU_NOMBRE en las variables de Vercel y vuelve a desplegar." });
      let previa = null;
      try { const p = await leer(claveProp); previa = p && String(p.origen || "").startsWith("modelo:") ? p : null; } catch { previa = null; }
      const t = await MA.atender({ presupuesto: registro, previa });
      if (!t.atendidas && !previa) {
        /* nada que pedir: la solicitud se CIERRA (antes quedaba «buscando» dos horas con Buscar deshabilitado) */
        const nota = t.omitidas_por_apu_del_usuario ? "Las filas que necesitan precio traen su propio APU: el modelo abierto no las toca. Complételas con su chat de inteligencia artificial (más abajo), que respeta sus insumos." : "No hay filas que necesiten precio.";
        try { const sol = (await leer(claveSol)) || { id, perfil, solicitado_el: null }; await escribirJSONComprimido(redis, claveSol, { ...sol, estado: "listo", respondida_el: new Date().toISOString(), nota }, { ttl: APU_TTL_SEG }); } catch { /* se verá «buscando» hasta el umbral */ }
        return res.status(200).json({ ok: true, perfil, id, atendidas: 0, quedan: 0, omitidas_por_apu_del_usuario: t.omitidas_por_apu_del_usuario, nota });
      }
      const r = await guardarPropuesta(t.crudo, `modelo:${MA.nombreModelo()}`, "Vuelva a pulsar Buscar; si se repite, avise: la respuesta del modelo no tuvo la forma pedida.");
      return res.status(r.status).json({ ...r.cuerpo, atendidas: t.atendidas, quedan: t.quedan, omitidas_por_apu_del_usuario: t.omitidas_por_apu_del_usuario, fallos: [...new Set(t.fallos)] });
    }
    return res.status(400).json({ ok: false, error: "El cuerpo debe traer «solicitar: true» (encolar), «motor: \"sesion\"» con «progreso» (avance) o con «propuesta» (los APU), «motor: \"pegado\"» con «texto» (la respuesta de un chat) o «motor: \"modelo\"» (una tanda del modelo abierto)." });
  }

  /* ══════════════════ cargar ══════════════════ */
  if (accion === "cargar") {
    const id = String(q.id || "").trim();
    if (!ID_RE.test(id)) {
      return res.status(400).json({ ok: false, error: "Falta el parámetro «id» o tiene caracteres no admitidos." });
    }
    let registro = null;
    try { registro = await leerJSONComprimido(redis, CLAVES.apuPresupuesto(perfil, id)); }
    catch (e) { return res.status(503).json({ ok: false, error: `No se pudo leer: ${e.message}` }); }

    if (!registro) {
      return res.status(404).json({
        ok: false,
        error: `No hay ningún presupuesto «${id}» para el perfil ${perfil}. Puede que haya caducado: los borradores viven ${Math.round(APU_TTL_SEG / 86400)} días.`,
      });
    }
    let vigente = null;
    try {
      const cat = await obtenerCatalogo(redis);
      vigente = cat && cat.meta ? cat.meta.version : null;
    } catch { /* ídem */ }
    const cambiado = !!(registro.catalogo_version && vigente && registro.catalogo_version !== vigente);
    return res.status(200).json({
      ok: true,
      presupuesto: registro,
      catalogo_cambiado: cambiado,
      nota: cambiado
        ? "El catálogo de precios cambió desde que se guardó este presupuesto: vuelva a calcular antes de usar los totales."
        : null,
    });
  }

  /* ══════════════════ listar ══════════════════
     SCAN + MGET sobre las propias claves, sin índice aparte: un índice con TTL
     se desincroniza en cuanto caduca un presupuesto y listaría borradores que
     ya no existen. La clave ES la fuente de verdad. */
  let claves = [];
  try { claves = await redis.scan(CLAVES.patronApuPerfil(perfil)); }
  catch (e) { return res.status(503).json({ ok: false, error: `No se pudo listar: ${e.message}` }); }

  const presupuestos = [];
  let ilegibles = 0;
  for (let i = 0; i < claves.length && presupuestos.length < MAX_PRESUPUESTOS; i += 8) {
    const lote = claves.slice(i, i + 8);
    let valores = [];
    try { valores = await redis.mget(lote); } catch { ilegibles += lote.length; continue; }
    for (const v of valores) {
      if (v == null) { ilegibles++; continue; }
      // `descomprimir` devuelve null ante un valor corrupto en vez de lanzar:
      // un borrador ilegible no puede tumbar el listado entero
      const r = descomprimir(v);
      if (!r || !r.id) { ilegibles++; continue; }
      presupuestos.push({
        id: r.id, nombre: r.nombre, objeto: String(r.objeto || "").slice(0, 160),
        departamento: r.departamento || null, entidad: r.entidad || null,
        id_proceso: r.id_proceso || null,
        items: Array.isArray(r.items) ? r.items.length : 0,
        total_guardado: r.total_guardado ?? null,
        guardado: r.guardado,
        catalogo_version: r.catalogo_version || null,
      });
    }
  }
  presupuestos.sort((a, b) => String(b.guardado).localeCompare(String(a.guardado)));

  return res.status(200).json({
    ok: true, perfil,
    total: presupuestos.length,
    truncado: claves.length > MAX_PRESUPUESTOS,
    ilegibles,
    presupuestos,
    /* Los procesos de SECOP con borrador, para el badge del panel. Es una lista
       de PERTENENCIA, no un conteo: así el frontend no puede convertir un «no
       sé» en un cero con un `|| 0`. */
    procesos_con_presupuesto: [...new Set(presupuestos.map((x) => x.id_proceso).filter(Boolean))],
    ttl_dias: Math.round(APU_TTL_SEG / 86400),
  });
};
/* la suite vacía lo recordado de «lo que presupuestaron las entidades» entre casos:
   sin esto, qué Formulario vale en un proceso quedaría 10 minutos de un caso al siguiente */
module.exports.olvidarReferenciaEntidades = () => { refDocsCache.clear(); refObsCache.clear(); require("../../apu/referencia_entidades.js").olvidar(); };
// la suite prueba la rama de la base caída sin levantar un Redis que falle
module.exports.conReferenciaDeEntidades = conReferenciaDeEntidades;
/* Las acciones, para el censo de la puerta en la suite (9-nov-2026). */
module.exports.ACCIONES = Object.freeze([...ACCIONES]);
