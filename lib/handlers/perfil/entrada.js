/* /api/perfil?op=diagnostico (POST) · PUERTA DE ENTRADA DE 60 SEGUNDOS (Fase 2)
   ─────────────────────────────────────────────────────────────────────────────
   Responde, sin cuenta y sin token, la primera pregunta del producto: «¿a
   cuántas licitaciones abiertas puedo presentarme HOY?». Tres caminos, y
   NINGUNO termina en un error sin salida:

     1. { texto }              texto del RUP extraído por pdf.js EN EL NAVEGADOR
                              (rápido, gratis, privado). Igual que la carga por
                              PDF de siempre: el servidor no recibe el PDF.
     2. { imagenes_base64 }   páginas rasterizadas de un escaneo o fotos de un
                              ZIP → OCR.space (lib/apu_ocr) → mismo camino que
                              (1), con `origen: "ocr"` y confianza BAJA: se
                              devuelve lo leído para que la persona lo CONFIRME
                              antes de crear nada.
     3. { manual }            tres datos: patrimonio, contrato más grande y
                              actividad → perfil APROXIMADO (lib/perfil_manual).

   En los tres casos se crea un perfil dinámico (`rup_…`, TTL 45 días, la
   misma vía que la carga por PDF: lib/perfil_dinamico.crearPerfilDinamico) y
   se cuentan las oportunidades con la MISMA cascada y las MISMAS puertas que
   /api/oportunidades — hay prueba de que `total` coincide con el listado del
   mismo perfil. «Ver las 47» abre ese perfil.

   Reglas que no se negocian:
   · El DOCUMENTO no se persiste jamás: ni el texto, ni las imágenes, ni un
     hash del que se pudiera reconstruir nada. Solo el perfil derivado y el
     RESULTADO del análisis, este último en `diagnostico:{hash}` 24 h.
   · Lo que no se pudo leer se PIDE, y solo eso (`camposNoLeidos` /
     `necesita`); un 0 no es un dato.
   · Ninguna cifra sin fuente: `total` viaja con `como_leerlo` y el perfil con
     `origen` y `confianza`. */

const crypto = require("crypto");
const { crearRedis, hayCredenciales } = require("../../redis.js");
const { leerCuerpo } = require("../../cuerpo.js");
const { CLAVES, leerChunksDedup } = require("../../almacen.js");
const { filtrarProcesosVisibles } = require("../../filtros.js");
const { evaluarPuertas } = require("../../puertas.js");
const { extraerRupDeTexto } = require("../../rup_pdf.js");
const { validarPerfilDinamico, derivarUnspsc } = require("../../config_rup.js");
const { crearPerfilDinamico, guardaDeAltaPublica } = require("../../perfil_dinamico.js");
const { configDesdeManual, ACTIVIDADES, enSalariosDeHoy } = require("../../perfil_manual.js");
/* La redacción de «sin presupuesto no hay UNA capacidad» viaja desde
   lib/consorcio.js: una sola copia para todas las pantallas que la dicen. El
   require es de primer nivel y NO cierra ciclo: lib/consorcio solo carga
   perfiles/capacidad/almacen arriba y difiere el resto dentro de sus funciones. */
const { MOTIVO_CAPACIDAD_SIN_PRESUPUESTO } = require("../../consorcio.js");
const FiltrosLista = require("../../filtros_lista.js");
const Filtros = require("../../../public/filtros.js");
/* El calendario de cierres necesita el día de Colombia (`lib/habiles`, la
   misma aritmética que el resto de plazos) y la ventana de manifestación tal
   como la escribe su módulo: aquí no se redacta ni se recalcula nada. */
const habiles = require("../../habiles.js");
const Manifestacion = require("../../manifestacion.js");
// M-DGF-08: el plazo de adjudicación de la entidad, tal como lo publica el índice
const { hechosDeEntidad } = require("../../indice_competencia.js");

const MAX_BYTES = 6 * 1024 * 1024;   // imágenes en base64 (varias páginas)
const CACHE_TTL_SEG = 24 * 3600;
const MUESTRA_N = 5;
const CLAVE_CACHE = (hash) => `diagnostico:${hash}`;

/* Campos que la puerta de entrada puede COMPLETAR sobre lo extraído: el
   patrimonio (obligatorio para la puerta de caja) y el contrato más grande
   (opcional: fija el tope). El resto de indicadores queda «sin dato». */
const COMPLETABLES = new Set(["patrimonio", "experiencia_smmlv", "utilidad_operacional", "liquidez", "endeudamiento", "cobertura_intereses"]);

function hashDe(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 32);
}

const cop = (n) => (Number.isFinite(n) ? Math.round(n) : null);

/* LOS DÍAS AL CIERRE SE CUENTAN UNA SOLA VEZ, Y NO AQUÍ (ago 2026). Esta
   función redondeaba con `Math.floor` mientras TODO lo demás —el filtro
   `?cierre=`, las facetas, el chip de la tarjeta, el aviso de las 24 horas, Mis
   procesos y la portada— usaba `Math.ceil` (`FiltrosLista.diasParaCierre`; desde el 28-oct-2026
   cuenta por fecha civil, y el «cerrado» por la hora cuando la fuente la publica). Como
   floor = ceil − 1 salvo en múltiplos exactos de un día, el pulso titulaba «7
   cierran esta semana» y el clic en esa misma cifra abría la lista con 5. Dos
   cuentas del mismo dato divergen siempre; la regla del proyecto es que la
   cuenta viva en un sitio. */
const diasRestantes = (fechaIso, ahora) =>
  FiltrosLista.diasParaCierre({ fecha_cierre: fechaIso }, ahora);

/* ── contar oportunidades para un perfil YA inyectado en PERFILES ─────────── */
async function contarOportunidades(redis, perfilId, perfilVivo, ahora = Date.now()) {
  const claves = await redis.scan(CLAVES.patronChunks);
  if (!claves.length) {
    return { total: 0, valorTotal: 0, conCapacidadSuficiente: 0, muestra: [], corpus_vacio: true, visibles: 0 };
  }
  const filas = await leerChunksDedup(redis, claves);
  const { cargarConocimiento } = require("../procesos/listar.js");
  let conocimiento = {};
  try { conocimiento = (await cargarConocimiento(redis)).conocimiento || {}; } catch { conocimiento = {}; }

  /* La cascada compartida ya deja pasar lo que el dueño alcanza CON SOCIO y
     dice con cuál (`conSocio`): este conteo no tiene que saber nada de socios,
     solo no descartar lo que ella rescató. Si lo descartara, «Hoy hay N» y
     «Ver las N» volverían a decir una N que la lista no enseña — la brecha del
     17-ago-2026, por el otro lado. */
  const cascada = filtrarProcesosVisibles(filas, perfilId, conocimiento);
  const conPuertas = [];
  for (const l of cascada.visibles) {
    const rup = cascada.veredictos.get(l);
    const puertas = evaluarPuertas(l, perfilId, { rup, conocimiento });
    /* …ni lo que rescata el listado por la caja (27-oct-2026): la MISMA regla, no una copia
       (lib/socio_por_proceso.rescateDeFilaPorCaja), o «Hoy hay N» y «Ver las N» se separan */
    if (!puertas.pasa_todas && !cascada.conSocio.get(l)
      && !require("../../socio_por_proceso.js").rescateDeFilaPorCaja({ fila: l, base: perfilId, rup, puertas, conocimiento })) continue;
    conPuertas.push({ l, puertas });
  }
  /* LOS FILTROS POR DEFECTO DEL LISTADO TAMBIÉN CUENTAN AQUÍ (17-ago-2026).
     Producción destapó la brecha: el pulso decía 827 y la lista 771, porque la
     Fase 8 apaga «suministro» por defecto en el listado y este conteo no lo
     sabía. «Hoy hay N» y «Ver las N» tienen que ser la MISMA N que la lista
     enseña al abrirse; por eso se aplica el MISMO `FiltrosLista.aplicar` con
     el estado vacío (= los tipos por defecto), con el clasificador alimentado
     por los mismos veredictos. Lo que queda fuera se publica
     (`ocultosPorFiltroDefecto`): el usuario puede encenderlo en la lista. */
  const viables = filtrarPorDefecto(conPuertas, cascada, ahora);
  /* LA FECHA REAL DEL PLIEGO, CUANDO YA SE LEYÓ (un solo HGETALL, y solo si hay
     alguna de menor cuantía en el corpus): es el mismo peldaño que usa el
     listado. Sin ella, el calendario enseñaría la ventana calculada sobre un
     proceso cuya fecha límite la entidad ya publicó — y la lista y el
     calendario dirían cosas distintas del mismo proceso. */
  let fechasCronograma = {};
  if (viables.some(({ l }) => Manifestacion.exigeManifestacion(l))) {
    try { fechasCronograma = await Manifestacion.leerFechasCronograma(redis); } catch { fechasCronograma = {}; }
  }
  /* CUÁNDO ADJUDICAN (M-DGF-08, 6-sep-2026): la fecha de adjudicación que el
     pliego publicó (guardada al leerlo, un HGETALL) y, para lo que el pliego
     no dice, el plazo que la ENTIDAD tardó en adjudicar según el índice de
     competencia (`hechosDeEntidad`, sobre el índice ya cargado por el
     listado). Las dos son best-effort: sin ellas el calendario dice que no se
     sabe, y nunca se cae por esto. */
  let fechasAdjudicacion = {};
  try { fechasAdjudicacion = await Manifestacion.leerFechasCronograma(redis, { clave: Manifestacion.CLAVE_CRONOGRAMA_ADJUDICACION }); } catch { fechasAdjudicacion = {}; }
  let plazoDe = null;
  try {
    const { cargarIndice } = require("../procesos/listar.js");
    const { indice } = await cargarIndice(redis);
    if (indice) plazoDe = (l) => hechosDeEntidad(indice, l).plazo_adjudicacion;
  } catch { plazoDe = null; }
  const ocultosPorFiltroDefecto = conPuertas.length - viables.length;
  const valorTotal = viables.reduce((a, v) => a + (Number(v.l.precio_base) || 0), 0);
  /* «Le alcanza de sobra»: la caja cubre el DOBLE de lo que habría que financiar
     y, si la K se pudo calcular, el proceso consume como mucho la mitad. Con la
     K sin dato manda solo la caja — y se dice en como_leerlo. */
  const deSobra = viables.filter(({ puertas }) => {
    const p3 = puertas.p3_caja || {};
    const p2 = puertas.p2_k || {};
    const cajaSobra = p3.sin_dato ? false : (Number(p3.patrimonio) || 0) >= 2 * (Number(p3.financiacion_requerida) || 0);
    // donde la ley no pide capacidad de contratación (lib/requisitos_ley, vía la puerta), no ata
    const kSobra = p2.sin_dato || (p2.exigencia && p2.exigencia.exigida === false) ? true : (Number(p2.crpc) || 0) <= 0.5 * (Number(p2.crp) || 0);
    return cajaSobra && kSobra;
  }).length;

  const muestra = viables
    .map(({ l }) => ({
      id: l.id_del_proceso || l._k || null,
      entidad: l.entidad || null,
      // el MISMO campo que titula la tarjeta del listado (app.js): `nombre_del_procedimiento`
      objeto: String(l.nombre_del_procedimiento || l.descripci_n_del_procedimiento || "").slice(0, 220),
      valor: cop(Number(l.precio_base)),
      cierre: l.fecha_cierre || null,
      diasRestantes: l.fecha_cierre ? diasRestantes(l.fecha_cierre, ahora) : null,
      departamento: l.departamento_entidad || null,
      url: l.urlproceso || l.url || null,
    }))
    // primero lo que cierra antes (y tiene fecha): es lo accionable
    .sort((a, b) => (a.diasRestantes ?? 9999) - (b.diasRestantes ?? 9999))
    .slice(0, MUESTRA_N);

  return {
    total: viables.length, valorTotal: cop(valorTotal), conCapacidadSuficiente: deSobra, muestra,
    visibles: cascada.visibles.length, corpus_vacio: false,
    ocultosPorFiltroDefecto,
    agregados: agregarPulso(viables.map((v) => v.l), ahora, { fechasCronograma, fechasAdjudicacion, plazoDe }),
  };
}

/* Aplica a los viables el estado de filtros VACÍO del listado —que no es «sin
   filtro»: son los tipos de trabajo por defecto de la Fase 8 (suministro
   apagado)— con el clasificador de `lib/filtros_lista` alimentado por los
   MISMOS veredictos de la cascada. Extraída para probarla con filas sintéticas. */
function filtrarPorDefecto(conPuertas, cascada, ahora = Date.now()) {
  const clasificar = FiltrosLista.crearClasificador({ rupDe: (l) => (cascada && cascada.veredictos ? cascada.veredictos.get(l) : null) || null, ahora });
  const estadoVacio = Filtros.leerEstado({});
  return conPuertas.filter(({ l }) => FiltrosLista.cumple(l, clasificar(l), estadoVacio));
}

/* ── El PULSO del perfil: los agregados que motivan y ordenan (ago 2026) ──
   Sobre los procesos VIABLES para el perfil (los mismos que cuenta `total`):
   cuántos cierran esta semana y cuánto suman, dónde están (departamento) y
   quién las publica (entidad), con conteo y dinero. Es lo que enseña la
   portada PERSONALIZADA del tablero y la pantalla de resultado de la
   entrada; cada fila enlaza a la lista filtrada (Fase 8). Reglas: una cuantía
   ausente suma 0 al dinero pero cuenta como proceso; «sin departamento» y
   «sin entidad» se cuentan aparte y no compiten por una barra (repartirlos a
   ojo sería inventar); el «total» es EXACTAMENTE `total` (mismo array). */
/* CUÁNTAS SE ENSEÑAN SIN PLEGAR, no cuántas se publican (6-sep-2026, M-DGF-13).
   Hasta hoy `porDepartamento` y `topEntidades` viajaban recortados a 8 y un
   departamento fuera de los 8 solo se alcanzaba por la hoja de filtros, no
   desde el reparto. Ahora la lista de departamentos va COMPLETA (33 como
   máximo: cabe en la caché sin comprar nada) y la de entidades hasta
   `TOPE_ENTIDADES_PULSO`; el pulso pinta las `top` primeras y pliega el resto
   («Ver los N restantes»: lo que hay que VER arriba, lo que hay que TOCAR
   plegado). `entidadesDistintas` sigue diciendo cuántas hay en total. */
const TOP_PULSO = 8;
const TOPE_ENTIDADES_PULSO = 40;
function agregarPulso(procesos, ahora = Date.now(), { fechasCronograma = {}, fechasAdjudicacion = {}, plazoDe = null } = {}) {
  let cierranN = 0, cierranValor = 0, sinDep = 0, sinEntidad = 0, sinPresupuesto = 0;
  const porDep = new Map(), porEnt = new Map();
  for (const l of procesos) {
    const valor = Number(l.precio_base) || 0;
    /* CUÁNTAS NO PUBLICAN PRESUPUESTO (6-sep-2026, M-DGF-03). La excepción de
       arriba —una cuantía ausente suma 0 al dinero— se conserva; lo que faltaba
       era DECIRLO: «$312.000 millones en juego» se leía como suma completa donde
       hay una cota inferior. La regla es la misma que la del dinero (y que
       `sinCuantia` en lib/portada): ausente, ilegible o 0 no suma, luego cuenta
       como «sin presupuesto». La guarda es `> 0`, no `|| 0`: Number(null) === 0. */
    if (!(Number(l.precio_base) > 0)) sinPresupuesto++;
    const dias = l.fecha_cierre ? diasRestantes(l.fecha_cierre, ahora) : null;
    if (dias != null && dias >= 0 && dias <= 7) { cierranN++; cierranValor += valor; }
    const dep = String(l.departamento_entidad || "").trim();
    if (!dep || /^no definido$/i.test(dep)) sinDep++;
    else { const d = porDep.get(dep) || { nombre: dep, n: 0, valor: 0 }; d.n++; d.valor += valor; porDep.set(dep, d); }
    const ent = String(l.entidad || "").trim();
    if (!ent) sinEntidad++;
    else {
      const k = ent.toUpperCase();
      const e = porEnt.get(k) || { nombre: ent, nit: (l.nit_entidad != null && String(l.nit_entidad).trim()) || null, n: 0, valor: 0 };
      e.n++; e.valor += valor; porEnt.set(k, e);
    }
  }
  const orden = (a, b) => b.n - a.n || b.valor - a.valor || a.nombre.localeCompare(b.nombre);
  return {
    total: procesos.length,
    valorTotal: cop(procesos.reduce((a, l) => a + (Number(l.precio_base) || 0), 0)),
    cierranEstaSemana: { n: cierranN, valor: cop(cierranValor) },
    porDepartamento: [...porDep.values()].sort(orden).map((d) => ({ ...d, valor: cop(d.valor) })),
    departamentosDistintos: porDep.size,
    sinDepartamento: sinDep,
    sinPresupuesto,
    topEntidades: [...porEnt.values()].sort(orden).slice(0, TOPE_ENTIDADES_PULSO).map((e) => ({ ...e, valor: cop(e.valor) })),
    entidadesDistintas: porEnt.size,
    sinEntidad,
    // cuántas pinta el pulso sin plegar (no cuántas viajan)
    top: TOP_PULSO,
    topeEntidades: TOPE_ENTIDADES_PULSO,
    /* EL CALENDARIO DE CIERRES (encargo del ingeniero, 31-ago-2026): los mismos
       procesos VIABLES, agrupados por el DÍA en que cierra la entrega de
       ofertas. Va aquí y no en un endpoint propio porque tiene que ser
       exactamente la misma lista que cuenta `total`: un calendario que enseñara
       otros procesos que la pestaña sería un segundo juicio. */
    calendario: calendarioDeCierres(procesos, ahora, { fechasCronograma, fechasAdjudicacion, plazoDe }),
    /* `manifestacion` es el dato más accionable del sistema: son los procesos
       donde hay que avisar HOY que le interesa, y el plazo puede ser de horas.
       Sale de `FiltrosLista.facetas`, la MISMA función que cuenta las facetas
       del listado —una segunda definición de «esta ventana está abierta»
       divergiría a la primera corrección y haría que el pulso y la lista
       discreparan sobre el mismo corpus—. Recibe las fechas del cronograma del
       pliego por la misma razón: sin ellas la ventana calculada taparía la
       fecha REAL que la entidad publicó y que la lista sí usa. */
    ...(() => {
      try {
        const f = FiltrosLista.facetas(procesos, FiltrosLista.crearClasificador({ ahora, fechasCronograma }));
        return { manifestacion: f.manifestacion };
      } catch { return {}; }   // best-effort: el pulso no puede caerse por un reparto
    })(),
  };
}

/* ═══ EL CALENDARIO DE CIERRES (encargo del ingeniero, 31-ago-2026) ═══
   «Un calendario en el que se pueda ver el mes actual, el día en el que
   estamos y cuándo vencen los procesos de este mes, para poder darle clic al
   que le interese.» Lo que necesita para decidir si entra: el objeto, el valor
   total del contrato y dónde queda; y si es selección abreviada de menor
   cuantía, hasta cuándo se puede avisar que le interesa.

   Cinco decisiones que no hay que re-aprender:

   · SE AGRUPA POR EL DÍA PUBLICADO, no por los días que faltan. `fechaCierreISO`
     es la misma lectura del listado (los primeros 10 caracteres de
     `fecha_cierre`, sin pasar por `Date`): convertir la fecha a un objeto la
     movería 5 h y un proceso que cierra a las 03:00 caería la víspera.
   · LA HORA SE LEE LITERAL DEL DATO, y `00:00` NO es una hora. El dataset
     publica timestamps FLOTANTES sin zona (docs/datos.md §7 y MEMORIA.md § «La
     hora Colombia NO es un detalle»), así que `T15:00:00.000` es la hora de
     Colombia que fijó la entidad y se puede enseñar tal cual; una fila sin
     parte horaria, o con la medianoche exacta que deja un timestamp truncado,
     va en `null` — «12:00 a. m.» sería una hora límite inventada, y quien
     llegue a las 11 de la mañana creyendo que le sobra el día pierde el
     proceso. Es la regla R1 aplicada al reloj: «sin dato» ≠ «cero».
   · EL VALOR ES `null` SI NO SE PUBLICÓ, jamás `$0`: el presupuesto oficial es
     la cifra con la que se decide si el contrato interesa.
   · «DÓNDE» ES LA SEDE DE LA ENTIDAD, y se dice así. El dataset NO publica el
     lugar de ejecución (censo de columnas en docs/datos.md §7: solo hay
     `ciudad_entidad` y `departamento_entidad`); llamarlo «lugar de ejecución»
     sería exactamente la inferencia-presentada-como-medición que este
     repositorio lleva media memoria cerrando. En la alcaldía de un municipio
     coinciden casi siempre; en una gobernación o en un ministerio, no.
   · LA MANIFESTACIÓN VIAJA COMPLETA Y SIN TOCAR (`manifestacionDeFila`), con su
     ventana de dos extremos y su nota: es la única redacción del plazo que
     existe y reescribirla aquí la haría divergir a la primera corrección.
     Los procesos SIN fecha de cierre legible no se sitúan en ningún día —se
     cuentan aparte, porque colocarlos «hoy» los inventaría—. */
const OBJETO_MAX = 180;
const HORA_RE = /T(\d{2}):(\d{2})/;
function horaCierreDe(fechaCierre) {
  const m = HORA_RE.exec(String(fechaCierre || ""));
  if (!m) return null;
  const hhmm = `${m[1]}:${m[2]}`;
  return hhmm === "00:00" ? null : hhmm;   // medianoche exacta = hora no publicada, no un plazo
}
function lugarDe(l) {
  const limpio = (v) => { const s = String(v || "").trim(); return !s || /^no definido$/i.test(s) ? null : s; };
  return { ciudad: limpio(l.ciudad_entidad), departamento: limpio(l.departamento_entidad) };
}
/* CUÁNDO ADJUDICAN una fila del calendario (M-DGF-08). Un publicado gana a un
   calculado: la fecha del cronograma del pliego, si se leyó; si no, el cierre
   más la mediana de días hábiles que la entidad tardó en adjudicar (solo con
   la base mínima que el índice publica; `sumarHabiles` es la misma cuenta de
   lib/habiles con la que se midió el plazo); si no hay ninguna, null — el
   calendario dice que no se sabe. Una fecha ilegible del pliego no se toma.

   NI UNA ANTERIOR O IGUAL AL CIERRE VIGENTE (remate B9b-H1, 6-sep-2026 · un
   defecto reproducido): el índice YA rechazaba ese mismo par como
   `no_posterior_al_cierre` («adjudicar el mismo día del cierre o antes no es un
   plazo») y aquí la fecha del pliego se tomaba sin mirar el cierre — hermano
   vivo de la guarda. Pasa de verdad: la entidad prorroga el cierre después de
   que el usuario leyó el pliego (la propia aplicación mide esas prórrogas) y la
   fecha guardada queda atrás. Cuando ocurre no se calla: se cae al histórico si
   lo hay, y la fila lleva `pliego_desfasado` para que la ficha diga que esa
   fecha quedó antes del cierre y hay que verificarla en el cronograma. */
function adjudicacionDeFila(diaCierre, { fechaPliego = null, plazo = null } = {}) {
  const cruda = fechaPliego && /^\d{4}-\d{2}-\d{2}$/.test(String(fechaPliego)) ? String(fechaPliego) : null;
  /* ⚠️ Y TAMPOCO UNA DE UN AÑO QUE NO ES DE ESTE CALENDARIO (13-sep-2026 · un
     defecto reproducido). La guarda de arriba solo miraba hacia ATRÁS: hacia
     DELANTE no había cota ninguna, y `2202-01-01` o `9999-12-31` —el hito se
     extrae del pliego por REGEX de línea, y el dataset trae años imposibles de
     verdad: el `1970` del timestamp nulo, el `2202` documentado— se publicaban
     como `origen: "pliego"` y, por ser un PUBLICADO, desplazaban a la estimación
     por el histórico. Se copia el criterio de la hermana, que ya estaba bien
     hecha: `lib/manifestacion` descarta la fecha del cronograma cuyo año no es
     operable (`anioImposible`) y la hace VIAJAR en `fecha_cronograma_descartada`
     para que el descarte se pueda auditar. Aquí se llama a la MISMA guarda
     —`habiles.fechaOperable`, la que el índice aplica a esta misma fecha en
     `plazoAdjudicacionDe`— y lo descartado viaja en `pliego_fuera_de_calendario`.
     NO SE INVENTA UN TOPE de días: una adjudicación lejana pero dentro del
     calendario es un plazo largo, no un dato corrupto, y el propio índice dejó
     escrito que un tope a los plazos largos sería un umbral inventado. */
  const fueraDeCalendario = cruda != null && !habiles.fechaOperable(cruda);
  const delPliego = fueraDeCalendario ? null : cruda;
  // sin día de cierre no hay con qué comparar: la del pliego es lo único que hay
  const desfasada = delPliego != null && diaCierre != null && delPliego <= String(diaCierre);
  if (delPliego && !desfasada) return { fecha: delPliego, origen: "pliego" };
  /* lo descartado viaja SIEMPRE, con o sin estimación detrás: el usuario ya leyó
     esa fecha en el pliego y tiene que poder ver que no se usó, y por qué */
  const desfase = {
    ...(desfasada ? { pliego_desfasado: delPliego } : {}),
    ...(fueraDeCalendario ? { pliego_fuera_de_calendario: cruda } : {}),
  };
  const descartada = desfasada || fueraDeCalendario;
  if (!diaCierre || !plazo || typeof plazo !== "object") return descartada ? { fecha: null, origen: null, ...desfase } : null;
  const med = plazo.mediana_dias_habiles == null ? null : Number(plazo.mediana_dias_habiles);
  const base = Number(plazo.base), minimo = Number(plazo.min_procesos) || 5;
  if (med == null || !Number.isFinite(med) || med < 0 || !(base >= minimo)) {
    return descartada ? { fecha: null, origen: null, ...desfase } : null;
  }
  return {
    fecha: habiles.sumarHabiles(diaCierre, med),
    origen: "historico",
    dias_habiles: med,
    base,
    adjudicados: plazo.adjudicados == null ? null : Number(plazo.adjudicados),
    ...desfase,
  };
}

function calendarioDeCierres(procesos, ahora = Date.now(), { fechasCronograma = {}, fechasAdjudicacion = {}, plazoDe = null } = {}) {
  const hoy = habiles.hoyColombia(ahora);
  const porDia = new Map();
  let sinFecha = 0;
  for (const l of procesos) {
    const dia = FiltrosLista.fechaCierreISO(l);
    if (!dia) { sinFecha++; continue; }
    const valor = Number(l.precio_base);
    const { ciudad, departamento } = lugarDe(l);
    const objeto = String(l.nombre_del_procedimiento || l.descripci_n_del_procedimiento || "").trim();
    const id = l.id_del_proceso || l._k || null;
    let plazo = null;
    if (typeof plazoDe === "function") { try { plazo = plazoDe(l); } catch { plazo = null; } }
    const fila = {
      id,
      objeto: objeto.length > OBJETO_MAX ? `${objeto.slice(0, OBJETO_MAX)}…` : (objeto || null),
      entidad: String(l.entidad || "").trim() || null,
      valor: Number.isFinite(valor) && valor > 0 ? Math.round(valor) : null,   // R1: sin presupuesto publicado es null, nunca 0
      ciudad, departamento,
      modalidad: FiltrosLista.modalidadDe(l),                                  // el id del filtro; el nombre lo pone public/filtros.js
      hora: horaCierreDe(l.fecha_cierre),
      url: l.urlproceso || null,
      manifestacion: paraCalendario(Manifestacion.manifestacionDeFila(l, hoy, { fechaCronograma: (id && fechasCronograma[id]) || null })),
      // M-DGF-08: cuándo adjudican — pliego > histórico de la entidad > null
      adjudicacion: adjudicacionDeFila(dia, { fechaPliego: (id && fechasAdjudicacion[id]) || null, plazo }),
    };
    const d = porDia.get(dia) || { fecha: dia, n: 0, valor: 0, procesos: [] };
    d.n++;
    if (fila.valor) d.valor += fila.valor;
    d.procesos.push(fila);
    porDia.set(dia, d);
  }
  const dias = [...porDia.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  // dentro de un día, primero lo más caro: es lo que decide si vale la pena mirar
  for (const d of dias) d.procesos.sort((a, b) => (b.valor || 0) - (a.valor || 0));
  return {
    hoy,
    dias: dias.map((d) => ({ ...d, valor: d.valor || null })),   // un día sin ningún presupuesto publicado no vale $0
    sinFechaCierre: sinFecha,
    total: procesos.length,
    /* LA CITA DE LA NORMA VIAJA UNA VEZ, no pegada a cada proceso: es la misma
       cadena de 450 caracteres para todos y repetirla por fila engordaba el
       cuerpo cacheado sin añadir un solo dato. */
    norma: Manifestacion.NORMA,
  };
}

/* LA MANIFESTACIÓN, RECORTADA A LO QUE EL CALENDARIO PINTA — y ni un campo
   más. Con el corpus real del ingeniero (264 procesos viables, 114 de menor
   cuantía) el objeto completo pesaba 211 KB, y la mayor parte eran los veinte
   campos de auditoría y la cita de la norma REPETIDA en cada fila. Se conservan
   los siete que deciden lo que se lee en pantalla, y entre ellos `nota`: es la
   única redacción del plazo que existe en el proyecto —la que la doctrina de
   Motavita dejó escrita— y volver a redactarla en el navegador la haría
   divergir a la primera corrección. La cita de la norma viaja una vez, arriba.
   Los campos de auditoría (`fecha_cronograma_descartada`, `origen`,
   `habiles_hasta_el_techo`…) siguen viajando en el listado, que es donde se
   audita un proceso. */
function paraCalendario(m) {
  if (!m) return null;
  return {
    aplica: true,                                       // misma guarda que usa la tarjeta del listado
    estado: m.estado,                                   // abierta | por_confirmar | pudo_vencer | vencida | sin_fecha | por_abrir
    /* la señal publicada de SECOP II (fase × estado), que el calendario ya
       sabía leer y esta lista blanca no dejaba pasar (22-sep-2026) */
    secop_recibia: m.secop_recibia, secop_fecha_legible: m.secop_fecha_legible,
    secop_posicion: m.secop_posicion, secop_fase: m.secop_fase, secop_en_sorteo: m.secop_en_sorteo, contradiccion: m.contradiccion,
    secop_observaciones_cerradas: m.secop_observaciones_cerradas,
    origen_vencimiento: m.origen_vencimiento,          // "cronograma" | "fase_secop" | null
    confirmada: m.confirmada,                           // la fecha viene del cronograma del pliego
    fecha_limite_legible: m.fecha_limite_legible,       // solo con `confirmada`
    hora_limite_legible: m.hora_limite_legible,         // solo si el pliego publicó la hora de corte
    puede_cerrar_desde_legible: m.puede_cerrar_desde_legible,
    vence_a_mas_tardar_legible: m.vence_a_mas_tardar_legible,
    quedan_habiles: m.quedan_habiles,                   // null sin fecha confirmada: un contador es una afirmación
    dias_calendario: m.dias_calendario,
    plazo_maximo_habiles: m.plazo_maximo_habiles,       // el techo legal, para que ninguna pantalla lo cablee
    nota: m.nota,
  };
}

function resumenPerfil(perfilVivo, derivado) {
  return {
    nombre: perfilVivo.nombre || null,
    patrimonio: perfilVivo.patrimonio ?? null,
    /* LA K SOLO EXISTE FRENTE A UN PRESUPUESTO (13-sep-2026). Aquí se publicaba
       `crp(perfilVivo, 0)`, que NO es la capacidad: es el TECHO. Sin presupuesto
       `lib/capacidad.factorE` se va al mejor escalón («sin presupuesto no hay
       ratio que exigir»), así que la cifra salía POR ENCIMA del mayor contrato
       que de verdad pasa la puerta P2 —medido ejecutando `p2K`: +12,9 % en
       helder, +50,0 % en prodiac— y esta es la PRIMERA cifra que ve alguien que
       acaba de subir su RUP. `lib/puertas.js:p2K`, `lib/consorcio.js` y
       `handlers/perfil/pulso.js` ya se guardaban de esto; esta era una de las dos
       hermanas que quedaban vivas (la otra, la carga de RUP). No hay fórmula que escribir: sin licitación elegida la
       capacidad viaja en null CON SU MOTIVO —la redacción única de
       lib/consorcio.js— para que la pantalla diga por qué está vacía en vez de
       enseñar un hueco mudo. El par de nombres es el MISMO que ya publica el
       simulador de consorcio (`capacidadContratacion` / `capacidadMotivo`): dos
       nombres distintos para lo mismo divergirían a la primera corrección. */
    capacidadContratacion: null,
    capacidadMotivo: MOTIVO_CAPACIDAD_SIN_PRESUPUESTO,
    experiencia_smmlv: perfilVivo.expSMMLV ?? null,
    familias: derivado.familias,
    clases: derivado.clases.length,
  };
}

const COMO_LEERLO = {
  total: "Licitaciones ABIERTAS hoy en el corpus de SECOP II que pasan el objeto (sus códigos de obra), la capacidad "
    + "de contratación (si se pudo calcular) y la caja (patrimonio ≥ 20 % de lo que habría que financiar). Es el mismo "
    + "número que sirve el listado con este perfil.",
  conCapacidadSuficiente: "De esas, las que le quedan holgadas: el patrimonio cubre el doble de lo que habría que financiar "
    + "y, si la capacidad K se pudo calcular, el proceso consume como mucho la mitad. Con la K sin dato manda solo la caja.",
  valorTotal: "Suma de los presupuestos oficiales publicados de esas licitaciones (COP).",
  muestra: `${MUESTRA_N} licitaciones reales y abiertas, las que cierran antes.`,
  origen: "texto = RUP leído del PDF en su navegador · ocr = leído de un escaneo o foto (confírmelo) · manual = tres datos.",
  confianza: "alta = certificado leído completo · media = faltó algún indicador (la capacidad K queda sin dato) o perfil aproximado · baja = OCR.",
  documento: "El documento no se guarda: ni el PDF, ni el texto, ni las imágenes. Solo el perfil derivado (45 días) y este resultado (24 h).",
};

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const metodo = String(req.method || "GET").toUpperCase();
  if (metodo !== "POST") {
    /* Un GET no analiza nada, pero sí SIRVE lo que el navegador necesita para
       pintar el formulario de tres datos: las doce actividades (una sola lista,
       la del servidor) y cómo llamar. 200 porque es una lectura sin efectos. */
    res.setHeader("Allow", "GET, POST");
    return res.status(200).json({
      ok: true,
      analizado: false,
      mensaje: "El diagnóstico se hace por POST. Este GET solo enseña las actividades y el contrato.",
      como_hacerlo: {
        texto: "POST {texto} · el texto del RUP extraído por pdf.js en el navegador",
        imagenes: "POST {imagenes_base64:[{base64,mime}]} · páginas de un escaneo o fotos → OCR (confirmar después)",
        manual: `POST {manual:{patrimonio, mayorContrato, unidad:"COP"|"SMMLV", actividad}} · actividades: ${ACTIVIDADES.map((a) => a.id).join(" | ")}`,
      },
      actividades: ACTIVIDADES.map((a) => ({ id: a.id, etiqueta: a.etiqueta })),
    });
  }
  if (!hayCredenciales()) return res.status(503).json({ ok: false, error: "Faltan credenciales de Upstash Redis en el despliegue." });

  /* CUOTA POR CONEXIÓN, ANTES DE LEER EL CUERPO (M-SEG-07, 6-sep-2026). Es una de
     las dos altas públicas: sin este freno, una serie de altas desde una misma
     conexión desaloja a los 300 visitantes que ya subieron su certificado y gasta
     el reconocimiento de imágenes de pago. Va delante de `leerCuerpo` a propósito:
     quien está fuera de cuota no consigue que el servidor acepte 6 MB. El 429 dice
     que los datos SÍ llegaron y cuándo volver; la regla vive una sola vez en
     lib/perfil_dinamico y la comparte la carga de RUP en PDF. */
  const redis = crearRedis({});
  const guarda = await guardaDeAltaPublica(redis, req, req.query || {});
  if (!guarda.permitido) return res.status(guarda.status).json(guarda.cuerpo429);

  const cuerpo = await leerCuerpo(req, { maxBytes: MAX_BYTES });
  if (!cuerpo.ok) return res.status(cuerpo.status).json({ ok: false, error: cuerpo.error });
  const datos = cuerpo.datos || {};
  const ahora = Date.now();

  /* ── 1 · de dónde sale el perfil ─────────────────────────────────────── */
  let origen = null, confianza = null, config = null, advertencias = [], camposNoLeidos = [], extra = {};

  if (datos.manual && typeof datos.manual === "object") {
    const m = configDesdeManual(datos.manual);
    if (!m.ok) return res.status(400).json({ ok: false, error: m.error, campos: m.campos, actividades: ACTIVIDADES.map((a) => ({ id: a.id, etiqueta: a.etiqueta })) });
    origen = "manual"; confianza = "media"; config = m.config; advertencias = m.advertencias;
    camposNoLeidos = ["liquidez", "endeudamiento", "cobertura_intereses", "utilidad_operacional"];
    extra = { actividad: { id: m.actividad.id, etiqueta: m.actividad.etiqueta }, familias: m.familias };
  } else {
    let texto = typeof datos.texto === "string" ? datos.texto : (typeof datos.texto_extraido === "string" ? datos.texto_extraido : "");
    let origenDeclarado = String(datos.origen || "texto").toLowerCase() === "ocr" ? "ocr" : "texto";
    const imagenes = Array.isArray(datos.imagenes_base64) ? datos.imagenes_base64 : [];

    if (!texto.trim() && imagenes.length) {
      /* ── OCR: respaldo para escaneos y fotos. Se devuelve lo leído SIN crear
         nada: la confianza es baja y la persona confirma (o corrige) antes. ── */
      const { ocrPaginas, hayClaveOcr } = require("../../apu_ocr.js");
      if (!hayClaveOcr()) {
        return res.status(200).json({
          ok: true, origen: "ocr", leido: false, ocr_disponible: false,
          siguiente: "manual",
          mensaje: "El reconocimiento de imágenes no está configurado en este despliegue. Con tres datos le muestro lo mismo.",
          camposNoLeidos: ["patrimonio", "mayorContrato", "actividad"], como_leerlo: COMO_LEERLO,
        });
      }
      const ocr = await ocrPaginas(imagenes, {});
      if (!ocr.ok) {
        return res.status(200).json({
          ok: true, origen: "ocr", leido: false, ocr_disponible: true, siguiente: "manual",
          mensaje: `No se pudo reconocer el documento (${ocr.error}). Con tres datos le muestro lo mismo.`,
          camposNoLeidos: ["patrimonio", "mayorContrato", "actividad"], como_leerlo: COMO_LEERLO,
        });
      }
      const ext = extraerRupDeTexto(ocr.texto);
      return res.status(200).json({
        ok: true, origen: "ocr", confianza: "baja", leido: !!ext.ok,
        requiere_confirmacion: true, siguiente: ext.ok ? "confirmar" : "manual",
        texto_ocr: ocr.texto,   // viaja de vuelta al navegador para la confirmación; NO se guarda
        paginas_leidas: ocr.paginas_leidas, truncado: ocr.truncado,
        leido_detalle: ext.ok ? {
          nombre: ext.config.nombre, codigos_unspsc: ext.config.unspsc.length,
          patrimonio: ext.config.indicadores.patrimonio, experiencia_smmlv: ext.config.experiencia_smmlv,
          faltan: ext.faltan,
        } : null,
        mensaje: ext.ok
          ? "Leímos el documento con reconocimiento de imágenes, que se equivoca a veces: revise estos datos y confírmelos."
          : `Con reconocimiento de imágenes no se pudo entender el certificado${ext.diagnostico ? "" : ""}. Con tres datos le muestro lo mismo.`,
        camposNoLeidos: ext.ok ? ext.faltan.map((f) => f.campo) : ["patrimonio", "mayorContrato", "actividad"],
        como_leerlo: COMO_LEERLO,
      });
    }

    if (!texto.trim()) {
      return res.status(400).json({
        ok: false, error: "Falta el contenido: mande «texto» (RUP leído en el navegador), «imagenes_base64» (escaneo) o «manual» (tres datos).",
        actividades: ACTIVIDADES.map((a) => ({ id: a.id, etiqueta: a.etiqueta })),
      });
    }

    const ext = extraerRupDeTexto(texto);
    if (!ext.ok) {
      // «no lo pude leer» es un RESULTADO con salida (los tres datos), no un 4xx
      return res.status(200).json({
        ok: true, origen: origenDeclarado, leido: false, siguiente: "manual",
        mensaje: "No pudimos leer su documento automáticamente. Dígame tres datos y le muestro lo mismo en 30 segundos.",
        detalle: ext.error, camposNoLeidos: ["patrimonio", "mayorContrato", "actividad"], como_leerlo: COMO_LEERLO,
      });
    }
    /* completar SOLO lo que el servidor declaró faltante o el patrimonio/experiencia (los dos que decide la persona) */
    const completar = datos.completar && typeof datos.completar === "object" ? datos.completar : {};
    for (const [campo, valor] of Object.entries(completar)) {
      if (!COMPLETABLES.has(campo)) continue;
      const n = Number(valor);
      if (!Number.isFinite(n) || n <= 0) continue;   // un 0 no es un dato
      if (campo === "experiencia_smmlv") {
        /* la casilla acepta el contrato en salarios mínimos o en pesos: por encima de 100.000 no pueden
           ser salarios. Lo convierte el servidor, que sabe el salario de hoy (lib/salario_minimo) */
        const enSalarios = n > 100000 ? enSalariosDeHoy(n) : n;
        ext.config.experiencia_smmlv = enSalarios;
        ext.config.tope_smmlv = Math.ceil(enSalarios * 2);
      } else if (campo === "endeudamiento") {
        ext.config.indicadores.endeudamiento = n > 1 ? Math.round((n / 100) * 10000) / 10000 : n;
      } else if (campo === "liquidez") {
        ext.config.indicadores.liquidez = n;
      } else {
        ext.config.indicadores[campo] = Math.round(n);
      }
    }
    // qué sigue faltando de lo que el extractor considera pedible
    const faltanAhora = (ext.faltan || []).filter((f) => (
      (f.campo === "experiencia_smmlv" ? ext.config.experiencia_smmlv : ext.config.indicadores[f.campo]) == null
    ));
    camposNoLeidos = faltanAhora.map((f) => f.campo);
    /* Lo único IMPRESCINDIBLE es el patrimonio (puerta de caja). Sin él se pide
       ESE campo y nada más — no el formulario entero otra vez. */
    /* si el extractor descartó la cifra por estar partida en el salto de línea
       (lib/rup_pdf, `faltan[].motivo`), el formulario dice POR QUÉ la pide:
       el certificado sí la trae y sin el motivo parecería un fallo mudo */
    const motivoDe = (campo) => { const f = faltanAhora.find((x) => x.campo === campo); return f && f.motivo ? { motivo: f.motivo } : {}; };
    if (ext.config.indicadores.patrimonio == null) {
      return res.status(200).json({
        ok: true, origen: origenDeclarado, leido: true, siguiente: "completar",
        necesita: [{ campo: "patrimonio", etiqueta: "¿Cuánto es el patrimonio de su empresa? (pesos)", ...motivoDe("patrimonio") }],
        leido_detalle: { nombre: ext.config.nombre, codigos_unspsc: ext.config.unspsc.length, experiencia_smmlv: ext.config.experiencia_smmlv },
        camposNoLeidos, advertencias: ext.advertencias, como_leerlo: COMO_LEERLO,
        mensaje: "Leímos su certificado. Solo falta un dato para poder decirle cuántas licitaciones puede financiar.",
      });
    }
    // sin experiencia leída no hay tope: se deja SIN tope (no se inventa) y se avisa
    if (ext.config.experiencia_smmlv == null) {
      // el esquema exige experiencia > 0: se pide junto con nada más si de verdad falta
      return res.status(200).json({
        ok: true, origen: origenDeclarado, leido: true, siguiente: "completar",
        necesita: [{ campo: "experiencia_smmlv", etiqueta: "¿Cuál es el contrato más grande que ha ejecutado? (en salarios mínimos, o escríbalo en pesos)", ...motivoDe("experiencia_smmlv") }],
        leido_detalle: { nombre: ext.config.nombre, codigos_unspsc: ext.config.unspsc.length, patrimonio: ext.config.indicadores.patrimonio },
        camposNoLeidos, advertencias: ext.advertencias, como_leerlo: COMO_LEERLO,
        mensaje: "Leímos su certificado. Solo falta un dato para fijar hasta qué cuantía buscar.",
      });
    }
    origen = origenDeclarado;
    confianza = origenDeclarado === "ocr" ? "baja" : (camposNoLeidos.length ? "media" : "alta");
    config = ext.config; advertencias = ext.advertencias || [];
    extra = { vigencia: ext.vigencia || null, k_declarada_smmlv: ext.k_declarada_smmlv ?? null };
  }

  /* ── 2 · caché del RESULTADO por hash del contenido (24 h) ─────────────── */
  const hash = hashDe({ origen, config });
  try {
    const cacheado = await redis.get(CLAVE_CACHE(hash));
    if (cacheado) {
      const obj = typeof cacheado === "string" ? JSON.parse(cacheado) : cacheado;
      /* el resultado cacheado apunta a un perfil `rup_…`: si ese perfil ya no
         existe (lo borraron desde Mi empresa), servirlo mandaría a un «Ver las
         47» que responde «perfil caducado» — se recalcula y se recrea */
      const vive = obj && obj.ok && obj.perfil_id
        ? await redis.exists(CLAVES.configPerfilDinamico(obj.perfil_id)) : 0;
      if (obj && obj.ok && Number(vive) > 0) return res.status(200).json({ ...obj, cache: true });
    }
  } catch { /* la caché es un ahorro, no un requisito */ }

  /* ── 3 · perfil dinámico (misma vía que la carga por PDF) ───────────────── */
  const v = validarPerfilDinamico("rup", config, { aproximado: origen === "manual" || camposNoLeidos.length > 0 });
  if (!v.ok) {
    return res.status(200).json({
      ok: true, origen, leido: true, siguiente: "manual",
      mensaje: "Un dato del certificado no pasa la validación. Con tres datos le muestro lo mismo.",
      detalle: v.errores.slice(0, 3), camposNoLeidos: ["patrimonio", "mayorContrato", "actividad"], como_leerlo: COMO_LEERLO,
    });
  }
  const creado = await crearPerfilDinamico(redis, { perfil: v.perfil, meta: { origen: `entrada:${origen}`, confianza, ...extra } });
  if (!creado.ok) return res.status(creado.status).json({ ok: false, error: creado.error });

  /* ── 4 · contar con la misma cascada y las mismas puertas del listado ───── */
  let conteo;
  try {
    conteo = await contarOportunidades(redis, creado.id, creado.perfil, ahora);
  } catch (e) {
    return res.status(502).json({ ok: false, error: `Perfil creado (${creado.id}) pero no se pudo contar: ${e.message}`, perfil_id: creado.id });
  }

  const respuesta = {
    ok: true,
    origen, confianza,
    perfil_id: creado.id,
    url_dashboard: `/?perfil=${creado.id}`,
    perfil: resumenPerfil(creado.perfil, creado.derivado),
    oportunidades: {
      total: conteo.total, valorTotal: conteo.valorTotal, conCapacidadSuficiente: conteo.conCapacidadSuficiente,
      muestra: conteo.muestra, visibles_antes_de_puertas: conteo.visibles, corpus_vacio: conteo.corpus_vacio,
      // el pulso en cifras de la pantalla de resultado (cierran esta semana, dónde, quién)
      agregados: conteo.agregados || null,
      ocultosPorFiltroDefecto: conteo.ocultosPorFiltroDefecto == null ? 0 : conteo.ocultosPorFiltroDefecto,
    },
    camposNoLeidos,
    advertencias: [...(v.advertencias || []).map((a) => (typeof a === "string" ? a : a.mensaje || JSON.stringify(a))), ...advertencias],
    ...extra,
    generado: new Date(ahora).toISOString(),
    como_leerlo: COMO_LEERLO,
  };
  try { await redis.set(CLAVE_CACHE(hash), JSON.stringify(respuesta), { ex: CACHE_TTL_SEG }); } catch { /* opcional */ }
  return res.status(200).json(respuesta);
};

module.exports.CLAVE_CACHE = CLAVE_CACHE;
// el simulador de consorcio (Fase 10) cuenta con la MISMA función: dos cuentas divergirían
module.exports.contarOportunidades = contarOportunidades;
module.exports.CACHE_TTL_SEG = CACHE_TTL_SEG;
module.exports.agregarPulso = agregarPulso;
module.exports.calendarioDeCierres = calendarioDeCierres;
module.exports.adjudicacionDeFila = adjudicacionDeFila;
/* se exporta para que la cerradura EJECUTE la función real (el patrón de
   `adjudicacionDeFila` y `calendarioDeCierres`): una regla escrita no es una
   cerradura, y comprobar por regex que una función se llama no prueba lo que
   publica. */
module.exports.resumenPerfil = resumenPerfil;
module.exports.filtrarPorDefecto = filtrarPorDefecto;
module.exports.TOP_PULSO = TOP_PULSO;
module.exports.TOPE_ENTIDADES_PULSO = TOPE_ENTIDADES_PULSO;
