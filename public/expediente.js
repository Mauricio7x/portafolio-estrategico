/* public/expediente.js · EL EXPEDIENTE DE UN PROCESO (encargo del dueño, 7-sep-2026)
   ─────────────────────────────────────────────────────────────────────────────
   «Se ve muy feo el diseño, se siente barato, se siente una programación
   simple… la idea es que sea como un EXPEDIENTE: que puedas entrar al proceso y
   poder cargar información, organizar toda la información de la contratación,
   todos los documentos que necesitan; que se vea caro, bien producido, que cada
   uno de los pasos fueron probados y pensados en el usuario final.»

   Hasta hoy no había dónde ENTRAR: la pestaña aplanaba todo en una lista de
   tarjetas con tres niveles de pliegue, ocho fondos de color y la cifra con la
   que se fija un precio metida en una línea gris de 12 px. Este módulo pinta la
   pantalla que faltaba: el expediente de UN proceso.

   ═══ DE DÓNDE SALE LA FORMA (no es gusto: es el expediente que ya existe) ═══
   El expediente electrónico está normado, y su pieza central no son los
   archivos: es el ÍNDICE. En Colombia el Archivo General (Acuerdo 003 de 2015)
   y el formato de índice electrónico que publica la Rama Judicial fijan una
   tabla con folio consecutivo —número, nombre, fecha, páginas, formato, tamaño,
   origen y observaciones— ordenada cronológicamente. Esa tabla es exactamente
   la lista de documentos que hacía falta, y copiarla es lo que hace que la
   pantalla se sienta oficial sin inventar nada. El corte «de la entidad» /
   «suyos» es el mismo que hacen los tableros de licitación que atienden a este
   usuario.

   ═══ LAS SEIS DECISIONES QUE NO HAY QUE RE-APRENDER ═══

   1. EL EXPEDIENTE ES EL ÍNDICE, NO LOS BYTES. La aplicación NO se queda con el
      archivo: una función de Vercel corta en 4,5 MB y un pliego de obra pesa
      más. Se guarda el REGISTRO (qué es, en qué estado está, cuándo vence, cómo
      se llamaba, cuántas páginas tenía) y el TEXTO que se le pudo leer, que es
      lo que la aplicación sabe usar. **Y se le dice al usuario, en la pantalla,
      no en una nota al pie**: prometer un archivador que no existe sería la
      peor clase de mentira de este producto.
   2. UNA COSA GRANDE POR PANTALLA. El nombre del proceso, en el serif del
      sistema. Las cifras, jamás en serif y siempre tabulares.
   3. TRES COLORES Y UN SOLO RELLENO. La tinta, el acento y un semántico por
      elemento; el único fondo de color de la pantalla es la cuenta atrás del
      cierre a tres días o menos. El estado va como punto + palabra sobre
      superficie neutra. Cuando todo es de color, nada resalta.
   4. NINGUNA SECCIÓN A MÁS DE UN GESTO. La navegación interna sustituye a los
      pliegues anidados, y usa `aria-current`, nunca `role="tab"`: la aplicación
      ya tiene dos barras de pestañas y una tercera mentiría sobre lo que es.
   5. AQUÍ NO SE CALCULA NI UN DÍA NI UNA CIFRA. Todo —hitos, plazos, requisitos,
      la guía— llega resuelto del servidor. Este módulo ordena y pinta.
   6. LOS TIPOS DE DOCUMENTO NO SE INVENTAN. Los de la entidad son los que
      `lib/documentos_proceso` ya clasifica; los suyos son los requisitos que
      `lib/guia_proceso` ya sabe pedir para ESE proceso, más «otro documento»
      con el nombre que el usuario le ponga. Una taxonomía inventada nombraría
      papeles que nadie pidió.

   Expone `window.Expediente`; también sirve en Node (las pruebas lo requieren). */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === "object" && module.exports) module.exports = api;
  else raiz.Expediente = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const miles = (n) => Number(n || 0).toLocaleString("es-CO", { maximumFractionDigits: 0 });

  /* Solo http/https. `esc()` impide salir del atributo pero NO valida el
     ESQUEMA, y `urlproceso` la escribe QUIEN PUBLICA en SECOP II: un
     `javascript:…` ahí sería un XSS de un clic en el origen de la aplicación,
     donde viven la sesión y el perfil guardado. Sin esquema válido no se pinta
     el enlace: la ausencia no se rellena. Vive duplicada en app.js y
     portada.js porque son módulos de navegador independientes; la suite las
     EXTRAE del fuente —las tres— y las corre contra la misma batería, que es
     el censo que impide que una diverja. */
  const urlSegura = (u) => (/^https?:\/\//i.test(String(u ?? "").trim()) ? String(u).trim() : null);

  /* EL ENLACE AL PROCESO EN SECOP II. Dos orígenes y un orden que no es
     arbitrario: primero el de la guía, que sale de la fila VIVA del corpus, y
     si el proceso ya no está ahí, el de la foto que se guardó el día que el
     usuario lo guardó. Un dato PUBLICADO gana a uno viejo; ninguno de los dos
     se inventa a partir del id. */
  function enlaceSecop(p) {
    const o = (p && p.guia && p.guia.obra) || null;   // `guia.obra.enlace_secop`, no `guia.enlace_secop`
    const pr = (p && p.proceso) || {};
    return urlSegura((o && o.enlace_secop) || pr.url || null);
  }

  /* Los dos módulos vecinos se resuelven DIFERIDO, dentro de la función: un
     global en el nivel superior se evaluaría al cargar el archivo. */
  function raizCalendario() {
    if (typeof window !== "undefined" && window.Calendario) return window.Calendario;
    try { return require("./calendario.js"); } catch { return null; }
  }
  function raizCasillero() {
    if (typeof window !== "undefined" && window.Casillero) return window.Casillero;
    try { return require("./casillero.js"); } catch { return null; }
  }
  function raizGlosario() {
    if (typeof window !== "undefined" && window.Glosario) return window.Glosario;
    try { return require("./glosario.js"); } catch { return null; }
  }
  /* El nombre del proceso llega GRITADO de SECOP II casi siempre. No se
     reescribe (rompería siglas y códigos de abscisa); se marca para que el CSS
     le dé el interletraje que pide una versal. Si el glosario no cargó, se
     pinta como hasta hoy: esto es vestido, nunca dato. */
  function claseDeCaja(t) { const G = raizGlosario(); return G && G.claseDeCaja ? G.claseDeCaja(t) : ""; }

  /* ══════════════════════ LAS SECCIONES DEL EXPEDIENTE ══════════════════════
     El orden es el del trabajo: primero qué es y qué hay que hacer, después los
     papeles, después lo que el pliego exige, después las fechas, y al final lo
     que solo importa cuando ya cerró. */
  const SECCIONES = Object.freeze([
    Object.freeze({ id: "resumen", etiqueta: "Resumen" }),
    Object.freeze({ id: "entregar", etiqueta: "Lo que tiene que entregar" }),
    Object.freeze({ id: "documentos", etiqueta: "Documentos" }),
    Object.freeze({ id: "exige", etiqueta: "Lo que exige" }),
    /* el resultado de Precios para ESTE proceso (10-nov-2026, lo pidió el dueño sobre la maqueta): después de lo que
       exige el pliego y antes de las fechas, que es el orden del trabajo */
    Object.freeze({ id: "precio", etiqueta: "Su precio" }),
    Object.freeze({ id: "fechas", etiqueta: "Fechas" }),
    Object.freeze({ id: "cuaderno", etiqueta: "Cuaderno" }),
    Object.freeze({ id: "competencia", etiqueta: "Quiénes se presentaron" }),
  ]);
  const seccionValida = (s) => (SECCIONES.some((x) => x.id === s) ? s : "resumen");

  /* ══════════════════════ LA CABECERA ══════════════════════ */

  /* La cifra de la cabecera va EXACTA (23-sep-2026) y a menos de 640 px le toca
     un tercio de la fila: «$ 1.598.000» no cabe en 96 px y, como `overflow-wrap`
     se hereda de la pestaña, el navegador la partía donde se salía, a mitad de
     un grupo de miles («1.598.0» / «00», que se lee como un decimal; medido en
     Chromium a 390 px). Es el mismo remedio de la ganancia de la tarjeta
     (app.js, `cifraPartible`): se le ofrece dónde partir DESPUÉS de cada punto
     de miles, y baja de línea por grupos enteros. `<wbr>` no pinta nada ni
     cambia lo que se copia. Recibe el valor SIN escapar y lo escapa aquí. */
  const cifraPartible = (valor) => esc(valor).replace(/\./g, ".<wbr>");

  /* Las cifras de la cabecera son SIEMPRE las mismas tres, en el mismo sitio:
     con cuánto se compite, cuánto falta y cómo va su papeleo. Una cifra que
     cambia de sitio según el proceso obliga a buscarla cada vez. Sin dato se
     dice; nunca un cero que parezca una medición. */
  function cifrasDe(p) {
    const K = raizCasillero();
    const pr = p.proceso || {};
    const dinero = K ? K.presupuestoDelProceso(pr.presupuesto_cop) : { texto: "—", titulo: "" };
    const dr = p.documentos_resumen || {};
    const er = p.entregar && p.entregar.resumen ? p.entregar.resumen : null;
    const cierre = p.cerrado === true ? { valor: "Cerró", rotulo: "Entrega de la oferta", urgente: false }
      : p.dias_para_cierre == null ? { valor: "Sin fecha", rotulo: "Entrega de la oferta", urgente: false }
        : p.dias_para_cierre === 0 ? { valor: "Hoy", rotulo: "Entrega de la oferta", urgente: true }
          : p.dias_para_cierre === 1 ? { valor: "Mañana", rotulo: "Entrega de la oferta", urgente: true }
            : { valor: `${miles(p.dias_para_cierre)} días`, rotulo: "Para entregar la oferta", urgente: p.dias_para_cierre <= 3 };
    return [
      { valor: dinero.texto, rotulo: "Presupuesto oficial", titulo: dinero.titulo, urgente: false },
      { ...cierre, titulo: pr.fecha_cierre ? String(pr.fecha_cierre).slice(0, 10) : "" },
      /* con la lista de lo que hay que entregar armada, la cifra es la suya: «N de M listos», donde un «listo» que vence
         antes del cierre no cuenta (la palabra dice lo mismo que el color) */
      er && er.cuentan
        ? { valor: `${miles(er.listos)} de ${miles(er.cuentan)}`, rotulo: "Listos para entregar", titulo: "Lo que tiene que entregar que ya marcó como listo", urgente: !!er.con_problema_de_fecha }
      : dr.cuentan
        ? { valor: `${miles(dr.listos)} de ${miles(dr.cuentan)}`, rotulo: "Papeles listos", titulo: "Los documentos que marcó como listos", urgente: !!(dr.vencidos || dr.vencen_antes_del_cierre) }
        : { valor: "Sin abrir", rotulo: "Su papeleo", titulo: "Todavía no ha registrado ningún documento en este expediente", urgente: false },
      ...(p.precio === undefined ? [] : [cifraSuPrecio(p.precio, K)]),
    ];
  }
  /* LA CUARTA CIFRA, «SU PRECIO» (10-nov-2026): el TOTAL que el usuario guardó en Precios para este proceso, con el
     mismo formato que el presupuesto. Solo en el expediente (la lista no lo trae: `p.precio` undefined y la cabecera
     sigue con tres). Sin borrador dice «Sin calcular»; si no se pudo leer, lo dice; NUNCA $0. */
  function cifraSuPrecio(pc, K) {
    const rotulo = "Su precio";
    if (!pc || pc.estado === "no_se_leyo") return { valor: "No se pudo leer", rotulo, titulo: "Esta vez no se pudieron leer sus análisis de precios: vuelva a abrir el proceso", urgente: false };
    // `en_precios` (administración por tiempo): el total guardado es suyo y vale; lo que no se repite aquí es el veredicto
    if (pc.estado !== "calculado" && pc.estado !== "en_precios") return { valor: "Sin calcular", rotulo, titulo: "Todavía no ha calculado su precio para este proceso en Precios", urgente: false };
    if (pc.su_precio == null) return { valor: "Sin total", rotulo, titulo: "Su análisis de precios no guardó el total: ábralo en Precios y guárdelo otra vez", urgente: false };
    const txt = K ? K.presupuestoDelProceso(pc.su_precio).texto : `$ ${miles(pc.su_precio)}`;
    return { valor: txt, rotulo, titulo: "El precio final de su análisis de precios guardado en Precios", urgente: false };
  }

  /* EL PRESUPUESTO DEL PLIEGO FRENTE AL DE SECOP II (Fase 2, 17-oct-2026): debajo de la cifra que publica SECOP II,
     a la vista, porque es lo que cambia la oferta (la guía lo trae primero en lo_que_dicen, pero plegado). Solo
     «Riesgo» o «Confírmelo»: un dato informativo no ocupa la cabecera. */
  function htmlAvisoPresupuesto(p) {
    const h = ((p.guia && p.guia.lo_que_dicen) || []).find((x) => x && x.clave === "presupuesto_pliego" && (x.estado === "riesgo" || x.estado === "revisar"));
    if (!h) return "";
    return `<p class="exp-aviso-presupuesto" role="note"><strong>${esc(h.titulo)}.</strong> ${esc(h.texto)}${h.pagina != null ? ` <span class="exp-aviso-fuente">${esc(h.documento || "Pliego")}, pág. ${esc(h.pagina)}.</span>` : ""}</p>`;
  }

  /* QUITAR UN PROCESO DE MIS PROCESOS, TEMPORAL (5-nov-2026, encargo del dueño: «solo habilitar esa función temporalmente,
     luego quitarla»). El servidor siempre lo admitió (DELETE de op=seguimiento); lo que se habilita es el botón. Para
     retirarlo: poner esto en false (la suite lo dice) y cerrar el PENDIENTE de la memoria. */
  const QUITAR_PROCESOS_TEMPORAL = true;
  /* ══ EL EXPEDIENTE CON SU BARRA (10-nov-2026, decisión del dueño sobre su maqueta de Mis procesos) ══
     La cabecera entrega DOS piezas que la hoja acomoda: la BARRA (`#exp-barra`: las secciones y, al pie, «Este
     proceso» con la carpeta, el número, SECOP II, las descargas y quitar) y la CABECERA de lo que hay que ver (el
     nombre, la etapa, con quién se presenta —cambia el veredicto— y las cuatro cifras). En el computador la barra va a
     la izquierda; en el teléfono es el mismo panel lateral de Mi empresa y Licitaciones (app.js, `panelLateral`), que
     abre el botón de arriba. Nada se quitó: la carpeta, el número, SECOP II y «Quitar» se movieron a «Este proceso»,
     y «Quitar» sale UNA vez (antes salía arriba y en el pie de Resumen). */
  function htmlCabecera(p, { estados = {}, seccion = "resumen", conteos = {}, carpetas = [], consorcios = [], perfilActual = null } = {}) {
    const pr = p.proceso || {};
    const etapa = estados[p.estado] || p.estado_etiqueta || "";
    const cifras = cifrasDe(p);
    const opciones = Object.keys(estados).length ? Object.entries(estados) : [];
    const secop = enlaceSecop(p);
    const actual = SECCIONES.find((s) => s.id === seccion) || SECCIONES[0];
    const barra = `<nav id="exp-barra" class="exp-barra" aria-label="Secciones del expediente">
      <div class="exp-barra-cab"><p class="exp-barra-t">${esc(pr.nombre || p.id)}</p>
        <button type="button" class="exp-cerrar" aria-label="Cerrar las secciones"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <div class="exp-secciones">
        ${SECCIONES.map((s) => `<button type="button" class="exp-seccion-btn" data-exp-seccion="${esc(s.id)}"${seccion === s.id ? ' aria-current="page"' : ""}><span>${esc(s.etiqueta)}</span>${conteos[s.id] ? `<span class="exp-seccion-n">${miles(conteos[s.id])}</span>` : ""}</button>`).join("")}
      </div>
      <div class="exp-este">
        <p class="exp-este-t">Este proceso</p>
        <label class="cas-carpeta-sel"><span class="cas-carpeta-rotulo">Carpeta</span>
          <select class="control-select cas-carpeta-select" data-seg-carpeta="${esc(p.id)}" aria-label="Carpeta en la que guarda este proceso">
            <option value="">Sin carpeta</option>
            ${(carpetas || []).map((c) => `<option value="${esc(c.id)}"${p.carpeta === c.id ? " selected" : ""}>${esc(c.nombre)}</option>`).join("")}
          </select></label>
        <p class="exp-este-dato"><span class="cas-carpeta-rotulo">Número en SECOP II</span><span class="exp-id">${esc(p.id)}</span>
          <button type="button" class="exp-doc-enlace" data-exp-copiar-id="${esc(p.id)}" aria-live="polite">Copiar número</button></p>
        ${secop
          ? `<a class="exp-boton exp-boton-suave exp-ir-secop" href="${esc(secop)}" target="_blank" rel="noopener noreferrer"
               title="Abre el proceso en SECOP II, en una pestaña nueva">Abrir en SECOP II<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M9 7h8v8"/></svg></a>`
          : `<span class="exp-seccion-nota">La entidad no publicó el enlace a este proceso en SECOP II.</span>`}
        <button type="button" class="exp-boton exp-boton-suave" data-seg-ics="${esc(p.id)}">Descargar las fechas (calendario)</button>
        <button type="button" class="exp-boton exp-boton-suave" data-seg-ficha="${esc(p.id)}">Ficha de la empresa (Excel)</button>
        ${QUITAR_PROCESOS_TEMPORAL ? `<p class="exp-seccion-nota"><button type="button" class="exp-doc-enlace" data-exp-quitar="${esc(p.id)}">Quitar este proceso de Mis procesos</button></p>
        <p class="exp-seccion-nota hidden" data-exp-quitar-aviso="${esc(p.id)}" role="alert">Se borran sus notas, su papeleo y lo que apuntó de este proceso, y no se puede deshacer.
          <button type="button" class="exp-boton exp-boton-suave" data-exp-quitar-confirmar="${esc(p.id)}">Sí, quitarlo</button>
          <button type="button" class="exp-doc-enlace" data-exp-quitar-cancelar="${esc(p.id)}">No, dejarlo</button></p>`
          : `<p class="exp-seccion-nota"><button type="button" class="exp-doc-enlace" data-seg-quitar="${esc(p.id)}">Quitar este proceso de Mis procesos</button></p>`}
      </div>
    </nav>`;
    return `${barra}<div class="exp-cabecera">
      <button type="button" class="exp-volver" data-exp-volver="1">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
        Mis procesos
      </button>
      <button type="button" id="exp-abrir-panel" class="exp-abrir-panel" aria-controls="exp-barra" aria-expanded="false" aria-label="Abrir las secciones del expediente">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
        <span>${esc(actual.etiqueta)}</span><span class="exp-abrir-mas">Secciones</span>
      </button>
      <div id="exp-velo" class="exp-velo" hidden></div>
      <h2 class="exp-nombre ${claseDeCaja(pr.nombre || p.id)}">${esc(pr.nombre || p.id)}</h2>
      <p class="exp-entidad">${esc(pr.entidad || "Entidad no publicada")}${pr.departamento ? ` &middot; ${esc(pr.departamento)}` : ""}</p>
      <div class="exp-acciones">
        ${opciones.length ? `<label class="cas-carpeta-sel"><span class="cas-carpeta-rotulo">Etapa</span>
          <select class="control-select cas-carpeta-select" data-seg-estado="${esc(p.id)}" aria-label="Etapa de este proceso en su seguimiento">
            ${opciones.map(([k, v]) => `<option value="${esc(k)}"${p.estado === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
          </select></label>` : ""}
        ${etapa && !opciones.length ? `<span class="exp-estado"><span class="exp-punto" aria-hidden="true">&#9679;</span>${esc(etapa)}</span>` : ""}
        ${perfilActual ? `<label class="cas-carpeta-sel"><span class="cas-carpeta-rotulo">Se presenta con</span>
          <select class="control-select cas-carpeta-select" data-seg-presentado="${esc(p.id)}" aria-label="Con qué perfil o consorcio se presenta a este proceso">
            <option value="">Sin elegir</option>
            <option value="${esc(perfilActual.id)}"${p.presentado_con === perfilActual.id ? " selected" : ""}>${esc(perfilActual.nombre)} (solo)</option>
            ${(consorcios || []).map((c) => `<option value="${esc(c.id)}"${p.presentado_con === c.id ? " selected" : ""}>${esc(c.nombre)}${(c.integrantes || []).length && (c.integrantes || []).every((i) => Number.isFinite(Number(i.participacion)) && i.participacion !== null && i.participacion !== "") ? ` · ${esc(c.integrantes.map((i) => `${Number(i.participacion).toLocaleString("es-CO", { maximumFractionDigits: 2 })} %`).join(" + "))}` : ""}</option>`).join("")}
            ${p.presentado_con && p.presentado_con !== perfilActual.id && !(consorcios || []).some((c) => c.id === p.presentado_con) ? `<option value="${esc(p.presentado_con)}" selected>Un consorcio que ya no existe en Mi empresa</option>` : ""}
          </select></label>` : ""}
      </div>
      ${p.presentado_con_caducado ? `<p class="exp-seccion-nota">El consorcio elegido ya no existe en Mi empresa: la guía se calculó con su perfil. Ármelo de nuevo o elija otro.</p>` : ""}
      <p class="exp-seccion-nota" data-exp-etapa-mensaje="${esc(p.id)}" role="status"></p>
      <dl class="exp-cifras">
        ${cifras.map((c) => `<div class="exp-cifra${c.urgente ? " exp-cifra-urgente" : ""}"${c.titulo ? ` title="${esc(c.titulo)}"` : ""}>
          <dd class="exp-cifra-valor num">${cifraPartible(c.valor)}</dd><dt class="exp-cifra-rotulo">${esc(c.rotulo)}</dt></div>`).join("")}
      </dl>
      ${htmlAvisoPresupuesto(p)}
    </div>`;
  }

  /* ══ «SU PRECIO»: EL RESULTADO DE PRECIOS PARA ESTE PROCESO (10-nov-2026, encargo del dueño) ══
     Todo sale de `p.precio`, que arma el servidor con la MISMA función que la lista (lib/baja_maxima,
     `precioDelExpediente` → `pisoTechoDeBorrador` → lib/apu/piso_techo). Aquí no se calcula ninguna cifra: se pintan
     las de `cifras` y las frases ya redactadas de `piso_techo`, con los rótulos de la sección «¿Me presento, y a
     cuánto?» de Precios. Sin presupuesto o sin costo, la frase del servidor dice por qué; sin referencia de la
     entidad, «Sin referencia», jamás un techo inventado. */
  const TONO_PRECIO = { presentarse: "exp-tono-ok", no_presentarse: "exp-tono-mal", no_presentarse_supera_presupuesto: "exp-tono-mal", confirmar_iva: "exp-tono-ojo", sin_referencia: "exp-tono-neutro" };
  const pesosExactos = (v, K) => (v == null || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : (K ? K.presupuestoDelProceso(Number(v)).texto : `$ ${miles(v)}`));
  function botonesPrecio(p, pc) {
    const abrir = pc && (pc.estado === "calculado" || pc.estado === "en_precios") && pc.borrador && pc.borrador.id
      ? `<button type="button" class="exp-boton exp-boton-suave" data-seg-abrir-borrador="${esc(pc.borrador.id)}">Abrir su análisis en Precios</button>`
      : `<button type="button" class="exp-boton" data-seg-abrir-lector="${esc(p.id)}">Calcular mi precio</button>`;
    return `<div class="exp-campo-acciones">${abrir}</div>`;
  }
  function htmlSinPrecio(p, pc) {
    if (pc && pc.estado === "no_se_leyo") {
      return `<p class="exp-seccion-nota">Esta vez no se pudieron leer sus análisis de precios. No quiere decir que no lo haya calculado: vuelva a abrir el proceso en unos minutos.</p>`;
    }
    // los de ESTE proceso (el servidor los cuenta por proceso): los de otros procesos no dicen nada de este
    const sinCosto = pc && Number(pc.borradores_sin_costo) > 0
      ? ` Tiene ${miles(pc.borradores_sin_costo)} ${Number(pc.borradores_sin_costo) === 1 ? "análisis de este proceso guardado" : "análisis de este proceso guardados"} sin costo calculado: ábralo en Precios, calcule y guárdelo otra vez.` : "";
    return `<p class="exp-seccion-nota">Todavía no ha calculado su precio para este proceso. En Precios se arma con el pliego y los precios de cada ítem, y aquí aparece el resultado.${sinCosto}</p>${botonesPrecio(p, pc)}`;
  }
  /* `en_precios` (administración por tiempo): Precios deriva la A con la jornada legal de sus parámetros y aquí no se
     repite esa cuenta. Se enseña el total que guardó, que es suyo, y el veredicto se manda a Precios: un «preséntese»
     calculado con otra A sería un falso positivo, que en precios es el error caro. */
  function htmlEnPrecios(p, pc, K) {
    const suyo = pesosExactos(pc.su_precio, K);
    return `<p class="exp-precio-suyo"><span class="exp-seccion-nota">Su precio, según su análisis de precios</span><b class="num">${suyo ? cifraPartible(suyo) : "Sin total guardado"}</b></p>
      <p class="exp-seccion-nota">Su análisis calcula la administración por tiempo. El precio mínimo y a cuánto ofertar se ven en Precios, con el análisis abierto.</p>
      ${botonesPrecio(p, pc)}`;
  }
  function veredictoPrecio(pt) {
    if (!pt) return "";
    const tono = TONO_PRECIO[pt.estado] || "exp-tono-neutro";
    return `<div class="exp-precio-veredicto ${tono}"><p class="exp-precio-frase"><span class="exp-punto" aria-hidden="true">&#9679;</span><span>${esc(pt.veredicto || "")}</span></p>
      ${pt.frase_precio_actual ? `<p class="exp-seccion-nota">${esc(pt.frase_precio_actual)}</p>` : ""}
      ${pt.detalle ? `<p class="exp-seccion-nota">${esc(pt.detalle)}</p>` : ""}</div>`;
  }
  function cajasPisoTecho(pt, K) {
    const cf = (pt && pt.cifras) || {};
    const piso = pesosExactos(cf.piso_rentable, K), techo = pesosExactos(cf.techo_competitivo, K);
    /* EN LICITACIÓN, DOS PRECIOS (28-dic-2026): según lleguen tres o más ofertas, o una o dos. Textos y cifras son los del
       panel de Precios (lib/dos_precios_licitacion); en las demás modalidades `dos_precios` es null y todo sigue igual */
    const dos = (pt && pt.dos_precios) || null;
    const cajaDe = (x) => `<div class="exp-precio-caja"><span class="exp-precio-rotulo">${esc(x.rotulo)}</span><b class="num">${cifraPartible(pesosExactos(x.precio, K) || "Sin referencia")}</b>
        <span class="exp-seccion-nota">${esc(x.nota || "")}</span></div>`;
    return `<div class="exp-precio-cajas${dos ? " exp-precio-dos" : ""}">
      <div class="exp-precio-caja"><span class="exp-precio-rotulo">Su precio mínimo para no perder plata</span><b class="num">${piso ? cifraPartible(piso) : "Sin calcular"}</b>
        ${cf.piso_es_cota_inferior ? `<span class="exp-seccion-nota">Cota inferior: cargue las deducciones de acta en Ajustes de Precios</span>` : ""}</div>
      ${dos ? cajaDe(dos.muchas) + cajaDe(dos.pocas) : `<div class="exp-precio-caja"><span class="exp-precio-rotulo">${pt && pt.techo_es_referencia ? "El precio al que se suele adjudicar aquí" : "El precio al que probablemente se gana"}</span><b class="num">${techo ? cifraPartible(techo) : "Sin referencia"}</b>
        ${techo ? "" : `<span class="exp-seccion-nota">${cf.baja_motivo === "no_se_leyo" ? "No se pudo consultar esta vez" : "No hay historial suficiente para estimarlo"}</span>`}</div>`}
    </div>`;
  }
  /* En «Resumen»: la respuesta corta a «¿a cuánto ofertar?» */
  function htmlPrecioResumen(p) {
    const pc = p && p.precio;
    if (pc === undefined) return "";
    const K = raizCasillero();
    const titulo = `<h3 class="exp-seccion-titulo">¿A cuánto ofertar?</h3>`;
    if (pc && pc.estado === "en_precios") return `<section class="exp-seccion">${titulo}${htmlEnPrecios(p, pc, K)}</section>`;
    if (!pc || pc.estado !== "calculado") return `<section class="exp-seccion">${titulo}${htmlSinPrecio(p, pc)}</section>`;
    const pt = pc.piso_techo || null;
    const presupuesto = pt && pt.cifras ? Number(pt.cifras.presupuesto_oficial) : NaN;
    const suyo = pesosExactos(pc.su_precio, K);
    /* el % del presupuesto se calcula SOLO con las dos cifras presentes (sin dato no hay porcentaje) y se dice con una
       coma decimal; es para leer, no decide nada */
    let pctN = suyo && Number.isFinite(presupuesto) && presupuesto > 0 ? Math.round((pc.su_precio / presupuesto) * 1000) / 10 : null;
    // redondear no puede cruzar el presupuesto: un precio que lo pasa por poco no se lee «100 %» (revisión adversaria)
    if (pctN != null && pc.su_precio > presupuesto && pctN <= 100) pctN = 100.1;
    if (pctN != null && pc.su_precio < presupuesto && pctN >= 100) pctN = 99.9;
    const pct = pctN != null ? `${pctN.toLocaleString("es-CO", { maximumFractionDigits: 1 })} % del presupuesto` : "";
    return `<section class="exp-seccion">${titulo}
      <p class="exp-precio-suyo"><span class="exp-seccion-nota">Su precio, según su análisis de precios</span><b class="num">${suyo ? cifraPartible(suyo) : "Sin total guardado"}</b>${pct ? `<span class="exp-seccion-nota">${esc(pct)}</span>` : ""}</p>
      ${pt && pt.aplicable !== false ? cajasPisoTecho(pt, K) + veredictoPrecio(pt) : `<p class="exp-seccion-nota">${esc((pt && pt.veredicto) || "No se pudo armar el resultado con lo guardado.")}</p>`}
      <div class="exp-campo-acciones"><button type="button" class="exp-boton exp-boton-suave" data-exp-seccion="precio">Ver el detalle</button>
        ${pc.borrador && pc.borrador.id ? `<button type="button" class="exp-boton exp-boton-suave" data-seg-abrir-borrador="${esc(pc.borrador.id)}">Abrir su análisis en Precios</button>` : ""}</div>
    </section>`;
  }
  /* La sección «Su precio»: el bloque de Precios entero, con sus frases y sus supuestos */
  function htmlPrecio(p) {
    const pc = p && p.precio;
    const K = raizCasillero();
    const titulo = `<h3 class="exp-seccion-titulo">¿Me presento, y a cuánto?</h3>`;
    if (pc === undefined) return `<section class="exp-seccion">${titulo}<p class="exp-seccion-nota">Este expediente se abrió antes de que la aplicación trajera su precio: vuelva a abrir el proceso.</p></section>`;
    if (pc && pc.estado === "en_precios") return `<section class="exp-seccion">${titulo}${htmlEnPrecios(p, pc, K)}</section>`;
    if (!pc || pc.estado !== "calculado") return `<section class="exp-seccion">${titulo}${htmlSinPrecio(p, pc)}</section>`;
    const pt = pc.piso_techo || {};
    const fr = pt.frases || {};
    const guardado = pc.borrador && pc.borrador.guardado ? String(pc.borrador.guardado).slice(0, 10) : null;
    const filas = [fr.presupuesto, fr.costo, fr.baja, fr.oferentes, fr.umbral].filter(Boolean);
    return `<section class="exp-seccion">${titulo}
      <p class="exp-seccion-nota">Sale del análisis de precios que guardó en Precios${guardado ? ` el ${esc(guardado)}` : ""}. Si lo cambió y no lo guardó, aquí no se ve el cambio.</p>
      ${pt.aplicable === false ? `<p class="exp-precio-frase">${esc(pt.veredicto || "No se pudo armar el resultado con lo guardado.")}</p>`
        : `<ul class="exp-precio-filas">${filas.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>${cajasPisoTecho(pt, K)}${pt.dos_precios ? [pt.dos_precios.cuantas, pt.dos_precios.nota].map((x) => `<p class="exp-seccion-nota">${esc(x)}</p>`).join("") : ""}${veredictoPrecio(pt)}`}
      ${Array.isArray(pt.supuestos) && pt.supuestos.length ? `<details class="exp-precio-supuestos"><summary>Qué se supuso</summary><ul>${pt.supuestos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}
      ${botonesPrecio(p, pc)}
      <p class="exp-seccion-nota">La justificación de precio para la entidad se descarga en Precios, con su análisis abierto.</p>
    </section>`;
  }

  /* ══════════════════════ EL ÍNDICE DE DOCUMENTOS ══════════════════════
     Dos orígenes y un solo folio corrido, como en un expediente de verdad:
     primero lo de la entidad (que es lo que rige) y después lo suyo. El folio
     no es decoración: es lo que separa un expediente de una carpeta. */

  const PESOS = [[1 << 30, "GB"], [1 << 20, "MB"], [1 << 10, "kB"]];
  function pesoLegible(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return null;
    for (const [u, s] of PESOS) if (n >= u) return `${(n / u).toFixed(n / u >= 10 ? 0 : 1).replace(".", ",")} ${s}`;
    return `${miles(n)} B`;
  }
  const formatoDe = (nombre) => { const m = /\.([a-z0-9]{1,5})$/i.exec(String(nombre || "")); return m ? m[1].toUpperCase() : null; };

  /* EL AVANCE DE LA LECTURA, TAL COMO ES (20-oct-2026). El dueño veía «Los documentos de la entidad están en espera de leerse…» durante minutos sin saber si la
     aplicación trabajaba, esperaba su turno o se había trabado, y la barra contaba documentos, no lo que de verdad avanza. Ahora cada etapa dice qué hace y la barra
     mide ESA etapa con lo que se conoce: megabytes traídos de los que pesa el archivo, o páginas ya reconocidas de las que tiene. Sin total conocido no hay barra
     (jamás un porcentaje inventado), y no se estima ninguna hora de llegada: lo que no se midió no se promete. Función pura: lo que pinta es lo que se prueba. */
  const MB = 1048576;
  const mbTxt = (b) => `${(Number(b) / MB).toFixed(1).replace(".", ",")} MB`;
  const entero = (n) => (Number.isInteger(n) && n >= 0 ? n : null);
  function duracionLegible(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return null;
    const s = Math.round(n / 1000);
    if (s < 1) return "menos de 1 s";
    if (s < 60) return `${s} s`;
    return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 60)} min`;
  }
  /* `a` = { etapa, i, de, tipo, nombre, hecho, total, desde, hasta, espera_s } */
  function textoAvance(a) {
    if (!a || typeof a !== "object") return "";
    if (a.etapa === "buscando") return "Buscando los documentos del proceso en SECOP II…";
    if (a.etapa === "actualizando") return "Actualizando la guía del proceso con lo leído…";
    const cab = [a.de ? `Documento ${a.i} de ${a.de}` : null, a.tipo || null, a.nombre || null].filter(Boolean).join(" · ");
    const paginas = entero(a.total) ? `de ${a.total}` : "";
    const rango = entero(a.desde) && entero(a.hasta) ? (a.desde === a.hasta ? `la página ${a.desde}` : `las páginas ${a.desde} a ${a.hasta}`) : "";
    let que;
    if (a.etapa === "bajando") que = `bajando el archivo${entero(a.hecho) != null && entero(a.total) ? `: ${mbTxt(a.hecho)} de ${mbTxt(a.total)}` : "…"}`;
    else if (a.etapa === "leyendo_pdf") que = "leyendo el texto del archivo…";
    else if (a.etapa === "preparando") que = `es un escaneo: preparando ${rango || "las páginas"} ${paginas}${entero(a.hecho) ? ` (${a.hecho} ya reconocidas)` : ""}…`;
    else if (a.etapa === "reconociendo") que = `es un escaneo: reconociendo el texto de ${rango || "las páginas"} ${paginas}${entero(a.hecho) ? ` (${a.hecho} ya reconocidas)` : ""}…`;
    else if (a.etapa === "espera_ocr") que = `es un escaneo y el servicio de reconocimiento de texto no está atendiendo: se vuelve a intentar en ${entero(a.espera_s) != null ? a.espera_s : "unos"} segundos…`;
    else if (a.etapa === "guardando") que = "guardando lo leído…";
    else que = "leyendo…";
    return `${cab ? `${cab} · ` : ""}${que}`.replace(/\s+/g, " ").replace(/\s+([.…:])/g, "$1");
  }
  /* de 0 a 1, o null si no hay total conocido; una cifra fuera de rango se recorta, no se confía */
  function fraccionAvance(a) {
    if (!a || !["bajando", "preparando", "reconociendo", "espera_ocr"].includes(a.etapa)) return null;
    const h = entero(a.hecho), t = entero(a.total);
    return h != null && t ? Math.min(1, h / t) : null;
  }
  /* `turno` = { ahora: «el proceso que se está leyendo», delante: cuántos hay antes en la fila }, o null */
  function htmlAvance(a, turno = null) {
    if (a && a.error) return `<p class="exp-seccion-nota text-red-700">${esc(a.texto)}</p>`;
    if (a) {
      const f = fraccionAvance(a);
      return `<p class="exp-seccion-nota">${esc(a.texto || textoAvance(a))}</p>${f != null ? `<div class="mt-1.5 h-1 w-full overflow-hidden rounded bg-gray-100" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(100 * f)}"><div class="h-1 rounded" style="width:${Math.round(100 * f)}%; background: var(--accent);"></div></div>` : ""}`;
    }
    if (!turno) return "";
    if (turno.ahora) return `<p class="exp-seccion-nota">Esperando turno: ahora se lee ${esc(turno.ahora)}${entero(turno.delante) ? `; antes de este hay ${turno.delante} más en la fila` : ""}. Los documentos de este proceso se leen cuando termine.</p>`;
    return `<p class="exp-seccion-nota">Los documentos de este proceso están por empezar a leerse…</p>`;
  }
  /* cuánto tardó una lectura y en qué, tal como la guardó el servidor (`tiempos`): lo que se midió, sin sumar lo que no se midió */
  function frasesTiempo(t) {
    if (!t || typeof t !== "object") return null;
    const partes = [["descarga_ms", "descarga"], ["preparar_ms", "preparar las páginas"], ["reconocer_ms", "reconocimiento de texto"], ["espera_ms", "espera del servicio"]]
      .map(([k, n]) => (entero(t[k]) && t[k] >= 1000 ? `${n} ${duracionLegible(t[k])}` : null)).filter(Boolean);
    const total = entero(t.total_ms) ? duracionLegible(t.total_ms) : null;
    if (!total) return null;
    return `tardó ${total}${partes.length ? ` (${partes.join(", ")})` : ""}`;
  }

  /* Los documentos DE LA ENTIDAD, tal como los sirve la guía (`guia.documentos`
     de lib/documentos_proceso): lo leído, lo que está por leer y lo que no se
     pudo leer, con su motivo. No se reordena por nombre: manda el orden del
     índice, que es el que fija el tipo documental. */
  function documentosEntidad(p) {
    const d = (p.guia && p.guia.documentos) || null;
    if (!d) return [];
    const fila = (x, estado) => ({
      origen: "entidad", id: x.id_documento || x.id || null,
      nombre: x.nombre || x.tipo_legible || "Documento del proceso",
      tipo: x.tipo_legible || null, fecha: x.fecha_carga || x.leido_el || null,
      paginas: x.paginas != null ? x.paginas : null, formato: formatoDe(x.nombre), peso: pesoLegible(x.tamano),
      /* UN ESCANEO LEÍDO A MEDIAS SE VE (20-oct-2026): lo guardado antes de esta corrección puede traer el texto de 1 página de 6 como «Leído». Solo en lo que
         salió de un OCR, donde `paginas` (las del texto guardado) y `paginas_total` (las del archivo) significan eso; en un PDF con texto una página en blanco no cuenta */
      paginas_total: x.origen === "ocr" && x.paginas_total != null ? x.paginas_total : null,
      paginas_sin_texto: Number.isInteger(x.paginas_sin_texto) && x.paginas_sin_texto > 0 ? x.paginas_sin_texto : 0,
      tiempo: estado === "leido" ? frasesTiempo(x.tiempos) : null,
      /* «a medias» lo decide el SERVIDOR (`a_medias`, lib/documentos_proceso.escaneoAMedias): una sola definición, no una copia aquí que divergiría */
      estado: estado === "leido" && x.a_medias === true ? "parcial" : estado,
      observacion: x.motivo || (x.relectura_fallida ? `Se intentó volver a leer y no se pudo: ${x.relectura_fallida}` : null), url: x.url || null,
      /* el Formulario 1 en Excel que pasó la comprobación se puede llevar a Precios (19-oct-2026) */
      formulario_de: x.formulario_excel === true && x.id_documento ? p.id : null,
    });
    return [
      ...(d.leidos || []).map((x) => fila(x, "leido")),
      ...(d.por_leer || []).map((x) => fila(x, "por_leer")),
      ...(d.ilegibles || []).map((x) => fila(x, "ilegible")),
      ...(d.no_legibles || []).map((x) => fila(x, "no_legible")),
      ...(d.formatos || []).map((x) => fila(x, "formato")),
    ];
  }

  const ESTADO_ENTIDAD = {
    leido: { clase: "exp-estado-ok", texto: "Leído" },
    parcial: { clase: "exp-estado-falta", texto: "Leído a medias" },
    por_leer: { clase: "exp-estado-nd", texto: "Por leer" },
    ilegible: { clase: "exp-estado-falta", texto: "No se pudo leer" },
    no_legible: { clase: "exp-estado-nd", texto: "No se lee solo" },   // 19-oct-2026: «No es un PDF con texto» se pegaba también a un Excel, un ZIP o un Word antiguo, y decía lo que el archivo NO es en vez de lo que la aplicación no hace
    formato: { clase: "exp-estado-nd", texto: "Formato para llenar" },
  };

  function htmlFilaDoc(f, folio) {
    const meta = [f.tipo, f.formato, f.paginas != null ? (f.estado === "parcial" ? `${miles(f.paginas)} de ${miles(f.paginas_total)} páginas leídas` : f.paginas_sin_texto > 0 && f.paginas_total != null ? `${miles(f.paginas)} de ${miles(f.paginas_total)} páginas con texto (${miles(f.paginas_sin_texto)} sin texto reconocido)` : `${miles(f.paginas)} ${f.paginas === 1 ? "página" : "páginas"}`) : null, f.peso,
      f.fecha ? String(f.fecha).slice(0, 10) : null, f.tiempo, f.observacion].filter(Boolean).join(" · ");
    const e = ESTADO_ENTIDAD[f.estado] || ESTADO_ENTIDAD.por_leer;
    /* un documento de Word de la entidad se puede LLENAR con los datos de la
       empresa (27-sep-2026, lib/formato_entidad): la carta de presentación y
       los formatos vienen así */
    const llenable = f.origen === "entidad" && f.url && f.formato === "DOCX";
    return `<div class="exp-doc">
      <span class="exp-doc-folio num">${miles(folio)}</span>
      <span class="exp-doc-nombre">${esc(f.nombre)}</span>
      <span class="exp-doc-meta">${esc(meta || "Sin más datos publicados")}</span>
      <span class="exp-doc-mandos"><span class="exp-estado ${e.clase}"><span class="exp-punto" aria-hidden="true">&#9679;</span>${esc(e.texto)}</span>${llenable
        ? `<button type="button" class="exp-boton" data-seg-llenar="${esc(f.url)}" data-seg-llenar-nombre="${esc(f.nombre)}" data-seg-llenar-n="${miles(folio)}">Llenar con sus datos</button>` : ""}${f.formulario_de
        ? `<button type="button" class="exp-boton" data-seg-f1="${esc(f.formulario_de)}" data-seg-f1-doc="${esc(f.id)}" data-seg-f1-n="${miles(folio)}"${f.url ? ` data-seg-f1-url="${esc(f.url)}"` : ""} data-seg-f1-nombre="${esc(f.nombre || "")}">Cotizar en Precios</button>` : ""}</span>
    </div>${llenable || f.formulario_de ? `<p class="exp-seccion-nota hidden" data-seg-${f.formulario_de ? "f1" : "llenar"}-estado="${miles(folio)}" role="status"></p>` : ""}`;
  }

  /* Los documentos SUYOS. Cada uno lleva su estado y, si el usuario la anotó,
     la fecha en que vence — y ahí está el único juicio que esta pantalla emite,
     porque es aritmética sobre dos fechas conocidas y no una norma inventada:
     un documento que caduca ANTES del cierre no le sirve, y se dice. */
  function htmlFilaDocSuyo(d, folio, { estadosDoc = {}, hoy = null, cierre = null } = {}) {
    const C = raizCalendario();
    const dia = (f) => (f && C ? C.fechaLegibleAnio(f) : f);
    const vencido = d.vence && hoy && d.vence < hoy;
    const antes = d.vence && cierre && !vencido && d.vence < String(cierre).slice(0, 10);
    const clase = d.estado === "listo" && !vencido && !antes ? "exp-estado-ok"
      : vencido || antes ? "exp-estado-mal"
        : d.estado === "no_aplica" ? "exp-estado-nd" : "exp-estado-falta";
    /* LA PALABRA TIENE QUE DECIR LO MISMO QUE EL COLOR. Un documento que el
       usuario marcó «Listo» pero que caduca antes del cierre salía con la
       palabra «Listo» y el punto en rojo: dos afirmaciones contrarias en el
       mismo chip, y la que se lee es la palabra. Cuando hay un problema con la
       fecha, la palabra es el problema. */
    const palabra = vencido ? "Vencido" : antes ? "Vence antes del cierre" : (estadosDoc[d.estado] || d.estado);
    const meta = [
      d.archivo ? `${esc(d.archivo.nombre || "archivo")}${d.archivo.paginas ? ` · ${miles(d.archivo.paginas)} ${d.archivo.paginas === 1 ? "página" : "páginas"}` : ""}${d.archivo.con_texto ? " · sí traía texto" : " · sin texto legible"}` : "Sin archivo cargado",
      d.vence ? (vencido ? `<b>Venció el ${esc(dia(d.vence))}</b>` : antes ? `<b>Vence el ${esc(dia(d.vence))}, antes del cierre</b>` : `Vence el ${esc(dia(d.vence))}`) : null,
      d.nota ? esc(d.nota) : null,
    ].filter(Boolean).join(" · ");
    return `<div class="exp-doc" data-exp-doc="${esc(d.id)}">
      <span class="exp-doc-folio num">${miles(folio)}</span>
      <span class="exp-doc-nombre">${esc(d.nombre || "Documento sin nombre")}</span>
      <span class="exp-doc-meta">${meta}</span>
      <span class="exp-doc-mandos">
        <span class="exp-estado ${clase}"><span class="exp-punto" aria-hidden="true">&#9679;</span>${esc(palabra)}</span>
        <button type="button" class="exp-doc-enlace" data-exp-doc-editar="${esc(d.id)}">Cambiar</button>
        <button type="button" class="exp-doc-enlace" data-exp-doc-quitar="${esc(d.id)}">Quitar</button>
      </span>
    </div>`;
  }

  /* Los tipos que se le OFRECEN al usuario para clasificar un documento suyo
     salen de los requisitos que la guía ya calculó para ESTE proceso: si el
     pliego pide garantía de seriedad, ahí está; si no, no se nombra. Más
     «Otro documento», con el nombre que él le ponga. */
  function tiposSuyos(p) {
    const rs = (p.guia && p.guia.requisitos) || [];
    const vistos = new Set();
    const out = [];
    for (const r of rs) {
      const c = String(r.clave || "").trim();
      if (!c || vistos.has(c)) continue;
      vistos.add(c);
      out.push({ clave: c, etiqueta: r.titulo || c });
    }
    out.push({ clave: "otro", etiqueta: "Otro documento" });
    return out;
  }

  /* EL .ZIP PARA SUBIR A SECOP II (5-nov-2026, encargo del dueño): los formatos de Word de la entidad llenos con los datos
     del perfil o del consorcio con que se presenta —SIN firma: el dueño eligió firmarlos él—, más los documentos que el
     usuario elija de su computador, y una hoja con lo que se llenó y lo que falta. Se arma en el navegador: sus archivos
     no salen del computador. Lo revisa el ingeniero antes de subirlo. `conQuien` = nombre de con qué se presenta. */
  function htmlZipOferta(p, { conQuien = null } = {}) {
    const llenables = formatosParaEntregar(p);
    return `<section class="exp-seccion">
        <h3 class="exp-seccion-titulo">El .zip para subir a SECOP II</h3>
        <p class="exp-seccion-nota">Junta ${llenables.length === 1 ? "el formato que se entrega" : llenables.length ? `los ${miles(llenables.length)} formatos que se entregan` : "los formatos que se entregan (todavía no hay ninguno encontrado)"}: los de Word, llenos con los datos de <b>${esc(conQuien || "su empresa")}</b>; los demás, tal como los publicó la entidad. También los documentos que usted elija de su computador. Si elige la imagen de su firma, va en la carta y en las declaraciones del proponente; los ofrecimientos de puntaje y las declaraciones de una condición (Mipyme, desempate) quedan <b>sin firma</b>, para que usted decida. Revíselo antes de subirlo. Sus documentos no salen de su computador.</p>
        <label class="exp-campo"><span class="exp-campo-rotulo">La firma del representante legal (imagen PNG o JPG, opcional)</span>
          <input type="file" accept="image/png,image/jpeg" data-exp-zip-firma="${esc(p.id)}" class="control-campo" aria-label="La imagen de la firma para los formatos"></label>
        <p class="exp-seccion-nota">Si la elige, viaja con cada formato para ponerla encima del renglón de firma del proponente o de su representante legal. No se guarda en ninguna parte. La hoja que va dentro del .zip dice en cuáles quedó.</p>
        <label class="exp-campo"><span class="exp-campo-rotulo">Sus documentos (registro de proponentes, cédula, certificados, estados financieros)</span>
          <input type="file" multiple data-exp-zip-archivos="${esc(p.id)}" class="control-campo" aria-label="Sus documentos para el .zip"></label>
        <div class="exp-soltar-mandos"><button type="button" class="exp-boton" data-exp-zip="${esc(p.id)}">Armar el .zip</button></div>
        <p class="exp-seccion-nota" data-exp-zip-estado="${esc(p.id)}" role="status"></p>
      </section>`;
  }
  /* El .zip, AUTOCONTENIDO para que la suite lo arme de verdad: `formatos` = [{nombre, bytes|null, resumen|null, error|null}]
     (lo que respondió el llenado de cada uno), `suyos` = [{nombre, bytes}], `aMano` = nombres de formatos que no son Word.
     Devuelve {bytes, nombre, leame}. Los nombres van sin tildes: con una, un teléfono no abre el archivo (la regla de
     `nombreLleno`). */
  /* LOS FORMATOS QUE SE ENTREGAN (5-nov-2026): de los documentos de la entidad clasificados como formato, los que el
     proponente presenta (cartas, formatos, formularios, proformas, el pacto de transparencia). No entran los que solo se
     leen —la minuta del contrato, el anexo técnico, el glosario, el cronograma, las matrices, el documento base—. Por el
     nombre: los tipo de Colombia Compra los numeran «F1_…», «A4_Pacto…», «M2_…» (matriz), «A1_Tecnico» (anexo técnico) */
  /* (revisión adversaria, 5-nov-2026) «técnico» a secas tumbaba el «Formato 12 – Factor de sostenibilidad técnico ambiental»:
     lo que no se entrega es el ANEXO técnico, la matriz de RIESGOS o una matriz numerada «M2_», no cualquier palabra */
  const NO_SE_ENTREGA = /minuta|anexo\s*(?:\d+\s*[-–:.]?\s*)?(?:anexo\s*)?t[eé]cnico|_t[eé]cnico_|^\s*A\d+_t[eé]cnico|glosario|cronograma|matri[zc]\s+(?:de\s+)?riesgos?|_riesgos_|docbase|documento\s*base|estudios?\s+previos?|pliego|aviso|resoluci|^\s*M\d+[_\s-]|bienesnac|manifest\w*\s*inter|manifestaci[oó]n\s+de\s+inter[eé]s/i;   // la manifestación de interés se presentó antes: no va en la oferta
  const SE_ENTREGA = /formato|formulario|proforma|carta|pacto|^\s*F\d+[A-Z]?[_\s-]|^\s*form[_\s-]|^\s*anexo/i;
  /* el servidor lista como «formato» solo los Word; un Excel o un PDF de formato (el 3 de experiencia, el 5 de capacidad
     residual, el Formulario 1) queda en «no se lee solo» o «leído»: entra igual si su NOMBRE dice que es un formato */
  const NOMBRE_DE_FORMATO = /formato|formulario|proforma|^\s*F\d+[A-Z]?[_\s-]|^\s*form[_\s-]/i;
  /* EL PRECIO VA APARTE: «el precio jamás en la carpeta técnica» (lib/guia_proceso). La oferta económica entra en su propia
     carpeta del .zip, para cargarla en la sección que diga el pliego */
  const ES_OFERTA_ECONOMICA = /oferta\s*econ|propuesta\s*econ|prop_?econ|presupuesto\s+oficial|formulario\s*(?:n[°º.o]*\s*)?1\b/i;
  function formatosParaEntregar(p) {
    const vistos = new Set();   // un mismo archivo puede salir en dos listas de la guía: entra una vez
    return documentosEntidad(p).filter((f) => {
      if (f.url && vistos.has(f.url)) return false;
      const n = String(f.nombre || "");
      if (!f.url || NO_SE_ENTREGA.test(n)) return false;
      const si = f.estado === "formato" ? SE_ENTREGA.test(n) : NOMBRE_DE_FORMATO.test(n);
      if (si) vistos.add(f.url);
      return si;
    }).map((f) => ({ ...f, economica: ES_OFERTA_ECONOMICA.test(String(f.nombre || "")) }));
  }

  /* el pacto de transparencia: el Documento Base del tipo (ISocialMenCV1) dice que con la firma de la carta se acepta y «no será
     necesaria la entrega de este documento»; va en el .zip igual, con la nota, porque el pliego puede pedirlo */
  const esPacto = (n) => /pacto\s*_?\s*de\s+transparencia|pacto_?transp/i.test(String(n || ""));
  const NOTA_PACTO = "El Documento Base del tipo dice que con la firma de la carta de presentación se acepta el pacto y no hace falta entregarlo: confírmelo en el pliego.";
  function armarZipOferta({ proceso = {}, conQuien = null, formatos = [], originales = [], suyos = [], aMano = [], hoy = null, avisos = [] } = {}, ctx = {}) {
    const ascii = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
    const n2 = (i) => String(i + 1).padStart(2, "0");
    /* el nombre recortado CONSERVA su extensión (con 110 caracteres se perdía el «.pdf»), y sin nada legible —un nombre en
       otro alfabeto— queda «documento N» (revisión adversaria) */
    const nombreArchivo = (nombre, i, tope) => {
      const a = ascii(nombre);
      const m = /(\.[A-Za-z0-9]{1,6})$/.exec(a);
      const ext = m ? m[1] : "";
      const base = (m ? a.slice(0, -ext.length) : a).trim().slice(0, tope).trim();
      return `${base || `documento ${i + 1}`}${ext}`;
    };
    const enc = (s) => new TextEncoder().encode(s);
    const entradas = [];
    // cada archivo lleva su número delante («01 », «02 »…): dos nombres iguales no chocan dentro del .zip
    const lineas = [];
    lineas.push(`OFERTA PARA EL PROCESO ${proceso.id || ""}`, `${proceso.nombre || ""}`, `Entidad: ${proceso.entidad || "no publicada"}`,
      `Se presenta con: ${conQuien || "su empresa"}`, `Armado${hoy ? ` el ${hoy}` : ""}. REVÍSELO ANTES DE SUBIRLO A SECOP II.`, "");
    const llenos = formatos.filter((f) => f.bytes);
    const porQueNo = (nombre) => { const f = formatos.find((x) => x.nombre === nombre && !x.bytes); return f ? (f.error || (f.resumen && f.resumen.motivo) || null) : null; };
    const conFirma = formatos.some((f) => f.resumen && f.resumen.firma && f.resumen.firma.puesta);
    lineas.push(conFirma ? "1. FORMATOS DE LA ENTIDAD LLENOS (revise dónde quedó la firma en cada uno)" : "1. FORMATOS DE LA ENTIDAD LLENOS (sin firma: fírmelos antes de subirlos)");
    if (!llenos.length) lineas.push("   Ninguno.");
    llenos.forEach((f, i) => {
      const ruta = `1 Formatos llenos/${n2(i)} ${nombreArchivo(String(f.nombre).replace(/\.docx$/i, ""), i, 90)} (lleno).docx`;
      entradas.push({ nombre: ruta, datos: f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes) });
      lineas.push(`   - ${ruta.slice(ruta.indexOf("/") + 1)}`);
      for (const fr of (ctx.frasesLlenado ? ctx.frasesLlenado(f.resumen) : [])) lineas.push(`       ${fr}`);
      const re = f.resumen || {};
      if (re.de_integrante) lineas.push(`       Es la copia de ${re.de_integrante}: en consorcio lo presenta cada integrante con sus datos.`);
      if (re.conformacion) lineas.push("       Es el documento de conformación del consorcio: lo firman el representante de cada integrante y el del consorcio.");
      if (re.desempate) lineas.push("       Es un factor de desempate: llénelo y fírmelo solo si cumple la condición que declara.");
      else if (re.ofrecimiento) lineas.push("       Es un ofrecimiento que da puntaje y compromete: súbalo solo si lo ofrece.");
      if (esPacto(f.nombre)) lineas.push(`       ${NOTA_PACTO}`);
      if (re.declaracion) lineas.push("       Declara bajo juramento una condición (Mipyme, mujeres, discapacidad…): fírmelo solo si la cumple. No se firmó.");
      if (Array.isArray(re.pendientes) && re.pendientes.length) lineas.push(`       Queda por escribir: ${re.pendientes.join(" · ")}.`);
      // lo ya dicho arriba (pacto, desempate, ofrecimiento, declaración, lo de cada integrante) no se repite en la línea de la firma
      const fi = re.firma && !re.firma.puesta && (esPacto(f.nombre) || re.desempate || re.ofrecimiento || re.declaracion || re.de_cada_integrante || re.conformacion || re.de_integrante) ? null : re.firma;
      if (fi) lineas.push(`       ${fi.puesta ? `La firma quedó encima de: «${fi.renglon}»${fi.veces > 1 ? ` (en sus ${fi.veces} cartas)` : ""}.` : `Sin firma: ${fi.motivo}.`}`);
    });
    /* LOS DEMÁS, TAL COMO LOS PUBLICÓ LA ENTIDAD (5-nov-2026): el mismo archivo, byte a byte, para llenarlo a mano sin
       buscarlo en SECOP II; y el que no se pudo traer, con su motivo */
    lineas.push("", "2. FORMATOS TAL COMO LOS PUBLICÓ LA ENTIDAD (sin tocar: llénelos a mano)");
    const traidos = originales.filter((o) => o.bytes && o.bytes.length);
    if (!traidos.length && !originales.length && !aMano.length) lineas.push("   Ninguno.");
    const economicos = traidos.filter((o) => ES_OFERTA_ECONOMICA.test(String(o.nombre || "")));
    traidos.filter((o) => !economicos.includes(o)).forEach((o, i) => {
      const ruta = `2 Formatos tal como los publico la entidad/${n2(i)} ${nombreArchivo(o.nombre, i, 100)}`;
      entradas.push({ nombre: ruta, datos: o.bytes instanceof Uint8Array ? o.bytes : new Uint8Array(o.bytes) });
      lineas.push(`   - ${ruta.slice(ruta.indexOf("/") + 1)}`);
      const pq = porQueNo(o.nombre);
      if (pq) lineas.push(`       No se llenó: ${pq}`);
      if (esPacto(o.nombre)) lineas.push(`       ${NOTA_PACTO}`);
    });
    if (economicos.length) {
      lineas.push("", "2B. LA OFERTA ECONÓMICA, TAL COMO LA PUBLICÓ LA ENTIDAD (cárguela en SU sección de SECOP II: el precio nunca va con lo técnico)");
      economicos.forEach((o, i) => {
        const ruta = `4 Oferta economica - va en su propia seccion/${n2(i)} ${nombreArchivo(o.nombre, i, 100)}`;
        entradas.push({ nombre: ruta, datos: o.bytes instanceof Uint8Array ? o.bytes : new Uint8Array(o.bytes) });
        lineas.push(`   - ${ruta.slice(ruta.indexOf("/") + 1)} (sus precios se arman en Precios)`);
      });
    }
    for (const o of originales.filter((x) => !(x.bytes && x.bytes.length))) lineas.push(`   - NO SE PUDO TRAER «${o.nombre}»: ${o.error || "SECOP II no lo entregó"}. Bájelo de SECOP II.`);
    // uno que no se llenó y del que no llegó el original tampoco se calla
    for (const f of formatos.filter((x) => !x.bytes && !originales.some((o) => o.nombre === x.nombre))) lineas.push(`   - «${f.nombre}»: no se llenó (${porQueNo(f.nombre) || "sin motivo"}). Bájelo de SECOP II y llénelo a mano.`);
    for (const n of aMano) lineas.push(`   - ${n}: no es un documento de Word. Bájelo de SECOP II.`);
    lineas.push("", "3. SUS DOCUMENTOS");
    // un archivo vacío (0 bytes) no entra: no es un documento, y se dice
    const vacios = suyos.filter((d) => !(d.bytes && d.bytes.length));
    const conBytes = suyos.filter((d) => d.bytes && d.bytes.length);
    if (!conBytes.length) lineas.push("   No eligió ninguno.");
    for (const d of vacios) lineas.push(`   - NO ENTRÓ «${d.nombre}»: el archivo está vacío (0 bytes). Vuelva a sacarlo de donde lo tiene.`);
    conBytes.forEach((d, i) => {
      const ruta = `3 Sus documentos/${n2(i)} ${nombreArchivo(d.nombre, i, 110)}`;
      entradas.push({ nombre: ruta, datos: d.bytes instanceof Uint8Array ? d.bytes : new Uint8Array(d.bytes) });
      lineas.push(`   - ${ruta.slice(ruta.indexOf("/") + 1)}`);
    });
    if (avisos.length) lineas.push("", "LO QUE FALTA DE LOS INTEGRANTES", ...avisos.map((a) => `   - ${a}`));
    lineas.push("", "EL NOMBRE DE LA ENTIDAD, EL NÚMERO DEL PROCESO Y EL OBJETO salen de lo que publica SECOP II: compárelos con el pliego antes de firmar.");
    lineas.push("", "LO QUE ESTE ARCHIVO NO HACE", conFirma ? "   - La imagen de la firma no es una firma digital: confirme en el pliego que la entidad acepta la firma escaneada." : "   - No firma ningún documento.", "   - No decide por usted la duración del consorcio, el suplente, quién factura ni lo que declara (Mipyme, desempate): eso queda en blanco.",
      "   - No comprueba que sus documentos estén vigentes ni que sean los que pide el pliego: compare con «Lo que tiene que entregar».",
      "   - No sube nada a SECOP II.");
    const leame = lineas.join("\r\n");
    entradas.unshift({ nombre: "LEAME - revise antes de subir.txt", datos: enc(`\ufeff${leame}`) });
    const bytes = ctx.escribirZip(entradas, { fecha: ctx.fecha || null });   // la fecha y hora reales en cada archivo (no 1899)
    return { bytes, nombre: `Oferta ${ascii(proceso.id || "proceso").slice(0, 60)}.zip`, leame, archivos: entradas.map((e) => e.nombre) };
  }

  function htmlDocumentos(p, { estadosDoc = {}, hoy = null, topes = {}, conQuien = null } = {}) {
    const deEntidad = documentosEntidad(p);
    /* las marcas de «Lo que tiene que entregar» viven en este papeleo (con `req`) pero se pintan en su sección */
    const suyos = (p.documentos || []).filter((d) => !d.req);
    const pr = p.proceso || {};
    const tope = topes.documentos || 30;
    let folio = 0;
    const tipos = tiposSuyos(p);
    /* VOLVER A BUSCAR LOS DOCUMENTOS (19-oct-2026). El único botón que quedaba era el de «Buscar los documentos ahora» con la lista VACÍA: el
       de «Volver a buscar documentos (adendas nuevas)» vivía en la guía de la tarjeta (`htmlGuia`), que ninguna pantalla llama desde el 7-sep, y un
       proceso cerrado no se lee solo, así que no había cómo pedirle a la aplicación una adenda nueva ni reintentar un escaneo que quedó sin leer. Es el
       MISMO botón y el MISMO oyente (`data-seg-docs-leer` con `refrescar`): suelta los «no se pudo leer» no definitivos y vuelve a pedir el índice; el
       avance sale en la línea `data-exp-docs-avance` de esta pestaña. */
    const docsEnt = deEntidad.length
      ? `<div class="exp-docs">${deEntidad.map((f) => htmlFilaDoc(f, ++folio)).join("")}</div>
        <p class="exp-seccion-nota">Si la entidad subió algo nuevo, o un documento escaneado quedó sin leer: <button type="button" class="exp-doc-enlace" data-seg-docs-leer="${esc(p.id)}" data-seg-docs-leer-refrescar="1">Volver a buscar los documentos</button></p>`
      : `<div class="exp-vacio"><p class="exp-vacio-titulo">Todavía no se han encontrado los documentos de la entidad</p>
          <p class="exp-vacio-texto">La aplicación los busca en SECOP II y los lee sola. Si la entidad no los publicó ahí, cargue el pliego usted mismo y todo lo demás funciona igual.</p>
          <button type="button" class="exp-boton exp-boton-suave" data-seg-docs-leer="${esc(p.id)}">Buscar los documentos ahora</button></div>`;
    const docsSuyos = suyos.length
      ? `<div class="exp-docs">${suyos.map((d) => htmlFilaDocSuyo(d, ++folio, { estadosDoc, hoy, cierre: pr.fecha_cierre })).join("")}</div>`
      : `<div class="exp-vacio"><p class="exp-vacio-titulo">Su carpeta de este proceso está vacía</p>
          <p class="exp-vacio-texto">Anote aquí los papeles que tiene que reunir para presentarse. De cada uno puede decir en qué estado va y cuándo vence, y la aplicación le avisa antes de que se le pase.</p></div>`;
    /* ── LO QUE NO EXISTE NO VA PRIMERO NI OCUPA UNA TARJETA (13-sep-2026) ──
       Medido en la pantalla llena: con los documentos de la entidad todavía sin
       encontrar —que es lo normal el día que se guarda un proceso—, su sección
       vacía se comía 330 px de tarjeta blanca ANTES de las seis filas que el
       usuario venía a ver, y las dos cajas eran idénticas. Dos correcciones, y
       ninguna inventa material nuevo en la pantalla:
       · la sección sin nada dentro baja a nivel MENOR (sin caja, un filete), y
       · si está vacía y la suya no, se pinta DESPUÉS.
       Cuando las dos tienen documentos el orden es el de siempre —la entidad
       primero, porque su índice es el que numera los folios y alimenta el resto
       del expediente—: esto no reordena el trabajo, solo aparta un hueco. */
    const hayEnt = deEntidad.length > 0;
    const secEnt = `<section class="exp-seccion${hayEnt ? "" : " exp-seccion-menor"}">
        <h3 class="exp-seccion-titulo">Documentos de la entidad</h3>
        <p class="exp-seccion-nota">Lo que la entidad publicó en SECOP II, en el orden del índice.</p>
        ${docsEnt}
        <div data-seg-docs="${esc(p.id)}"></div>
      </section>`;
    const secSuyos = `<section class="exp-seccion">
        <h3 class="exp-seccion-titulo">Sus documentos</h3>
        <p class="exp-seccion-nota">Los papeles que usted tiene que reunir. <b>La aplicación no se queda con el archivo ni con lo que dice</b>: solo con su registro.</p>
        ${docsSuyos}
        ${suyos.length >= tope
          ? `<p class="exp-seccion-nota">Llegó al tope de ${miles(tope)} documentos en este proceso. Quite alguno que ya no necesite para anotar otro.</p>`
          : `<div class="exp-soltar" data-exp-soltar="${esc(p.id)}">
              <p>Anote un documento aunque todavía no lo tenga. Si ya lo tiene, arrastre el PDF aquí o búsquelo en su computador.</p>
              <p class="exp-seccion-nota">Del PDF se anotan las páginas, el nombre y si traía texto o era un escaneo. Ni el archivo ni lo que dice salen de su computador.</p>
              <div class="exp-soltar-mandos">
                <button type="button" class="exp-boton" data-exp-doc-nuevo="${esc(p.id)}">Anotar un documento</button>
                <button type="button" class="exp-boton exp-boton-suave" data-exp-doc-archivo="${esc(p.id)}">Elegir un archivo</button>
              </div>
            </div>
            <div class="exp-alta hidden" data-exp-alta="${esc(p.id)}">
              <label class="exp-campo"><span class="exp-campo-rotulo">Qué documento es</span>
                <select class="control-select" data-exp-alta-clave="${esc(p.id)}" aria-label="Qué documento es">
                  ${tipos.map((t) => `<option value="${esc(t.clave)}">${esc(t.etiqueta)}</option>`).join("")}
                </select></label>
              <label class="exp-campo"><span class="exp-campo-rotulo">Cómo lo llama usted</span>
                <input type="text" class="control-campo" maxlength="${topes.nombre_documento || 120}" placeholder="Por ejemplo: póliza Seguros del Estado 12345" data-exp-alta-nombre="${esc(p.id)}" aria-label="Cómo lo llama usted"></label>
              <label class="exp-campo"><span class="exp-campo-rotulo">Cómo va</span>
                <select class="control-select" data-exp-alta-estado="${esc(p.id)}" aria-label="Cómo va este documento">
                  ${Object.entries(estadosDoc).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("")}
                </select></label>
              <label class="exp-campo"><span class="exp-campo-rotulo">Vence el (opcional)</span>
                <input type="date" class="control-campo" data-exp-alta-vence="${esc(p.id)}" aria-label="Fecha en que vence este documento"></label>
              <div class="exp-campo-acciones">
                <button type="button" class="exp-boton" data-exp-alta-guardar="${esc(p.id)}">Guardar el documento</button>
                <button type="button" class="exp-boton exp-boton-suave" data-exp-alta-cancelar="${esc(p.id)}">Cancelar</button>
              </div>
            </div>`}
        <p class="exp-seccion-nota" data-exp-doc-mensaje="${esc(p.id)}" role="status"></p>
      </section>`;
    /* lo lleno primero cuando lo otro es un hueco; si las dos están vacías se
       conserva el orden de siempre, que es el que explica de dónde salen los
       folios */
    return htmlZipOferta(p, { conQuien }) + ((!hayEnt && suyos.length) ? secSuyos + secEnt : secEnt + secSuyos);
  }

  /* ══════════════════════ LO QUE TIENE QUE ENTREGAR (3-nov-2026) ══════════════════════
     La lista la arma el SERVIDOR (lib/entregar): lo leído del pliego con su página, lo que la guía calcula, lo que el
     dictamen citó y la aplicación comprobó, y lo que se suele pedir marcado como tal. Aquí solo se pinta, y se marca
     cada fila (por conseguir · en trámite · listo · no aplica): la marca se guarda en el papeleo del expediente.
     LO QUE HAY QUE VER, ARRIBA: la cifra «N de M listos» y lo que no se leyó. Lo que hay que TOCAR (la cita, la fecha
     de vencimiento) va plegado en cada fila. «Por confirmar» no es un estado del usuario: es la duda de la aplicación,
     y va en palabras al lado del nombre. */
  const ETIQUETA_FUENTE = Object.freeze({ pliego: "Pliego", calculado: "Calculado por la aplicación", dictamen: "Dictamen del pliego", usual: "Se suele pedir" });
  function claseEstadoEntrega(f) {
    if (f.alerta) return "exp-estado-mal";
    return f.estado === "listo" ? "exp-estado-ok" : f.estado === "no_aplica" ? "exp-estado-nd" : "exp-estado-falta";
  }
  function htmlFilaEntrega(f, { estadosDoc = {}, hoy = null } = {}) {
    const C = raizCalendario();
    const dia = (x) => (x && C ? C.fechaLegibleAnio(x) : x);
    const donde = [
      f.fuente === "pliego" ? `${f.documento ? esc(f.documento) : "Pliego"}${f.pagina != null ? `, pág. ${esc(f.pagina)}` : ""}` : esc(ETIQUETA_FUENTE[f.fuente] || ""),
      f.fuente === "dictamen" && f.pagina != null ? `pág. ${esc(f.pagina)}` : null,
      f.condicion ? esc(f.condicion) : null,
      f.antes ? `En la versión anterior del pliego era el número ${esc(f.antes)}` : null,
    ].filter(Boolean).join(" · ");
    const v = f.marca && f.marca.vence;
    const fecha = !v ? "" : f.alerta === "vencido" ? `<b>Venció el ${esc(dia(v))}</b>` : f.alerta === "vence_antes_del_cierre" ? `<b>Vence el ${esc(dia(v))}, antes del cierre</b>` : `Vence el ${esc(dia(v))}`;
    const palabra = f.alerta === "vencido" ? "Vencido" : f.alerta === "vence_antes_del_cierre" ? "Vence antes del cierre" : (estadosDoc[f.estado] || f.estado);
    const otras = (f.otras_paginas || []).length ? `También en ${f.otras_paginas.length === 1 ? "la página" : "las páginas"} ${f.otras_paginas.map((n) => esc(n)).join(", ")}.` : "";
    const tambien = (f.tambien_en || []).length ? `También lo trae: ${f.tambien_en.map((n) => `«${esc(n)}»`).join(", ")}.` : "";
    const opciones = Object.entries(estadosDoc).map(([k, t]) => `<option value="${esc(k)}"${k === f.estado ? " selected" : ""}>${esc(t)}</option>`).join("");
    return `<div class="exp-ent-fila" data-exp-ent="${esc(f.id)}">
      <div class="exp-ent-cabeza">
        <span class="exp-ent-nombre"><span class="exp-estado ${claseEstadoEntrega(f)}"><span class="exp-punto" aria-hidden="true">&#9679;</span><span class="sr-only">${esc(palabra)}: </span></span>${esc(f.titulo)}</span>
        <select class="control-select exp-ent-estado" data-exp-ent-estado="${esc(f.id)}"${f.marca && f.marca.id_doc ? ` data-exp-ent-doc="${esc(f.marca.id_doc)}"` : ""} data-exp-ent-nombre="${esc(f.titulo)}" aria-label="Cómo va: ${esc(f.titulo)}">${opciones}</select>
      </div>
      <p class="exp-ent-meta">${donde}${fecha ? ` · ${fecha}` : ""}</p>
      ${f.confianza === "por_confirmar" ? `<p class="exp-ent-duda"><b>Por confirmar.</b> ${esc(f.por_que || "Confírmelo en el pliego.")}</p>` : ""}
      ${f.dato ? `<p class="exp-ent-dato">${esc(f.dato)}</p>` : ""}
      <details class="exp-ent-detalle" data-exp-ent-detalle="${esc(f.id)}"><summary>${f.cita ? "Lo que dice el pliego y la fecha de vencimiento" : "Fecha de vencimiento"}</summary>
        ${f.cita ? `<blockquote class="exp-ent-cita">«${esc(f.cita)}»</blockquote>` : ""}
        ${f.dictamen ? `<p class="exp-seccion-nota">El dictamen del pliego también lo pide (pág. ${esc(f.dictamen.pagina)}): «${esc(f.dictamen.cita)}».</p>` : ""}
        ${otras || tambien ? `<p class="exp-seccion-nota">${otras} ${tambien}</p>` : ""}
        <label class="exp-campo"><span class="exp-campo-rotulo">Vence el (opcional)</span>
          <input type="date" class="control-campo" value="${esc(v || "")}" data-exp-ent-vence="${esc(f.id)}"${f.marca && f.marca.id_doc ? ` data-exp-ent-doc="${esc(f.marca.id_doc)}"` : ""} data-exp-ent-nombre="${esc(f.titulo)}" aria-label="Fecha en que vence: ${esc(f.titulo)}"></label>
      </details>
    </div>`;
  }
  function htmlLecturaEntrega(e) {
    const l = e.lectura || {};
    const C = raizCalendario();
    const dia = (x) => esc(x && C ? C.fechaLegibleAnio(x) : x);
    const lineas = [];
    if (!e.hay_lectura) lineas.push(l.hay_indice ? "<b>El pliego todavía no se ha leído.</b> Esta lista sale de lo que la aplicación calcula y de lo que se suele pedir: confírmela en el pliego." : "<b>Todavía no se han encontrado los documentos de este proceso.</b> Búsquelos en «Documentos»; mientras tanto, esta lista es lo que se suele pedir.");
    else if (e.pliego) lineas.push(`Leído de «${esc(e.pliego.nombre || "pliego")}»${e.pliego.fecha_carga ? `, publicado el ${dia(e.pliego.fecha_carga)}` : ""}.`);
    if (e.solo_borrador) lineas.push("<b>Solo se leyó el proyecto de pliego.</b> El definitivo puede cambiar esta lista.");
    if ((e.por_actualizar || []).length) lineas.push(`Se está volviendo a leer ${e.por_actualizar.length === 1 ? "un documento" : `${miles(e.por_actualizar.length)} documentos`} con la versión nueva del lector: vuelva a abrir esta sección en un momento.`);
    for (const x of (l.sin_leer || [])) lineas.push(`<b>No se leyó «${esc(x.nombre)}»</b>${x.fecha_carga ? ` (publicado el ${dia(x.fecha_carga)})` : ""}${x.motivo ? `: ${esc(x.motivo)}` : ""}. Lo que pida ese documento no sale aquí.`);
    for (const n of (l.recortados || [])) lineas.push(`<b>«${esc(n)}» pide más cosas de las que caben en esta lista</b>: lo que falta al final no sale aquí; revise el pliego.`);
    for (const x of (l.a_medias || [])) lineas.push(x.recortado ? `<b>«${esc(x.nombre)}» es tan largo que se leyó hasta donde cabe.</b> Lo que pida al final puede no salir aquí.` : `<b>«${esc(x.nombre)}» es un escaneo que quedó a medias</b>${x.paginas != null && x.paginas_total != null ? ` (${miles(x.paginas)} de ${miles(x.paginas_total)} páginas)` : ""}: lo que pida en las otras páginas no sale aquí.`);
    return lineas.length ? `<div class="exp-ent-lectura" role="note">${lineas.map((x) => `<p>${x}</p>`).join("")}</div>` : "";
  }
  function htmlEntregar(p, { estadosDoc = {}, hoy = null } = {}) {
    const e = p.entregar;
    if (!e) return `<section class="exp-seccion"><h3 class="exp-seccion-titulo">Lo que tiene que entregar</h3>
      <div class="exp-vacio"><p class="exp-vacio-titulo">No se pudo armar la lista de este proceso</p>
      <p class="exp-vacio-texto">Vuelva a Mis procesos y entre otra vez. Si sigue así, revise el pliego en «Documentos».</p></div></section>`;
    const r = e.resumen || {};
    const todos = (e.filas || []).filter((f) => f.grupo !== "segun_caso");
    const caso = (e.filas || []).filter((f) => f.grupo === "segun_caso");
    const fila = (f) => htmlFilaEntrega(f, { estadosDoc, hoy });
    const huerfanas = (e.huerfanas || []).length ? `<div class="exp-ent-grupo"><h4 class="exp-ent-subtitulo">Marcas que ya no casan con el pliego leído</h4>
        <p class="exp-seccion-nota">En la lista de hoy no hay una fila que sea, sin duda, ese papel: puede venir de otra versión del pliego, de antes de leerlo, o el pliego trae dos papeles con el mismo nombre. No se borran solas: márquelo de nuevo en su fila y quite esta.</p>
        ${e.huerfanas.map((h) => `<div class="exp-ent-fila"><div class="exp-ent-cabeza"><span class="exp-ent-nombre">${esc(h.nombre || "Marca sin nombre")} · ${esc(estadosDoc[h.estado] || h.estado)}</span>
          <button type="button" class="exp-doc-enlace" data-exp-ent-quitar="${esc(h.id_doc)}">Quitar esta marca</button></div></div>`).join("")}</div>` : "";
    const paraLeer = (e.de_la_entidad || []).length ? `<details class="exp-ent-detalle"><summary>Lo que la entidad publica para leer (no se entrega): ${miles(e.de_la_entidad.length)}</summary>
        <p class="exp-seccion-nota">${e.de_la_entidad.map((x) => `${esc(`${x.tipo === "matriz" ? "Matriz" : x.tipo === "anexo" ? "Anexo" : x.tipo === "formato" ? "Formato" : "Apéndice"} ${x.numero}${x.nombre ? ` – ${x.nombre}` : ""}`)}${x.pagina != null ? ` (pág. ${esc(x.pagina)})` : ""}`).join(" · ")}</p></details>` : "";
    return `<section class="exp-seccion">
      <h3 class="exp-seccion-titulo">Lo que tiene que entregar</h3>
      <p class="exp-ent-cifra"><span class="exp-ent-cifra-n num">${miles(r.listos)} de ${miles(r.cuentan)}</span> listos${r.por_conseguir ? ` · faltan ${miles(r.por_conseguir)} por conseguir` : ""}${r.en_tramite ? ` · ${miles(r.en_tramite)} en trámite` : ""}${r.no_aplica ? ` · ${miles(r.no_aplica)} no ${r.no_aplica === 1 ? "aplica" : "aplican"}` : ""}${r.por_confirmar ? ` · ${miles(r.por_confirmar)} por confirmar en el pliego` : ""}${r.con_problema_de_fecha ? ` · <b>${miles(r.con_problema_de_fecha)} con un problema de fecha</b>` : ""}</p>
      ${htmlLecturaEntrega(e)}
      <p class="exp-ent-mensaje" data-exp-ent-mensaje="${esc(p.id)}" role="status"></p>
      ${todos.length ? `<div class="exp-ent-grupo"><h4 class="exp-ent-subtitulo">Lo que le piden a todos</h4>${todos.map(fila).join("")}</div>` : ""}
      ${caso.length ? `<div class="exp-ent-grupo"><h4 class="exp-ent-subtitulo">Según su caso</h4><p class="exp-seccion-nota">Consorcio, extranjeros, puntaje o desempate: marque «No aplica» lo que no sea su caso.</p>${caso.map(fila).join("")}</div>` : ""}
      ${huerfanas}
      ${paraLeer}
      <p class="exp-seccion-nota">La lista sale del pliego que se leyó y no lo sustituye: antes de entregar, léalo. Lo que marca aquí se guarda en su expediente, con su perfil.</p>
    </section>`;
  }

  /* ══════════════════════ LAS FECHAS ══════════════════════
     Una sola línea de tiempo con lo de la entidad y lo suyo, en orden, y lo
     que ya pasó en gris. Cada fecha dice DE QUIÉN es: nunca se presenta una
     anotación propia como una fecha publicada por la entidad. */
  function lineaDeTiempo(p) {
    const suyas = (p.fechas_suyas || []).map((f) => ({ fecha: f.fecha, etiqueta: f.texto, origen: "usted", tipo: f.tipo }));
    /* desde el 3-nov-2026 también las fechas que dicen los documentos leídos: cada una trae del
       servidor su `fuente` (documento y página), la hora, el rango y, si SECOP II publica otra
       cosa para el mismo hito, `otra_fecha`. Aquí solo se copian: no se recalcula ni un día. */
    const pv = p.proximo_vencimiento || null;
    const hitos = (p.hitos || []).map((h) => ({ id: h.id || null, fecha: String(h.fecha).slice(0, 10), etiqueta: h.etiqueta, origen: h.origen || "dataset", evidencia: h.evidencia || null,
      fuente: h.fuente || null, hora_legible: h.hora_legible || null, desde: h.desde || null, otra_fecha: h.otra_fecha || null,
      verificar: typeof h.verificar === "string" && h.verificar.trim() ? h.verificar.trim() : null,
      proximo: !!(pv && pv.id === h.id && pv.fecha === String(h.fecha).slice(0, 10)) }));
    return [...hitos, ...suyas].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  }
  const FUENTE_FECHA = {
    usted: "lo anotó usted", pliego: "fecha del cronograma del pliego",
    calculado: "fecha calculada por la aplicación, no publicada", dataset: "fecha publicada en SECOP II",
  };
  /* De dónde sale la fecha: la frase del servidor si la trae (nombra el documento y la página),
     con la primera letra en mayúscula; si no, la de siempre por su origen. */
  function fuenteFecha(f) {
    if (f.origen === "usted") return FUENTE_FECHA.usted;
    if (f.origen === "calculado") return FUENTE_FECHA.calculado;
    if (f.fuente) return `Según ${f.fuente}`;
    return FUENTE_FECHA[f.origen] || FUENTE_FECHA.dataset;
  }
  function htmlFechas(p, { hoy = null } = {}) {
    const C = raizCalendario();
    const legible = (d) => (C ? C.fechaLegible(d) : d);
    const fs = lineaDeTiempo(p);
    const sinLeer = Array.isArray(p.cronograma_sin_leer) ? p.cronograma_sin_leer.filter((x) => x && x.nombre) : [];
    /* EL CRONOGRAMA QUE NO SE LEYÓ SE DICE (3-nov-2026): cuatro de cada cinco cronogramas de menor
       cuantía medidos son una hoja de cálculo que la aplicación no lee, y sin esta línea la falta de
       fechas parecería un proceso sin cronograma. */
    const notaSinLeer = sinLeer.length
      ? `<p class="exp-seccion-nota exp-nota-ojo">El cronograma de la entidad está en ${sinLeer.length === 1 ? "un archivo" : "archivos"} que no se pudo leer aquí (${sinLeer.map((x) => `«${esc(x.nombre)}»: ${esc(x.motivo || "sin leer")}`).join("; ")}). Ábralo en SECOP II: las fechas que no aparezcan abajo están ahí.</p>`
      : "";
    if (!fs.length) {
      return `<section class="exp-seccion"><h3 class="exp-seccion-titulo">Fechas</h3>${notaSinLeer}
        <div class="exp-vacio"><p class="exp-vacio-titulo">Este proceso no publica ninguna fecha</p>
        <p class="exp-vacio-texto">Cuando la entidad publique el cronograma, o cuando usted anote una fecha suya, aparecerán aquí y en el calendario de Mis procesos.</p></div></section>`;
    }
    const hayDeDocumentos = fs.some((f) => f.origen === "pliego");
    /* EL PORQUÉ DE «VERIFÍQUELA», UNA VEZ (4-nov-2026, visto en Chromium a 390 px): el cierre desmentido marca TODAS las fechas de un
       documento, y la misma frase en once filas hacía la sección de varios metros. La que comparten dos o más fechas va arriba, una
       vez; cada fila conserva su marca y, si su porqué es solo suyo, lo dice ella. */
    const cuantas = new Map();
    for (const f of fs) if (f.verificar) cuantas.set(f.verificar, (cuantas.get(f.verificar) || 0) + 1);
    const arriba = [...cuantas].filter(([, n]) => n > 1);
    /* sin cuántas: las que ya pasaron dicen «Pasó», no «Verifíquela», y la cuenta las incluiría */
    const notaVerificar = arriba.map(([t]) => `<p class="exp-seccion-nota exp-nota-ojo">«Verifíquela»: ${esc(t)}. Confírmelas en SECOP II antes de un plazo.</p>`).join("");
    const filas = fs.map((f) => {
      const pasada = hoy && f.fecha < hoy;
      const esHoy = hoy && f.fecha === hoy;
      const cuando = `${f.desde && f.desde < f.fecha ? `Del ${legible(f.desde)} al ${legible(f.fecha)}` : legible(f.fecha)}${f.hora_legible ? `, ${f.hora_legible}` : ""}`;
      const otra = f.otra_fecha && f.otra_fecha.fecha
        ? ` · El documento${f.otra_fecha.documento ? ` «${f.otra_fecha.documento}»` : ""} dice ${legible(f.otra_fecha.fecha)}${f.otra_fecha.celda && f.otra_fecha.hoja ? ` (hoja ${f.otra_fecha.hoja}, celda ${f.otra_fecha.celda})` : f.otra_fecha.pagina != null ? ` (pág. ${f.otra_fecha.pagina})` : ""}: manda SECOP II, confírmelo allí.`
        : "";
      /* UNA FECHA QUE HAY QUE CONFIRMAR (4-nov-2026): el porqué lo resuelve el servidor (lib/seguimiento.hitosDe) y aquí se dice
         junto a la fuente, con su marca; no se esconde la fecha */
      const verificar = f.verificar && cuantas.get(f.verificar) === 1 ? ` · Verifíquela en SECOP II: ${f.verificar}.` : "";
      const estado = esHoy ? `<span class="exp-estado exp-urgente">Hoy${f.verificar ? ": verifíquela" : ""}</span>`
        : pasada ? '<span class="exp-estado exp-estado-nd"><span class="exp-punto" aria-hidden="true">&#9679;</span>Pasó</span>'
          : f.proximo ? `<span class="exp-estado exp-estado-falta"><span class="exp-punto" aria-hidden="true">&#9679;</span>Lo próximo que vence${f.verificar ? ": verifíquela" : ""}</span>`
            : f.verificar ? '<span class="exp-estado exp-estado-falta"><span class="exp-punto" aria-hidden="true">&#9679;</span>Verifíquela</span>' : "";
      return `<div class="exp-doc exp-fila-fecha${pasada ? " exp-fecha-pasada" : ""}">
        <span class="exp-doc-folio num">${esc(cuando)}</span>
        <span class="exp-doc-nombre">${esc(f.etiqueta)}</span>
        <span class="exp-doc-meta">${esc(fuenteFecha(f))}${f.evidencia && !/^[a-z0-9_]+$/.test(f.evidencia) ? (f.origen === "pliego" ? ` · «${esc(f.evidencia)}»` : ` · ${esc(f.evidencia)}`) : ""}${esc(otra)}${esc(verificar)}</span>
        <span class="exp-doc-mandos">${estado}</span>
      </div>`;
    }).join("");
    return `<section class="exp-seccion">
      <h3 class="exp-seccion-titulo">Fechas</h3>
      <p class="exp-seccion-nota">El cronograma de la entidad y las fechas que puso usted, en orden. Cada una dice de dónde sale.</p>
      ${hayDeDocumentos ? '<p class="exp-seccion-nota">Las fechas que dicen los documentos son las que la entidad escribió en ellos. Si después las movió en SECOP II sin publicar una adenda, aquí no se ve: antes de un plazo, confírmelo en SECOP II.</p>' : ""}
      ${notaSinLeer}
      ${notaVerificar}
      <div class="exp-docs">${filas}</div>
      <div class="exp-campo-acciones">
        <button type="button" class="exp-boton exp-boton-suave" data-seg-ics="${esc(p.id)}">Descargar estas fechas (calendario)</button>
      </div>
    </section>`;
  }

  /* ══════════════════════ LOS DATOS CLAVE ══════════════════════
     Rejilla rótulo/valor, no cinco hechos concatenados con puntos medios. Todo
     sale de `guia.obra`, que lo resolvió el servidor. */
  function htmlDatosClave(p) {
    const o = (p.guia && p.guia.obra) || null;
    const pr = p.proceso || {};
    const K = raizCasillero();
    const dato = (rotulo, valor) => (valor ? `<div class="exp-dato"><dt>${esc(rotulo)}</dt><dd>${valor}</dd></div>` : "");
    if (!o) {
      return `<section class="exp-seccion"><h3 class="exp-seccion-titulo">El proceso en una mirada</h3>
        <dl class="exp-datos">
          ${dato("Entidad", esc(pr.entidad || ""))}
          ${dato("Dónde", esc(pr.departamento || ""))}
          ${dato("Presupuesto oficial", K ? esc(K.presupuestoDelProceso(pr.presupuesto_cop).texto) : "")}
          ${dato("Modalidad", esc(pr.modalidad || ""))}
        </dl>
        <p class="exp-seccion-nota">La guía completa de este proceso se arma cuando la aplicación lee sus documentos. Si acaba de guardarlo, espere unos segundos.</p></section>`;
    }
    const z = (o.donde && o.donde.zona) || {};
    const adj = o.como_lo_adjudican || {};
    /* «Cuánto» es el MISMO presupuesto que la cabecera, con la MISMA regla
       (`presupuestoDelProceso`, 23-sep-2026): el texto que manda el servidor
       (`cuanto.legible`) llegó a decir «$2 millones» bajo «$ 1.598.000», y una
       guía guardada antes del arreglo lo seguiría trayendo. Sin presupuesto (la
       ausencia se descarta antes de convertir: `Number(null)` vale 0) queda el
       texto del servidor, que entonces es null y la fila no se pinta. */
    const cuanto = o.cuanto || {};
    const conPresupuesto = cuanto.presupuesto_cop != null && cuanto.presupuesto_cop !== "" && Number(cuanto.presupuesto_cop) > 0;
    const cuantoTexto = conPresupuesto && K ? K.presupuestoDelProceso(cuanto.presupuesto_cop).texto : cuanto.legible || null;
    return `<section class="exp-seccion">
      <h3 class="exp-seccion-titulo">El proceso en una mirada</h3>
      <dl class="exp-datos">
        ${dato("Qué es", esc(o.que_es || "") + (o.tipo_trabajo_legible ? ` <span class="exp-seccion-nota">${esc(o.tipo_trabajo_legible)}</span>` : ""))}
        ${dato("Dónde", [o.donde && o.donde.entidad, o.donde && o.donde.ciudad, o.donde && o.donde.departamento].filter(Boolean).map(esc).join(" · ") + (z.etiqueta ? `<span class="exp-seccion-nota">${esc(z.etiqueta)}${z.km != null && z.km > 0 ? ` · unos ${miles(z.km)} km desde ${esc(z.desde || "su base")}` : ""}</span>` : ""))}
        ${dato("Cuánto", cuantoTexto ? esc(cuantoTexto) + (cuanto.tamano ? ` <span class="exp-seccion-nota">${esc(cuanto.tamano)}</span>` : "") : "")}
        ${dato("Plazo", o.plazo && o.plazo.legible ? esc(o.plazo.legible) : "")}
        ${dato("Cómo pagan", [o.pago && o.pago.anticipo_legible, o.pago && o.pago.forma_precio === "global" ? "A precio global: el riesgo de cantidades es suyo" : o.pago && o.pago.forma_precio === "unitarios" ? "A precios unitarios: las cantidades son un estimativo" : null].filter(Boolean).map(esc).join(". "))}
        ${dato("Cómo lo adjudican", (adj.nombre ? `<b>${esc(adj.nombre)}.</b> ` : "") + esc(adj.explicacion || ""))}
      </dl>
    </section>`;
  }

  /* El SIGUIENTE PASO, en una frase y arriba del todo: un contratista no
     técnico necesita una instrucción, no un tablero. Sale del primer paso de la
     guía que todavía no ha pasado; si no hay guía todavía, se dice qué falta
     para tenerla en vez de callar.
     SI TODOS LOS FECHADOS QUEDARON ATRÁS, el siguiente es el primero SIN fecha
     (28-oct-2026): con el proceso cerrado y la oferta presentada, lo que viene
     —el informe de evaluación, la firma— no tiene fecha publicada, y caer al
     primero de la lista repetía «El proceso ya cerró» como algo por hacer. */
  function htmlSiguientePaso(p, { hoy = null } = {}) {
    const pasos = (p.guia && p.guia.pasos) || [];
    const C = raizCalendario();
    const proximo = pasos.filter((s) => s.cuando).map((s) => ({ ...s, dia: String(s.cuando).slice(0, 10) }))
      .sort((a, b) => a.dia.localeCompare(b.dia)).find((s) => !hoy || s.dia >= hoy) || pasos.find((s) => !s.cuando) || pasos[0] || null;
    if (!proximo) return "";
    return `<section class="exp-seccion">
      <h3 class="exp-seccion-titulo">Lo siguiente que tiene que hacer</h3>
      <p class="exp-seccion-cuerpo"><b>${esc(proximo.titulo || "")}</b>${proximo.dia ? ` &middot; ${esc(C ? C.fechaLegibleAnio(proximo.dia) : proximo.dia)}` : ""}</p>
      <p class="exp-seccion-nota">${esc(proximo.detalle || "")}</p>
    </section>`;
  }

  /* ══════════ CON QUIÉN CONVIENE IR (11-sep-2026, encargo del dueño) ══════════
     «Que al momento de dar guardar en Mis procesos me diga con quién conviene
     más y la justificación técnica simple.» El veredicto se congeló en el
     servidor el día del guardado (lib/handlers/perfil/seguimiento.congelarSocio)
     y aquí SOLO se pinta: recalcular en pantalla sería un segundo juicio que
     acabaría contradiciendo al primero.

     LO QUE HAY QUE VER VA ARRIBA Y LO QUE HAY QUE TOCAR VA PLEGADO: la frase y
     el reparto, a la vista; el porqué, en un pliegue.

     SI EL PLIEGO LEÍDO LO DESMIENTE (`contraste_pliego`, 26-sep-2026): el
     consejo congelado se midió sin el pliego; con los códigos que pide, puede
     no valer. Va debajo de la frase, a la vista y en ámbar, con su cifra.

     LO QUE ESTE BLOQUE NUNCA DICE: que con un socio SE CUMPLE el pliego. El
     recomendador no lo afirma y la pantalla tampoco puede. Cuando el socio
     mejora pero no alcanza, se dice en la MISMA frase, no en el pliegue. */
  function htmlConQuien(p) {
    const s = p && p.socio;
    if (!s || !s.recomendacion) return "";
    const r = s.recomendacion;
    const solo = r.tipo === "solo";
    const ninguna = r.tipo === "ninguna_sirve";
    // «solo_con_anticipo»: la capacidad solo alcanza con un anticipo que SECOP II no publica (26-sep-2026)
    // «solo_si_no_la_piden»: no le alcanza la capacidad, pero no consta que el proceso la pida (27-sep-2026)
    const titulo = solo ? (r.solo_con_anticipo ? "Puede ir solo si el pliego da anticipo" : r.solo_si_no_la_piden ? "Puede ir solo si el pliego no pide capacidad de contratación" : "Puede ir solo") : ninguna ? "Con ninguna de las dos alcanza" : `Conviene con ${r.nombre || r.socio || "un socio"}`;
    /* EL REPARTO NO SE REPITE (medido en Chromium, 11-sep-2026): la frase del
       servidor ya lo trae dentro —«Reparto sugerido: 80 % usted, 20 % …»— y
       pintarlo otra vez debajo dejaba la misma línea dos veces seguidas, que es
       exactamente el ruido que el dueño pidió quitar. La frase manda: es de
       donde sale el resto del consejo y no puede haber dos redacciones del mismo
       número que puedan divergir. */
    const avisos = (s.avisos || []).filter((a) => a && a.frase);
    const porque = [
      ...(r.reparto && r.reparto.porque ? [r.reparto.porque] : []),
      ...(r.reparto && r.reparto.nota ? [r.reparto.nota] : []),
      // lo que el reparto no pudo medir (mínimo de participación, códigos): viaja SIEMPRE con él
      ...(r.reparto && Array.isArray(r.reparto.avisos) ? r.reparto.avisos.filter((a) => typeof a === "string" && a) : []),
      ...avisos.map((a) => `${a.frase}${a.porque ? ` ${a.porque}` : ""}`),
    ];
    return `<section class="exp-seccion">
      <h3 class="exp-seccion-titulo">Con quién conviene presentarse</h3>
      <p class="exp-seccion-cuerpo"><b>${esc(titulo)}</b></p>
      <p class="exp-seccion-nota">${esc(s.frase || "")}</p>
      ${s.contraste_pliego && s.contraste_pliego.frase ? `<p class="exp-seccion-nota exp-nota-ojo">${esc(s.contraste_pliego.frase)}</p>` : ""}
      ${porque.length ? `<details class="guia-caja"><summary class="cursor-pointer exp-seccion-nota">Por qué</summary>
        <div class="exp-seccion-cuerpo">${porque.map((t) => `<p class="exp-seccion-nota">${esc(t)}</p>`).join("")}</div></details>` : ""}
      <p class="exp-seccion-nota">Este consejo es del día en que guardó el proceso${s.congelado_el ? `, ${esc(String(s.congelado_el).slice(0, 10))}` : ""}: si después cambian sus datos o los de una socia, no se reescribe.</p>
    </section>`;
  }

  /* EL PIE «Llevarse este expediente» (13-sep-2026) se retiró el 10-nov-2026: las descargas y «Quitar» viven en el pie
     de la barra, «Este proceso» (`htmlCabecera`), con la misma regla de entonces —lo destructivo, separado y dicho—. */

  /* R-03 · CON CUÁNTO OFERTÓ (27-sep-2026). Solo en las etapas en que hubo
     oferta (`con_oferta` lo resuelve el servidor: la lista no se copia aquí).
     La cifra la lee el SERVIDOR (formato colombiano, «1.234 millones»): la
     pantalla manda lo escrito tal cual, y si no se entendió, la respuesta lo dice.
     Lo que hay que VER va arriba (la cifra y cuánto quedó bajo el presupuesto);
     lo que hay que TOCAR, plegado bajo «Corregir» cuando ya está anotada. */
  function htmlOferta(p) {
    if (!p || !p.con_oferta) return "";
    const o = p.oferta || null;
    const pct = p.oferta_por_debajo_del_presupuesto_pct;
    const pesos = (n) => `$${Math.round(Number(n)).toLocaleString("es-CO")}`;
    const frentePresupuesto = pct == null ? "" : pct >= 0
      ? ` · ${String(pct).replace(".", ",")} % por debajo del presupuesto oficial`
      : ` · ${String(-pct).replace(".", ",")} % por encima del presupuesto oficial`;
    const campo = `<label class="exp-campo"><span class="exp-campo-rotulo">Valor total de su oferta, en pesos</span>
        <input type="text" inputmode="decimal" class="control-campo" placeholder="Por ejemplo: 1.234.567.890 o 1.234 millones" data-seg-oferta-valor="${esc(p.id)}" aria-label="Valor total de su oferta, en pesos"${o ? ` value="${esc(Math.round(o.valor_cop).toLocaleString("es-CO"))}"` : ""}></label>
      <div class="exp-campo-acciones"><button type="button" class="exp-boton" data-seg-oferta="${esc(p.id)}">Guardar la oferta</button></div>`;
    return `<section class="exp-seccion"><h3 class="exp-seccion-titulo">Con cuánto ofertó</h3>
      ${o ? `<p class="exp-seccion-cuerpo">Ofertó <strong>${esc(pesos(o.valor_cop))}</strong>${esc(frentePresupuesto)}.</p>
        <details class="exp-seccion-cuerpo"><summary class="exp-doc-enlace">Corregir la cifra</summary>${campo}</details>`
        : `<p class="exp-seccion-nota">Anótelo ahora: queda en su expediente para compararlo con la oferta que gane cuando se publiquen.</p>${campo}`}
      <p class="exp-seccion-nota" data-seg-oferta-mensaje="${esc(p.id)}" role="status"></p>
    </section>`;
  }
  /* LO QUE SE LLENÓ EN EL FORMATO DE LA ENTIDAD (27-sep-2026), en palabras: qué
     se escribió, qué quedó en blanco por falta del dato y qué se dejó en blanco
     por no estar seguro de a quién corresponde. Pura: la llama app.js con la
     respuesta de op=descargar en modo «llenar». */
  function frasesLlenado(r) {
    if (!r) return [];
    const nombres = (l) => [...new Set((l || []).map((x) => x.nombre))].join(", ");
    const out = [];
    /* CADA casilla con su renglón y lo que quedó escrito (revisión adversaria: con
       solo los nombres, un correo escrito dos veces —una en la casilla postal— se
       leía «Correo electrónico» una vez) */
    /* (5-nov-2026, el .zip de Cartagena del dueño) la lista repetía 42 veces lo mismo y enseñaba renglones a MEDIO llenar
       («…de [Nombre del propo…»): las casillas del proponente van una vez cada una; lo que se completó de la plantilla, por su
       nombre; lo de la entidad, en una línea */
    const DE_LA_ENTIDAD = ["entidad", "numero_proceso", "ciudad_entidad", "objeto"];
    const MARCAS = ["tipo_proponente", "grupo_empresarial", "cotiza_bolsa"];
    const todos = r.llenados || [];
    const casillas = [...new Set(todos.filter((x) => !x.plantilla).map((x) => `«${String(x.renglon || x.nombre).slice(0, 90)}»`))];
    const dePlantilla = [...new Set(todos.filter((x) => x.plantilla && !DE_LA_ENTIDAD.includes(x.campo) && !MARCAS.includes(x.campo)).map((x) => x.nombre || x.campo))];
    const marcas = [...new Set(todos.filter((x) => MARCAS.includes(x.campo)).map((x) => `${String(x.nombre || x.campo).toLowerCase()}: «${x.valor || "X"}»`))];
    const entidad = [...new Set(todos.filter((x) => DE_LA_ENTIDAD.includes(x.campo)).map((x) => String(x.nombre || x.campo).toLowerCase()))];
    if (casillas.length) out.push(`Se escribió en ${casillas.length === 1 ? "esta casilla" : `estas ${casillas.length} casillas`}: ${casillas.join("; ")}.`);
    if (dePlantilla.length) out.push(`Se completó en la plantilla: ${dePlantilla.join(", ").toLowerCase()}.`);
    if (marcas.length) out.push(`Se marcó con X: ${marcas.join(", ")}.`);
    if (entidad.length) out.push(`De la entidad, con lo que publica SECOP II: ${entidad.join(", ")}.`);
    if (todos.length) out.push("Revise cada dato en el documento antes de firmarlo.");
    else out.push(r.motivo || "No se encontró ninguna casilla de los datos del proponente que se pueda llenar sin riesgo de equivocarse: llénelo a mano.");
    if (r.sin_dato && r.sin_dato.length) out.push(`Quedó en blanco porque no lo ha guardado en Mi empresa: ${nombres(r.sin_dato)}.`);
    /* con el renglón: la misma casilla puede haberse escrito en un sitio y dejado en
       blanco en otro («Cédula del representante legal» y una «C.C.» suelta) */
    if (r.dudosos && r.dudosos.length) out.push(`Quedó en blanco porque no es seguro que sea del proponente: ${[...new Set(r.dudosos.map((x) => `«${String(x.renglon || x.nombre).slice(0, 60)}»`))].join(", ")}.`);
    if (r.hay_consorcio) out.push("La parte del consorcio o de la unión temporal no se llenó: lleva los datos de cada integrante.");
    if (r.para_persona_natural) out.push("Este formato dice ser para persona natural: confirme que es el que le corresponde a su empresa.");
    if (r.de_cada_integrante && todos.length) out.push("En consorcio lo presenta cada integrante con sus propios datos: aquí solo se escribió lo de la entidad.");
    else if (r.de_cada_integrante && !r.motivo) out.push("En consorcio, este formato lo presenta cada integrante con sus propios datos.");
    return out;
  }
  /* sin tildes ni otros caracteres fuera de ASCII: con uno solo, Chromium
     guardaba el archivo como «download», sin extensión (medido el 27-sep-2026 con
     «CARTA DE PRESENTACIÓN»), y en un teléfono eso no se abre con Word */
  const nombreLleno = (nombre) => `${String(nombre || "formato").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "").replace(/\.docx$/i, "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100)} (con sus datos).docx`;

  /* CON CUÁNTO OFERTARON TODOS (27-sep-2026, R-11). Pinta `ofertas` del detalle
     de competencia (lib/handlers/perfil/seguimiento.ofertasDelProceso): arriba
     el hecho —cuántas, la más baja, la del medio, quién ganó y dónde quedó la
     suya—; la lista entera, plegada. Aquí no se calcula ninguna cifra: lo que
     no viene (presupuesto con varios lotes, cobertura sin respuestas
     publicadas) no se dice. */
  function htmlOfertasTodos(o) {
    if (!o) return "";
    const pesos = (n) => `$${Math.round(Number(n)).toLocaleString("es-CO")}`;
    const frente = (pct) => pct == null ? "" : pct >= 0
      ? ` (${String(pct).replace(".", ",")} % por debajo del presupuesto)`
      : ` (${String(-pct).replace(".", ",")} % por encima del presupuesto)`;
    const titulo = `<h3 class="exp-seccion-titulo">Con cuánto ofertaron todos</h3>`;
    if (!o.ok || !o.distintas) {
      return `<section class="exp-seccion" data-seg-ofertas-todos>${titulo}<p class="exp-seccion-nota">${esc(o.motivo || "datos.gov.co todavía no publica las ofertas de este proceso.")}</p></section>`;
    }
    const lineas = [];
    const n = o.con_valor;
    const cuantas = o.distintas === 1 ? "Se publica 1 oferta" : `Se publican ${o.distintas} ofertas`;
    if (o.mezcla_lotes) {
      /* varios lotes o fases (o no se sabe): unas ofertas son por un lote y otras
         por el total; ni «la más baja» ni el puesto dicen algo */
      lineas.push(`${cuantas}.`);
      lineas.push(o.varias_fases_o_lotes === true
        ? "Este proceso tiene varios lotes o fases con ofertas y la fuente no dice a cuál corresponde cada una: por eso no se les da puesto ni se comparan con el presupuesto; la lista va de la más baja a la más alta solo para leerla."
        : "No se pudo saber si este proceso tiene varios lotes: por eso las ofertas no reciben puesto ni se comparan con el presupuesto.");
    } else {
      /* las que quedan fuera de rango (lib/ofertas.fueraDeRango) no entran en «la más baja» ni en el puesto, y se dice
         cuántas son y por qué: siguen en la lista */
      const f = o.fuera_de_rango || {}, bajas = f.bajo_mitad || 0, altas = f.sobre_presupuesto || 0;
      const comparables = o.comparables != null ? o.comparables : n;
      lineas.push(!n
        ? `${cuantas}, ninguna con su valor.`
        : !comparables
          ? `${cuantas}. Ninguna está entre la mitad del presupuesto y el presupuesto, así que no se dice cuál es la más baja.`
          : `${cuantas}. La más baja: <strong>${esc(pesos(o.mas_baja_cop))}</strong>${esc(frente(o.mas_baja_por_debajo_pct))}${o.mediana_cop != null ? `; la del medio: <strong>${esc(pesos(o.mediana_cop))}</strong>${esc(frente(o.mediana_por_debajo_pct))}` : ""}.`);
      const total = bajas + altas;
      if (total > 0) {
        const queda = total === 1 ? "1 oferta queda" : `${total} ofertas quedan`;
        const porque = bajas && altas ? `: ${bajas} ${bajas === 1 ? "vale" : "valen"} menos de la mitad del presupuesto y ${altas} más que él. Siguen`
          : ` por valer ${bajas ? "menos de la mitad del presupuesto" : "más que el presupuesto"}; ${total === 1 ? "sigue" : "siguen"}`;
        lineas.push(`${queda} fuera de la comparación${porque} en la lista.`);
      }
    }
    const gan = (o.ganadores || []).filter((g) => g && g.nombre);
    if (gan.length === 1) lineas.push(`Ganó ${esc(gan[0].nombre)}${gan[0].valor_cop != null ? ` con ${esc(pesos(gan[0].valor_cop))}` : ""}.`);
    else if (gan.length > 1) lineas.push(`Se adjudicó a ${gan.length}: ${esc(gan.map((g) => g.nombre).join(", "))}.`);
    const s = o.su_oferta;
    if (s && s.puesto != null) {
      /* con ofertas apartadas, «la más baja» es de las que se comparan: hay otra más baja publicada */
      const aparte = !!(o.fuera_de_rango && (o.fuera_de_rango.bajo_mitad || o.fuera_de_rango.sobre_presupuesto));
      const cual = `La suya${s.por_nit ? " (reconocida por el NIT de su empresa)" : ""}, ${esc(pesos(s.valor_cop))}`;
      /* «es la más baja, entre 1» no dice nada: con una sola que se compara, se dice que es la única */
      lineas.push(s.de === 1 ? `${cual}, es la única ${aparte ? "que se compara por precio" : "publicada con su valor"}.`
        : `${cual}, ${s.puesto === 1 ? "es la más baja" : `quedó de número ${s.puesto} de la más baja a la más alta`}, entre ${s.de}${aparte ? " que se comparan" : ""}.`);
    } else if (s && s.fuera_de_rango) {
      lineas.push(`La suya, ${esc(pesos(s.valor_cop))}, está publicada, pero queda ${s.fuera_de_rango === "bajo_mitad" ? "por menos de la mitad del presupuesto" : "por encima del presupuesto"}: no se le da puesto.`);
    } else if (s) {
      lineas.push(`La suya, ${esc(pesos(s.valor_cop))}, no coincide al peso con ninguna oferta publicada. Si la cifra que anotó no es la exacta, corríjala en «Resumen» para ver en qué puesto quedó.`);
    }
    if (o.faltan_por_publicar > 0) lineas.push(`El proceso registra ${o.respondieron_segun_el_proceso} respuestas y datos.gov.co publica ${o.distintas}: faltan ${o.faltan_por_publicar}.`);
    if (o.sin_valor_publicado > 0) lineas.push(`${o.sin_valor_publicado === 1 ? "Una no publica" : `${o.sin_valor_publicado} no publican`} su valor.`);
    if (o.hay_confidenciales) lineas.push("Además hay ofertas marcadas como confidenciales: de esas no se publica ni quién ni cuánto.");
    /* POR QUÉ QUEDÓ ASÍ (5-nov-2026, proceso 14.2): lo arma el servidor (lib/ofertas.explicarResultado) con las ofertas y
       la evaluación leída, cada línea con su fuente; aquí solo se pinta. La cita de la evaluación va debajo, en cursiva. */
    const ex = o.explicacion && Array.isArray(o.explicacion.lineas) && o.explicacion.lineas.length ? o.explicacion : null;
    const bloqueExplicacion = ex ? `<div class="exp-seccion-cuerpo" data-seg-explicacion><p class="font-medium">Por qué quedó así</p><ul class="mt-1 space-y-1">${ex.lineas.map((l) => `<li>${esc(l.texto)}${l.cita ? `<br><span class="text-xs italic text-gray-500">«${esc(l.cita)}»</span>` : ""}</li>`).join("")}</ul>`
      + `<p class="mt-1 text-xs text-gray-500">${ex.con_evaluacion ? "Sale de las ofertas publicadas en SECOP II y de la evaluación del proceso que la aplicación leyó." : ex.evaluacion_leida ? "Sale de las ofertas publicadas en SECOP II; la evaluación leída de este proceso no trae la fila de su oferta." : "Sale de las ofertas publicadas en SECOP II; la evaluación de este proceso todavía no se ha leído."}</p></div>` : "";
    const celdaPct = (pct) => pct == null ? "—" : pct >= 0 ? `${esc(String(pct).replace(".", ","))} % por debajo` : `${esc(String(-pct).replace(".", ","))} % por encima`;
    const filas = (o.ofertas || []).map((x) => `<tr class="align-top">
        <td class="py-1 pr-3 text-right num">${x.puesto != null ? x.puesto : "—"}</td>
        <td class="py-1 pr-3">${esc(x.proponente || "Sin nombre publicado")}${x.adjudicada ? ` <span class="font-medium text-emerald-700">● Ganó</span>` : ""}${x.propia ? ` <span class="font-medium text-blue-700">● La suya</span>` : ""}${x.fuera_de_rango ? ` <span class="text-gray-500">(no se compara)</span>` : ""}</td>
        <td class="py-1 pr-3 text-right num">${x.valor_cop != null ? esc(pesos(x.valor_cop)) : "sin valor publicado"}</td>
        <td class="py-1 text-right num">${celdaPct(x.por_debajo_del_presupuesto_pct)}</td>
      </tr>`).join("");
    return `<section class="exp-seccion" data-seg-ofertas-todos>${titulo}
      ${lineas.map((l) => `<p class="exp-seccion-cuerpo">${l}</p>`).join("")}
      ${bloqueExplicacion}
      <details class="exp-seccion-cuerpo"><summary class="exp-doc-enlace">Ver ${o.distintas === 1 ? "la oferta" : `las ${o.distintas} ofertas`}</summary>
        <div class="mt-2 overflow-x-auto"><table class="w-full text-xs">
          <thead class="text-left text-[11px] uppercase tracking-wide text-gray-400"><tr><th class="pb-1 pr-3 text-right">Puesto</th><th class="pb-1 pr-3">Proponente</th><th class="pb-1 pr-3 text-right">Valor ofertado</th><th class="pb-1 text-right">Frente al presupuesto</th></tr></thead>
          <tbody class="divide-y divide-gray-100">${filas}</tbody></table></div>
      </details>
      <p class="exp-seccion-nota">Fuente: SECOP II, ofertas por proceso (datos.gov.co).${o.mezcla_lotes ? "" : " El puesto va de la más baja a la más alta; no dice quién quedó habilitado."}</p>
    </section>`;
  }
  /* ══════════ ¿PUEDE PRESENTARSE? (27-sep-2026, encargo del dueño) ══════════
     «En vez de un párrafo que dice que el contrato mayor supera con holgura y que
     falta confirmar…, dígame: el pliego pide experiencia general X y específica X,
     y según su registro, solo o con tal empresa en consorcio, desde 40/60, puede
     postularse. Todo bien estructurado, datos reales.»

     AQUÍ NO SE JUZGA NADA NUEVO: se ORDENA lo que ya juzgaron otros.
     · «Lo que pide el pliego» y «lo que tiene usted» son las casillas de
       `guia.exigencias` (lib/guia_proceso), las mismas de «Lo que exige»: la
       cifra, su documento y su página, y el estado que ya les dio el servidor.
     · «Con quién sí alcanza» es, por cada socia, la respuesta de
       `op=consorcio-simular` con `recomendar: true` (lib/consorcio.recomendarReparto):
       las casillas pasadas con las dos empresas juntas en el reparto que más le
       deja a usted, y ese reparto.
     · «Alcanza» quiere decir «ninguna casilla en rojo»: la experiencia NUNCA
       sale «cumple» (lib/guia_proceso.EXIGENCIAS, `nunca_cumple`), así que el
       mejor veredicto posible es «lo que se puede medir alcanza» y el tipo de
       obra se confirma en el pliego. Decir «cumple» aquí sería afirmar lo que
       la aplicación no puede ver.
     · Sin casillas leídas no hay veredicto: «falta información», jamás un sí.
     Recalcula EN VIVO con el pliego leído; el consejo de «Con quién conviene
     presentarse» es del día del guardado y va aparte, con su fecha. */
  // las dos rentabilidades de la Matriz 2 (27-sep-2026): una que no llega también dice «No»
  const CLAVES_PRESENTARSE = ["experiencia_general", "experiencia_especifica", "liquidez", "endeudamiento", "cobertura", "rentabilidad_patrimonio", "rentabilidad_activo", "capital_trabajo", "patrimonio"];
  // lo que la app verifica y el pliego exige siempre: sin ellos en verde no hay «Sí» (revisión adversaria, 27-sep-2026)
  const REQUISITOS_PRESENTARSE = ["registro", "capacidad"];
  const esExperiencia = (clave) => /^experiencia_/.test(String(clave || ""));
  /* LO QUE NO SE LEYÓ NO SE DA POR CUMPLIDO (27-sep-2026, medido en producción con
     CO1.REQ.11039338): el lector sacó del pliego tipo solo la liquidez y el capital de
     trabajo —la experiencia está en su «Matriz 1»— y el bloque, que solo miraba las
     casillas CON cifra, dijo «Sí, todo lo que se puede medir alcanza». Para decir «Sí»
     tienen que haberse leído la experiencia (la general o la específica) y los tres
     indicadores de capacidad financiera que certifica el registro de proponentes
     (Decreto 1082 de 2015, art. 2.2.1.1.1.5.3: liquidez, endeudamiento y cobertura de
     intereses) y que los pliegos de obra verifican.
     El que falte se enseña como «no se leyó en el pliego» y deja la opción en «Por
     confirmar» (ámbar: se muestra, no se esconde ni se descarta). */
  const INDICADORES_PRESENTARSE = ["liquidez", "endeudamiento", "cobertura"];
  const TITULO_PRESENTARSE = Object.freeze({ experiencia_general: "Experiencia general", experiencia_especifica: "Experiencia específica",
    liquidez: "Liquidez mínima", endeudamiento: "Endeudamiento máximo", cobertura: "Cobertura de intereses" });
  /* FUERA DE LA LISTA VIVA NO HAY QUÉ MEDIR (27-dic-2026). El simulador no tiene fila que juzgar: no es un fallo de la
     consulta y reintentar no lo cambia (se pintaba «No se pudo calcular» con «Volver a intentar»). Si además la entrega ya
     venció, el motivo es el cierre. `proceso_encontrado: false` = se leyó la lista y no está; `null` (no se pudo leer) sigue
     siendo un fallo que se reintenta, cerrado o no. */
  const MOTIVO_SIN_MEDIR = Object.freeze({
    cerrado: "el proceso ya cerró",
    sin_lista: "el proceso ya no está en la lista viva y la aplicación no puede volver a pasar sus cifras",
  });
  // lo que hace falta leer del pliego para poder decir «Sí» y no se leyó, con su título y la nota del lector
  function sinLeerPresentarse(exigencias) {
    const lista = Array.isArray(exigencias) ? exigencias : [];
    // «leída» es lo MISMO que entra a las casillas (casillasPresentarse): una sola regla
    const leidas = casillasPresentarse(lista);
    const leida = (k) => leidas.some((x) => x.clave === k);
    const fila = (k) => {
      const x = lista.find((q) => q && q.clave === k) || null;
      return { clave: k, titulo: (x && x.titulo) || TITULO_PRESENTARSE[k], nota: (x && x.nota) || null };
    };
    const faltan = [];
    if (!leida("experiencia_general") && !leida("experiencia_especifica")) faltan.push(fila("experiencia_general"), fila("experiencia_especifica"));
    for (const k of INDICADORES_PRESENTARSE) if (!leida(k)) faltan.push(fila(k));
    return faltan;
  }
  // las casillas que deciden si se presenta, en el orden del pliego; solo las que el pliego leído fija con cifra
  function casillasPresentarse(exigencias) {
    const lista = Array.isArray(exigencias) ? exigencias : [];
    return CLAVES_PRESENTARSE.map((k) => lista.find((x) => x && x.clave === k)).filter((x) => x && x.exige != null && String(x.exige).trim() !== "");
  }
  // registro y capacidad: de `guia.requisitos` (solo) o de `puertas_app.estados` (con una socia); falta = null
  function requisitosPresentarse(lista) {
    return REQUISITOS_PRESENTARSE.map((k) => {
      const x = (Array.isArray(lista) ? lista : []).find((q) => q && q.clave === k);
      // `medida` (8-nov-2026): el registro puede medir la inscripción o, con el pliego leído, los contratos de experiencia
      return x ? { clave: k, titulo: x.titulo || (k === "registro" ? "Registro de proponente" : "Capacidad de contratación"), estado: x.estado || null, medida: x.medida || null } : null;
    });
  }
  /* la experiencia nunca se pinta «cumple»: lo más que dice la app es «confírmelo» (lib/guia_proceso, `nunca_cumple`) */
  const estadoVisible = (x) => (esExperiencia(x.clave) && x.estado === "cumple" ? "revisar" : x.estado);
  function peorEstado(estados) {
    const l = estados.filter((e) => e != null);
    if (!l.length) return null;
    for (const e of ["no_cumple", "revisar", "pendiente", "sin_dato", "por_leer"]) if (l.includes(e)) return e;
    return "cumple";
  }
  /* LAS PALABRAS DEL ESTADO SALEN DEL GLOSARIO (Glosario.ESTADO), no de una tabla propia */
  function palabraEstado(e) {
    const G = raizGlosario();
    const EST = G && G.ESTADO ? G.ESTADO : null;
    if (EST && EST[e]) return EST[e].largo;
    return e === "por_leer" ? "Por leer" : "Sin dato";
  }
  const claseEstado = (e) => (e === "cumple" ? "exp-estado-ok" : e === "no_cumple" ? "exp-estado-mal" : e === "revisar" || e === "pendiente" ? "exp-estado-falta" : "exp-estado-nd");
  const chipEstado = (clase, texto) => `<span class="exp-estado ${clase}"><span class="exp-punto" aria-hidden="true">●</span>${esc(texto)}</span>`;
  /* EL ALCANCE DE UNA OPCIÓN (tres valores y un fallo):
       «no»            algo en rojo: una casilla, el registro o la capacidad;
       «si»            TODO medido y en verde: indicadores «cumple», la experiencia con la
                       cifra suya y sin rojo, registro y capacidad «cumple» y, con una socia,
                       un reparto que no es provisional;
       «por_confirmar» nada en rojo, pero algo sin cifra, por confirmar o sin leer;
       «error»         la consulta falló: no cuenta, aunque traiga cifras.
     La revisión adversaria del 27-sep-2026 tumbó la versión que contaba «revisar» y «por
     leer» como que alcanza: pintaba «Sí» sin haber comparado una sola cifra. */
  function alcanceOpcion(o) {
    if (o.sin_medir) return "sin_medir";
    if (o.error) return "error";
    const casillas = casillasPresentarse(o.exigencias);
    const reqs = o.requisitos || [];
    if (casillas.some((x) => x.estado === "no_cumple") || reqs.some((r) => r && r.estado === "no_cumple")) return "no";
    if (o.tipo === "socio" && o.suya == null) return o.sin_reparto_por === "no" ? "no" : "por_confirmar";
    if (!casillas.length) return "por_confirmar";
    if (sinLeerPresentarse(o.exigencias).length) return "por_confirmar";
    // la experiencia cuenta como medida con su cifra y sin ser un estimado (sin la lista de contratos, «podría»)
    const medido = casillas.every((x) => (esExperiencia(x.clave) ? x.suyo != null && !x.experiencia_estimada && (x.estado === "revisar" || x.estado === "cumple") : x.estado === "cumple"))
      && reqs.length === REQUISITOS_PRESENTARSE.length && reqs.every((r) => r && r.estado === "cumple")
      && !(o.tipo === "socio" && o.provisional);
    return medido ? "si" : "por_confirmar";
  }
  // lo que falta para decir «sí»: los títulos que no están en verde (la experiencia pide solo su cifra)
  function pendientesDe(o) {
    if (o.sin_medir) return [];
    const casillas = casillasPresentarse(o.exigencias);
    const faltan = sinLeerPresentarse(o.exigencias).map((x) => `${x.titulo} (no se leyó en el pliego)`);
    for (const x of casillas) {
      if (esExperiencia(x.clave) && x.experiencia_estimada) faltan.push(`${x.titulo} (su registro no trae la lista de sus contratos: no se sabe si suman lo que pide)`);
      else if (esExperiencia(x.clave) ? x.suyo == null : x.estado !== "cumple") faltan.push(x.titulo);
    }
    for (const r of o.requisitos || []) if (!r || r.estado !== "cumple") faltan.push(r ? r.titulo : "registro o capacidad sin leer");
    if (o.tipo === "socio" && o.provisional) faltan.push("el mínimo de participación que fija el pliego");
    if (o.tipo === "socio" && o.suya == null && o.sin_reparto_por !== "no") faltan.push("un reparto de la participación que sirva");
    return faltan;
  }
  /* una fila por opción: solo (o el consorcio de la barra), y cada socia con su respuesta del simulador */
  function opcionesPresentarse(p, socios, { consorcio = false } = {}) {
    const g = (p && p.guia) || null;
    const cerrado = !!(p && p.cerrado === true);
    const solo = { tipo: "solo", nombre: consorcio ? "Este consorcio" : "Solo", suya: 100, del_socio: null, exigencias: g ? g.exigencias : null,
      requisitos: requisitosPresentarse(g ? g.requisitos : null), error: null, avisos: [] };
    const conSocias = (Array.isArray(socios) ? socios : []).map((s) => {
      const r = (s && s.r) || null;
      const rec = (r && r.recomendacion) || null;
      const est = r && r.puertas_app && r.puertas_app.estados ? r.puertas_app.estados : null;
      /* una respuesta sin casillas es un fallo de la consulta, no un pliego sin leer (revisión adversaria) */
      const fallo = (s && s.error) || (r && r.ok === false ? (r.error || "No se pudo calcular.") : null)
        || (r && !Array.isArray(r.exigencias) ? (r.exigencias_motivo || "No se pudieron volver a pasar las cifras del pliego con esta socia.") : null);
      // solo «se leyó la lista y no está» deja de medir: un fallo de la consulta se dice y se reintenta, cerrado o no
      const sinMedir = r && r.proceso_encontrado === false ? (cerrado ? "cerrado" : "sin_lista") : null;
      return {
        tipo: "socio", id: (s && s.socio && s.socio.id) || null, nombre: (s && s.socio && s.socio.nombre) || "Socia",
        sin_medir: sinMedir, error: sinMedir ? null : fallo,
        suya: rec && rec.suya != null ? Number(rec.suya) : null, del_socio: rec && rec.del_socio != null ? Number(rec.del_socio) : null,
        provisional: !!(rec && rec.provisional),
        exigencias: r && Array.isArray(r.exigencias) ? r.exigencias : null,
        requisitos: requisitosPresentarse(est ? REQUISITOS_PRESENTARSE.map((k) => (est[k] ? { clave: k, estado: est[k].estado, medida: est[k].medida || null } : null)).filter(Boolean) : null),
        avisos: rec && Array.isArray(rec.avisos) ? rec.avisos.map((a) => (typeof a === "string" ? a : a && a.frase) || "").filter(Boolean) : [],
        sin_reparto_por: rec && rec.suya == null && ((rec.experiencia && rec.experiencia.estado === "imposible") || (Array.isArray(rec.en_rojo_con_cualquier_reparto) && rec.en_rojo_con_cualquier_reparto.length)) ? "no" : null,
      };
    });
    return [solo, ...conSocias].map((o) => {
      const casillas = casillasPresentarse(o.exigencias);
      // lo que no se leyó entra al resumen de la fila como «sin dato»: un «Cumple» con la mitad sin leer mentía
      const sinLeer = o.error || o.sin_medir ? [] : sinLeerPresentarse(o.exigencias);
      const faltaDe = (exp) => sinLeer.filter((x) => esExperiencia(x.clave) === exp).map(() => "sin_dato");
      return { ...o, alcance: alcanceOpcion(o), pendientes: pendientesDe(o), sin_leer: sinLeer,
        experiencia: peorEstado([...casillas.filter((x) => esExperiencia(x.clave)).map(estadoVisible), ...faltaDe(true)]),
        indicadores: peorEstado([...casillas.filter((x) => !esExperiencia(x.clave)).map((x) => x.estado), ...faltaDe(false)]),
        registro_capacidad: peorEstado((o.requisitos || []).map((r) => (r ? r.estado : "sin_dato"))) };
    });
  }
  /* el reparto de la fila dice lo que se sabe: una consulta fallida no calculó ninguno, y sin
     reparto recomendado no está probado que ninguno sirva (solo `sin_reparto_por: "no"` lo prueba) */
  const repartoTexto = (o) => (o.tipo === "solo" ? (o.nombre === "Este consorcio" ? "el de su consorcio" : "usted 100 %")
    : o.error ? "no se pudo calcular" : o.suya != null ? `usted hasta ${o.suya} % (${o.suya}/${o.del_socio})`
      : o.sin_reparto_por === "no" ? "ningún reparto sirve" : "no se encontró uno que sirva con lo leído");
  /* LO QUE ESTÁ EN ROJO, EN PALABRAS (27-sep-2026): el «por qué» del «No alcanza». Sale
     de las MISMAS casillas y requisitos que deciden el alcance (`alcanceOpcion`): qué pide
     el pliego y qué tiene usted, para que el «no» no se lea como un juicio sin base. */
  const minuscula = (t) => { const s = String(t || ""); return s.charAt(0).toLowerCase() + s.slice(1); };
  const enLista = (l) => (l.length < 2 ? l[0] || "" : `${l.slice(0, -1).join(", ")} y ${l[l.length - 1]}`);
  /* registro y capacidad con un rótulo corto y PROPIO, igual para solo y para la socia: el
     título de la guía («Registro de proponente vigente, con este tipo de trabajo inscrito»)
     partía la lista con su coma y el de la socia salía con otro nombre (revisión adversaria) */
  const RAZON_REQUISITO = Object.freeze({ registro: "este tipo de trabajo no está inscrito en el registro de proponente", capacidad: "falta capacidad para facturar este contrato" });
  /* con el pliego leído la guía mide el registro por los CONTRATOS de experiencia, no por la inscripción (8-nov-2026,
     `medida: "contratos"`): decir «no está inscrito» sería falso cuando el código sí lo está y los contratos no lo tienen */
  const RAZON_REGISTRO_CONTRATOS = "ninguno de sus contratos del registro tiene los códigos que pide el pliego para la experiencia";
  // con una socia la cifra es de las DOS empresas (como «los dos juntos» de las casillas): «sus contratos» se leía como los del usuario
  const RAZON_REGISTRO_CONTRATOS_DOS = "ninguno de los contratos de los dos registros tiene los códigos que pide el pliego para la experiencia";
  const razonRequisito = (r, o) => (r.clave === "registro" && r.medida === "contratos" ? (o && o.tipo === "socio" ? RAZON_REGISTRO_CONTRATOS_DOS : RAZON_REGISTRO_CONTRATOS)
    : RAZON_REQUISITO[r.clave] || minuscula(r.titulo));
  function rojosDe(o) {
    const out = [];
    for (const x of casillasPresentarse(o.exigencias)) {
      if (x.estado !== "no_cumple") continue;
      /* con una socia, el servidor FUERZA el rojo por otra razón (la fórmula que trae el pliego,
         o la experiencia con los códigos) y deja la cifra de la suma, que SÍ cumple: el porqué
         es su nota, no esa cifra (revisión adversaria, lib/consorcio.js) */
      if (o.tipo === "socio" && x.nota) { out.push(`${minuscula(x.titulo)} (${minuscula(String(x.nota).replace(/\.\s*$/, ""))})`); continue; }
      /* con una socia la cifra es la de las DOS empresas juntas (la misma guía, con el perfil
         del consorcio): el rótulo «el suyo» se la atribuía al usuario */
      const rotulo = o.tipo === "socio" ? "los dos juntos" : minuscula(x.suyo_rotulo || "usted tiene");
      out.push(`${minuscula(x.titulo)} (el pliego pide ${x.exige}${x.suyo != null ? `; ${rotulo}: ${x.suyo}` : ""})`);
    }
    for (const r of o.requisitos || []) if (r && r.estado === "no_cumple") out.push(razonRequisito(r, o));
    if (!out.length && o.tipo === "socio" && o.suya == null && o.sin_reparto_por === "no") out.push("ningún reparto de la participación sirve");
    return out;
  }
  /* LA FRASE DE ARRIBA, EN TRES ESTADOS (encargo del dueño, 27-sep-2026): «Puede ir solo»,
     «Necesita socio: con cuál» y «No alcanza: por qué». Las reglas de alcance NO cambian
     (`alcanceOpcion`, con las dos revisiones adversarias del mismo día): «puede ir» solo con
     TODO medido y en verde, nunca «cumple» para la experiencia. Y hay un cuarto estado que no
     se esconde: «Por confirmar» cuando falta un dato —«sin dato» no es «no» (en oportunidades
     el falso caro es el negativo: ante la duda, ámbar y se muestra)—. «Necesita socio» solo
     cuando SOLO no alcanza: si solo falta confirmar y con una socia alcanza, se dice «Puede ir
     con socio», porque «necesita» afirmaría que solo no puede. */
  const conPunto = (t) => `${String(t).replace(/[.\s]+$/, "")}.`;
  function veredictoPresentarse(opciones, { cargando = false, consultadas = 0, sinCasillas = false, sinSocias = false, consorcio = false, cerrado = false } = {}) {
    // con la entrega vencida no hay «puede ir»: la cabecera ya dice «Cerró» y este bloque dice lo mismo (las filas medidas se ven)
    if (cerrado) return { clase: "exp-estado-nd", chip: "Cerró", frase: "El plazo para entregar la oferta ya pasó." };
    if (sinCasillas) return { clase: "exp-estado-nd", chip: "Por saber", frase: "Falta información: todavía no hay cifras del pliego para comparar con su registro." };
    const solo = opciones.find((o) => o.tipo === "solo");
    const esCons = !!(solo && solo.nombre === "Este consorcio");
    const quienSolo = esCons ? "Este consorcio" : "Solo";
    const soloNo = solo && solo.alcance === "no" ? `${quienSolo} no alcanza: ${enLista(rojosDe(solo))}.` : null;
    const siSocia = opciones.filter((o) => o.tipo === "socio" && o.alcance === "si").sort((a, b) => (b.suya || 0) - (a.suya || 0));
    if (solo && solo.alcance === "si") return { clase: "exp-estado-ok", chip: esCons ? "Puede ir" : "Puede ir solo", frase: `${quienSolo}: todo lo que se puede medir alcanza.` };
    if (siSocia.length) {
      const m = siSocia[0];
      const otras = siSocia.slice(1).map((o) => o.nombre);
      const con = `Con ${m.nombre}: ${repartoTexto(m)}.${otras.length ? ` También alcanza con ${conPunto(enLista(otras))}` : ""}`;
      if (soloNo) return { clase: "exp-estado-ok", chip: "Necesita socio", frase: `${con} ${soloNo}` };
      return { clase: "exp-estado-ok", chip: "Puede ir con socio", frase: `${con} ${quienSolo}, falta confirmar: ${conPunto(solo && solo.pendientes.length ? solo.pendientes.map(minuscula).join(", ") : "lo que el pliego no fija con cifra")}` };
    }
    if (cargando) return { clase: "exp-estado-nd", chip: "Por saber", frase: soloNo ? `${soloNo} Midiendo con sus socias…` : "Midiendo con sus socias…" };
    const porConfirmar = opciones.filter((o) => o.alcance === "por_confirmar");
    if (porConfirmar.length) {
      const o = porConfirmar[0];
      const quien = o.tipo === "solo" ? o.nombre : `Con ${o.nombre}`;
      const antes = soloNo && o.tipo === "socio" ? `${soloNo} ` : "";
      if (o.sin_leer.length) {
        // las dos experiencias sin leer se nombran juntas: basta una para decir «puede ir»
        const dosExp = o.sin_leer.filter((x) => esExperiencia(x.clave)).length === 2;
        const t = [...(dosExp ? ["la experiencia (general o específica)"] : []),
          ...o.sin_leer.filter((x) => !dosExp || !esExperiencia(x.clave)).map((x) => minuscula(x.titulo))];
        return { clase: "exp-estado-falta", chip: "Por confirmar", frase: `${antes}${quien} no tiene nada en rojo, pero del pliego no se leyó: ${enLista(t)}. ${t.length > 1 ? "Búsquelos" : "Búsquelo"} en el pliego antes de decidir.` };
      }
      return { clase: "exp-estado-falta", chip: "Por confirmar", frase: `${antes}${quien} no tiene nada en rojo, pero falta confirmar: ${o.pendientes.join(", ") || "lo que el pliego no fija con cifra"}.` };
    }
    /* «NO ALCANZA» EN ROJO SOLO CON TODO MEDIDO (revisión adversaria): con todas las socias
       en «no», o sin socias que medir (no hay ninguna cargada, o el perfil ya es el consorcio).
       Si una socia no respondió, o todavía no se consultaron (la primera pintura del
       expediente, o `op=consorcio` falló), es «sin dato», no «no»: «Por saber», con qué falta */
    const socias = opciones.filter((o) => o.tipo === "socio");
    const noSocias = socias.filter((o) => o.alcance === "no"), fallidas = socias.filter((o) => o.alcance === "error");
    const sinMedir = socias.filter((o) => o.sin_medir);
    const tampoco = noSocias.map((o) => `Con ${o.nombre}, tampoco: ${conPunto(enLista(rojosDe(o)) || "algo sigue en rojo")}`).join(" ");
    if (soloNo && socias.length && noSocias.length === socias.length) return { clase: "exp-estado-mal", chip: "No alcanza", frase: `${soloNo} ${tampoco}` };
    if (soloNo && !socias.length && (sinSocias || consorcio)) return { clase: "exp-estado-mal", chip: "No alcanza", frase: soloNo };
    if (soloNo && fallidas.length) return { clase: "exp-estado-nd", chip: "Por saber", frase: `${soloNo}${tampoco ? ` ${tampoco}` : ""} Con ${enLista(fallidas.map((o) => o.nombre))} no se pudo calcular: vuelva a intentarlo.` };
    if (soloNo && sinMedir.length) return { clase: "exp-estado-nd", chip: "Por saber", frase: `${soloNo}${tampoco ? ` ${tampoco}` : ""} Con ${enLista(sinMedir.map((o) => o.nombre))} no se mide: ${conPunto(MOTIVO_SIN_MEDIR[sinMedir[0].sin_medir])}` };
    if (soloNo) return { clase: "exp-estado-nd", chip: "Por saber", frase: `${soloNo} Falta medir con sus socias.` };
    return { clase: "exp-estado-nd", chip: "Por saber", frase: "Falta información para decirlo." };
  }
  function htmlPuedePresentarse(p, estado) {
    const g = (p && p.guia) || null;
    const casillas = casillasPresentarse(g ? g.exigencias : null);
    const consorcio = !!(estado && estado.consorcio);
    const sinSocias = !!(estado && estado.sin_socias);
    const cargando = !!(estado && estado.cargando);
    const socios = estado && Array.isArray(estado.filas) ? estado.filas : [];
    const opciones = opcionesPresentarse(p, socios, { consorcio });
    const cerrado = !!(p && p.cerrado === true);
    const v = veredictoPresentarse(opciones, { cargando, consultadas: socios.length, sinCasillas: !casillas.length, sinSocias, consorcio, cerrado });
    const reqsSolo = opciones[0].requisitos || [];
    const estadoHtml = (e) => (e ? chipEstado(claseEstado(e), palabraEstado(e)) : "—");
    const donde = (x) => (x.pagina != null || x.documento ? ` <span class="exp-seccion-nota">(${x.pagina != null ? `pág. ${esc(x.pagina)}` : ""}${x.pagina != null && x.documento ? ", " : ""}${x.documento ? esc(x.documento) : ""})</span>` : "");
    /* FILAS APILADAS, NO TABLAS (medido en Chromium, 27-sep-2026): a 390 px una tabla de
       cinco columnas obligaba a desplazar de lado para leer el estado, que es lo que decide. */
    /* lo que hace falta para decir «Sí» y no se leyó también se ve, en su sitio: callarlo era el «Sí» falso */
    const sinLeer = sinLeerPresentarse(g ? g.exigencias : null);
    /* EL TIPO DE OBRA, COPIADO DEL PLIEGO (27-sep-2026, lib/tabla_experiencia.leerCondicionExperiencia):
       la experiencia general dice de qué obra y la específica qué condición; la aplicación no lo
       juzga —el registro no dice qué obra tuvo cada contrato— y lo enseña literal, con su página */
    const todas = g && Array.isArray(g.exigencias) ? g.exigencias : [];
    const condicionDe = (k) => { const e = todas.find((q) => q && q.clave === k); return e && e.condicion && e.condicion.texto ? e.condicion : null; };
    const citaCondicion = (c) => `«${esc(c.texto)}${c.recortado ? "…" : ""}»${c.pagina != null || c.documento ? ` <span class="exp-seccion-nota">(${c.pagina != null ? `pág. ${esc(c.pagina)}` : ""}${c.pagina != null && c.documento ? ", " : ""}${c.documento ? esc(c.documento) : ""})</span>` : ""}`
      + (c.mas_actividades ? ` <span class="exp-seccion-nota">El pliego pide además experiencia en otras actividades: léalas ahí.</span>` : "");
    const filasPide = CLAVES_PRESENTARSE.map((k) => {
      const x = casillas.find((c) => c.clave === k);
      const cond = esExperiencia(k) ? condicionDe(k) : null;
      const deQueObra = cond ? `<br><span class="exp-seccion-nota">${k === "experiencia_especifica" ? "Condición" : "De qué obra"}:</span> ${citaCondicion(cond)} ${chipEstado("exp-estado-falta", "Confírmelo con sus contratos")}` : "";
      // la experiencia de la tabla del pliego tipo dice la cifra con cada número de contratos
      if (x) return `<li class="exp-fila-dato"><b>${esc(x.titulo)}:</b> ${esc(x.exige_detalle || x.exige)}${donde(x)}${deQueObra}</li>`;
      const f = sinLeer.find((c) => c.clave === k);
      if (f) return `<li class="exp-fila-dato"><b>${esc(f.titulo)}:</b> ${chipEstado("exp-estado-falta", cond ? "La cifra no se leyó en el pliego" : "No se leyó en el pliego")}${f.nota && !cond ? ` <span class="exp-seccion-nota">${esc(f.nota)}</span>` : ""}${deQueObra}</li>`;
      // la específica sin cifra (en los pliegos tipo es una condición, no un monto): se copia igual
      return cond ? `<li class="exp-fila-dato"><b>${esc(TITULO_PRESENTARSE[k] || k)}:</b> ${citaCondicion(cond)} ${chipEstado("exp-estado-falta", "Confírmelo con sus contratos")}</li>` : "";
    }).join("");
    const filasTiene = casillas.map((x) => `<li class="exp-fila-dato"><b>${esc(x.titulo)}:</b> ${x.suyo != null ? `${esc(x.suyo_rotulo || "Usted")}: ${esc(x.suyo)}` : "Sin dato en su registro"} ${estadoHtml(estadoVisible(x))}${x.nota_suya ? `<br><span class="exp-seccion-nota">${esc(x.nota_suya)}</span>` : ""}</li>`).join("")
      + reqsSolo.map((r, i) => `<li class="exp-fila-dato"><b>${esc(r ? r.titulo : REQUISITOS_PRESENTARSE[i] === "registro" ? "Registro de proponente" : "Capacidad de contratación")}:</b> ${estadoHtml(r ? r.estado : "sin_dato")}</li>`).join("");
    const resultado = (o) => (o.alcance === "error" ? chipEstado("exp-estado-nd", "No se pudo calcular")
      : o.alcance === "si" ? chipEstado("exp-estado-ok", "Alcanza") : o.alcance === "no" ? chipEstado("exp-estado-mal", "No alcanza") : chipEstado("exp-estado-falta", "Por confirmar"));
    const sinMedir = opciones.filter((o) => o.sin_medir);
    const filasOpciones = opciones.filter((o) => !o.sin_medir).map((o) => `<li class="exp-fila-dato"><b>${o.tipo === "solo" ? esc(o.nombre) : `Con ${esc(o.nombre)}`}</b> ${resultado(o)}
        <br><span class="exp-seccion-nota">Reparto: ${esc(repartoTexto(o))} · Experiencia:</span> ${estadoHtml(o.experiencia)} <span class="exp-seccion-nota">· Indicadores:</span> ${estadoHtml(o.indicadores)} <span class="exp-seccion-nota">· Registro y capacidad:</span> ${estadoHtml(o.registro_capacidad)}
        ${o.alcance === "error" ? `<br><span class="exp-seccion-nota">${esc(o.error)}</span> <button type="button" class="exp-doc-enlace" data-seg-presentarse-reintentar="${esc(p && p.id)}">Volver a intentar</button>` : ""}
        ${o.alcance === "por_confirmar" && o.pendientes.length ? `<br><span class="exp-seccion-nota">Falta confirmar: ${esc(o.pendientes.join(", "))}.</span>` : ""}
        ${o.avisos.map((a) => `<br><span class="exp-seccion-nota">${esc(a)}</span>`).join("")}</li>`).join("")
      // las socias que no se miden van juntas en una línea: el motivo es del proceso, el mismo para todas
      + (sinMedir.length ? `<li class="exp-fila-dato"><span class="exp-seccion-nota">Con ${esc(enLista(sinMedir.map((o) => o.nombre)))} no se mide: ${esc(conPunto(MOTIVO_SIN_MEDIR[sinMedir[0].sin_medir]))}</span></li>` : "");
    const hayExperiencia = casillas.some((x) => esExperiencia(x.clave));
    return `<section class="exp-seccion" data-seg-presentarse="${esc(p && p.id)}">
      <h3 class="exp-seccion-titulo">¿Puede presentarse?</h3>
      <p class="exp-seccion-cuerpo">${chipEstado(v.clase, v.chip)} <b>${esc(v.frase)}</b></p>
      ${!casillas.length ? `<p class="exp-seccion-nota">Cuando se lean del pliego la experiencia o los indicadores con cifra, aquí aparece lo que pide y lo que tiene usted.</p>` : `
      <p class="exp-subtitulo">Lo que pide el pliego</p>
      <ul class="exp-filas-datos">${filasPide}</ul>
      <p class="exp-subtitulo">Lo que tiene usted, según su registro</p>
      <ul class="exp-filas-datos">${filasTiene}</ul>
      <p class="exp-subtitulo">${consorcio ? "Este consorcio" : "Solo o en consorcio"}</p>
      <ul class="exp-filas-datos">${filasOpciones}</ul>
      ${cargando ? `<p class="exp-seccion-nota" role="status">Pasando las cifras del pliego con cada socia…</p>` : ""}
      ${cerrado ? "" : consorcio ? `<p class="exp-seccion-nota">Este perfil ya reúne varias empresas: para probar otra combinación, arme el consorcio en Mi empresa.</p>`
        : sinSocias ? `<p class="exp-seccion-nota">Para ver con quién alcanza, cargue en Mi empresa el registro de proponente de una socia.</p>` : ""}`}
      ${hayExperiencia ? `<p class="exp-seccion-nota">La experiencia nunca se da por cumplida: la aplicación compara la cifra, pero que los contratos sean del tipo de obra que pide el pliego lo confirma usted en el pliego y en las actas.</p>` : ""}
      <p class="exp-seccion-nota">Calculado hoy con el pliego leído. «Alcanza» quiere decir que del pliego se leyeron la experiencia, la liquidez, el endeudamiento y la cobertura de intereses, y que todo lo leído está en verde; no reemplaza la revisión del pliego.</p>
    </section>`;
  }
  return {
    htmlPuedePresentarse, opcionesPresentarse, veredictoPresentarse, casillasPresentarse, rojosDe,
    QUITAR_PROCESOS_TEMPORAL, SECCIONES, seccionValida, cifrasDe, cifraSuPrecio, htmlPrecioResumen, htmlPrecio, htmlEntregar, htmlFilaEntrega, htmlCabecera, htmlConQuien, urlSegura, enlaceSecop, htmlOferta, htmlOfertasTodos, frasesLlenado, nombreLleno,
    documentosEntidad, formatosParaEntregar, htmlZipOferta, armarZipOferta, tiposSuyos, pesoLegible, formatoDe, textoAvance, fraccionAvance, htmlAvance, duracionLegible, frasesTiempo, htmlFilaDoc, htmlFilaDocSuyo, htmlDocumentos,
    lineaDeTiempo, htmlFechas, htmlDatosClave, htmlSiguientePaso,
  };
});
