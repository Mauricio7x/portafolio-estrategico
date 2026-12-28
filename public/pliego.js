/* ============================================================================
   Detekta · APU — lectura del formulario de cantidades de un pliego
   ----------------------------------------------------------------------------
   EL PDF SE LEE AQUÍ, EN EL NAVEGADOR. `pdfjs-dist` en Node pesa decenas de MB y
   hay que sacarlo del request path; el OCR «no cabe en el mismo proceso»
   (docs/APU_INFORME_COMPLETO.md §1.G.3). El navegador ya tiene un motor de PDF y
   tiempo de sobra, así que hace la parte cara y al servidor solo le manda TEXTO.
   Es la misma decisión que llevó el encadenado de la full a /admin.html: poner el
   trabajo donde hay recursos, no donde queda más elegante en el diagrama.

   CÓMO SE CONSERVAN LAS COLUMNAS, que es lo único que de verdad importa.
   `getTextContent()` devuelve fragmentos con su matriz de transformación, así que
   cada uno tiene coordenada X e Y. Se agrupa por Y (tolerancia ≈ ½ altura de
   línea) para formar la FILA y se mira el HUECO en X entre fragmento y fragmento
   para decidir el separador: hueco grande → TABULADOR (cambio de columna), hueco
   pequeño → espacio. `lib/apu_pliego.dividirCeldas` lee esos tabuladores. Si en
   vez de esto se mandara `str` concatenado, las columnas se perderían y el parseo
   dependería de heurísticas de último recurso.

   pdf.js SE CARGA CUANDO SE NECESITA, no al abrir la página: son ~1,4 MB y el
   dueño puede entrar solo a mirar lo que ya extrajo. Desde el 6-sep-2026 sale de
   `public/vendor/` (el propio sitio) con cdnjs de respaldo; si no carga por
   ninguna de las dos vías se dice con esas palabras, en vez de dejar un botón
   muerto.

   TRES VÍAS DE ENTRADA, y las tres acaban en el mismo endpoint:
     · archivo PDF        → pdf.js → texto
     · URL del PDF        → /api/apu/descargar (el navegador no puede: CORS) → pdf.js
     · PDF escaneado      → pdf.js no saca texto → se rasteriza cada página a JPEG
                            y se manda a OCR (/api/apu/extraer-texto lo reenvía a
                            OCR.space con la clave del servidor)

   NINGUNA PULSACIÓN SE QUEDA SIN RESPUESTA VISIBLE — lección que ya costó cara en
   app.js: el token vacío AVISA en vez de hacer `return` a secas, el formulario va
   cableado al `submit`, y `sessionStorage` se lee y se escribe dentro de `try`
   porque en modo restringido lanza.
   ========================================================================== */
"use strict";

(() => {
  /* LA SESIÓN DEL DUEÑO, NO UNA LLAVE (17-oct-2026). Aquí vivía escrita la llave
     del servidor y la leía cualquiera; hoy el servidor abre una sesión en una
     cookie HttpOnly que este código no ve. TODO fetch de este archivo pasa por
     el de abajo: viaja con `credentials: "same-origin"` y, si el servidor
     responde 401 en JSON (la sesión terminó; el muro del edge responde HTML y
     no cuenta), avisa a app.js —dueño del gate— para que abra la pantalla de
     entrar. Un censo por construcción, no una lista de sitios. */
  const MSG_401 = "Su sesión terminó o no se reconoce. Entre de nuevo con su correo y contraseña.";
  const conSesion = (opciones) => ({ ...(opciones || {}), credentials: "same-origin" });
  const fetch = async (url, opciones) => {
    const r = await window.fetch(url, conSesion(opciones));
    let json = false;
    try { json = /json/i.test(String((r.headers && r.headers.get && r.headers.get("content-type")) || "")); } catch { json = false; }
    if (r.status === 401 && json) {
      try { document.dispatchEvent(new CustomEvent("detekta:sesion-vencida")); } catch { /* sin eventos */ }
    }
    return r;
  };

  /* La versión va CLAVADA por un motivo que no es cosmético: **desde la v4,
     `pdfjs-dist` ya no publica build UMD** — es ESM
     puro (`.mjs`), incluido `legacy/build/`. La 3.11.174 es la última que expone
     `window.pdfjsLib` con un `<script src>` clásico, que es lo que encaja con el
     patrón de IIFE de este proyecto. Un `@latest` rompería la carga de golpe y
     en silencio, así que la versión va en una constante y no se «actualiza»
     sin comprobar antes que siga existiendo un build UMD. */
  /* LA COPIA LOCAL PRIMERO, EL CDN COMO RESPALDO (M-INF-18, 6-sep-2026). La red
     del dueño bloquea cdnjs, y sin pdf.js no se puede leer un PDF en el
     navegador: la aplicación entera dependía de un dominio ajeno para su primera
     pantalla. Los dos archivos viven ahora en `public/vendor/` (bajados del
     registro de npm, paquete `pdfjs-dist` 3.11.174, el MISMO build UMD que
     publica cdnjs; sus huellas están fijadas en la suite). El CDN se conserva
     como respaldo declarado por si la copia local faltara en un despliegue.
     `PDFJS_VERSION` sigue mandando sobre la URL del respaldo: una versión aquí y
     otra en vendor/ sería la deriva silenciosa, y la suite la vigila. */
  const PDFJS_VERSION = "3.11.174";
  const PDFJS_URL = "/vendor/pdf.min.js";
  const PDFJS_WORKER = "/vendor/pdf.worker.min.js";
  const PDFJS_URL_RESPALDO = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.js`;
  const PDFJS_WORKER_RESPALDO = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;

  const MAX_PAGINAS_OCR = 5;              // el servidor topa igual: ver lib/apu_ocr
  const TOPE_BYTES_PAGINA = 1000 * 1024;  // margen bajo el ~1 MB del plan gratuito
  /* EL PESO DE UNA TANDA (20-oct-2026). Cada página cabe en ~1 MB, pero cinco juntas no: el cuerpo de la petición lleva el base64 (×1,37) y el servidor lo topa en 4 MB
     (lib/apu_extraer) y la plataforma de Vercel en 4,5 MB (lib/cuerpo). Medido con el estudio previo real de CO1.REQ.11033801 (78 páginas): las tandas fijas de 5 páginas
     salían de 1,75 a 4,05 MB, y la primera ya pasaba el tope de la aplicación; en el dueño el documento falló con «código 413». Una tanda se arma por PESO (con el
     margen de 3,5 MB) y como mucho MAX_PAGINAS_OCR páginas. */
  const MAX_BYTES_TANDA = 3.5 * 1024 * 1024;
  const MIN_TEXTO_UTIL = 40;              // suelo absoluto: por debajo no hay tabla que buscar
  /* Un PDF escaneado devuelve `items: []` por página. Pero un escaneo con
     cabecera vectorial devuelve unos pocos caracteres por página y pasaría el
     suelo absoluto, así que el criterio de verdad es POR PÁGINA. Y el diagnóstico
     que se muestra dice «parece escaneado», nunca «el pliego está vacío»:
     ausencia de capa de texto es SIN DATO, no un documento sin contenido — el
     mismo error de categoría que `anticipo_pct = 0`. */
  const MIN_CARACTERES_POR_PAGINA = 100;

  const $ = (id) => document.getElementById(id);
  const fmt = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 2 });
  const fmtCOP = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* El gate y el formulario del token murieron con la página unificada: el
     gate es UNO y vive en app.js; la credencial es la sesión del dueño, que
     viaja en la cookie (el fetch de arriba). Este módulo solo cablea su
     sección dentro de la pestaña APU. */

  /* ══════════ Mensajes, chip y progreso ══════════ */
  function mensaje(texto, tipo) {
    const p = $("pliego-mensaje");
    if (!texto) return p.classList.add("hidden");
    p.className = "mt-5 rounded-xl px-4 py-3 text-sm " + ({
      ok: "bg-green-50 text-green-800 ring-1 ring-inset ring-green-600/20",
      error: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20",
      aviso: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20",
    }[tipo] || "bg-gray-50 text-gray-600 ring-1 ring-inset ring-gray-500/20");
    p.textContent = texto;
    p.classList.remove("hidden");
  }
  function avisos(lista) {
    const ul = $("pliego-avisos");
    if (!lista || !lista.length) return ul.classList.add("hidden");
    ul.classList.remove("hidden");
    ul.innerHTML = lista.map((a) => `<li>• ${esc(a)}</li>`).join("");
  }
  function chip(texto, { girando = false } = {}) {
    $("pl-chip-texto").textContent = texto;
    $("pl-chip-icono").textContent = girando ? "◔" : "•";
    $("pl-chip-icono").className = girando ? "spin inline-block" : "inline-block";
  }
  function progreso(hecho, total, etiqueta) {
    const caja = $("pl-prog-caja");
    if (total == null) return caja.classList.add("hidden");
    caja.classList.remove("hidden");
    const pct = total > 0 ? Math.round((hecho / total) * 100) : 0;
    $("pl-prog-barra").style.width = `${pct}%`;
    $("pl-prog-texto").textContent = etiqueta || `${hecho} de ${total} (${pct} %)`;
  }
  function ocupado(v) {
    for (const id of ["btn-extraer", "btn-ocr", "btn-limpiar"]) $(id).disabled = v;
    if (!v) $("btn-ocr").disabled = !docPdf;
  }

  /* ══════════ Número colombiano (SOLO para editar) ══════════
     El parseo que DECIDE vive en lib/apu_pliego.numeroColombiano, en el
     servidor. Esta copia existe porque un <input> del navegador no puede
     requerir un módulo de Node, y se limita a lo que necesita la edición
     manual: leer lo que el dueño escribe en una celda. Misma naturaleza que
     `revisarEnCliente` en admin.js — conveniencia, no autoridad. La regla es la
     misma a propósito (coma = decimal, punto = miles) porque tener dos reglas
     distintas para el mismo número sería peor que tener dos implementaciones. */
  function numeroLocal(bruto) {
    const t = String(bruto == null ? "" : bruto).trim();
    if (!t) return null;
    if (!/^[\s$€.,\-+0-9]+$/.test(t)) return null;   // el € va porque lo lleva la copia del servidor: las tres tienen que aceptar lo mismo
    let cuerpo = t.replace(/[\s$€+]/g, "");
    let signo = 1;
    if (cuerpo.startsWith("-")) { signo = -1; cuerpo = cuerpo.slice(1); }
    if (cuerpo.includes("-") || !/\d/.test(cuerpo)) return null;
    let entero = cuerpo, decimal = "";
    if (cuerpo.includes(",")) {
      const partes = cuerpo.split(",");
      if (partes.length > 2) return null;
      entero = partes[0].replace(/\./g, "");
      decimal = partes[1] || "";
    } else if (cuerpo.includes(".")) {
      const grupos = cuerpo.split(".");
      const ultimo = grupos[grupos.length - 1];
      if (ultimo.length === 3 && grupos.length >= 2) entero = grupos.join("");
      else if (ultimo.length >= 1 && ultimo.length <= 2) { entero = grupos.slice(0, -1).join(""); decimal = ultimo; }
      // UN solo punto y 4+ dígitos detrás es un DECIMAL de muchas cifras
      // («375.0000» de un Excel, «3.14159»); con varios puntos no encaja en
      // ninguna convención y es `null`. Tiene que decir lo MISMO que
      // lib/apu_pliego.numeroColombiano — hay una prueba que compara las dos.
      else if (grupos.length === 2) { entero = grupos[0]; decimal = ultimo; }
      else return null;
    }
    if (!/^\d*$/.test(entero) || !/^\d*$/.test(decimal)) return null;
    const n = parseFloat(`${entero || "0"}.${decimal || "0"}`);
    return Number.isFinite(n) ? signo * n : null;
  }

  /* ══════════ pdf.js ══════════ */
  /* EL WORKER NO PUEDE APUNTAR AL CDN, y esto es un defecto real, no una
     precaución: `new Worker(url)` clásico NO admite una URL de otro origen, así
     que `workerSrc = "https://cdnjs…/pdf.worker.min.js"` es el fallo
     intermitente típico de pdf.js — funciona en unos navegadores y en otros
     revienta al abrir el primer documento.

     La salida es traer el worker por `fetch` (cdnjs sí manda
     `Access-Control-Allow-Origin: *`) y construir un **blob del mismo origen**.
     Tres niveles, de mejor a peor, y ninguno silencioso:
       1. blob local  → worker de verdad, la pestaña no se congela;
       2. URL directa → puede fallar según el navegador, pero si funciona, mejor
          que nada;
       3. sin worker  → pdf.js corre en el hilo principal: FUNCIONA y congela la
          interfaz mientras lee. Se avisa en el chip, porque una pestaña que
          parece colgada sin explicación es peor que una lenta anunciada. */
  let pdfjsCargando = null;

  /* EL WORKER: primero la copia local (mismo origen → el blob se construye sin
     CORS), y solo si falta se intenta el CDN. Los tres niveles de siempre se
     conservan, ahora con cuatro intentos y ninguno silencioso. */
  async function traerWorker(url) {
    const r = await fetch(url, { cache: "force-cache" });
    if (!r.ok) throw new Error(String(r.status));
    return r.text();
  }

  async function fijarWorker(lib) {
    for (const url of [PDFJS_WORKER, PDFJS_WORKER_RESPALDO]) {
      try {
        const blob = new Blob([await traerWorker(url)], { type: "application/javascript" });
        lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
        return "blob";
      } catch { /* el siguiente nivel */ }
    }
    try {
      /* `new Worker(url)` clásico NO admite otro origen: esto solo puede salir
         bien con la copia local, y por eso va la local y no la del CDN. */
      lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      return "url";
    } catch {
      try { lib.GlobalWorkerOptions.workerSrc = ""; } catch { /* nada más que hacer */ }
      return "sin_worker";
    }
  }

  function cargarPdfJs() {
    if (pdfjsCargando) return pdfjsCargando;
    pdfjsCargando = new Promise((resolve, reject) => {
      if (window.pdfjsLib) return resolve(window.pdfjsLib);
      /* Gemelo del de onboarding.js: copia local primero, CDN de respaldo. */
      const intentar = (urls) => {
        const url = urls[0];
        const s = document.createElement("script");
        s.src = url;
        s.async = true;
        s.onload = () => {
          if (!window.pdfjsLib) {
            return reject(Object.assign(new Error("pdf.js se cargó pero no expuso «pdfjsLib»: probablemente esa versión "
              + "ya no trae build UMD. Fije una versión 3.x."), { recurso: "lector-pdf" }));
          }
          resolve(window.pdfjsLib);
        };
        /* El fallo se marca con un CAMPO (`recurso`), no con palabras, para que
           `Glosario.fraseDeFallo` no lo confunda con una caída de red por llevar
           la palabra «conexión». */
        s.onerror = () => {
          if (urls.length > 1) return intentar(urls.slice(1));
          reject(Object.assign(new Error(
            "No se pudo cargar el lector de PDF (ni la copia del propio sitio ni la de respaldo). Sin él el PDF no se puede leer en el navegador."), { recurso: "lector-pdf" }));
        };
        document.head.appendChild(s);
      };
      intentar([PDFJS_URL, PDFJS_URL_RESPALDO]);
    }).then(async (lib) => {
      const modo = await fijarWorker(lib);
      if (modo === "sin_worker") {
        mensaje("pdf.js no pudo arrancar su worker: la lectura corre en el hilo principal y la pestaña "
          + "se quedará quieta mientras trabaja. Es lento, no está roto.", "aviso");
      }
      return lib;
    }).catch((e) => { pdfjsCargando = null; throw e; });
    return pdfjsCargando;
  }

  /* Fragmentos de una página → líneas con las COLUMNAS separadas por TABULADOR.
     Es la pieza de la que depende todo el parseo del servidor. */
  function lineasDePagina(fragmentos) {
    const utiles = (fragmentos || []).filter((f) => f && typeof f.str === "string" && f.str.trim() !== ""
      && Array.isArray(f.transform) && f.transform.length >= 6);
    /* Se agrupa por CUBETAS de Y, no recorriendo las filas ya creadas. La
       búsqueda lineal era O(F²) sobre los fragmentos de la página: un PDF que
       ponga cada glifo en su propia coordenada Y —cosa que un documento hostil o
       simplemente raro puede hacer— congelaba la pestaña decenas de segundos por
       página, sin repintado y sin forma de cancelar. Con cubetas es O(F).

       Se prueban la cubeta propia y sus dos vecinas: un fragmento a un pelo del
       borde tiene que caer en la misma fila que el de al lado, y sin mirar las
       vecinas se partiría la fila en dos por un redondeo. */
    const ALTO_CUBETA = 3;              // unidades de PDF; ≈ media línea de 6-7 pt
    const cubetas = new Map();
    const filas = [];
    for (const f of utiles) {
      const x = Number(f.transform[4]) || 0;
      const y = Number(f.transform[5]) || 0;
      const alto = Math.abs(Number(f.height) || Number(f.transform[3]) || 10) || 10;
      const tol = Math.max(alto * 0.5, 2);
      const base = Math.round(y / ALTO_CUBETA);
      let fila = null;
      for (const k of [base, base - 1, base + 1]) {
        const cand = cubetas.get(k);
        if (cand && Math.abs(cand.y - y) <= tol) { fila = cand; break; }
      }
      if (!fila) {
        fila = { y, alto, piezas: [] };
        filas.push(fila);
        cubetas.set(base, fila);
      }
      fila.alto = Math.max(fila.alto, alto);
      fila.piezas.push({ x, ancho: Math.abs(Number(f.width) || 0), texto: f.str });
    }
    // en un PDF la Y crece HACIA ARRIBA: la primera línea es la de mayor Y
    filas.sort((a, b) => b.y - a.y);
    return filas.map((fila) => {
      fila.piezas.sort((a, b) => a.x - b.x);
      const umbralTab = Math.max(fila.alto * 1.0, 5);
      const umbralEspacio = Math.max(fila.alto * 0.18, 1);
      let salida = "";
      let previa = null;
      for (const p of fila.piezas) {
        if (previa) {
          const hueco = p.x - (previa.x + previa.ancho);
          if (hueco >= umbralTab) salida += "\t";
          else if (hueco >= umbralEspacio) salida += " ";
        }
        salida += p.texto;
        previa = p;
      }
      return salida.replace(/[ \t]+$/, "");
    }).filter((l) => l.trim() !== "").join("\n");
  }

  let docPdf = null;          // documento pdf.js vivo (para el reintento por OCR)
  let nombrePdf = null;

  async function abrirPdf(datos, nombre) {
    const pdfjs = await cargarPdfJs();
    let doc = null;
    try {
      doc = await pdfjs.getDocument({ data: datos, isEvalSupported: false }).promise;
    } catch (e) {
      const m = String((e && e.message) || e);
      if (/password/i.test(m)) {
        throw new Error("El PDF está protegido con contraseña: pdf.js no puede abrirlo. "
          + "Quite la protección (es además una de las causas de rechazo en SECOP II) y reintente.");
      }
      throw new Error(`El PDF no se pudo abrir: puede estar corrupto o no ser un PDF. (${m})`);
    }
    if (!doc.numPages) throw new Error("El PDF no tiene páginas.");
    docPdf = doc;
    nombrePdf = nombre || null;
    return doc;
  }

  /* MARCADOR DE PÁGINA: cada página va precedida de una línea `\f<n>` (form
     feed + número; el mismo formato que entiende lib/paginas en el servidor:
     hay prueba que ejecuta las dos definiciones). Así la fila de la tabla, el
     requisito del vigía y el hito del cronograma pueden citar «pág. 14». Se
     emite TAMBIÉN para una página sin texto, para que la numeración no corra. */
  const marcadorPagina = (n) => "\f" + n;
  /* Renumera los marcadores relativos del OCR (`\f1`, `\f2`…) a los números
     REALES de página. Recibe la LISTA en el mismo orden en que se enviaron las
     imágenes, no la primera página: el bucle DESCARTA las que no se pueden
     rasterizar, así que un lote 21-30 con la 21 descartada manda 9 imágenes y
     el atajo aritmético citaba todo el lote una página por debajo. Un índice
     fuera de la lista se deja tal cual: inventarle un número sería el defecto
     que esto corrige. (La misma definición vive en lib/paginas.js y hay prueba
     que EJECUTA las dos sobre la misma batería.) */
  /* LAS PÁGINAS QUE EL OCR NO LEYÓ (20-oct-2026). El servidor sigue adelante si una página de la tanda falla («39 páginas leídas valen más que un error
     global») y lo DICE en `ocr.fallos` (índice DENTRO de la tanda); el flujo de Precios lo leía y el de los documentos del proceso NO: un escaneo de
     6 páginas con 5 sin leer se guardaba «Leído · 1 página» (CO1.REQ.11033801, «PRESUPUESTO OFICIAL.pdf», 20-oct-2026).
     La cuenta es por MARCADORES, no solo por lo que el servidor diga (revisión adversaria, reproducido): una página sin marcador en el texto que volvió está
     sin leer aunque nadie la haya listado —una tanda que el servidor recortó por `max_paginas`, o el corte por 401/403 que deja las siguientes sin intentar—.
     Y las que el servicio PROCESÓ y no traían texto (`sin_texto`: en blanco, un plano, una portada) se cuentan APARTE: no son una falla y no impiden guardar,
     pero se muestran («3 de 40 páginas sin texto reconocido»). Los índices de `fallos` son DENTRO de la tanda y se traducen a la página REAL con la lista de
     `numeros` —la misma de `renumerarMarcadores`—, sin sumar a `desde` (que ignora las páginas descartadas). */
  const paginasDeTanda = (cuerpo, numeros, texto) => {
    const lista = cuerpo && cuerpo.ocr && Array.isArray(cuerpo.ocr.fallos) ? cuerpo.ocr.fallos : [];
    const reales = Array.isArray(numeros) ? numeros : [];
    const sinTexto = new Set(), fallo = new Set();
    for (const f of lista) {
      const i = Number(f && f.pagina) - 1;
      /* un índice que no cae en la lista sigue siendo una página sin leer: se cuenta contra la tanda, jamás se descarta en silencio */
      const real = Number.isInteger(i) && reales[i] != null ? reales[i] : reales[Math.min(Math.max(Number.isInteger(i) ? i : 0, 0), reales.length - 1)];
      if (real == null) continue;
      if (f && f.sin_texto === true) sinTexto.add(real); else fallo.add(real);
    }
    const presentes = new Set();
    /* solo el marcador que ocupa SU línea: un `\f4` metido DENTRO del texto de otra página (un OCR raro, un texto hostil) no cuenta como la página 4 */
    for (const m of String(texto || "").matchAll(/^[ \t]*\f(\d+)[ \t]*$/gm)) presentes.add(Number(m[1]));
    for (const n of reales) if (!presentes.has(n) && !sinTexto.has(n)) fallo.add(n);
    return { sinLeer: [...fallo], sinTexto: [...sinTexto].filter((n) => !fallo.has(n)) };
  };
  const renumerarMarcadores = (texto, numeros) => {
    const nums = Array.isArray(numeros) ? numeros : [];
    if (!nums.length) return String(texto || "");
    return String(texto || "").split(/\r\n|\r|\n/)
      .map((l) => {
        const m = /^[ \t]*\f(\d+)[ \t]*$/.exec(l);
        if (!m) return l;
        const real = nums[Number(m[1]) - 1];
        return Number.isFinite(Number(real)) ? marcadorPagina(Number(real)) : l;
      })
      .join("\n");
  };

  /* `avisar` es la barra del panel; la lectura SILENCIOSA de Mis procesos (los
     documentos del proceso, 3-sep-2026) pasa una función vacía: el MISMO bucle,
     las mismas líneas y los mismos marcadores, sin tocar la pantalla del lector. */
  async function textoDelPdf(doc, avisar = progreso) {
    const trozos = [];
    for (let n = 1; n <= doc.numPages; n++) {
      avisar(n - 1, doc.numPages, `Leyendo página ${n} de ${doc.numPages}…`);
      // ceder el hilo: sin esto la barra no se repinta en documentos largos
      await new Promise((r) => setTimeout(r, 0));
      const pagina = await doc.getPage(n);
      const contenido = await pagina.getTextContent();
      const lineas = lineasDePagina(contenido.items);
      trozos.push(marcadorPagina(n));
      if (lineas) trozos.push(lineas);
    }
    avisar(doc.numPages, doc.numPages, `${doc.numPages} página(s) leídas.`);
    return trozos.join("\n");
  }

  /* ── rasterizado para OCR ──
     Se baja la escala y la calidad hasta que la página cabe en el tope del plan
     gratuito. Si ni la más pequeña cabe, se dice: mandarla igual gastaría una
     petición para recibir un 413. */
  const bytesDeB64 = (b64) => {
    const s = String(b64 || "").replace(/\s+/g, "");
    const relleno = (s.match(/=+$/) || [""])[0].length;
    return Math.floor((s.length * 3) / 4) - relleno;
  };

  async function rasterizarPagina(doc, n) {
    const pagina = await doc.getPage(n);
    for (const escala of [2, 1.6, 1.3, 1, 0.8]) {
      const vista = pagina.getViewport({ scale: escala });
      const lienzo = document.createElement("canvas");
      lienzo.width = Math.max(1, Math.ceil(vista.width));
      lienzo.height = Math.max(1, Math.ceil(vista.height));
      const ctx = lienzo.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, lienzo.width, lienzo.height);
      await pagina.render({ canvasContext: ctx, viewport: vista }).promise;
      for (const calidad of [0.85, 0.7, 0.55]) {
        const url = lienzo.toDataURL("image/jpeg", calidad);
        const b64 = url.slice(url.indexOf(",") + 1);
        if (bytesDeB64(b64) <= TOPE_BYTES_PAGINA) return { base64: b64, mime: "image/jpeg" };
      }
    }
    return null;
  }

  /* ══════════ Llamadas al servidor ══════════ */
  /* TIEMPO MÁXIMO (15-nov-2026): el mismo de `api()` en app.js y por lo mismo. Por aquí va la fila de lectura de
     documentos (un proceso a la vez): una petición colgada la dejaba esperando para siempre. El tope es mayor que lo
     más que tarda una función en el servidor (300 s en vercel.json), así que no corta una respuesta que puede llegar. */
  const TIEMPO_MAX_PEDIR_MS = 320000;
  async function pedir(ruta, cuerpo) {
    /* la credencial es la sesión del dueño, que viaja en la cookie (el fetch de
       arriba): aquí no hay ninguna rama «sin token» que pintar */
    let r = null, datos = null;
    const corte = typeof AbortController === "function" ? new AbortController() : null;
    const reloj = corte ? setTimeout(() => corte.abort(), TIEMPO_MAX_PEDIR_MS) : null;
    try {
      r = await fetch(ruta, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
        ...(corte ? { signal: corte.signal } : {}),
      });
      try { datos = await r.json(); } catch { datos = null; }
    } catch (fallo) {
      // el corte por tiempo se dice como lo que es; el texto lo pone el Glosario (una sola copia, la misma de api() en app.js)
      const e = corte && corte.signal.aborted ? { corte_por_tiempo: true } : fallo;
      return { estado: 0, cuerpo: null, red: window.Glosario.fraseDeFallo(e) };
    } finally { if (reloj) clearTimeout(reloj); }
    if (corte && corte.signal.aborted) { const e = { corte_por_tiempo: true }; return { estado: 0, cuerpo: null, red: window.Glosario.fraseDeFallo(e) }; }   // el corte llegó leyendo el cuerpo
    return { estado: r.status, cuerpo: datos };
  }

  let contrato = null;
  async function cargarContrato() {
    try {
      const r = await fetch("/api/pliego?op=extraer-texto", {
        headers: { Accept: "application/json" }, cache: "no-store",
      });
      if (!r.ok) return;
      contrato = await r.json();
      pintarCatalogo();
    } catch { /* el contrato es una comodidad: sin él la extracción sigue funcionando */ }
  }

  function pintarCatalogo() {
    if (!contrato || !contrato.catalogo) return;
    const ocr = contrato.ocr && contrato.ocr.configurado;
    $("btn-ocr").title = ocr
      ? "Rasteriza las páginas y las manda a reconocer (OCR.space)."
      : (contrato.ocr && contrato.ocr.nota) || "OCR no configurado.";
  }

  /* ══════════ Estado de la tabla editable ══════════ */
  let filas = [];             // lo que se pinta y se edita
  let ultimaRespuesta = null;

  function nuevaFila(base = {}) {
    return {
      numeral: base.numeral == null ? "" : String(base.numeral),
      pagina: base.pagina == null ? null : Number(base.pagina),   // página del PDF; null si no se sabe
      descripcion_original: base.descripcion_original == null ? "" : String(base.descripcion_original),
      item_id: base.item_id == null ? "" : String(base.item_id),
      unidad: base.unidad == null ? "" : String(base.unidad),
      cantidad: base.cantidad == null ? null : Number(base.cantidad),
      unitario_oficial: base.unitario_oficial == null ? null : Number(base.unitario_oficial),
      total_oficial: base.total_oficial == null ? null : Number(base.total_oficial),
      nivel_mapeo: base.nivel_mapeo || "manual",
      personalizado: Boolean(base.personalizado),
      confianza: base.confianza == null ? null : Number(base.confianza),
      unidad_catalogo: base.unidad_catalogo == null ? null : String(base.unidad_catalogo),
      unidad_discrepante: Boolean(base.unidad_discrepante),
      descripcion_catalogo: base.descripcion_catalogo == null ? null : String(base.descripcion_catalogo),
      articulo_invias_candidato: base.articulo_invias_candidato == null ? null : String(base.articulo_invias_candidato),
      validacion_fila: base.validacion_fila || null,
      editada: false,
    };
  }

  /* La tabla vivía aquí y OTRA distinta en el modal de importación de app.js:
     el mismo `firme` salía verde en una pantalla y esmeralda en la otra, y
     `personalizado` era azul aquí y gris allí —donde el gris significa `manual`—.
     Ahora las dos leen `Glosario.MAPEO`, que es la única copia (12-sep-2026). */
  const insignia = (nivel) => {
    const m = (window.Glosario && window.Glosario.MAPEO) || {};
    return m[nivel] || m.manual || { chip: "bg-gray-100 text-gray-600 ring-gray-500/20", largo: "Manual" };
  };

  /* El punto tipográfico ● hereda el color del chip; un emoji lo dibuja el
     sistema operativo con su propia paleta (la regla de toda la interfaz). */
  const SEMAFORO = {
    verde: ["bg-green-100 text-green-800", "● Verde · filas y total cuadran"],
    amarillo: ["bg-amber-100 text-amber-800", "● Amarillo · exige confirmación humana"],
    rojo: ["bg-red-100 text-red-800", "● Rojo · lectura poco fiable: verifique contra el PDF"],
  };

  /* «sin dato» NUNCA se pinta como 0: cero y «no sé» son cosas distintas, y es
     el defecto que este proyecto ya cerró dos veces. */
  const celdaNumero = (v) => (v == null ? "" : fmt.format(v));

  function pintarTabla() {
    const cuerpo = $("r-items");
    cuerpo.innerHTML = filas.map((f, i) => {
      const { chip: clase, largo: etiqueta } = insignia(f.nivel_mapeo);
      /* UN HECHO NO PUEDE VIVIR EN UN `title` (13-sep-2026, hermano vivo de
         M-IE-06). En un teléfono no hay tooltip, y esta es LA pantalla donde se
         fija el precio de la oferta: la unidad del catálogo va en el TEXTO, como
         ya hace la celda de al lado con «sin dato». Los símbolos que quedan llevan
         nombre accesible con `role="img"` — un `<span>` a secas es role=generic y
         NO admite nombre, así que un `aria-label` suelto ahí no lo lee nadie
         (la lección de M-IE-19: el nombre se le pregunta al navegador). */
      const cuadre = f.validacion_fila && f.validacion_fila.estado === "no_cuadra"
        ? '<span role="img" class="ml-1 text-red-600" aria-label="La cantidad por el valor unitario no da este total"'
          + ' title="La cantidad por el valor unitario no da este total">≠</span>' : "";
      /* «Sin dato» NO es «otra unidad»: `unidad_discrepante` sale de
         `unidad != null && unidad !== unidad_catalogo` (lib/apu_mapeo.js), así que
         un ítem del catálogo sin unidad la marca como discrepante y el aviso
         servía «la mide en ; no se convierte». Ahí no se afirma la discrepancia:
         se dice que no se pudo comparar. */
      const disc = !f.unidad_discrepante ? ""
        : `<span class="mt-0.5 block text-xs text-amber-700">${f.unidad_catalogo
          ? `el catálogo la mide en ${esc(f.unidad_catalogo)}; no se convierte`
          : "no se pudo comparar con la unidad del catálogo"}</span>`;
      const sinCantidad = f.cantidad == null
        ? '<span class="text-xs text-amber-700">sin dato</span>' : "";
      /* CADA CELDA EDITABLE SE ANUNCIA POR SU NOMBRE (5-sep-2026): sin
         `aria-label` el lector de pantalla leía «cuadro de edición» seis veces
         por fila. El nombre lleva de qué fila es, que es lo que las distingue. */
      const deLaFila = esc(f.descripcion_original || f.numeral || `fila ${i + 1}`);
      return `<tr data-i="${i}" class="align-top">
        <td class="py-1.5 pr-2 text-xs text-gray-400">${esc(f.numeral || "")}${f.pagina != null ? `<br><span class="text-xs">página ${f.pagina} del PDF</span>` : ""}</td>
        <td class="py-1.5 pr-2"><input data-campo="descripcion_original" value="${esc(f.descripcion_original)}" aria-label="Descripción de la ${deLaFila}"
             class="celda-edit w-full min-w-[16rem] rounded-lg border border-transparent px-2 py-1 text-sm hover:border-gray-300 focus:border-gray-900 focus:outline-none"></td>
        <td class="py-1.5 pr-2"><input data-campo="item_id" list="catalogo-items" value="${esc(f.item_id)}" aria-label="Código del catálogo para ${deLaFila}"
             placeholder="(personalizado)"
             class="celda-edit w-40 rounded-lg border border-transparent px-2 py-1 font-mono text-xs hover:border-gray-300 focus:border-gray-900 focus:outline-none"></td>
        <td class="py-1.5 pr-2"><input data-campo="unidad" value="${esc(f.unidad)}" aria-label="Unidad de ${deLaFila}"
             class="celda-edit w-16 rounded-lg border border-transparent px-2 py-1 text-sm hover:border-gray-300 focus:border-gray-900 focus:outline-none">${disc}</td>
        <td class="py-1.5 pr-2 text-right"><input data-campo="cantidad" value="${esc(celdaNumero(f.cantidad))}" aria-label="Cantidad de ${deLaFila}"
             class="celda-edit w-24 rounded-lg border border-transparent px-2 py-1 text-right text-sm hover:border-gray-300 focus:border-gray-900 focus:outline-none">${sinCantidad}</td>
        <td class="py-1.5 pr-2 text-right"><input data-campo="unitario_oficial" value="${esc(celdaNumero(f.unitario_oficial))}" aria-label="Valor unitario del pliego para ${deLaFila}"
             class="celda-edit w-28 rounded-lg border border-transparent px-2 py-1 text-right text-sm hover:border-gray-300 focus:border-gray-900 focus:outline-none"></td>
        <td class="py-1.5 pr-2 text-right"><input data-campo="total_oficial" value="${esc(celdaNumero(f.total_oficial))}" aria-label="Valor total del pliego para ${deLaFila}"
             class="celda-edit w-32 rounded-lg border border-transparent px-2 py-1 text-right text-sm hover:border-gray-300 focus:border-gray-900 focus:outline-none">${cuadre}</td>
        <td class="py-1.5 pr-2"><span class="rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${clase}">${etiqueta}</span>
            ${f.editada ? '<span class="ml-1 text-[11px] text-gray-400">editada</span>' : ""}</td>
        <td class="py-1.5"><button data-borrar="${i}" type="button" title="Quitar la fila" aria-label="Quitar la fila: ${deLaFila}"
             class="rounded-lg px-2 py-1 text-xs text-gray-400 transition hover:bg-red-50 hover:text-red-600">✕</button></td>
      </tr>`;
    }).join("");
    pintarTarjetas();
  }

  /* LA SUMA CAMBIA ARRIBA MIENTRAS SE TECLEA ABAJO (13-sep-2026). `#r-items` está DEBAJO
     de `#r-tarjetas` en el documento: se escribe una cantidad mirando la tabla y la cifra
     en pesos que fija el precio de la oferta se reescribe fuera del campo de visión. Es
     ceguera al cambio —un cambio grande, a la vista, pasa desapercibido si ocurre fuera
     del foco de atención— y aquí el que no se ve es el número con el que se oferta.
     Se señala de dos maneras, y las dos SOLO cuando la cifra cambió de verdad (comparando
     el texto ya formateado: teclear en la descripción no dispara nada):
     · a la vista, un realce de 480 ms en la tarjeta de la suma. Como el innerHTML se
       reemplaza entero, el nodo es nuevo en cada pintado y la animación arranca sola: no
       hace falta quitar y volver a poner la clase.
     · al oído, la región viva `#r-suma-aviso`, con RETARDO: sin él, escribir «1000000»
       son siete pulsaciones y siete anuncios. Se anuncia la cifra que quedó. */
  let valoresPrevios = null, avisoSuma = null;
  /* EL ESTADO ES DEL DOCUMENTO, NO DE LA PÁGINA (13-sep-2026). Sin esto, el SEGUNDO pliego de la
     sesión nace con la cifra del primero en memoria: su primera pintada se marca como «cambió» y se
     anuncia un total que el usuario no ha tocado. Se olvida al cargar otro pliego y al limpiar, y de
     paso se cancela el temporizador pendiente para que no hable de un pliego que ya no está. */
  function olvidarTarjetas() { valoresPrevios = null; clearTimeout(avisoSuma); avisoSuma = null; }

  function pintarTarjetas() {
    const conCantidad = filas.filter((f) => f.cantidad != null).length;
    const sumaTotales = filas.reduce((a, f) => a + (f.total_oficial == null ? 0 : f.total_oficial), 0);
    const conTotal = filas.filter((f) => f.total_oficial != null).length;
    /* LAS CUATRO, NO SOLO LA SUMA. El primer arreglo realzaba únicamente «Suma de totales» y dejaba
       vivo al hermano: «Con cantidad» pasa de «todas legibles» a «1 sin dato» en la misma pintada, a
       la misma distancia del cursor y con el mismo silencio. Se compara el valor de CADA tarjeta con
       el de la pintada anterior. El realce va donde cambió; el ANUNCIO, solo en la cifra en pesos,
       que es la única que merece interrumpir a un lector de pantalla. */
    const cuadros = [
      { titulo: "Ítems", valor: fmt.format(filas.length),
        nota: `${filas.filter((f) => f.nivel_mapeo === "firme").length} mapeados en firme` },
      { titulo: "Con cantidad", valor: fmt.format(conCantidad),
        nota: filas.length - conCantidad ? `${filas.length - conCantidad} sin dato` : "todas legibles" },
      { titulo: "Suma de totales", valor: conTotal ? fmtCOP.format(sumaTotales) : "sin dato",
        nota: conTotal ? `sobre ${conTotal} de ${filas.length} filas` : "el pliego no trae precios", anuncia: true },
      { titulo: "Personalizados", valor: fmt.format(filas.filter((f) => f.personalizado || !f.item_id).length),
        nota: "fuera del catálogo: no es un error" },
    ];
    /* la PRIMERA pintada no es un cambio: es la cifra apareciendo por primera vez */
    const previos = valoresPrevios;
    /* se compara TODO lo que la tarjeta enseña, no solo la cifra: «Con cantidad» conserva el «1» y
       pasa de «todas legibles» a «1 sin dato», que es un cambio de significado con el mismo número */
    const visible = (c) => `${c.valor}\u00b7${c.nota}`;
    const cambio = (i) => previos !== null && previos[i] !== visible(cuadros[i]);
    valoresPrevios = cuadros.map(visible);
    $("r-tarjetas").innerHTML = cuadros.map((c, i) => `<div class="rounded-xl bg-gray-50 p-4 ring-1 ring-inset ring-gray-900/5${cambio(i) ? " dato-cambio" : ""}">
        <p class="text-xs uppercase tracking-wide text-gray-400">${esc(c.titulo)}</p>
        <p class="mt-1 text-lg font-semibold tracking-tight">${c.valor}</p>
        ${c.nota ? `<p class="mt-0.5 text-[11px] text-gray-400">${esc(c.nota)}</p>` : ""}
      </div>`).join("");
    const iSuma = cuadros.findIndex((c) => c.anuncia);
    if (!cambio(iSuma)) return;
    const aviso = $("r-suma-aviso");
    if (!aviso) return;
    /* CON SU CALIFICADOR: la tarjeta enseña «sobre 4 de 5 filas» debajo de la cifra, y una suma
       parcial leída sin esa coletilla suena a total del pliego. Se anuncia lo mismo que se ve. */
    clearTimeout(avisoSuma);
    avisoSuma = setTimeout(() => { aviso.textContent = `Suma de totales: ${cuadros[iSuma].valor}, ${cuadros[iSuma].nota}.`; }, 700);
  }

  $("r-items").addEventListener("input", (e) => {
    const campo = e.target.getAttribute && e.target.getAttribute("data-campo");
    if (!campo) return;
    const tr = e.target.closest("tr");
    const i = Number(tr && tr.getAttribute("data-i"));
    if (!Number.isInteger(i) || !filas[i]) return;
    const bruto = e.target.value;
    if (campo === "cantidad" || campo === "unitario_oficial" || campo === "total_oficial") {
      // vacío = «sin dato» (null), no 0. Escribir 0 sí es escribir un cero.
      filas[i][campo] = bruto.trim() === "" ? null : numeroLocal(bruto);
    } else {
      filas[i][campo] = bruto;
    }
    filas[i].editada = true;
    if (campo === "item_id") {
      filas[i].personalizado = !bruto.trim();
      filas[i].nivel_mapeo = "manual";
    }
    pintarTarjetas();
  });

  $("r-items").addEventListener("click", (e) => {
    const idx = e.target.getAttribute && e.target.getAttribute("data-borrar");
    if (idx == null) return;
    const i = Number(idx);
    if (!Number.isInteger(i)) return;
    filas.splice(i, 1);
    pintarTabla();
  });

  $("pl-btn-agregar").addEventListener("click", () => {
    filas.push(nuevaFila({}));
    pintarTabla();
  });

  $("pl-btn-exportar").addEventListener("click", () => {
    const salida = {
      _meta: {
        generado: new Date().toISOString(),
        archivo: nombrePdf,
        advertencia: (ultimaRespuesta && ultimaRespuesta.advertencia)
          || "La extracción automática puede tener errores. Verifique los datos contra el pliego original.",
        confianza: ultimaRespuesta && ultimaRespuesta.confianza,
        editado_a_mano: filas.some((f) => f.editada),
      },
      objeto_proceso: $("pliego-objeto").value.trim() || null,
      unspsc: $("pliego-unspsc").value.trim() || null,
      precio_base: numeroLocal($("pliego-precio").value),
      items: filas.map((f, i) => ({
        orden: i + 1, numeral: f.numeral || null, item_id: f.item_id || null,
        descripcion_original: f.descripcion_original, unidad: f.unidad || null,
        cantidad: f.cantidad, unitario_oficial: f.unitario_oficial, total_oficial: f.total_oficial,
        personalizado: Boolean(f.personalizado || !f.item_id), editada: f.editada,
      })),
      validacion: ultimaRespuesta && ultimaRespuesta.validacion,
    };
    const blob = new Blob([JSON.stringify(salida, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `apu_items_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  /* ══════════ Pintado del resultado ══════════ */
  function pintarResultado(cuerpo, sello = null) {
    ultimaRespuesta = cuerpo;
    /* pliego NUEVO: se olvida lo que valían las tarjetas del anterior (ver `olvidarTarjetas`) */
    olvidarTarjetas();
    filas = (cuerpo.items || []).map(nuevaFila);
    // Fase 4 · el guardián del Formulario 1 (pestaña Precios) compara la oferta
    // con ESTOS ítems: se exponen tal cual salieron del lector
    /* LA BASE DE PRECIO VIAJA CON LOS ÍTEMS, y sin ella el guardián comparaba
       peras con manzanas: los unitarios del lector son COSTO DIRECTO cuando el
       pliego declara su AIU aparte (que es lo normal), mientras el editor manda
       los suyos CON AIU. Restarlos sin convertir daba a TODO ítem bien costeado
       un «+25 % por encima» y la alerta de «puede costar el proceso».
       Sin AIU declarado la base va en `null` —no se adivina—, y entonces el
       servidor responde «sin referencia» con el motivo en vez de una cifra. */
    const aiuDoc = cuerpo.aiu_declarado && typeof cuerpo.aiu_declarado.total === "number" ? cuerpo.aiu_declarado.total : null;
    try { window.__pliegoUltimo = { items: filas.map((f) => ({ numeral: f.numeral, pagina: f.pagina, descripcion: f.descripcion_original, unidad: f.unidad, cantidad: f.cantidad, unitario_oficial: f.unitario_oficial, total_oficial: f.total_oficial })), leido_el: new Date().toISOString(), id_proceso: sello ? sello.id : idProcesoActual(), base_precio: aiuDoc != null ? "costo_directo" : null,
      /* el AIU con TODA su precisión: redondeado a un decimal (28,93 → 28,9) daba
         alertas falsas «por encima» a quien costeó igual (revisión adversaria) */
      aiu_total_pct: aiuDoc != null ? aiuDoc * 100 : null,
      /* con qué variante cuadró el presupuesto oficial: «sin_iva» evita sumarle el
         IVA de la utilidad a la oferta (lib/apu_pliego, variante_que_cuadro) */
      variante_iva: cuerpo.documento && cuerpo.documento.variante_que_cuadro ? cuerpo.documento.variante_que_cuadro : null }; } catch { /* sin ventana */ }
    $("seccion-resultado").classList.remove("hidden");

    const [claseSem, textoSem] = SEMAFORO[(cuerpo.confianza && cuerpo.confianza.color) || "amarillo"] || SEMAFORO.amarillo;
    $("r-semaforo").className = `rounded-full px-3 py-1 text-xs font-semibold ${claseSem}`;
    $("r-semaforo").textContent = textoSem;

    // datalist del catálogo: los códigos que el servidor conoce
    const vistos = [...new Set((cuerpo.items || []).map((i) => i.item_id).filter(Boolean))];
    $("catalogo-items").innerHTML = vistos.map((c) => `<option value="${esc(c)}"></option>`).join("");

    pintarTabla();

    const v = cuerpo.validacion || {};
    const f = v.filas || {};
    const doc = v.documento || {};
    const partes = [];
    if (f.con_precio) {
      partes.push(`Filas con precio: ${f.cuadran} de ${f.con_precio} cuadran`
        + `${f.ratio == null ? "" : ` (${(f.ratio * 100).toFixed(1)} %)`}.`);
    } else {
      partes.push("El documento no trae precios unitarios: no hay aritmética de fila que validar.");
    }
    if (doc.estado === "cuadra") partes.push(`La suma cuadra con el presupuesto oficial usando el AIU declarado (variante ${esc(doc.variante_que_cuadro || "—")}).`);
    else if (doc.estado === "diagnostico") partes.push("Sin AIU declarado: el cuadre del documento es diagnóstico y no produce verde.");
    else if (doc.estado === "no_cuadra") partes.push("La suma NO cuadra con el presupuesto oficial.");
    if (cuerpo.fuente === "ocr") partes.push("Texto obtenido por OCR: la tasa de error es más alta que en un PDF nativo.");
    $("r-nota").textContent = partes.join(" ");

    const d = cuerpo.diagnostico || {};
    $("r-diagnostico").innerHTML = [
      `<p><strong>Líneas leídas:</strong> ${fmt.format(d.lineas_leidas == null ? 0 : d.lineas_leidas)}${d.truncado ? " (truncado)" : ""}</p>`,
      `<p><strong>Cabecera detectada:</strong> ${d.cabecera_detectada ? esc(d.cabecera_detectada.join(", ")) : "ninguna — se usó la firma de unidad"}</p>`,
      `<p><strong>Vías de reconocimiento:</strong> ${esc(JSON.stringify(d.vias_de_reconocimiento || {}))}</p>`,
      `<p><strong>Descartadas:</strong> ${esc(JSON.stringify(d.descartadas || {}))}</p>`,
      (d.ejemplos_no_reconocidos && d.ejemplos_no_reconocidos.length)
        ? `<div><strong>Líneas no reconocidas (muestra):</strong><ul class="mt-1 space-y-0.5 font-mono">${d.ejemplos_no_reconocidos.map((l) => `<li class="truncate">${esc(l)}</li>`).join("")}</ul></div>`
        : "",
      (cuerpo.tipologias_probables && cuerpo.tipologias_probables.length)
        ? `<p><strong>Tipología del objeto:</strong> ${cuerpo.tipologias_probables.map((t) => `${esc(t.nombre)} (${t.puntaje})`).join(" · ")}</p>`
        : "<p><strong>Tipología del objeto:</strong> no determinada (sin objeto o sin términos ancla)</p>",
    ].filter(Boolean).join("");

    avisos(cuerpo.avisos);
  }

  /* ══════════ Flujo principal ══════════ */
  function contexto() {
    return {
      objeto_proceso: $("pliego-objeto").value.trim(),
      unspsc: $("pliego-unspsc").value.trim(),
      precio_base: numeroLocal($("pliego-precio").value),
    };
  }

  async function bytesDeEntrada() {
    const archivo = $("pliego-archivo").files && $("pliego-archivo").files[0];
    const url = $("pliego-url").value.trim();

    if (archivo) {
      const nombre = archivo.name || "documento";
      if (/\.txt$/i.test(nombre) || archivo.type === "text/plain") {
        const texto = await archivo.text();
        return { texto, nombre };
      }
      const buffer = await archivo.arrayBuffer();
      return { datos: new Uint8Array(buffer), nombre };
    }
    if (url) {
      chip("Descargando el PDF…", { girando: true });
      const r = await pedir("/api/pliego?op=descargar", { url });
      if (r.red) throw new Error(r.red);   // `red` ya viene redactado (Glosario.fraseDeFallo)
      if (r.estado !== 200 || !r.cuerpo || !r.cuerpo.ok) {
        // el «qué hacer» del servidor viaja con el error (Glosario.errorDelServidor, 6-sep-2026)
        throw new Error(window.Glosario.errorDelServidor(r.cuerpo) || `El servidor respondió ${r.estado}.`);
      }
      const bin = atob(r.cuerpo.base64);
      const datos = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) datos[i] = bin.charCodeAt(i);
      return { datos, nombre: url.split("/").pop() || "documento.pdf" };
    }
    throw new Error("Seleccione un archivo PDF o pegue la URL del pliego.");
  }

  async function extraer() {
    mensaje(null); avisos(null);
    ocupado(true);
    docPdf = null;
    const sello = selloLectura();
    $("btn-ocr").disabled = true;
    try {
      const entrada = await bytesDeEntrada();
      let texto = entrada.texto || "";
      if (!texto) {
        chip("Abriendo el PDF…", { girando: true });
        const doc = await abrirPdf(entrada.datos, entrada.nombre);
        chip(`Leyendo ${doc.numPages} página(s)…`, { girando: true });
        texto = await textoDelPdf(doc);
        $("btn-ocr").disabled = false;
      } else {
        nombrePdf = entrada.nombre;
      }
      progreso(null);
      if (!lecturaVigente(sello)) return descartarLectura();

      const largo = texto.trim().length;
      const paginas = docPdf ? docPdf.numPages : 1;
      const porPagina = largo / paginas;
      if (largo < MIN_TEXTO_UTIL || (docPdf && porPagina < MIN_CARACTERES_POR_PAGINA)) {
        chip("Sin capa de texto: parece escaneado", {});
        mensaje(`pdf.js extrajo ${largo} caracteres en ${paginas} página(s) (${porPagina.toFixed(0)} por página): `
          + "este PDF no tiene capa de texto utilizable, casi seguro es un escaneo. Eso no significa que el "
          + "documento esté vacío. Pulse «Reintentar con OCR» para rasterizar las páginas y mandarlas a reconocer.",
        "aviso");
        return;
      }

      chip("Analizando la tabla…", { girando: true });
      // el NOMBRE viaja hasta el vigía: el servidor solo guarda como versión del pliego lo que se llama así
      await enviarTexto(texto, sello, entrada.nombre);
    } catch (e) {
      progreso(null);
      chip("Error", {});
      mensaje((e && e.message) || "Error desconocido al leer el pliego.", "error");
    } finally {
      ocupado(false);
    }
  }

  async function enviarTexto(texto, sello = selloLectura(), nombre = null) {
    const ctx = contexto();
    const r = await pedir("/api/pliego?op=extraer-texto", {
      texto_extraido: texto,
      objeto_proceso: ctx.objeto_proceso,
      unspsc: ctx.unspsc,
      precio_base: ctx.precio_base,
    });
    if (!lecturaVigente(sello)) return descartarLectura();
    manejarRespuesta(r, sello);
    /* Fase 5 · vigía de adendas + cronograma: con el texto ya en la mano se
       registra la versión del pliego (si el editor tiene un proceso abierto)
       y se pintan «la entidad cambió las reglas» y el cronograma. Nunca
       bloquea la extracción: falla en silencio hacia un aviso. */
    vigilarPliego(texto, sello, nombre).catch(() => {});
  }

  /* El id del proceso lo tiene el editor de APU (campo id-proceso) cuando se
     llegó desde una tarjeta; sin él, el vigía no puede guardar versiones y lo
     dice. El perfil es el del selector del tablero. */
  function idProcesoActual() { const el = document.getElementById("id-proceso"); return el ? el.value.trim() : ""; }
  function perfilActual() { const el = document.getElementById("f-perfil"); return el ? el.value : ""; }
  /* EL SELLO DE LA LECTURA (N11-A, revisión adversaria del 28-sep-2026). Leer un
     pliego tarda —pdf.js, el OCR por tandas, el servidor— y mientras tanto se
     puede abrir OTRO proceso: app.js llama a `limpiar` y cambia el campo del id.
     Sin sello, la respuesta que llegaba tarde se pintaba igual y se guardaba en
     `window.__pliegoUltimo` con el id del proceso NUEVO: la revisión de la oferta
     comparaba el Formulario 1 del nuevo contra los ítems del anterior, y el vigía
     guardaba el texto de un pliego como versión del otro. Cada lectura nace con
     la generación y el id de su momento; `limpiar` sube la generación, y lo que
     vuelve con un sello viejo se descarta diciéndolo. */
  let generacionLectura = 0;
  function selloLectura() { return { gen: generacionLectura, id: idProcesoActual() }; }
  function lecturaVigente(sello) { return !sello || (sello.gen === generacionLectura && sello.id === idProcesoActual()); }
  function descartarLectura() {
    /* el PDF que se estaba leyendo es del proceso anterior: `abrirPdf` lo deja en `docPdf` al
       terminar, aunque `limpiar` ya hubiera pasado, y «Reintentar con OCR» lo habría leído
       como pliego del nuevo (segunda revisión, 28-sep-2026) */
    docPdf = null; nombrePdf = null;
    $("btn-ocr").disabled = true;
    chip("Lectura descartada", {});
    mensaje("La lectura del pliego terminó después de que se abriera otro proceso o se limpiara el lector, "
      + "así que no se usó: pertenecía al proceso anterior. Vuelva a leer el pliego de este proceso.", "aviso");
  }
  async function vigilarPliego(texto, sello = selloLectura(), nombre = null) {
    const caja = document.getElementById("pl-vigia");
    if (!caja) return;
    const id = sello.id;
    let html = "";
    /* el dictamen del pliego cuelga de aquí con su PROPIO try/catch: nada suyo
       puede romper el pintado del vigía ni del cronograma */
    let dictamenArgs = { id: "", cambio: false, falloVigia: null };
    let noEsElPliego = false;
    if (!id) {
      html += `<p class="text-gray-600">Para vigilar las adendas de este pliego abra el proceso desde su tarjeta («Calcular mi precio»): así el lector sabe de qué proceso es el pliego y guarda cada versión.</p>`;
    } else {
      const r = await pedir("/api/pliego?op=diff", { id_proceso: id, texto, perfil: perfilActual(), nombre_archivo: nombre || null });
      if (!lecturaVigente(sello)) return;
      const c = r.cuerpo || {};
      /* NO ERA EL PLIEGO (18-oct-2026): el Formulario 1, una adenda o un nombre que no dice qué es no se
         guardan como versión del pliego. No es un fallo: se dice por qué, y el dictamen sigue mostrando
         el del pliego que ya estaba guardado (sin «Primero hay que guardar el texto del pliego») */
      noEsElPliego = c.no_es_el_pliego === true;
      dictamenArgs = { id, cambio: !!c.cambio, falloVigia: c.ok || noEsElPliego ? null : (c.error || window.Glosario.fraseDeFallo({ status: r.estado })) };
      if (noEsElPliego) html += `<p class="font-medium text-amber-700">${esc(c.error || "Este archivo no es el pliego: no se guarda como versión del pliego")}.</p>`;
      else if (!c.ok) html += `<p class="text-gray-600">No se pudo guardar la versión del pliego: ${esc(c.error || window.Glosario.fraseDeFallo({ status: r.estado }))}.</p>`;
      else {
        html += `<p class="font-medium" style="color: var(--text-primary);">${esc(c.mensaje || "")}</p>`;
        const cambios = (c.diff && c.diff.habilitantes && c.diff.habilitantes.cambios) || [];
        if (c.cambio) {
          html += cambios.length
            ? `<ul class="mt-2 space-y-1">${cambios.map((x) => `<li><span aria-hidden="true">${x.afecta ? "●" : "○"}</span> ${esc(x.mensaje)}${x.pagina != null ? ` <span class="text-xs text-gray-500">(pág. ${x.pagina})</span>` : ""}</li>`).join("")}</ul>`
            : `<p class="mt-1 text-gray-600">Cambió el texto, pero ninguno de los requisitos con cifra que la app sabe leer (capital de trabajo, patrimonio, liquidez, endeudamiento, experiencia, plazo)${c.diff && c.diff.parrafos ? ` (${c.diff.parrafos.modificados.length} párrafos modificados, ${c.diff.parrafos.anadidos.length} nuevos, ${c.diff.parrafos.quitados.length} retirados)` : ""}. Léalo: puede haber cambiado algo que no es una cifra.</p>`;
        }
        html += `<p class="mt-1 text-xs text-gray-500">Versión ${c.version} de este pliego guardada${c.recortado ? " (texto recortado)" : ""}. La comparación de requisitos es una lectura automática del texto: confírmela contra el pliego.</p>`;
      }
    }
    /* cronograma (dataset + texto): siempre, con o sin id. Con un archivo que NO es el pliego, el del pliego guardado:
       si no, la lista de aquí diría unas fechas y el .ics y Mis procesos otras (2.ª revisión adversaria, una adenda) */
    const rc = await pedir("/api/pliego?op=cronograma", noEsElPliego ? { id_proceso: id } : { id_proceso: id || undefined, texto });
    if (!lecturaVigente(sello)) return;
    const cc = rc.cuerpo || {};
    if (cc.ok && Array.isArray(cc.hitos) && cc.hitos.length) {
      html += `<p class="mt-3 text-xs font-medium uppercase tracking-wide text-gray-500">Cronograma</p>
        <ul class="mt-1 space-y-0.5">${cc.hitos.map((h) => `<li>${esc(h.fecha.split("-").reverse().join("/"))} — ${esc(h.etiqueta)} <span class="text-xs text-gray-400">(${h.origen === "pliego" ? `pliego${h.pagina != null ? `, pág. ${h.pagina}` : ""}` : "SECOP II"})</span></li>`).join("")}</ul>`;
      if (cc.avisos && cc.avisos.length) html += `<p class="mt-2 text-xs text-gray-500">Avisos a 7, 3 y 1 día: ${cc.avisos.slice(0, 3).map((a) => esc(a.aviso.split("-").reverse().join("/") + " · " + a.mensaje)).join(" · ")}${cc.avisos.length > 3 ? ` · y ${cc.avisos.length - 3} más` : ""}.</p>`;
      if (cc.ics_url) html += `<a class="mt-2 inline-block text-sm font-medium underline" style="color: var(--accent);" href="${esc(cc.ics_url)}">Descargar al calendario (.ics)</a>`;
    } else if (cc.ok) {
      html += `<p class="mt-3 text-xs text-gray-500">No se leyó ninguna fecha de cronograma en el pliego${cc.fuentes && cc.fuentes.lineas_hito_sin_fecha ? ` (${cc.fuentes.lineas_hito_sin_fecha} líneas de hito sin fecha legible)` : ""}.</p>`;
    }
    caja.innerHTML = html;
    caja.classList.remove("hidden");
    dictamenCaja = null; dictamenPerfil = null; // el lector pinta en su propia caja, con el perfil de la barra
    try { await cargarDictamen(dictamenArgs.id, { cambio: dictamenArgs.cambio, falloVigia: dictamenArgs.falloVigia, vigente: () => lecturaVigente(sello) }); } catch { /* el dictamen nunca tumba el vigía */ }
  }

  /* ══════════ Dictamen del pliego (proyecto «Don Héctor», 2-sep-2026) ══════════
     El texto que el vigía acaba de guardar se manda a un modelo de lenguaje y
     vuelve como HECHOS citados por página, verificados en el servidor
     (lib/dictamen.js). Aquí solo se pinta: nada de lo que se ve sale de un
     cálculo del navegador. `pintarDictamen` es una función AUTOCONTENIDA (recibe
     `esc` y `MARCA` por parámetro) para que la suite la EJECUTE sobre un fixture
     con `extraerFn`, igual que hace con `parsearCsv`. */
  let dictamenAbort = null;
  /* quién pidió el dictamen EN CURSO: la caja activa puede cambiar mientras dura (el vigía del
     lector la reclama al pintar), y «Limpiar» solo cancela el del lector */
  let dictamenDelLector = false;
  let dictamenReloj = null;
  let dictamenUltimo = null;
  /* Dónde se pinta el dictamen y con qué perfil. Por defecto, la caja del lector
     (#pl-dictamen) y el perfil de la barra; Mis procesos (app.js) puede pedir el
     MISMO flujo en otra caja con `window.__pliegoDictamenEn(caja, id, perfil)`
     — una segunda copia del flujo divergiría a la primera corrección. Los
     botones se buscan DENTRO de la caja, no en el documento: así dos cajas no
     se pisan los ids. */
  let dictamenCaja = null;
  let dictamenPerfil = null;
  const cajaDictamen = () => dictamenCaja || $("pl-dictamen");
  const enCaja = (id) => { const c = cajaDictamen(); return c ? c.querySelector(`#${id}`) : null; };
  const perfilDictamen = () => dictamenPerfil || perfilActual();

  async function pedirGet(ruta) {
    let r = null, datos = null;
    try {
      r = await fetch(ruta, { headers: { Accept: "application/json" }, cache: "no-store" });
    } catch (e) {
      return { estado: 0, cuerpo: null, red: window.Glosario.fraseDeFallo(e) };
    }
    try { datos = await r.json(); } catch { datos = null; }
    return { estado: r.status, cuerpo: datos };
  }

  function pintarDictamen(r, ctx) {
    const esc = ctx.esc;
    const MARCA = ctx.MARCA;
    const d = r.dictamen || {};
    const ver = r.verificacion || {};
    const apartadas = Array.isArray(r.no_verificados) ? r.no_verificados : [];
    const dinero = (n) => `$${Math.round(Number(n)).toLocaleString("es-CO")}`;
    const cifra = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString("es-CO", { maximumFractionDigits: 2 }) : "");
    const valorDe = (clave, v) => (v == null ? "" : /_cop$/.test(clave) ? dinero(v) : cifra(v));
    const fecha = (iso) => { const s = String(iso || "").slice(0, 10).split("-"); return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : ""; };
    const veredicto = String(d.veredicto || "sin_hechos_comprobados");
    /* LAS CUATRO CLASES VAN COMPLETAS (5-sep-2026). Antes esto guardaba solo el
       color («green») y la plantilla armaba `text-${color}-700`: una utilidad
       construida en tiempo de ejecución que el compilador de Tailwind NO puede
       ver. Desde que la hoja se compila fuera del navegador y se sirve desde
       public/tailwind.css, una clase armada por trozos es una clase que no
       existe — y el veredicto del pliego saldría en negro. La suite censa que
       ninguna clase se arme mezclando literal e interpolación. */
    const COLOR = { presentarse: "text-green-700", presentarse_con_reservas: "text-amber-700", no_presentarse: "text-red-700", sin_hechos_comprobados: "text-gray-700" };
    const TEXTO = { presentarse: "Puede presentarse", presentarse_con_reservas: "Puede presentarse, con reservas", no_presentarse: "No conviene presentarse", sin_hechos_comprobados: "Falta información para opinar" };
    const color = COLOR[veredicto] || "text-gray-700";
    const gris = veredicto === "sin_hechos_comprobados";
    const donde = (x) => {
      if (x.pagina_real != null && x.pagina != null && x.pagina_real !== x.pagina) return `está en la página ${x.pagina_real}`;
      if (x.pagina != null) return `pág. ${x.pagina}`;
      if (x.pagina_real != null) return `está en la página ${x.pagina_real}`;
      return "según los datos del proceso";
    };
    /* EL RASTRO DE LECTURA (5-nov-2026, proceso 5.3): la cita se comprobó contra el texto guardado, no contra el PDF. Si
       ese texto salió de un escaneo (y la cita trae cifras), la página trae muy poco texto o el documento tiene indicios de
       lectura rota, se dice «verifíquela en el PDF» con el porqué. Una sola copia, aquí: el servidor manda los hechos
       (lib/dictamen.rastroDeLectura) y solo la pantalla los usa. La página con poco texto y el documento con indicios,
       siempre; el escaneo, solo si la cita trae cifras (lo que el OCR suele equivocar es un dígito). No aparta nada. */
    const rastro = r.rastro_lectura && typeof r.rastro_lectura === "object" ? r.rastro_lectura : null;
    const porQueVerificar = (x) => {
      if (!x || !rastro || typeof x.cita !== "string" || !x.cita.trim()) return null;
      if (rastro.indicio_documento) return rastro.indicio_documento;
      const pag = Number.isInteger(x.pagina_real) ? x.pagina_real : Number.isInteger(x.pagina) ? x.pagina : null;
      if (pag != null && Array.isArray(rastro.paginas_con_poco_texto) && rastro.paginas_con_poco_texto.includes(pag)) return "esa página trae muy poco texto frente al resto del pliego";
      if (rastro.origen === "ocr" && /\d/.test(x.cita)) return "el pliego se leyó de un escaneo y la cita trae cifras";
      return null;
    };
    const verifique = (x) => { const m = porQueVerificar(x); return m ? `<br><span class="text-xs font-medium text-amber-700">Verifíquela en el PDF: ${esc(m)}.</span>` : ""; };
    const item = (x) => `<li>${esc(x.texto)} <span class="text-xs text-gray-500">(${esc(donde(x))})</span>${x.cita ? `<br><span class="text-xs italic text-gray-500">«${esc(x.cita)}»</span>` : ""}${verifique(x)}</li>`;
    const ETIQUETA = {
      experiencia_especifica: "Experiencia específica", financiero: "Requisito financiero", capacidad_de_contratacion: "Capacidad de contratación",
      personal: "Personal exigido", equipos_o_laboratorio: "Equipos o laboratorio", certificaciones: "Certificaciones", garantias: "Garantías",
      forma_de_pago: "Forma de pago", anticipo_o_pago_anticipado: "Anticipo o pago anticipado", plazo: "Plazo", multas: "Multas",
      item_sin_valor: "Ítem sin valor", subcontratista_o_proveedor_impuesto: "Proveedor o subcontratista impuesto",
      marca_sin_equivalente: "Marca sin la fórmula “o equivalente”", licencia_o_permiso: "Licencia o permiso",
      visita_obligatoria: "Visita obligatoria", causal_de_rechazo: "Causal de rechazo", adenda: "Adenda", otro: "Otro", experiencia_general: "Experiencia general",
    };
    /* QUÉ PESA CADA REQUISITO (5-nov-2026, plan «Detekta a otro nivel», proceso 5.2): si falta, ¿rechazan la oferta, no lo
       dejan participar, o es una condición del contrato que no impide presentarse? Se deduce del TIPO que ya trae cada
       requisito, sin pedirle nada nuevo al modelo (no cambia las instrucciones ni invalida los dictámenes guardados). Solo
       se etiqueta donde el tipo lo dice sin duda; garantías, personal, equipos, certificaciones, licencias, adendas y «otro»
       dependen del pliego y van sin etiqueta. La suite censa que cada tipo del servidor esté aquí o declarado sin peso.
       «Habilitante» es jerga: se dice con las palabras del glosario. */
    const PESO = {
      causal_de_rechazo: "Si falta, rechazan la oferta", visita_obligatoria: "Si falta, rechazan la oferta",
      experiencia_especifica: "Lo exigen para participar", experiencia_general: "Lo exigen para participar", financiero: "Lo exigen para participar", capacidad_de_contratacion: "Lo exigen para participar",
      forma_de_pago: "Condición del contrato: no impide presentarse", anticipo_o_pago_anticipado: "Condición del contrato: no impide presentarse", plazo: "Condición del contrato: no impide presentarse", multas: "Condición del contrato: no impide presentarse",
      item_sin_valor: "Condición del contrato: no impide presentarse", subcontratista_o_proveedor_impuesto: "Condición del contrato: no impide presentarse", marca_sin_equivalente: "Condición del contrato: no impide presentarse",
    };
    const SIN_PESO = ["personal", "equipos_o_laboratorio", "certificaciones", "garantias", "licencia_o_permiso", "adenda", "otro"];
    /* los que rechazan la oferta, primero: es lo que hay que mirar antes que nada */
    const ordenPeso = (x) => (PESO[x.tipo] === PESO.causal_de_rechazo ? 0 : PESO[x.tipo] === PESO.financiero ? 1 : PESO[x.tipo] ? 3 : 2);
    /* las palabras de cumple / confírmelo / no cumple son las del glosario (una sola copia); leído aquí, no al cargar */
    const EST = (typeof window !== "undefined" && window.Glosario && window.Glosario.ESTADO) || null;
    const ESTADO = { cumple: EST ? EST.cumple.largo : "Cumple", no_cumple: EST ? EST.no_cumple.largo : "No cumple", revisar: EST ? EST.revisar.largo : "Confirme en el pliego", sin_dato_del_perfil: "Sin dato en su perfil: verifíquelo" };
    const MOTIVO = {
      cita_no_encontrada: "no está en la página citada", cita_ambigua: "cita demasiado corta", pagina_ilegible: "página ilegible", sin_cita: "sin cita",
      cifra_sin_respaldo: "cifra sin respaldo", frase_de_acusacion: "atribuye intenciones", registro_informal: "redacción no admitida", referencia_desconocida: "norma no reconocida",
    };
    const requisitos = Array.isArray(d.requisitos_para_participar) ? d.requisitos_para_participar : [];
    const riesgos = Array.isArray(d.riesgos) ? d.riesgos : [];
    const motivos = Array.isArray(d.motivos) ? d.motivos : [];
    const faltan = requisitos.filter((x) => x.estado === "sin_dato_del_perfil").length;
    const lecturas = r.lecturas && typeof r.lecturas === "object" ? Object.values(r.lecturas) : [];
    const CUMPLE = { si: "Cumple", no: "No cumple", revisar: "sumando contratos podría llegar: confírmelo en el pliego", sin_dato: "Sin dato en su perfil" };
    let html = "";
    html += `<p class="mt-3 text-sm font-medium ${color}">● ${esc(TEXTO[veredicto] || TEXTO.sin_hechos_comprobados)} — ${esc(d.veredicto_frase || "")}</p>`;
    if (gris) html += `<p class="mt-1 text-sm text-gray-600">${esc(r.que_hacer || "")}</p>`;
    html += `<p class="mt-2 text-xs text-gray-500">${esc(r.advertencia || "")}</p>`;
    /* el texto puede salir del documento base, que no tiene número de versión (18-oct-2026): se dice el archivo */
    const docTexto = r.documento_texto && typeof r.documento_texto === "object" && r.documento_texto.nombre ? r.documento_texto : null;
    const sobreTexto = r.version_texto != null ? `la versión ${esc(r.version_texto)} del pliego` : docTexto ? `«${esc(docTexto.nombre)}»${docTexto.tipo ? `, ${esc(String(docTexto.tipo).charAt(0).toLowerCase() + String(docTexto.tipo).slice(1))}` : ""}` : "el texto guardado del pliego";
    html += `<p class="mt-1 text-xs text-gray-500">Sobre ${sobreTexto}${r.paginas != null ? ` (${esc(r.paginas)} páginas)` : ""}. Para el precio use “Calcular mi precio”.`
      + `${r.recortado ? " El texto guardado está recortado: el dictamen no vio el final del pliego." : ""}`
      + `${Array.isArray(r.paginas_vacias) && r.paginas_vacias.length ? ` Las páginas ${esc(r.paginas_vacias.join(", "))} no se pudieron leer del escaneado.` : ""}`
      + `${apartadas.length ? ` Se apartaron ${apartadas.length} frases que no se pudieron comprobar.` : ""}</p>`;
    /* SECOP II publicó después una versión que la aplicación no pudo leer (más de 20 MB, un escaneo…) o que todavía no leyó:
       se dice arriba. Cargarlo en Precios solo le llega al dictamen si el PDF trae texto: la lectura por OCR de Precios no
       pasa por el vigía, y los 4 pliegos de más de 20 MB medidos el 18-oct-2026 son escaneos */
    const nuevo = r.mas_nuevo_sin_leer && typeof r.mas_nuevo_sin_leer === "object" && r.mas_nuevo_sin_leer.nombre ? r.mas_nuevo_sin_leer : null;
    if (nuevo) html += `<p class="mt-1 text-xs font-medium text-amber-700">Ojo: SECOP II publicó después «${esc(nuevo.nombre)}»${nuevo.fecha_carga ? ` (${esc(fecha(nuevo.fecha_carga))})` : ""} ${nuevo.pendiente === true ? "y la aplicación todavía no lo ha leído. Este dictamen es sobre una versión anterior: vuelva a pedirlo cuando la aplicación lo haya leído." : `y la aplicación no lo pudo leer${nuevo.motivo ? ` (${esc(nuevo.motivo)})` : ""}. Este dictamen es sobre una versión anterior: revise ese documento en SECOP II antes de decidir. Si el PDF trae texto (no es un escaneo), cárguelo en Precios con este proceso abierto y vuelva a pedir el dictamen.`}</p>`;
    const aVerificar = [...motivos, ...requisitos, ...riesgos, ...(Array.isArray(d.puntos_a_favor) ? d.puntos_a_favor : []), ...(Array.isArray(d.pendientes_de_verificar) ? d.pendientes_de_verificar : [])].filter((x) => porQueVerificar(x)).length;
    html += `<p class="mt-1 text-xs text-gray-500">Se comprobaron ${esc(ver.citas_verificadas || 0)} de ${esc(ver.citas_total || 0)} citas contra el texto guardado${aVerificar ? ` (${aVerificar} hay que verificarlas en el PDF: el texto puede estar mal leído)` : ""}${r.paginas != null ? ` · ${esc(r.paginas - (Array.isArray(r.paginas_vacias) ? r.paginas_vacias.length : 0))} páginas leídas de ${esc(r.paginas)}` : ""} · faltan ${faltan} datos de su empresa</p>`;
    if (motivos.length) html += `<p class="mt-3 text-xs font-medium uppercase tracking-wide text-gray-500">Por qué</p><ul class="mt-1 space-y-1">${motivos.map(item).join("")}</ul>`;
    if (lecturas.length || r.capacidad_disponible_cop != null) {
      html += `<p class="mt-3 text-xs font-medium uppercase tracking-wide text-gray-500">${esc(MARCA.nombre)} ya midió</p><ul class="mt-1 space-y-0.5 text-xs">`;
      const notasDelAnio = new Set(); // una sola línea del pliego puede dar dos lecturas: la nota del salario mínimo se dice una vez
      for (const l of lecturas) {
        const nota = l.nota_del_anio && !notasDelAnio.has(l.nota_del_anio) ? l.nota_del_anio : null;
        if (nota) notasDelAnio.add(nota);
        /* la experiencia muestra el MISMO contrato que juzgó la regla (por su porcentaje), no el valor total inscrito */
        const exp = l.experiencia_sumada && l.experiencia_sumada.mayor_contrato_smmlv != null ? l.experiencia_sumada : null;
        const suyo = exp ? exp.mayor_contrato_smmlv : l.valor_del_perfil;
        html += `<li>${esc(l.etiqueta)}: pide ${esc(l.tipo === "dinero" ? dinero(l.valor) : cifra(l.valor))}${suyo != null ? ` · ${exp ? "su mayor contrato" : "usted"} ${esc(l.tipo === "dinero" ? dinero(suyo) : cifra(suyo))}` : ""}${l.cumple_segun_la_app ? ` · ${esc(l.cumple_segun_la_app === "revisar" && !/^experiencia/.test(String(l.id || "")) ? "confírmelo en el pliego" : CUMPLE[l.cumple_segun_la_app] || "")}` : ""}${l.pagina != null ? ` <span class="text-gray-400">(pág. ${esc(l.pagina)})</span>` : ""}${nota ? ` <span class="text-amber-700" data-dictamen-anio>${esc(nota)}</span>` : ""}</li>`;
      }
      if (r.capacidad_disponible_cop != null) html += `<li>Capacidad de contratación disponible: ${esc(dinero(r.capacidad_disponible_cop))}${r.capacidad_nota ? ` <span class="text-gray-400">(${esc(r.capacidad_nota)})</span>` : ""}</li>`;
      html += "</ul>";
    }
    html += `<details class="mt-3"${gris ? " open" : ""}><summary class="cursor-pointer text-sm font-medium">Ver el dictamen completo</summary><div class="mt-2 space-y-3 text-sm">`;
    if (requisitos.length) {
      /* QUÉ SE PUEDE CORREGIR DESPUÉS (5-nov-2026, plan «Detekta a otro nivel», proceso 4.3). La regla de la ley, leída el
         5-nov-2026 en la Secretaría del Senado (Ley 1150 de 2007, art. 5: parágrafo 1 modificado por el art. 5 de la Ley
         1882 de 2018, única modificación registrada, y parágrafo 3): lo que no da puntaje se entrega hasta el traslado del
         informe de evaluación, sin acreditar hechos posteriores al cierre; la garantía de seriedad que no va con la oferta
         no se corrige. Mínima cuantía y subasta quedan por fuera de esa regla, y se dice. «Subsanable» es jerga (glosario). */
      /* en régimen especial (manual propio) y en contratación directa esa regla de la Ley 1150 no rige así: no se pinta
         (revisión adversaria, 5-nov-2026); sin modalidad conocida, sí, porque casi toda la obra va por esas modalidades */
      const sinReglaGeneral = /r[eé]gimen especial|directa/i.test(String(r.modalidad || ""));
      html += `<div><p class="text-xs font-medium uppercase tracking-wide text-gray-500">Requisitos para poder participar</p>`
        + (sinReglaGeneral ? "" : `<p class="mt-1 text-xs text-gray-600" data-se-corrige>Si a su oferta le falta un documento de lo que exigen para participar y no da puntaje, la entidad se lo pide y usted lo entrega hasta que termine el traslado del informe de evaluación. Lo que se completa es la prueba: el requisito tiene que estar cumplido el día del cierre. Lo que da puntaje no se completa después, y si la garantía de seriedad no va con la oferta, la rechazan. En mínima cuantía y en subasta los plazos son otros. <span class="text-gray-400">(Ley 1150 de 2007, art. 5, parágrafos 1 y 3, con la reforma de la Ley 1882 de 2018.)</span></p>`)
        + `<ul class="mt-1 space-y-1">`;
      for (const x of requisitos.map((x, i) => [x, i]).sort((a, b) => ordenPeso(a[0]) - ordenPeso(b[0]) || a[1] - b[1]).map(([x]) => x)) {
        html += `<li><span class="font-medium">${esc(ETIQUETA[x.tipo] || ETIQUETA.otro)}</span>${PESO[x.tipo] ? ` <span class="text-xs ${PESO[x.tipo] === PESO.causal_de_rechazo ? "font-medium text-red-700" : "text-gray-500"}">(${esc(PESO[x.tipo])})</span>` : ""} · ${esc(ESTADO[x.estado] || ESTADO.sin_dato_del_perfil)}<br>${esc(x.texto)} <span class="text-xs text-gray-500">(${esc(donde(x))})</span>`
          + `${x.cita ? `<br><span class="text-xs italic text-gray-500">«${esc(x.cita)}»</span>` : ""}${verifique(x)}`
          + `<br><span class="text-xs text-gray-600">${x.dato_comparado && x.dato_comparado_valor != null ? `Comparado con: ${esc(x.dato_comparado_etiqueta || x.dato_comparado)} ${esc(valorDe(x.dato_comparado, x.dato_comparado_valor))}` : `${esc(MARCA.nombre)} no tiene esa cifra`}${x.motivo_estado ? ` · ${esc(x.motivo_estado)}` : ""}</span></li>`;
      }
      html += "</ul></div>";
    }
    if (riesgos.length) {
      html += `<div><p class="text-xs font-medium uppercase tracking-wide text-gray-500">Riesgos</p><ul class="mt-1 space-y-1">`;
      let sinFuente = false;
      for (const x of riesgos) {
        if (x.base === "sin_fuente" && !sinFuente) { sinFuente = true; html += `<li class="text-xs font-medium text-gray-500">Criterio general, sin respaldo en el pliego</li>`; }
        html += `<li><span class="font-medium">Gravedad ${esc(x.gravedad)}</span> · ${esc(x.texto)} <span class="text-xs text-gray-500">(${x.base === "datos_de_la_app" ? "Según los datos de la aplicación" : x.base === "norma" ? "Según la norma citada" : esc(donde(x))})</span>`
          + `${x.cita ? `<br><span class="text-xs italic text-gray-500">«${esc(x.cita)}»</span>` : ""}${verifique(x)}${x.que_hacer ? `<br><span class="text-xs text-gray-600">Qué hacer: ${esc(x.que_hacer)}</span>` : ""}</li>`;
      }
      html += "</ul></div>";
    }
    const bloque = (titulo, lista, pinta) => (Array.isArray(lista) && lista.length ? `<div><p class="text-xs font-medium uppercase tracking-wide text-gray-500">${esc(titulo)}</p><ul class="mt-1 space-y-1">${lista.map(pinta).join("")}</ul></div>` : "");
    html += bloque("A favor", d.puntos_a_favor, item);
    html += bloque("Pendiente de verificar", d.pendientes_de_verificar, item);
    html += bloque("Preguntas para la entidad (por escrito)", d.preguntas_para_la_entidad, (s) => `<li>${esc(s)}</li>`);
    html += bloque(r.recortado || (Array.isArray(r.paginas_vacias) && r.paginas_vacias.length) ? "No apareció en las páginas leídas" : "No encontrado en el pliego", d.no_encontrado_en_el_pliego, (s) => `<li>${esc(s)}</li>`);
    if (apartadas.length) {
      html += `<details${gris ? " open" : ""}><summary class="cursor-pointer text-xs font-medium uppercase tracking-wide text-gray-500">Frases que no se pudieron comprobar (${apartadas.length})</summary>`
        + `<p class="mt-1 text-xs text-gray-500">No las use como hechos.</p><ul class="mt-1 space-y-1 text-xs text-gray-500">`
        + apartadas.map((a) => `<li>${esc(a.texto)} <span class="italic">— ${esc(a.motivo === "registro_informal" ? "Redacción no admitida" : (MOTIVO[a.motivo] || a.motivo))}</span></li>`).join("") + "</ul></details>";
    }
    if (d.confianza_motivo) html += `<p class="text-xs text-gray-500">${esc(d.confianza_motivo)}</p>`;
    /* la duración de una respuesta GUARDADA es la de la petición, no la de la lectura (salía «0 segundos»): solo se dice
       la de una lectura recién hecha; la de la lectura completa sale de `lectura` (desde que se pidió hasta la entrega) */
    const seg = !r.cache && Number.isFinite(Number(r.duracionMs)) ? Math.round(Number(r.duracionMs) / 1000) : null;
    const minLectura = r.lectura && Number.isFinite(Number(r.lectura.minutos)) ? Number(r.lectura.minutos) : null;
    if (r.origen_legible) html += `<p class="text-xs text-gray-500">${esc(r.origen_legible)}</p>`;
    const versionInstr = String(r.version_instrucciones || "").slice(0, 10);
    html += `<p class="text-xs text-gray-400">Cómo se hizo: leído el ${esc(fecha(r.generado))}${r.paginas != null ? ` · ${esc(r.paginas)} páginas del pliego` : ""}, ${r.version_texto != null ? `versión ${esc(r.version_texto)}` : docTexto ? `«${esc(docTexto.nombre)}»` : "texto guardado"}${minLectura != null ? ` · la lectura completa tardó ${esc(minLectura.toLocaleString("es-CO"))} minutos desde que se pidió` : seg != null ? ` · ${seg} segundos` : ""}${versionInstr ? ` · instrucciones del ${esc(fecha(versionInstr))}` : ""}${r.uso_mes && r.uso_mes.dictamenes != null ? ` · este mes: ${esc(r.uso_mes.dictamenes)} dictámenes` : ""}${r.cache ? " · guardado" : ""}</p>`;
    html += "</div></details>";
    /* LA LECTURA COMPLETA (26-sep-2026): con la rutina del dictamen configurada, el botón
       despierta una sesión que lee el pliego entero; mientras llega, se ve la lectura por
       reglas y la hora del pedido. Un dictamen de sesión se vuelve a pedir a la sesión, no a
       las reglas (que la pantalla no enseñaría mientras haya uno de sesión guardado). */
    const deSesion = r.motor === "sesion";
    const pedido = r.pedido_sesion && (r.pedido_sesion.ok || r.pedido_sesion.indeterminada) ? r.pedido_sesion : null;
    if (pedido) {
      let hora = "";
      try { hora = new Date(pedido.el).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } catch { hora = ""; }
      html += `<p class="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-600/20">Lectura completa pedida${hora ? ` a las ${esc(hora)}` : ""}: tarda unos minutos. Mientras tanto ve ${deSesion ? "la lectura completa anterior" : "la lectura rápida por reglas"}.</p>`;
    }
    const botonCompleto = !r.lectura_completa_disponible ? ""
      : pedido ? `<button type="button" id="btn-dictamen-completo-ver" class="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium">Ver si ya está lista</button>`
        : `<button type="button" id="btn-dictamen-completo" class="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium">${deSesion ? "Volver a leer el pliego completo" : "Leer el pliego completo con inteligencia artificial"}</button>`;
    html += `<div class="mt-3 flex flex-wrap gap-2">`
      + botonCompleto
      + `${deSesion ? "" : `<button type="button" id="btn-dictamen-pedir" class="rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ring-gray-300">Volver a pedir el dictamen</button>`}`
      + `<button type="button" id="btn-dictamen-copiar" class="rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ring-gray-300">Copiar el dictamen</button>`
      + `<button type="button" id="btn-dictamen-cancelar" class="hidden rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ring-gray-300">Cancelar</button>`
      + `</div><p id="dictamen-estado" class="mt-2 text-xs text-gray-500"></p>`;
    return html;
  }

  function textoPlanoDictamen(r) {
    const d = r.dictamen || {};
    const TEXTO = { presentarse: "Puede presentarse", presentarse_con_reservas: "Puede presentarse, con reservas", no_presentarse: "No conviene presentarse", sin_hechos_comprobados: "Falta información para opinar" };
    const linea = (x) => `- ${x.texto}${x.pagina != null ? ` (pág. ${x.pagina})` : ""}${x.cita ? ` «${x.cita}»` : ""}`;
    const partes = [`${TEXTO[d.veredicto] || TEXTO.sin_hechos_comprobados} — ${d.veredicto_frase || ""}`, r.advertencia || ""];
    const seccion = (titulo, lista, f) => { if (Array.isArray(lista) && lista.length) partes.push(`\n${titulo}`, ...lista.map(f)); };
    seccion("Por qué", d.motivos, linea);
    seccion("Requisitos para poder participar", d.requisitos_para_participar, (x) => `${linea(x)} · ${x.estado === "cumple" ? "Cumple" : x.estado === "no_cumple" ? "No cumple" : "Sin dato en su perfil"}`);
    seccion("Riesgos", d.riesgos, (x) => `${linea(x)} · gravedad ${x.gravedad}${x.que_hacer ? ` · qué hacer: ${x.que_hacer}` : ""}`);
    seccion("A favor", d.puntos_a_favor, linea);
    seccion("Pendiente de verificar", d.pendientes_de_verificar, linea);
    seccion("Preguntas para la entidad (por escrito)", d.preguntas_para_la_entidad, (s) => `- ${s}`);
    seccion("No encontrado en el pliego", d.no_encontrado_en_el_pliego, (s) => `- ${s}`);
    return partes.join("\n");
  }

  function estadoDictamen(clase, texto, { boton = true, breve = false } = {}) {
    const caja = clase === "error" ? "bg-red-50 text-red-700 ring-red-600/20" : clase === "aviso" ? "bg-amber-50 text-amber-800 ring-amber-600/20" : "bg-gray-50 text-gray-600 ring-gray-500/20";
    return `<p class="rounded-lg px-3 py-2 text-sm ring-1 ring-inset ${caja}">${esc(texto)}</p>`
      + `<div class="mt-3 flex flex-wrap gap-2">`
      + `<button type="button" id="btn-dictamen-pedir" class="rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ring-gray-300"${boton ? "" : " disabled"}>Pedir el dictamen</button>`
      + `${breve ? `<button type="button" id="btn-dictamen-breve" class="rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ring-gray-300">Pedir un dictamen más breve</button>` : ""}`
      + `<button type="button" id="btn-dictamen-cancelar" class="hidden rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ring-gray-300">Cancelar</button>`
      + `</div><p id="dictamen-estado" class="mt-2 text-xs text-gray-500"></p>`;
  }

  function pintarCajaDictamen(html, id) {
    const caja = cajaDictamen();
    if (!caja) return;
    caja.innerHTML = `<p class="text-xs font-medium uppercase tracking-wide text-gray-500">Dictamen del pliego</p><div class="mt-2">${html}</div>`;
    caja.classList.remove("hidden");
    const bPedir = enCaja("btn-dictamen-pedir");
    if (bPedir) bPedir.addEventListener("click", () => pedirDictamenAlServidor(id, { refrescar: !!dictamenUltimo }));
    const bCompleto = enCaja("btn-dictamen-completo");
    if (bCompleto) bCompleto.addEventListener("click", () => pedirLecturaCompleta(id, { refrescar: !!(dictamenUltimo && dictamenUltimo.motor === "sesion") }));
    const bVer = enCaja("btn-dictamen-completo-ver");
    if (bVer) bVer.addEventListener("click", () => verSiYaEsta(id));
    const bBreve = enCaja("btn-dictamen-breve");
    if (bBreve) bBreve.addEventListener("click", () => pedirDictamenAlServidor(id, { refrescar: true, esfuerzo: "low" }));
    const bCopiar = enCaja("btn-dictamen-copiar");
    if (bCopiar) bCopiar.addEventListener("click", async () => {
      const estado = enCaja("dictamen-estado");
      try { await navigator.clipboard.writeText(textoPlanoDictamen(dictamenUltimo || {})); if (estado) estado.textContent = "Dictamen copiado."; }
      catch { if (estado) estado.textContent = "No se pudo copiar: seleccione el texto y cópielo a mano."; }
    });
  }

  function mostrarDictamen(r, id) {
    dictamenUltimo = r;
    pintarCajaDictamen(pintarDictamen(r, { esc, MARCA: window.Glosario.MARCA }), id);
    const estado = enCaja("dictamen-estado");
    if (estado && r.cache && r.generado) estado.textContent = `Dictamen generado el ${String(r.generado).slice(0, 10).split("-").reverse().join("/")} (guardado)`;
    /* las observaciones al pliego van DEBAJO del dictamen: se redactan a partir de él (5-nov-2026) */
    cargarObservaciones(id, r);
  }

  /* ══════════ LAS OBSERVACIONES AL PLIEGO (5-nov-2026, encargo del dueño) ══════════
     Un BORRADOR que el dueño lee antes de radicar: cada observación con su página, el texto
     exacto del pliego y lo que se pide cambiar, primero las que hoy lo dejan por fuera. Lo
     redacta una sesión de Claude Code (/observaciones) y el servidor verifica cada cita
     (lib/observaciones). Aquí solo se pinta y se arma el Word con el escritor de ZIP de
     public/xlsx.js. `pintarObservaciones` y `docxObservaciones` son AUTOCONTENIDAS (reciben
     lo que usan por parámetro) para que la suite las EJECUTE sobre un fixture. */
  const MOTIVO_OBS = {
    cita_no_encontrada: "la cita no está en el pliego", pagina_ilegible: "la página de la cita no se pudo leer", cita_ambigua: "la cita es muy corta y aparece en varias páginas",
    cifra_sin_respaldo: "trae una cifra que no está en el pliego", norma_sin_fuente: "nombra una norma que el pliego no cita", frase_de_acusacion: "atribuye intenciones a la entidad",
    registro_informal: "redacción no admitida", repetida: "repite la cita de otra observación", sin_cita: "no trae el texto del pliego", sin_solicitud: "no dice qué se pide",
  };
  function pintarObservaciones(o, ctx) {
    const esc = ctx.esc;
    const PRIORIDAD = { lo_deja_por_fuera: "Hoy lo deja por fuera", le_resta_opciones: "Le resta opciones", aclaracion: "Pide una aclaración" };
    const TONO = { lo_deja_por_fuera: "bg-red-50 text-red-700 ring-red-600/20", le_resta_opciones: "bg-amber-50 text-amber-800 ring-amber-600/20", aclaracion: "bg-gray-50 text-gray-600 ring-gray-500/20" };
    const TEMA = ctx.temas || {};
    let html = `<p class="text-xs font-medium uppercase tracking-wide text-gray-500">Observaciones al pliego</p>`;
    const pedido = o.pedido_sesion && (o.pedido_sesion.ok || o.pedido_sesion.indeterminada) ? o.pedido_sesion : null;
    if (pedido) {
      let hora = "";
      try { hora = new Date(pedido.el).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } catch { hora = ""; }
      html += `<p class="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-600/20">Redacción pedida${hora ? ` a las ${esc(hora)}` : ""}: tarda unos minutos.</p>`;
    }
    const lista = o.hay_observaciones && Array.isArray(o.observaciones) ? o.observaciones : [];
    const boton = (idB, texto, fuerte) => `<button type="button" data-obs-${idB} class="rounded-lg px-3 py-1.5 text-sm font-medium ${fuerte ? "bg-gray-900" : "ring-1 ring-inset ring-gray-300"}">${esc(texto)}</button>`;
    const pedir = o.rutina_disponible ? (pedido ? boton("ver", "Ver si ya están listas", true) : boton("pedir", o.hay_observaciones ? "Volver a redactarlas" : "Redactar observaciones al pliego", !o.hay_observaciones)) : "";
    const sinRutina = o.rutina_disponible || !o.como_pedirlas ? "" : `<p class="mt-2 text-xs text-gray-500">${esc(o.como_pedirlas)}</p>`;
    if (!o.hay_observaciones) {
      html += `<p class="mt-2 text-sm text-gray-700">Con el dictamen se puede pedir un borrador de observaciones a la entidad: cada una con su página, el texto exacto del pliego y lo que se pide cambiar, primero las que hoy lo dejan por fuera. Es un borrador que usted lee antes de radicarlo.</p>`;
      return `${html}${sinRutina}<div class="mt-3 flex flex-wrap gap-2">${pedir}</div><p data-obs-estado class="mt-2 text-xs text-gray-500"></p>`;
    }
    html += `<p class="mt-2 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600 ring-1 ring-inset ring-gray-500/20">${esc(o.borrador || "")}</p>`;
    if (ctx.otraVersion) html += `<p class="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-600/20">Se redactaron sobre otra versión del pliego que la del dictamen: vuelva a redactarlas antes de radicarlas.</p>`;
    if (o.resumen) html += `<p class="mt-2 text-sm text-gray-700">${esc(o.resumen)}</p>`;
    if (!lista.length) html += `<p class="mt-2 text-sm text-gray-700">No quedó ninguna observación comprobada.</p>`;
    else {
      html += `<ol class="mt-2 space-y-3">${lista.map((x, i) => `<li class="text-sm">`
        + `<p class="font-medium text-gray-900">${i + 1}. ${esc(TEMA[x.tema] || x.tema)} <span class="ml-1 rounded px-1.5 py-0.5 text-xs ring-1 ring-inset ${TONO[x.prioridad] || TONO.aclaracion}">${esc(PRIORIDAD[x.prioridad] || "")}</span></p>`
        + `<p class="mt-1 text-xs text-gray-500">Texto del pliego${x.pagina_real != null ? ` (pág. ${esc(x.pagina_real)})` : ""}: <span class="italic">«${esc(x.cita)}»</span></p>`
        + `<p class="mt-1 text-gray-700"><span class="font-medium">Se pide:</span> ${esc(x.solicitud)}</p>`
        + `<p class="mt-1 text-gray-700"><span class="font-medium">Por qué:</span> ${esc(x.fundamento)}</p></li>`).join("")}</ol>`;
    }
    const apartadas = Array.isArray(o.no_verificados) ? o.no_verificados : [];
    if (apartadas.length) {
      html += `<details class="mt-2"><summary class="cursor-pointer text-xs font-medium uppercase tracking-wide text-gray-500">Observaciones que no se pudieron comprobar (${apartadas.length})</summary>`
        + `<p class="mt-1 text-xs text-gray-500">No van en el Word.</p><ul class="mt-1 space-y-1 text-xs text-gray-500">`
        + apartadas.map((a) => `<li>${esc(a.texto)} <span class="italic">— ${esc(MOTIVO_OBS[a.motivo] || a.motivo)}</span></li>`).join("") + "</ul></details>";
    }
    const ver = o.verificacion || {};
    if (Number.isFinite(Number(ver.observaciones_recibidas))) html += `<p class="mt-2 text-xs text-gray-400">Observaciones con su cita comprobada en el pliego: ${esc(ver.observaciones_comprobadas)} de ${esc(ver.observaciones_recibidas)}${o.generado ? ` · redactadas el ${esc(String(o.generado).slice(0, 10).split("-").reverse().join("/"))}` : ""}.</p>`;
    return `${html}${sinRutina}<div class="mt-3 flex flex-wrap gap-2">${lista.length ? boton("word", "Descargar en Word", true) : ""}${pedir}</div><p data-obs-estado class="mt-2 text-xs text-gray-500"></p>`;
  }

  /* El Word: una carta a la entidad en tercera persona impersonal. Lo que la aplicación no sabe
     (ciudad, fecha, firma, NIT) va entre corchetes para que el dueño lo llene. Solo entran las
     observaciones comprobadas, con la página donde de verdad está la cita. */
  function docxObservaciones(o, ctx) {
    const xml = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
    const run = (t, { b = false, i = false } = {}) => `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${b ? "<w:b/>" : ""}${i ? "<w:i/>" : ""}<w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;
    const par = (runs, { jc = "both", despues = 160 } = {}) => `<w:p><w:pPr><w:spacing w:after="${despues}"/><w:jc w:val="${jc}"/></w:pPr>${(Array.isArray(runs) ? runs : [runs]).join("")}</w:p>`;
    const TEMA = ctx.temas || {};
    const p = o.proceso || {};
    const lista = Array.isArray(o.observaciones) ? o.observaciones : [];
    const cuerpo = [
      par(run("[Ciudad], [fecha]"), { jc: "left" }),
      par(run("Señores"), { jc: "left", despues: 0 }),
      par(run(p.entidad || "[Entidad]", { b: true }), { jc: "left" }),
      par([run("Asunto: ", { b: true }), run(`Observaciones al pliego de condiciones del proceso ${o.id_proceso || p.id || "[número del proceso]"}`)], { jc: "left", despues: 0 }),
      ...(p.objeto ? [par([run("Objeto: ", { b: true }), run(p.objeto)])] : [par("")]),
      par(run("Respetados señores:"), { jc: "left" }),
      par(run("Dentro del plazo previsto en el cronograma del proceso, se presentan las siguientes observaciones al pliego de condiciones:")),
    ];
    lista.forEach((x, k) => {
      cuerpo.push(par(run(`Observación ${k + 1}. ${TEMA[x.tema] || x.tema}`, { b: true }), { jc: "left", despues: 80 }));
      cuerpo.push(par([run(`Texto del pliego${x.pagina_real != null ? ` (página ${x.pagina_real})` : ""}: `, { b: true }), run(`«${x.cita}»`, { i: true })], { despues: 80 }));
      cuerpo.push(par([run("Solicitud: ", { b: true }), run(x.solicitud)], { despues: 80 }));
      cuerpo.push(par([run("Fundamento: ", { b: true }), run(x.fundamento)]));
    });
    cuerpo.push(par(run("Atentamente,"), { jc: "left", despues: 600 }));
    cuerpo.push(par(run("[Nombre y firma del representante legal]"), { jc: "left", despues: 0 }));
    cuerpo.push(par(run("[Razón social] · NIT [número]"), { jc: "left" }));
    const documento = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${cuerpo.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const tipos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
    const enc = (s) => new TextEncoder().encode(s);
    const bytes = ctx.escribirZip([{ nombre: "[Content_Types].xml", datos: enc(tipos) }, { nombre: "_rels/.rels", datos: enc(rels) }, { nombre: "word/document.xml", datos: enc(documento) }]);
    const nombre = `Observaciones al pliego ${String(o.id_proceso || p.id || "proceso").replace(/[^A-Za-z0-9.\-]+/g, " ").trim().slice(0, 60)}.docx`;
    return { bytes, nombre, documento };
  }

  const TEMAS_OBS = {
    experiencia: "Experiencia", indicadores_financieros: "Indicadores financieros", capacidad_de_contratacion: "Capacidad de contratación",
    personal: "Personal", equipos: "Equipos", plazo: "Plazo de ejecución", cronograma: "Cronograma del proceso", garantias: "Garantías",
    forma_de_pago: "Forma de pago", presupuesto_y_precios: "Presupuesto y precios", especificaciones_tecnicas: "Especificaciones técnicas",
    factores_de_puntaje: "Factores de puntaje", documentos_y_formatos: "Documentos y formatos", contradiccion_entre_documentos: "Contradicción entre documentos", otro: "Otro aspecto",
  };
  let observacionesUltimas = null;
  /* el contenedor va DENTRO de la caja del dictamen (la de Mis procesos o la del lector): se busca ahí */
  function cajaObservaciones() {
    const c = cajaDictamen();
    if (!c) return null;
    let o = c.querySelector("[data-obs-caja]");
    if (!o) { o = document.createElement("div"); o.setAttribute("data-obs-caja", ""); o.className = "mt-4 border-t border-gray-200 pt-3"; c.appendChild(o); }
    return o;
  }
  function pintarSeccionObservaciones(o, id, dictamen) {
    const caja = cajaObservaciones();
    if (!caja) return;
    observacionesUltimas = o;
    /* la versión del texto con que se verificaron frente a la del dictamen que se ve: otra versión se dice */
    const otraVersion = !!(o.hay_observaciones && dictamen && o.texto_id && dictamen.texto_id && String(o.texto_id) !== String(dictamen.texto_id));
    caja.innerHTML = pintarObservaciones(o, { esc, temas: TEMAS_OBS, otraVersion });
    const estado = () => caja.querySelector("[data-obs-estado]");
    const bPedir = caja.querySelector("[data-obs-pedir]");
    if (bPedir) bPedir.addEventListener("click", () => pedirObservaciones(id, dictamen));
    const bVer = caja.querySelector("[data-obs-ver]");
    if (bVer) bVer.addEventListener("click", async () => {
      bVer.disabled = true; bVer.textContent = "Mirando…";
      await cargarObservaciones(id, dictamen);
      const e = estado();
      if (e) e.textContent = observacionesUltimas && observacionesUltimas.hay_observaciones && !(observacionesUltimas.pedido_sesion && observacionesUltimas.pedido_sesion.ok)
        ? "Listas: este es el borrador de observaciones." : "Todavía no están listas. Vuelva a mirar en unos minutos.";
    });
    const bWord = caja.querySelector("[data-obs-word]");
    if (bWord) bWord.addEventListener("click", () => {
      const e = estado();
      try {
        const w = docxObservaciones(observacionesUltimas || {}, { temas: TEMAS_OBS, escribirZip: window.XLSXApu.escribirZip });
        window.XLSXApu.descargar(w.bytes, w.nombre, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        if (e) e.textContent = `Descargado: «${w.nombre}». Léalo y llene lo que va entre corchetes antes de radicarlo.`;
      } catch (err) { if (e) e.textContent = `No se pudo armar el Word: ${window.Glosario.fraseDeFallo(err)}`; }
    });
  }
  async function cargarObservaciones(id, dictamen) {
    if (!id) return;
    const r = await pedirGet(`/api/pliego?op=observaciones&id_proceso=${encodeURIComponent(id)}&perfil=${encodeURIComponent(perfilDictamen())}`);
    /* la caja pudo cambiar de proceso mientras tanto: solo se pinta sobre el dictamen del MISMO proceso */
    if (!dictamenUltimo || dictamenUltimo.id_proceso !== id) return;
    const caja = cajaObservaciones();
    if (!caja) return;
    if (r.red || r.estado === 401 || !r.cuerpo || !r.cuerpo.ok) {
      caja.innerHTML = `<p class="text-xs font-medium uppercase tracking-wide text-gray-500">Observaciones al pliego</p><p class="mt-2 text-xs text-gray-500">${esc(r.red || (r.estado === 401 ? MSG_401 : (r.cuerpo && r.cuerpo.error) || window.Glosario.fraseDeFallo({ status: r.estado })))}</p>`;
      return;
    }
    pintarSeccionObservaciones(r.cuerpo, id, dictamen);
  }
  async function pedirObservaciones(id, dictamen) {
    const caja = cajaObservaciones();
    const b = caja && caja.querySelector("[data-obs-pedir]");
    if (b) { b.disabled = true; b.textContent = "Pidiendo la redacción…"; }
    let r;
    try {
      const resp = await fetch("/api/pliego?op=observaciones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id_proceso: id, perfil: perfilDictamen(), pedir_sesion: true }) });
      let datos = null;
      try { datos = await resp.json(); } catch { datos = null; }
      r = { estado: resp.status, cuerpo: datos };
    } catch (e) { r = { estado: 0, cuerpo: null, red: window.Glosario.fraseDeFallo(e) }; }
    await cargarObservaciones(id, dictamen);
    const e = cajaObservaciones() && cajaObservaciones().querySelector("[data-obs-estado]");
    const c = r.cuerpo || {};
    if (e) e.textContent = r.red || (r.estado === 401 ? MSG_401 : `${c.error || ""} ${c.que_hacer || ""}`.trim() || window.Glosario.fraseDeFallo({ status: r.estado }));
  }

  /* La respuesta del servidor que no es un dictamen se traduce a un estado con
     qué hacer: ninguna pulsación se queda sin respuesta visible. */
  function respuestaDictamen(r, id, { cambio = false } = {}) {
    if (r.red) return pintarCajaDictamen(estadoDictamen("error", r.red), id);
    if (r.estado === 401) return pintarCajaDictamen(estadoDictamen("error", MSG_401, { boton: false }), id);
    const c = r.cuerpo || {};
    if (r.estado === 503 && c.ia_configurada === false) return pintarCajaDictamen(estadoDictamen("aviso", c.error || "", { boton: false }), id);
    if (r.estado === 400 && Array.isArray(c.perfiles)) return pintarCajaDictamen(estadoDictamen("error", `${c.error} ${c.que_hacer || ""}`, { boton: false }), id);
    if (r.estado === 429) return pintarCajaDictamen(estadoDictamen("aviso", `${c.error} ${c.que_hacer || ""}`, { boton: false }), id);
    if (c.ok && c.hay_dictamen) return mostrarDictamen(c, id);
    if (c.ok && c.hay_texto === false) return pintarCajaDictamen(estadoDictamen("aviso", `${c.error} ${c.que_hacer || ""}`, { boton: false }), id);
    if (c.ok && c.en_curso) return pintarCajaDictamen(estadoDictamen("aviso", `${c.error} ${c.que_hacer || ""}`), id);
    if (c.ok && c.hay_dictamen === false && c.motivo === "rechazado_por_el_modelo") return pintarCajaDictamen(estadoDictamen("error", `${c.error} ${c.que_hacer || ""}`), id);
    if (c.ok && c.hay_dictamen === false) {
      const texto = cambio
        ? "El pliego tiene una versión nueva y el dictamen guardado es de la anterior. Pulse «Pedir el dictamen» para leer la versión nueva."
        : c.ia_configurada === false
          ? "Todavía no hay una lectura guardada de esta versión del pliego. Pulse «Pedir el dictamen»: la lectura por reglas es inmediata."
          : "Todavía no hay un dictamen de esta versión del pliego. Pulse «Pedir el dictamen»: se lee el pliego completo y tarda entre uno y tres minutos.";
      return pintarCajaDictamen(estadoDictamen("info", texto), id);
    }
    const breve = c.motivo === "incompleto" || c.motivo === "tiempo";
    return pintarCajaDictamen(estadoDictamen("error", `${c.error || window.Glosario.fraseDeFallo({ status: r.estado })} ${c.que_hacer || ""}`, { breve }), id);
  }

  async function cargarDictamen(id, { cambio = false, falloVigia = null, vigente = null } = {}) {
    if (!id) return pintarCajaDictamen(estadoDictamen("info", "Abra el pliego desde una tarjeta de proceso («Calcular mi precio») para poder pedir el dictamen.", { boton: false }), id);
    if (falloVigia) return pintarCajaDictamen(estadoDictamen("aviso", `Primero hay que guardar el texto del pliego: ${falloVigia}.`, { boton: false }), id);
    dictamenUltimo = null;
    const r = await pedirGet(`/api/pliego?op=dictamen&id_proceso=${encodeURIComponent(id)}&perfil=${encodeURIComponent(perfilDictamen())}`);
    /* el dictamen del proceso anterior no se pinta sobre el nuevo (sello de la lectura) */
    if (vigente && !vigente()) return;
    respuestaDictamen(r, id, { cambio });
  }

  async function pedirDictamenAlServidor(id, { refrescar = false, esfuerzo = null } = {}) {
    if (dictamenAbort) return;
    const previo = dictamenUltimo;
    /* en la caja del lector, un `limpiar` a mitad de la lectura la cancela y la esconde:
       lo que vuelva después ya no se pinta (sello de la lectura) */
    const delLector = !dictamenCaja, genInicio = generacionLectura;
    dictamenDelLector = delLector;
    if (refrescar && previo) {
      const estado = enCaja("dictamen-estado");
      if (estado) estado.textContent = "Se pedirá un dictamen nuevo a la inteligencia artificial; el anterior se reemplaza.";
    }
    const boton = enCaja("btn-dictamen-pedir");
    const estado = enCaja("dictamen-estado");
    if (boton) { boton.disabled = true; boton.textContent = "Leyendo el pliego…"; }
    if (estado) estado.textContent = "Leyendo el pliego completo. Puede tardar entre uno y tres minutos.";
    /* el botón de cancelar vive en el marcado (oculto) y se enseña mientras dura la lectura */
    const cancelar = enCaja("btn-dictamen-cancelar");
    dictamenAbort = new AbortController();
    if (cancelar) {
      cancelar.classList.remove("hidden");
      if (!cancelar.dataset.cableado) { cancelar.dataset.cableado = "1"; cancelar.addEventListener("click", () => { if (dictamenAbort) dictamenAbort.abort(); }); }
    }
    const inicio = Date.now();
    dictamenReloj = setInterval(() => {
      const s = Math.round((Date.now() - inicio) / 1000);
      if (boton) boton.textContent = s >= 90 ? "Todavía en ello: un pliego largo tarda más." : s >= 30 ? "Sigue leyendo…" : "Leyendo el pliego…";
    }, 5000);
    let r;
    try {
      const resp = await fetch("/api/pliego?op=dictamen", {
        method: "POST", signal: dictamenAbort.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_proceso: id, perfil: perfilDictamen(), refrescar: !!refrescar, ...(esfuerzo ? { esfuerzo } : {}) }),
      });
      let datos = null;
      try { datos = await resp.json(); } catch { datos = null; }
      r = { estado: resp.status, cuerpo: datos };
    } catch (e) {
      r = e && e.name === "AbortError" ? null : { estado: 0, cuerpo: null, red: window.Glosario.fraseDeFallo(e) };
    } finally {
      clearInterval(dictamenReloj); dictamenReloj = null;
      dictamenAbort = null;
      if (cancelar) cancelar.classList.add("hidden");
    }
    if (delLector && genInicio !== generacionLectura) return;
    if (!r) {
      if (previo) mostrarDictamen(previo, id);
      else pintarCajaDictamen(estadoDictamen("info", "Petición cancelada. Pulse «Pedir el dictamen» cuando quiera leer el pliego."), id);
      return;
    }
    respuestaDictamen(r, id);
  }

  /* Pide la lectura completa: el servidor despierta la rutina del dictamen (o devuelve el
     dictamen de sesión si ya existe). La caja se vuelve a pintar con lo guardado y la
     respuesta del pedido queda escrita debajo: ninguna pulsación sin respuesta visible. */
  async function pedirLecturaCompleta(id, { refrescar = false } = {}) {
    const boton = enCaja("btn-dictamen-completo");
    if (boton) { boton.disabled = true; boton.textContent = "Pidiendo la lectura…"; }
    let r;
    try {
      const resp = await fetch("/api/pliego?op=dictamen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_proceso: id, perfil: perfilDictamen(), pedir_sesion: true, refrescar: !!refrescar }),
      });
      let datos = null;
      try { datos = await resp.json(); } catch { datos = null; }
      r = { estado: resp.status, cuerpo: datos };
    } catch (e) {
      r = { estado: 0, cuerpo: null, red: window.Glosario.fraseDeFallo(e) };
    }
    const c = r.cuerpo || {};
    if (r.red || r.estado === 401 || !r.cuerpo) {
      if (boton) { boton.disabled = false; boton.textContent = "Leer el pliego completo con inteligencia artificial"; }
      const estado = enCaja("dictamen-estado");
      if (estado) estado.textContent = r.red || (r.estado === 401 ? MSG_401 : window.Glosario.fraseDeFallo({ status: r.estado }));
      return;
    }
    if (c.ok && c.hay_dictamen) return mostrarDictamen(c, id);
    await cargarDictamen(id);
    const estado = enCaja("dictamen-estado");
    if (estado) estado.textContent = `${c.error || ""} ${c.que_hacer || ""}`.trim();
  }

  async function verSiYaEsta(id) {
    const boton = enCaja("btn-dictamen-completo-ver");
    if (boton) { boton.disabled = true; boton.textContent = "Mirando…"; }
    await cargarDictamen(id);
    const estado = enCaja("dictamen-estado");
    const r = dictamenUltimo;
    /* sin dictamen pintado, el GET falló y la caja ya dice qué pasó: no se escribe encima */
    if (!estado || !r) return;
    const enMarcha = r.pedido_sesion && (r.pedido_sesion.ok || r.pedido_sesion.indeterminada);
    estado.textContent = r.motor === "sesion" && !enMarcha
      ? "Lista: esta es la lectura completa del pliego."
      : "Todavía no está lista. Vuelva a mirar en unos minutos.";
  }

  function manejarRespuesta(r, sello = null) {
    if (r.red) { chip("Sin conexión", {}); return mensaje(r.red, "error"); }
    if (r.estado === 401) { chip("Sin acceso", {}); return mensaje(MSG_401, "error"); }
    if (!r.cuerpo || !r.cuerpo.ok) {
      chip("Error", {});
      return mensaje((r.cuerpo && r.cuerpo.error) || window.Glosario.fraseDeFallo({ status: r.estado }), "error");
    }
    if (!r.cuerpo.items || !r.cuerpo.items.length) {
      chip("Sin filas reconocidas", {});
      pintarResultado(r.cuerpo, sello);
      return mensaje(r.cuerpo.mensaje || "No se reconoció ninguna fila de ítem.", "aviso");
    }
    chip(`${r.cuerpo.items.length} ítem(s) extraídos`, {});
    pintarResultado(r.cuerpo, sello);
    mensaje(`Se extrajeron ${r.cuerpo.items.length} ítem(s). Revíselos antes de usarlos.`, "ok");
  }

  async function reintentarConOcr() {
    if (!docPdf) return mensaje("Cargue primero un PDF: el OCR trabaja sobre sus páginas.", "aviso");
    if (contrato && contrato.ocr && contrato.ocr.configurado === false) {
      return mensaje(contrato.ocr.nota || "El OCR no está configurado en este despliegue.", "aviso");
    }
    mensaje(null); avisos(null);
    ocupado(true);
    /* el documento y el sello de ESTE momento: un `limpiar` a mitad (otro proceso)
       deja `docPdf` en null y la lectura se descarta, no revienta ni se pinta */
    const sello = selloLectura(), doc = docPdf;
    try {
      /* TANDAS ENCADENADAS. El servidor topa en MAX_PAGINAS_OCR por llamada
         —OCR.space tarda segundos por página y la función tiene 60 s—, así que un
         formulario escaneado de 40 páginas no cabe en una sola invocación. Se
         encadena: cada tanda pide `solo_reconocer` y devuelve su texto, se
         acumula todo, y al final se manda el texto COMPLETO a parsear. Parsear
         cada tanda por separado partiría la tabla y ni los capítulos ni la suma
         del documento cuadrarían. Mismo patrón que /admin.html con la full. */
      const total = doc.numPages;
      const nolegibles = [];
      const fallos = [];
      const trozos = [];

      /* las tandas se arman por PESO además de por páginas (ver MAX_BYTES_TANDA): ya no se sabe de antemano cuántas serán */
      let siguiente = 1, sobrante = null, tanda = 0;
      while (siguiente <= total || sobrante) {
        const tt = await rasterizarTanda(doc, siguiente, total, { sobrante, alPreparar: async (n) => {
          chip(`Rasterizando página ${n} de ${total}…`, { girando: true });
          progreso(n - 1, total, `Preparando página ${n} de ${total} para OCR…`);
          await new Promise((r) => setTimeout(r, 0));
          return lecturaVigente(sello);
        } });
        if (tt.abortada) { progreso(null); return descartarLectura(); }
        siguiente = tt.siguiente; sobrante = tt.sobrante;
        nolegibles.push(...tt.sinRaster);
        const paginas = tt.imagenes, numerosReales = tt.numeros;   // numerosReales: el nº de página REAL de cada imagen enviada
        if (!paginas.length) continue;
        tanda++;
        const desde = numerosReales[0], hasta = numerosReales[numerosReales.length - 1];

        chip(`Reconociendo páginas ${desde}-${hasta} de ${total} (tanda ${tanda})…`, { girando: true });
        progreso(hasta, total, `Reconociendo páginas ${desde}-${hasta} de ${total}…`);
        const rt = await pedir("/api/pliego?op=extraer-texto", {
          texto_extraido: "", imagenes_base64: paginas, solo_reconocer: true,
        });
        if (!lecturaVigente(sello)) { progreso(null); return descartarLectura(); }
        if (rt.red) { progreso(null); chip("Sin conexión", {}); return mensaje(rt.red, "error"); }
        if (rt.estado === 401) { progreso(null); chip("Sin acceso", {}); return mensaje(MSG_401, "error"); }
        if (!rt.cuerpo || !rt.cuerpo.ok) {
          /* Una tanda que falla NO tira el documento entero: se registra y se
             sigue. 35 páginas leídas valen mucho más que un error global — y si
             el problema es la clave o la cuota, `pedir` ya habrá devuelto 401/503
             y se corta arriba. */
          fallos.push(`páginas ${desde}-${hasta}: ${(rt.cuerpo && rt.cuerpo.error) || window.Glosario.fraseDeFallo({ status: rt.estado })}`);
          continue;
        }
        // el servidor marca las páginas con su índice DENTRO del lote (\f1, \f2…):
        // aquí se re-basan al número real de página del PDF
        if (rt.cuerpo.texto_ocr) trozos.push(renumerarMarcadores(rt.cuerpo.texto_ocr, numerosReales));
        for (const f of (rt.cuerpo.ocr && rt.cuerpo.ocr.fallos) || []) {
          // el índice del fallo también es DENTRO del lote enviado: se traduce
          // por la misma lista, nunca sumando a `desde` (que ignora los descartes)
          const real = numerosReales[Number(f.pagina) - 1];
          fallos.push(`página ${real != null ? real : `? (índice ${f.pagina} del lote ${desde}-${hasta})`}: ${f.error}`);
        }
      }

      if (!trozos.length) {
        progreso(null);
        chip("El OCR no devolvió texto", {});
        avisos(fallos.length ? fallos : null);
        return mensaje(nolegibles.length === total
          ? "Ninguna página cabe en el límite de tamaño del OCR ni en la escala más baja. Extraiga la tabla a mano."
          : "El OCR no devolvió texto de ninguna página.", "error");
      }

      // ahora sí: el texto COMPLETO, parseado de una vez
      chip("Analizando la tabla reconocida…", { girando: true });
      progreso(total, total, "Analizando la tabla…");
      const ctx = contexto();
      const r = await pedir("/api/pliego?op=extraer-texto", {
        texto_extraido: trozos.join("\n"),
        objeto_proceso: ctx.objeto_proceso,
        unspsc: ctx.unspsc,
        precio_base: ctx.precio_base,
      });
      progreso(null);
      if (!lecturaVigente(sello)) return descartarLectura();
      manejarRespuesta(r, sello);
      // el texto vino de un OCR: la respuesta dirá `pdf_nativo` porque llegó como
      // texto, así que hay que decirlo aquí o el aviso sobre la tasa de error
      // del OCR no aparecería
      const extra = ["El texto se obtuvo por OCR: la tasa de error es más alta que en un PDF nativo."]
        .concat(nolegibles.length ? [`Páginas que no se pudieron preparar para OCR: ${nolegibles.join(", ")}.`] : [])
        .concat(fallos);
      avisos(extra.concat((r.cuerpo && r.cuerpo.avisos) || []));
    } catch (e) {
      progreso(null);
      chip("Error", {});
      mensaje((e && e.message) || "Error desconocido durante el OCR.", "error");
    } finally {
      ocupado(false);
    }
  }

  function limpiar() {
    filas = []; ultimaRespuesta = null; docPdf = null; nombrePdf = null;
    /* lo que esté leyéndose queda con sello viejo y se descarta al volver */
    generacionLectura++;
    /* el vigía y el dictamen del pliego anterior tampoco quedan a la vista (N11-A):
       «Limpiar» dejaba pintadas las adendas, el cronograma y el dictamen del otro
       proceso. El dictamen en curso SOLO se cancela si es el del lector: Mis
       procesos pinta el suyo en su propia caja y no depende de este botón. */
    if (dictamenDelLector && dictamenAbort) { try { dictamenAbort.abort(); } catch { /* ya terminó */ } }
    for (const idCaja of ["pl-vigia", "pl-dictamen"]) {
      const c = document.getElementById(idCaja);
      if (c) { c.innerHTML = ""; c.classList.add("hidden"); }
    }
    if (!dictamenCaja) dictamenUltimo = null;
    /* el pliego que usa «Revisar antes de subir» se olvida con él (N11-A,
       27-sep-2026): «Limpiar» borraba la pantalla y la revisión seguía
       comparando contra el pliego limpiado */
    try { window.__pliegoUltimo = null; } catch { /* sin ventana */ }
    olvidarTarjetas();
    $("pliego-archivo").value = "";
    $("pliego-url").value = "";
    $("seccion-resultado").classList.add("hidden");
    $("r-items").innerHTML = "";
    $("btn-ocr").disabled = true;
    progreso(null);
    mensaje(null); avisos(null);
    chip("Sin pliego cargado", {});
  }

  $("btn-extraer").addEventListener("click", extraer);
  $("btn-ocr").addEventListener("click", reintentarConOcr);
  $("btn-limpiar").addEventListener("click", limpiar);
  // elegir un archivo descarta la URL y al revés: mezclar las dos vías es la
  // forma más fácil de leer un documento distinto del que se cree
  $("pliego-archivo").addEventListener("change", () => { if ($("pliego-archivo").files.length) $("pliego-url").value = ""; });
  $("pliego-url").addEventListener("input", () => { if ($("pliego-url").value.trim()) $("pliego-archivo").value = ""; });

  /* ══════════ Arranque ══════════
     AL FINAL del IIFE, después de declarar todo lo que estas funciones usan.
     `arrancarPanel` es una declaración de función (se hoistea), así que
     `abrirApp` puede llamarla desde arriba: cuando de verdad se ejecute —al
     pasar el gate— ya estará todo inicializado. Es la lección que costó cara en
     app.js, donde el arranque junto al gate reventaba en la zona muerta temporal
     y la app se quedaba en silencio. */
  function arrancarPanel() {
    chip("Sin pliego cargado", {});
    cargarContrato();
  }
  /* app.js lo llama al abrir la pestaña APU por PRIMERA vez: los elementos ya
     existen (la sección vive en index.html) y no se gasta una petición del
     contrato para quien nunca abre el lector. Va después de declarar todo lo
     que usa — la lección de la zona muerta temporal, intacta. */
  window.__pliegoArrancar = arrancarPanel;
  /* app.js lo llama al abrir OTRO proceso (reiniciarEditorParaProceso): lo leído
     del pliego anterior no puede quedar pintado ni servir de Formulario 1 del
     nuevo (N11-A). La misma limpieza del botón, no una segunda copia. */
  window.__pliegoOlvidar = limpiar;
  /* Gancho para la comprobación en navegador real (Chromium con un arnés que
     responde /api/*): permite disparar el vigía —y con él la caja del dictamen—
     sin cargar pdf.js desde un CDN que el arnés no alcanza. No lo usa la app. */
  window.__pliegoVigilar = vigilarPliego;
  /* Mis procesos pide el dictamen de un proceso guardado en SU caja (la guía),
     por el mismo flujo: GET de caché primero; «Pedir el dictamen» va al POST. */
  window.__pliegoDictamenEn = async (caja, id, perfil) => {
    dictamenCaja = caja || null; dictamenPerfil = perfil || null; dictamenUltimo = null;
    try { await cargarDictamen(id); } catch (e) { if (caja) caja.textContent = window.Glosario.mensajeDeFallo(e, "consultar el dictamen"); }
  };
  /* Mis procesos lee los documentos del proceso SIN pasar por el panel (3-sep-2026):
     el mismo pdf.js, el mismo bucle de páginas y los mismos marcadores `\f<n>`, sin
     tocar `docPdf`, el nombre ni la barra del lector. Devuelve el texto y si el
     PDF parece escaneado con los MISMOS umbrales que `extraer` (sin capa de texto
     útil): quien llama lo marca como ilegible en vez de mandar un texto vacío. */
  window.__pliegoLeerPdf = async (datos) => {
    const pdfjs = await cargarPdfJs();
    const doc = await pdfjs.getDocument({ data: datos, isEvalSupported: false }).promise;
    try {
      if (!doc.numPages) throw new Error("El PDF no tiene páginas.");
      const texto = await textoDelPdf(doc, () => {});
      const largo = texto.trim().length;
      const escaneado = largo < MIN_TEXTO_UTIL || largo / doc.numPages < MIN_CARACTERES_POR_PAGINA;
      return { texto, paginas: doc.numPages, escaneado };
    } finally { try { await doc.destroy(); } catch { /* ya liberado */ } }
  };
  /* …y un documento ESCANEADO lo lee con OCR (27-sep-2026): el mismo rasterizado y
     las mismas tandas de MAX_PAGINAS_OCR que «Reintentar con OCR», sin tocar el panel.
     Devuelve { texto, paginas, fallos } con los marcadores `\f<n>` re-basados a la
     página real, { sin_clave: true, nota } si el despliegue no tiene la clave de
     OCR.space, o { saturado: true, nota } si el servicio no atendió ni después de esperar. Dos tandas seguidas sin nada cortan: el servicio no está respondiendo
     y seguir solo gastaría cupo y minutos. */
  /* EL OCR SATURADO (27-sep-2026): OCR.space gratuito responde «E571 … Temporary
     condition» por rachas. Una tanda que el servidor marca `ocr.saturado` se repite
     tras esperar (30 s y luego 90 s), con el aviso en pantalla; si sigue saturada
     vuelve con `saturado:true` y quien llama deja el documento para que se
     reintente solo más tarde (lib/documentos_proceso.reintentoTrasSaturacion).
     `pedirTanda` y `esperar` se inyectan: la suite la ejecuta sin red ni reloj. */
  async function tandaOcrConEsperas(pedirTanda, alEsperar, esperar, esperas = [30000, 90000]) {
    for (let k = 0; ; k++) {
      const rt = await pedirTanda();
      const saturado = !!(rt && rt.cuerpo && rt.cuerpo.ocr && rt.cuerpo.ocr.saturado === true);
      if (!saturado || k >= esperas.length) return { rt, saturado };
      alEsperar(esperas[k]);
      await esperar(esperas[k]);
    }
  }
  /* Rasteriza las páginas de UNA tanda, desde `primera`, hasta MAX_PAGINAS_OCR páginas o MAX_BYTES_TANDA de cuerpo, lo que ocurra antes. Una página que ya está rasterizada y
     no cupo en la tanda anterior viaja como `sobrante` y abre la siguiente (no se rasteriza dos veces ni se pierde). Devuelve las imágenes con su número REAL de página,
     las que no se pudieron rasterizar y desde dónde sigue la lectura. `alPreparar(n)` se llama antes de cada página; si devuelve false la tanda se aborta. */
  const pesoDeImagen = (img) => String((img && img.base64) || "").length + 64;
  /* Con `lista` (las evaluaciones, 26-oct-2026: solo las páginas que traen imágenes), `primera`, `total` y `siguiente` son POSICIONES
     en la lista (1…lista.length) y lo que se rasteriza es la página `lista[posición − 1]`; sin ella, son números de página, como siempre. */
  async function rasterizarTanda(doc, primera, total, { sobrante = null, alPreparar = null, lista = null } = {}) {
    const imagenes = [], numeros = [], sinRaster = [];
    let bytes = 0, siguiente = primera, resto = null;
    if (sobrante) { imagenes.push(sobrante.img); numeros.push(sobrante.n); bytes += pesoDeImagen(sobrante.img); }
    while (siguiente <= total && imagenes.length < MAX_PAGINAS_OCR) {
      const n = lista ? lista[siguiente - 1] : siguiente;
      if (alPreparar && (await alPreparar(n)) === false) return { abortada: true };
      const img = await rasterizarPagina(doc, n);
      siguiente++;
      if (!img) { sinRaster.push(n); continue; }
      const peso = pesoDeImagen(img);
      if (imagenes.length && bytes + peso > MAX_BYTES_TANDA) { resto = { img, n }; break; }
      imagenes.push(img); numeros.push(n); bytes += peso;
    }
    return { imagenes, numeros, sinRaster, siguiente, sobrante: resto, bytes };
  }

  window.__pliegoOcrPdf = async (datos, avisar = () => {}) => {
    const pdfjs = await cargarPdfJs();
    const doc = await pdfjs.getDocument({ data: datos, isEvalSupported: false }).promise;
    try {
      const total = doc.numPages, trozos = [], fallos = [], sinTexto = [];
      let seguidasSinNada = 0;
      /* LOS TIEMPOS POR ETAPA (20-oct-2026): preparar las páginas (rasterizar), reconocerlas (la petición al servicio, SIN sus esperas) y esperar al servicio
         saturado. Sin esto «diez minutos» no dice dónde se van; se devuelven con el resultado y el servidor los guarda. `hecho` que se avisa = páginas ya reconocidas. */
      const ahoraMs = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
      let prepararMs = 0, reconocerMs = 0, esperaMs = 0;
      let siguiente = 1, sobrante = null;
      while (siguiente <= total || sobrante) {
        const primera = sobrante ? sobrante.n : siguiente;
        const iniPrep = ahoraMs();
        const tt = await rasterizarTanda(doc, siguiente, total, { sobrante, alPreparar: async (n) => { avisar(primera - 1, total, { etapa: "preparando", desde: n, hasta: n }); await new Promise((r) => setTimeout(r, 0)); } });
        siguiente = tt.siguiente; sobrante = tt.sobrante;
        fallos.push(...tt.sinRaster);
        prepararMs += ahoraMs() - iniPrep;
        const { imagenes, numeros } = tt;
        if (!imagenes.length) continue;
        const desde = numeros[0], hasta = numeros[numeros.length - 1];
        avisar(desde - 1, total, { etapa: "reconociendo", desde, hasta });
        const iniOcr = ahoraMs(); let esperaTanda = 0;
        const { rt, saturado } = await tandaOcrConEsperas(
          () => pedir("/api/pliego?op=extraer-texto", { texto_extraido: "", imagenes_base64: imagenes, solo_reconocer: true }),
          (ms) => { esperaTanda += ms; avisar(desde - 1, total, { etapa: "espera_ocr", espera_s: Math.round(ms / 1000) }); },
          (ms) => new Promise((r) => setTimeout(r, ms)));
        esperaMs += esperaTanda; reconocerMs += Math.max(0, ahoraMs() - iniOcr - esperaTanda);
        if (rt.cuerpo && rt.cuerpo.ocr_configurado === false) return { sin_clave: true, nota: rt.cuerpo.error || "" };
        if (rt.red) throw new Error(rt.red);
        if (rt.estado === 401) throw new Error(MSG_401);
        /* saturado aún después de esperar: el documento entero se deja para más tarde (lo
           leído hasta aquí no se guarda: un escaneo a medias se leería como completo) */
        if (saturado) return { saturado: true, nota: (rt.cuerpo && window.Glosario.errorDelServidor(rt.cuerpo)) || "" };
        const texto = rt.cuerpo && rt.cuerpo.ok && rt.cuerpo.texto_ocr ? renumerarMarcadores(rt.cuerpo.texto_ocr, numeros) : "";
        if (!texto.trim()) {
          /* una tanda SIN texto: las que el servicio dice «sin texto» se cuentan aparte; el corte de «dos tandas seguidas sin nada» es de las que FALLARON */
          const t0 = paginasDeTanda(rt.cuerpo, numeros, "");
          fallos.push(...t0.sinLeer); sinTexto.push(...t0.sinTexto);
          if (t0.sinLeer.length && ++seguidasSinNada >= 2) throw new Error(`el reconocimiento de texto no respondió: ${(rt.cuerpo && window.Glosario.errorDelServidor(rt.cuerpo)) || window.Glosario.fraseDeFallo({ status: rt.estado })}`);
          continue;
        }
        seguidasSinNada = 0;
        trozos.push(texto);
        /* y las páginas de ESTA tanda que no volvieron con texto (aunque otras sí): se cuentan, no se pierden en silencio */
        const t1 = paginasDeTanda(rt.cuerpo, numeros, texto);
        fallos.push(...t1.sinLeer); sinTexto.push(...t1.sinTexto);
      }
      /* `fallos` = números de página REALES, sin repetir y en orden: las que no se rasterizaron, las que el servicio no devolvió y las que falló dentro de una
         tanda que sí trajo texto. `sin_texto` = las que el servicio procesó y no traían texto. `paginas_leidas` es lo que quedó de verdad (con texto): quien llama
         NO puede dar por leído un escaneo a medias. */
      const sinLeer = [...new Set(fallos)].sort((a, b) => a - b);
      const vacias = [...new Set(sinTexto)].filter((n) => !sinLeer.includes(n)).sort((a, b) => a - b);
      return { texto: trozos.join("\n"), paginas: total, fallos: sinLeer, sin_texto: vacias, paginas_leidas: Math.max(0, total - sinLeer.length - vacias.length),
        tiempos: { preparar_ms: Math.round(prepararMs), reconocer_ms: Math.round(reconocerMs), espera_ms: Math.round(esperaMs) } };
    } finally { try { await doc.destroy(); } catch { /* ya liberado */ } }
  };
  /* LAS EVALUACIONES DE UNA ENTIDAD (26-oct-2026): el informe de evaluación o la resolución de adjudicación de un proceso cerrado. Muchas
     traen el texto con capa, pero las TABLAS pegadas como imagen (las cinco resoluciones de Aerocivil del piloto del Nivel 3): por eso se
     lee la capa de texto de todas las páginas y se pasan por OCR SOLO las que pintan alguna imagen, hasta `maxOcr` (el cupo diario del
     servicio se cuida). El texto de cada página es la capa más lo que el OCR leyó de ella, con los MISMOS marcadores `\f<n>`: la cita
     de una tabla en imagen se busca en su página. Sin clave de OCR o con el servicio saturado, se devuelve la capa de texto y se dice
     (`sin_ocr`): lo que no se leyó no se finge leído. `paginasConImagen` va aparte: la suite lo ejecuta sin lienzo ni red. */
  const OPS_DE_IMAGEN = ["paintImageXObject", "paintInlineImageXObject", "paintImageMaskXObject", "paintImageXObjectRepeat", "paintInlineImageXObjectGroup", "paintImageMaskXObjectGroup", "paintImageMaskXObjectRepeat", "paintJpegXObject"];
  const paginasConImagen = (fnArrays, ops) => {
    const buscadas = new Set(OPS_DE_IMAGEN.map((k) => ops && ops[k]).filter((v) => v !== undefined));
    return fnArrays.map((fns, i) => ((fns || []).some((f) => buscadas.has(f)) ? i + 1 : null)).filter((n) => n !== null);
  };
  /* Con más páginas con imagen que cupo, el cupo va primero a las de MENOS texto con capa: los logos del encabezado hacen que TODA
     página pinte una imagen (las resoluciones de Aerocivil: 2 imágenes por página), y la tabla pegada como imagen deja la suya casi sin
     texto (589 a 795 caracteres frente a 1.474 a 2.599 en las de texto, medido en las filas 19 y 22 del piloto). Por orden de página
     se gastaría el cupo en las primeras. Se devuelven en orden de página; las que no caben van en `sinCupo`. */
  const paginasParaOcr = (conImagen, largos, maxOcr) => {
    const lista = conImagen.length <= maxOcr ? conImagen.slice()
      : [...conImagen].sort((a, b) => (largos[a - 1] || 0) - (largos[b - 1] || 0) || a - b).slice(0, maxOcr).sort((a, b) => a - b);
    const elegidas = new Set(lista);
    return { lista, sinCupo: conImagen.filter((n) => !elegidas.has(n)) };
  };
  const ocrPorPagina = (texto) => {
    const m = new Map(); let n = null;
    for (const l of String(texto || "").split(/\r\n|\r|\n/)) { const k = /^[ \t]*\f(\d+)[ \t]*$/.exec(l); if (k) { n = Number(k[1]); if (!m.has(n)) m.set(n, []); continue; } if (n != null) m.get(n).push(l); }
    return m;
  };
  window.__pliegoLeerPdfMixto = async (datos, avisar = () => {}, { maxOcr = 30 } = {}) => {
    const pdfjs = await cargarPdfJs();
    const doc = await pdfjs.getDocument({ data: datos, isEvalSupported: false }).promise;
    try {
      const total = doc.numPages;
      if (!total) throw new Error("El PDF no tiene páginas.");
      const capa = [], fns = [];
      for (let n = 1; n <= total; n++) {
        avisar(n - 1, total, { etapa: "leyendo", desde: n, hasta: n });
        await new Promise((r) => setTimeout(r, 0));
        const pagina = await doc.getPage(n);
        capa.push(lineasDePagina((await pagina.getTextContent()).items) || "");
        try { fns.push((await pagina.getOperatorList()).fnArray); } catch { fns.push([]); }
      }
      const conImagen = paginasConImagen(fns, pdfjs.OPS);
      const { lista, sinCupo } = paginasParaOcr(conImagen, capa.map((t) => t.replace(/\s+/g, "").length), maxOcr);
      const leidas = new Map(), fallos = [], sinTexto = [];
      let nota = null, siguiente = 1, sobrante = null, seguidasSinNada = 0;
      while (lista.length && (siguiente <= lista.length || sobrante)) {
        const tt = await rasterizarTanda(doc, siguiente, lista.length, { sobrante, lista, alPreparar: async (n) => { avisar(n - 1, total, { etapa: "preparando", desde: n, hasta: n }); await new Promise((r) => setTimeout(r, 0)); } });
        siguiente = tt.siguiente; sobrante = tt.sobrante;
        fallos.push(...tt.sinRaster);
        const { imagenes, numeros } = tt;
        if (!imagenes.length) continue;
        avisar(numeros[0] - 1, total, { etapa: "reconociendo", desde: numeros[0], hasta: numeros[numeros.length - 1] });
        const { rt, saturado } = await tandaOcrConEsperas(
          () => pedir("/api/pliego?op=extraer-texto", { texto_extraido: "", imagenes_base64: imagenes, solo_reconocer: true }),
          (ms) => avisar(numeros[0] - 1, total, { etapa: "espera_ocr", espera_s: Math.round(ms / 1000) }),
          (ms) => new Promise((r) => setTimeout(r, ms)));
        /* una caída de la red a mitad del OCR no tira la capa de texto ya leída: se guarda con su nota y las páginas que faltan */
        if (rt.red) { nota = "la conexión se cortó durante el reconocimiento de imágenes: se guardó solo el texto con capa"; break; }
        if (rt.estado === 401) throw new Error(MSG_401);
        if (rt.cuerpo && rt.cuerpo.ocr_configurado === false) { nota = "el reconocimiento de imágenes no está configurado: se guardó solo el texto con capa"; break; }
        if (saturado) { nota = "el servicio de reconocimiento de imágenes estaba saturado: se guardó solo el texto con capa"; break; }
        const texto = rt.cuerpo && rt.cuerpo.ok && rt.cuerpo.texto_ocr ? renumerarMarcadores(rt.cuerpo.texto_ocr, numeros) : "";
        const t = paginasDeTanda(rt.cuerpo, numeros, texto);
        fallos.push(...t.sinLeer); sinTexto.push(...t.sinTexto);
        if (!texto.trim()) { if (t.sinLeer.length && ++seguidasSinNada >= 2) { nota = "el reconocimiento de imágenes no respondió: se guardó solo el texto con capa"; break; } continue; }
        seguidasSinNada = 0;
        for (const [n, lineas] of ocrPorPagina(texto)) leidas.set(n, lineas.join("\n"));
      }
      const trozos = [];
      for (let n = 1; n <= total; n++) {
        trozos.push(marcadorPagina(n));
        if (capa[n - 1]) trozos.push(capa[n - 1]);
        if (leidas.get(n)) trozos.push(leidas.get(n));
      }
      const sinLeer = [...new Set([...fallos, ...lista.filter((n) => !leidas.has(n) && !sinTexto.includes(n)), ...sinCupo])].sort((a, b) => a - b);
      return { texto: trozos.join("\n"), paginas: total, paginas_con_imagen: conImagen.length, paginas_ocr: leidas.size, sin_ocr: sinLeer, nota };
    } finally { try { await doc.destroy(); } catch { /* ya liberado */ } }
  };
  window.__pliegoPaginasConImagen = paginasConImagen;
})();
