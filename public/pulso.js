/* public/pulso.js · EL PULSO PERSONALIZADO del tablero (ago 2026)
   ─────────────────────────────────────────────────────────────────────────────
   Lo primero que ve el ingeniero al entrar: las cifras DE SU EMPRESA, no del
   mercado en general. «Para su empresa hoy: 47 licitaciones · $312.000
   millones en juego · 6 cierran esta semana», dónde están (barras por
   departamento) y quién las publica (entidades), cada una enlazando a la
   lista filtrada de la Fase 8. Encargo del dueño: la portada del mercado
   entero salía ANTES de que la persona eligiera cómo entrar; ahora primero se
   entra y después salen los datos, personalizados al RUP.

   Todo sale de `/api/perfil?op=pulso&perfil=…` (lib/handlers/perfil/pulso),
   que llama a la MISMA cascada del listado: `total` es exactamente el total
   de la lista sin filtros. Reglas:
   · Máximo tres cifras grandes; cada visual es un enlace a la lista filtrada
     (`data-filtro` → app.js aplica el filtro EN LA MISMA PÁGINA, sin recargar).
   · Sin datos (perfil sin corpus, error de red) la sección queda OCULTA:
     vacía y honesta antes que bonita y falsa. `null` jamás se pinta como 0.
   · Sin prosa: un rótulo por cifra y una línea de fuente. La explicación
     larga vive en «Más detalles» de cada tarjeta, no aquí.
   Expone `window.Pulso.arrancar(perfil)`; también sirve en Node (pruebas). */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === "object" && module.exports) module.exports = api;
  else raiz.Pulso = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n, d = 0) => Number(n || 0).toLocaleString("es-CO", { maximumFractionDigits: d });
  /* EL VALOR DE UN PROCESO, EXACTO: $1.598.000 (23-sep-2026) — copia de
     Portada.pesosExactos por el mismo motivo que la de abajo, y la suite compara
     las dos copias. Sin valor publicado (null, «», 0) devuelve null: nunca «$0». */
  function pesosExactos(n) {
    if (n == null || n === "") return null;
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return null;
    return `$${num(Math.round(v))}`;
  }
  /* $4,7 billones · $312.000 millones · $52,4 millones — la misma escala que la
     portada (Portada.pesosCortos); duplicada aquí solo porque este módulo tiene
     que servir en Node sin cargar aquel, y hay prueba que compara las dos. SOLO
     para AGREGADOS (la suma de VARIOS procesos): la cifra de uno va con
     `pesosExactos`, y cada uso está declarado en el censo de la suite.
     `sumandos` (24-sep-2026): CUÁNTOS procesos o contratos suman esa cifra. Un
     agregado de UNO solo ES la cifra de ese proceso y va exacta —«HOSPITAL
     CENTRAL 1 · $1,6 millones» sobre uno de $1.598.000 era la queja del dueño
     en el ranking—. Quien llama pasa el conteo que tiene; sin conteo, o con uno
     que no es el número 1, la cifra sigue corta (inerte, como antes). */
  function pesosCortos(n, sumandos) {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return null;
    if (sumandos === 1) return pesosExactos(v);
    if (v >= 1e12) return `$${num(v / 1e12, 1)} billones`;
    if (v >= 1e9) return `$${num(Math.round(v / 1e6))} millones`;
    if (v >= 1e6) return `$${num(v / 1e6, 1)} millones`;
    return pesosExactos(v);
  }

  /* ── plantillas ── */
  /* EL PASO DE 26 A 40 px NECESITA UNA PARADA INTERMEDIA (31-ago-2026). Con
     `sm:text-[40px]` a secas, «$218.623 millones» cabe en una pantalla de 1727
     px pero PARTE EN DOS LÍNEAS en 1280, y entonces las tres cifras dejan de
     alinearse: la del medio baja y el bloque —que desde hoy abre la pestaña—
     se ve descuadrado. Medido en Chromium. Con la parada en 34 px cabe en una
     línea desde 640 px, y los 40 px vuelven en pantallas de 1536 en adelante,
     que es donde el ingeniero trabaja. */
  /* `partible` (23-sep-2026): la cifra EXACTA de un solo proceso no tiene
     espacios, y entre 640 y 1000 px su columna mide 166-208 px: «$6.300.000.000»
     (285 px a 34 px) se montaba sobre la cifra de al lado (medido en Chromium).
     Se le ofrece dónde partir DESPUÉS de cada punto de miles —el remedio de la
     ganancia de la tarjeta y de la cabecera del expediente— y baja por grupos
     enteros, como ya baja «$312.000 / millones». `<wbr>` no pinta nada. */
  const cifraGrande = (v, rotulo, attrs = "", { partible = false } = {}) => `<div ${attrs}><p class="text-[26px] font-semibold tracking-tight sm:text-[34px] 2xl:text-[40px]" style="color: var(--text-primary); letter-spacing: -1px;">${partible ? esc(v).replace(/\./g, ".<wbr>") : esc(v)}</p><p class="text-[11px] uppercase tracking-wide sm:text-xs" style="color: var(--text-secondary);">${esc(rotulo)}</p></div>`;

  /* «PARA HELDER HAY N LICITACIONES ABIERTAS» (3-nov-2026, la maqueta c07 que eligió el dueño, con el nombre que
     el ingeniero pidió «de primeras» el 31-ago): UNA cifra, en una frase, y el botón que la abre. El dinero en juego
     y lo que no publica presupuesto bajan a «Dónde están y quién publica más» (`htmlEnJuego`); la suma de lo que
     cierra esta semana va con su tarjeta («Con plazo», `htmlCierran`): nada se retira, se reparte. */
  const fechaLarga = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
    return d.toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", "");
  };
  function htmlHero(p, nombrePerfil) {
    const quien = nombrePerfil ? `Para ${esc(nombrePerfil)}` : "Para su empresa";
    const hoy = fechaLarga(p.calendario && p.calendario.hoy);
    const ceja = hoy ? `<p class="mi-ceja">Hoy, ${esc(hoy)}</p>` : "";
    if (!p.total) {
      return `${ceja}<p class="mi-titular-h">${quien}: ninguna licitación abierta encaja con su perfil.</p>
        <p class="mt-2 text-sm" style="color: var(--text-secondary);">${p.corpus_vacio ? "Todavía no hay licitaciones cargadas en el sistema." : `Hay ${num(p.visibles)} de su tipo de obra, pero ninguna cumple hoy sus requisitos (registro de proponente, capacidad de facturar y caja). Suba un RUP más completo o revise Mi empresa.`}</p>`;
    }
    return `<div class="mi-titular"><div class="min-w-0">${ceja}<p class="mi-titular-h">${quien} hay <span class="mi-num">${num(p.total)}</span> ${p.total === 1 ? "licitación abierta a la que puede presentarse" : "licitaciones abiertas a las que puede presentarse"}</p></div>
      <button type="button" class="rounded-xl bg-gray-900 px-5 py-2 text-sm font-medium text-white transition hover:bg-gray-700" data-filtro="${SOLO}" title="Ver las licitaciones a las que puede presentarse">Verlas</button></div>`;
  }
  /* EL DINERO EN JUEGO DE UN SOLO PROCESO ES LA CIFRA DE ESE PROCESO (23-sep-2026):
     «$1,6 millones en juego» sobre uno de $1.598.000, que la lista enseña
     exacto, era la misma queja del dueño entre dos pestañas. Suman al dinero
     las que publican presupuesto (el total menos las que no lo publican), así
     que con UNA sola va exacta; con varias sigue corta. La regla «uno solo va
     exacto» no se copia aquí: vive en `pesosCortos`, que recibe cuántas suman
     (24-sep-2026). Desde el 3-nov-2026 vive en el plegado «Dónde están…». */
  function htmlEnJuego(p) {
    if (!p.total) return "";
    const enJuego = pesosCortos(p.valorTotal, p.total - (p.sinPresupuesto > 0 ? p.sinPresupuesto : 0));
    return `<p class="text-sm" style="color: var(--text-primary);"><b>${esc(enJuego || "Sin referencia")}</b> en juego (presupuestos oficiales).</p>
      ${p.sinPresupuesto > 0 ? `<p class="mt-1 text-xs" style="color: var(--text-secondary);">${esc(fraseSinPresupuesto(p.sinPresupuesto))}</p>` : ""}`;
  }
  /* «N CIERRAN ESTA SEMANA» (3-nov-2026): la tarjeta ámbar de «Con plazo». La cifra es la de siempre
     (`cierranEstaSemana`, la que abre `?cierre=7d`: la suite fija la igualdad) y abre la lista ordenada por
     cierre. «La primera» sale del calendario de la MISMA respuesta (el primer día con cierres), y la suma va
     exacta, como iba debajo del titular. */
  function htmlCierran(p) {
    const c = p.cierranEstaSemana;
    if (!c || !(c.n > 0)) return "";
    const cal = p.calendario || {};
    const dia = (cal.dias || []).find((d) => d && d.n > 0 && (!cal.hoy || d.fecha >= cal.hoy));
    // «mañana» con la cuenta de días que ya existe (public/portada.js, `sumarDiasISO`): llamada, no copiada
    const Pt = typeof window === "object" && window && window.Portada;
    const manana = cal.hoy && Pt && Pt.sumarDiasISO ? Pt.sumarDiasISO(cal.hoy, 1) : null;
    const cuando = !dia ? null : dia.fecha === cal.hoy ? "hoy" : manana && dia.fecha === manana ? "mañana" : fechaLarga(dia.fecha);
    const suma = pesosExactos(c.valor);
    const sub = [cuando ? `La primera cierra ${cuando === "hoy" || cuando === "mañana" ? cuando : `el ${cuando}`}.` : "", suma ? `${c.n === 1 ? "Vale" : "Suman"} ${suma}.` : ""].filter(Boolean).join(" ");
    return `<a href="?${esc(conSolo("cierre=7d&ordenar_por=cierre"))}#/licitaciones" data-filtro="${esc(conSolo("cierre=7d&ordenar_por=cierre"))}" class="mi-tarea mi-tarea-ambar" role="link">
      <span class="mi-punto" aria-hidden="true">&#9679;</span>
      <span class="mi-tarea-texto"><b>${num(c.n)} ${c.n === 1 ? "cierra esta semana" : "cierran esta semana"}</b>${sub ? `<span class="mi-tarea-sub">${esc(sub)}</span>` : ""}</span>
      <span class="mi-ir">Ver por fecha</span></a>`;
  }
  /* UNA redacción para «cuántas no publican presupuesto» (6-sep-2026, B4b-H2):
     la usa el hero del pulso y la pantalla de resultado del onboarding, que
     pinta «$X en juego» desde el MISMO agregarPulso y decía «Varias» donde ya
     había una cifra exacta. Sin cifra (0, null, undefined) devuelve "" — «0 no
     lo publican» es ruido y null jamás se pinta como 0. */
  function fraseSinPresupuesto(n) {
    if (!(n > 0)) return "";
    return `El dinero en juego cuenta las que publican presupuesto: ${num(n)} no lo ${n === 1 ? "publica" : "publican"}.`;
  }

  /* LA COBERTURA DE CADA REPARTO (6-sep-2026, M-DGF-03). Tres notas bajo las
     barras, y solo las que tienen algo que decir: cuántas categorías quedan
     fuera del top, cuántas licitaciones no traen el dato (viajaba en la
     respuesta y no se pintaba: repartirlas a ojo sería inventar) y qué mide
     la barra. Aquí las barras van por NÚMERO de licitaciones y el dinero al
     lado; en la portada del mercado van por dinero. No se unifica: el pulso
     responde «cuántas» y la portada «dónde hay más plata», y cada pantalla
     lo dice. Con 0 o sin dato no se escribe nada: «0 sin departamento» es
     ruido y null jamás se pinta como 0. */
  /* LA NOTA CUENTA LO QUE EL OJO VE, NO LO QUE VIAJA (6-sep-2026). Decía «573 en
     total; se muestran las 40 con más procesos» mientras a la vista había 8
     barras y 32 dentro del pliegue: la misma forma del defecto que este lote
     corrigió («pintaba 6 mientras la nota decía 8»). Ahora la nota recibe
     cuántas quedan A LA VISTA y dice las dos cifras, o ninguna cuando no hay
     pliegue. `visibles` es el tope real de `barrasRank`, no un número nuevo. */
  const notasReparto = (lista, extra, sinDato, ausencia, visibles) => {
    const notas = [];
    const aLaVista = Number.isInteger(visibles) && visibles > 0 ? Math.min(visibles, lista.length) : lista.length;
    const plegadas = lista.length - aLaVista;
    if (extra > lista.length) notas.push(`${num(extra)} en total; aquí ${lista.length === 1 ? "la que más procesos publica" : `las ${lista.length} con más procesos`}${plegadas > 0 ? `: ${num(aLaVista)} a la vista y ${num(plegadas)} plegada${plegadas === 1 ? "" : "s"}` : ""}.`);
    else if (plegadas > 0) notas.push(`${num(aLaVista)} a la vista y ${num(plegadas)} plegada${plegadas === 1 ? "" : "s"}.`);
    if (sinDato > 0) notas.push(`${num(sinDato)} ${ausencia}; no se reparten a ojo.`);
    notas.push("Barras por número de licitaciones; el dinero, al lado.");
    return `<p class="mt-2 text-[11px]" style="color: var(--text-secondary);">${notas.join(" ")}</p>`;
  };

  /* LA LISTA COMPLETA, LAS PRIMERAS A LA VISTA Y EL RESTO PLEGADO (6-sep-2026,
     M-DGF-13). El servidor publica todos los departamentos (y hasta 40
     entidades); aquí se pintan las `top` primeras —el servidor dice cuántas—
     y las demás van dentro de un <details> «Ver los N restantes» con la MISMA
     escala (la barra de un departamento con 3 licitaciones mide lo mismo
     arriba que plegada): lo que hay que VER arriba, lo que hay que TOCAR
     plegado. Antes la lista llegaba recortada a 8 y `barrasRank` —con su tope
     por defecto de 6— pintaba seis mientras la nota decía «se muestran las 8»:
     una cifra creíble y falsa. Cada barra sigue siendo un filtro. */
  const VISIBLES_REPARTO = 8;
  const visiblesDe = (p) => (Number.isInteger(p.top) && p.top > 0 ? p.top : VISIBLES_REPARTO);

  /* LA CIFRA ABRE SU LISTA (4-nov-2026, decisión del dueño): todo lo de este pulso cuenta lo que usted puede
     presentarse (op=pulso, `solo_viables` encendido), así que cada enlace lleva `solo=viables` en el `href`
     —abrirlo en otra pestaña o copiarlo dice lo mismo que pulsarlo— y en el `data-filtro`. El tablero del dueño
     («Cómo está el mercado») NO: cuenta sobre todas las visibles y sus barras abren la lista de todo. */
  const SOLO = "solo=viables";
  const conSolo = (filtro) => (filtro ? `${filtro}&${SOLO}` : SOLO);
  function htmlDepartamentos(p) {
    const lista = p.porDepartamento || [];
    if (!lista.length) return "";
    const g = barrasRank(lista, {
      filtroDe: (x) => conSolo(`dep=${encodeURIComponent(x.nombre)}`), tope: visiblesDe(p),
      plegarResto: (n) => `Ver ${n === 1 ? "el departamento restante" : `los ${num(n)} departamentos restantes`}`,
    });
    if (!g) return "";
    return `<h2 class="text-sm font-semibold" style="color: var(--text-primary);">Dónde están</h2>${g}`
      + notasReparto(lista, p.departamentosDistintos, p.sinDepartamento, "sin departamento publicado", visiblesDe(p));
  }

  function htmlEntidades(p) {
    const lista = p.topEntidades || [];
    if (!lista.length) return "";
    const g = barrasRank(lista, {
      filtroDe: (x) => conSolo(x.nit ? `entidad=${encodeURIComponent(x.nit)}` : `entidad=${encodeURIComponent(x.nombre)}`), tope: visiblesDe(p),
      plegarResto: (n) => `Ver ${n === 1 ? "la entidad restante" : `las ${num(n)} entidades restantes`}`,
    });
    if (!g) return "";
    return `<h2 class="text-sm font-semibold" style="color: var(--text-primary);">Quién las publica</h2>${g}`
      + notasReparto(lista, p.entidadesDistintas, p.sinEntidad, "sin entidad publicada", visiblesDe(p));
  }

  /* ── gráfico de barras (SVG en línea, sin dependencias) ──
     Cuatro o cinco cubetas con conteo encima y rótulo debajo; cada barra es
     un enlace a la lista filtrada por ESA cubeta (las cubetas son las mismas
     de los filtros: public/filtros.js). El color viene de las custom
     properties del tema (style="fill: var(--accent)"), así que respeta el
     modo oscuro y «aumentar contraste» sin una regla más. Sin datos (todas
     las cubetas en 0) no se dibuja: una gráfica de ceros no informa nada. */
  /* public/filtros.js es UMD igual que este módulo: en el navegador vive en
     `window.Filtros` y en Node se requiere. Se resuelve en cada llamada y no en
     tiempo de carga porque este archivo se carga ANTES en index.html. */
  function raizCalendario() {
    if (typeof window !== "undefined" && window.Calendario) return window.Calendario;
    try { return require("./calendario.js"); } catch { return null; }
  }
  /* ═══════════════════ GRÁFICOS DE VERDAD (ago 2026) ═══════════════════
     Encargo del ingeniero: «los gráficos están como si fueran de niños de
     primaria; tenemos todos los datos habidos y por haber para mostrar
     estadísticas increíbles y muestras unas súper básicas». Tenía razón: la
     versión anterior era una fila de rectángulos sin eje, sin valores fuera del
     tope, sin el DINERO (que ya viajaba en cada cubeta y no se pintaba) y sin
     nada al pasar el puntero.

     Tres formas, y cada una se elige por el TRABAJO del dato, no por gusto:
       · `columnas`  — magnitud sobre una escala ORDENADA (cuándo cierran,
                       cuánto valen). Una sola serie ⇒ un solo tono: la longitud
                       ya codifica la magnitud, el color no tiene que repetirlo.
       · `barrasRank`— magnitud sobre categorías con NOMBRE LARGO (entidades,
                       departamentos). Horizontal porque el nombre no cabe girado.
       · `apilada`   — PARTE-TODO en una sola barra (de qué se compone su lista).
                       Aquí sí hay identidad ⇒ paleta categórica, con leyenda
                       SIEMPRE y etiquetas directas.

     COLOR, VALIDADO CON EL SCRIPT Y NO A OJO (dataviz/scripts/validate_palette):
       · magnitud → `--accent` (#007AFF), 3,69:1 sobre #f5f5f7 y 5,23:1 sobre
         #000: pasa el suelo de 3:1 en LOS DOS temas.
       · composición → cuatro slots categóricos, escalonados aparte para cada
         tema (no es un volteo automático): claro #2a78d6/#eb6834/#1baf7a/#eda100,
         oscuro #3987e5/#d95926/#199e70/#c98500. Ambos pasan banda de luminosidad,
         suelo de croma, separación CVD (ΔE 9,1 claro / 8,4 oscuro) y suelo de
         visión normal (22,9 / 19,8). El claro avisa de contraste bajo 3:1, y por
         eso las etiquetas directas NO son opcionales aquí.
     Los tonos viven en custom properties (`--viz-1…4`) para que el tema los
     cambie en un solo sitio.

     REGLAS DE MARCA que se respetan y conviene no «simplificar»: barra ≤ 24 px,
     extremo redondeado 4 px y CUADRADO en la línea base, hueco de 2 px del color
     de la superficie entre marcas que se tocan, rejilla de 1 px sólida y
     recesiva, y EL TEXTO NUNCA LLEVA EL COLOR DE LA SERIE (va con los tokens de
     texto; el color lo carga la marca que tiene al lado). */
  const VIZ = { alto: 168, gap: 2, barraMax: 24, radio: 4 };
  const miles = (n) => num(n);
  /* CUÁNTOS SUMAN EL DINERO DE UNA CUBETA (24-sep-2026): `sumandos` si la cubeta
     lo trae (en el plan anual, los del mes que publican valor), y si no su
     conteo. Es lo que `pesosCortos` necesita para pintar exacta la cifra de un
     solo proceso; el conteo es una cota superior, así que nunca hace exacta una
     suma de varios. */
  const sumandosDe = (c) => (c.sumandos != null ? c.sumandos : c.n);

  /* Ticks REDONDOS: 0 / 50 / 100, nunca 0 / 37 / 74. Devuelve [valores, tope]. */
  function ticksRedondos(max, cuantos = 3) {
    if (!(max > 0)) return [[0], 1];
    const bruto = max / cuantos;
    const mag = Math.pow(10, Math.floor(Math.log10(bruto)));
    const paso = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= bruto) || mag * 10;
    const tope = Math.ceil(max / paso) * paso;
    const out = [];
    for (let v = 0; v <= tope + 1e-9; v += paso) out.push(v);
    return [out, tope];
  }

  /* Una marca puede ser un ENLACE a su lista filtrada. `envolver` centraliza el
     patrón para que ninguna forma se olvide del `data-filtro`, que es lo que
     hace que cada barra lleve a alguna parte. */
  function envolver(filtro, titulo, dentro) {
    if (!filtro) return `<g><title>${esc(titulo)}</title>${dentro}</g>`;
    return `<a href="?${esc(filtro)}#/licitaciones" data-filtro="${esc(filtro)}" role="link" tabindex="0"><title>${esc(titulo)}</title>${dentro}</a>`;
  }

  /* ── COLUMNAS · magnitud sobre una escala ordenada ──
     `rotularCada` (6-sep-2026, M-DGF-20): con muchas columnas —la historia del
     mercado trae hasta 90, una por día— los rótulos se pisarían; se escribe uno
     cada N y siempre el último. Con pocas columnas (las cuatro de «cuándo hay
     que entregar») no cambia nada. Una cubeta con `n` en null es «sin dato»: no
     dibuja barra y su título lo dice, en vez de contar como 0. */
  function columnas(cubetas, { ancho = 340, alto = VIZ.alto, filtroDe = () => null, conValor = true, rotularCada = 1 } = {}) {
    const n = (cubetas || []).length;
    if (!n) return "";
    const max = Math.max(...cubetas.map((c) => c.n || 0));
    if (!max) return "";
    const [ticks, tope] = ticksRedondos(max);
    const M = { arriba: 18, abajo: 30, izq: 34, der: 6 };
    const util = { w: ancho - M.izq - M.der, h: alto - M.arriba - M.abajo };
    const paso = util.w / n;
    /* con 90 columnas el paso baja de 4 px: el hueco se encoge con él y la barra
       nunca queda por debajo de 1 px (antes el ancho salía NEGATIVO) */
    const gap = Math.min(VIZ.gap, paso / 4);
    const bw = Math.max(1, Math.min(VIZ.barraMax, paso - gap * 2));
    const radio = Math.min(VIZ.radio, bw / 2);
    const y0 = M.arriba + util.h;
    const rejilla = ticks.map((t) => {
      const y = y0 - (t / tope) * util.h;
      return `<line x1="${M.izq}" y1="${y.toFixed(1)}" x2="${ancho - M.der}" y2="${y.toFixed(1)}" style="stroke: var(--viz-grid); stroke-width:1"></line>`
        + `<text x="${M.izq - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="11" style="fill: var(--text-secondary)">${miles(t)}</text>`;
    }).join("");
    const barras = cubetas.map((c, i) => {
      const v = c.n || 0;
      const h = v > 0 ? Math.max(2, (v / tope) * util.h) : 0;
      const x = M.izq + paso * i + (paso - bw) / 2;
      const y = y0 - h;
      const cx = M.izq + paso * i + paso / 2;
      /* Extremo redondeado ARRIBA y cuadrado en la línea base: el `path` lo hace
         explícito (un `rect` con `rx` redondearía también la base, que es donde
         la barra tiene que apoyarse). */
      const cuerpo = h <= 0 ? "" : `<path d="M${x.toFixed(1)},${y0} L${x.toFixed(1)},${(y + radio).toFixed(1)} Q${x.toFixed(1)},${y.toFixed(1)} ${(x + radio).toFixed(1)},${y.toFixed(1)} L${(x + bw - radio).toFixed(1)},${y.toFixed(1)} Q${(x + bw).toFixed(1)},${y.toFixed(1)} ${(x + bw).toFixed(1)},${(y + radio).toFixed(1)} L${(x + bw).toFixed(1)},${y0} Z" style="fill: var(--accent)"></path>`;
      const valor = conValor && v > 0
        ? `<text x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" style="fill: var(--text-primary)">${miles(v)}</text>` : "";
      const conRotulo = rotularCada <= 1 || i % rotularCada === 0 || i === n - 1;
      /* con rótulos espaciados, el primero y el último se anclan al borde del
         área útil: centrados sobre una columna de 2 px se salían del lienzo
         («6 se» en vez de «6 sep», medido en Chromium a 390 px) */
      const ancla = rotularCada > 1 && i === n - 1 ? ["end", ancho - M.der] : rotularCada > 1 && i === 0 ? ["start", M.izq] : ["middle", cx];
      const rot = conRotulo ? `<text x="${ancla[1].toFixed(1)}" y="${alto - 9}" text-anchor="${ancla[0]}" font-size="11" style="fill: var(--text-secondary)">${esc(String(c.corto || c.etiqueta || ""))}</text>` : "";
      /* El área invisible ocupa la banda ENTERA: un objetivo de puntero del
         tamaño de la barra deja fuera las cubetas pequeñas, que son justo las
         que hay que poder consultar. */
      const zona = `<rect x="${(M.izq + paso * i).toFixed(1)}" y="${M.arriba}" width="${paso.toFixed(1)}" height="${util.h}" style="fill:transparent"></rect>`;
      const plata = c.valor != null ? pesosCortos(c.valor, sumandosDe(c)) : null;
      const dinero = plata ? ` · ${plata}` : "";
      /* `nota` (6-sep-2026, M-DGF-06/10): lo que la cubeta quiera decir de sí
         misma en el título —«promedio 3,1 oferentes», «4 sin valor publicado»—
         sin que la primitiva tenga que saber de qué habla. `envolver` escapa. */
      const nota = c.nota ? ` · ${c.nota}` : "";
      return envolver(filtroDe(c), `${c.titulo || c.etiqueta}: ${c.n == null ? "sin dato" : miles(v)}${dinero}${nota}`, zona + cuerpo + valor + rot);
    }).join("");
    const base = `<line x1="${M.izq}" y1="${y0}" x2="${ancho - M.der}" y2="${y0}" style="stroke: var(--viz-grid); stroke-width:1"></line>`;
    return `<svg viewBox="0 0 ${ancho} ${alto}" role="img" style="display:block;width:100%;height:auto;font-family:inherit">${rejilla}${base}${barras}</svg>`;
  }

  /* ── BARRAS HORIZONTALES · categorías con nombre largo, rankeadas ──
     El nombre va ENCIMA de la barra y no en un eje lateral: «GOBERNACIÓN DEL
     TOLIMA» no cabe en una columna de eje sin recortarlo, y un rótulo recortado
     es peor que ninguno. El dinero viaja al lado del conteo porque ya está en el
     dato y es la mitad de la respuesta a «¿dónde está la plata?». */
  /* ⚠️ LA COLA NO COMPITE POR UN PUESTO DEL RANKING. Un cubo residual («OTROS»,
     «SIN DEPARTAMENTO») es la SUMA de muchas categorías, no una categoría: si se
     ordena junto a las demás y resulta ser la mayor —cosa corriente cuando se
     enseñan 3 de 24 departamentos— encabeza el gráfico y este pasa a AFIRMAR que
     el departamento más grande se llama «OTROS». Es la doctrina que el panel ya
     tenía escrita para `SIN_DEPARTAMENTO` («no compite por un puesto del top»),
     sin aplicar aquí. La cola se aparta ANTES de recortar por `tope` —si no,
     ocuparía un puesto que le quitaría a una categoría real— y se pinta AL FINAL.
     Su barra conserva su longitud verdadera: acortarla para que no destaque sería
     mentir sobre la magnitud, y lo que estaba mal era el ORDEN, no el tamaño.
     Vive en la primitiva y no en el llamador para que el próximo cubo residual no
     pueda olvidarse de la regla. */
  /* `plegarResto` (6-sep-2026, M-DGF-13): en vez de RECORTAR por `tope`, lo que
     queda detrás se pinta dentro de un <details> cuyo rótulo lo escribe el
     llamador con el número («Ver los 25 departamentos restantes»), con la MISMA
     escala que las de arriba —un `max` propio del resto haría que la última
     categoría pareciera tan grande como la primera—. La cola sigue apartada y
     al final de lo visible; sin `plegarResto` la primitiva recorta como siempre. */
  function barrasRank(items, { filtroDe = () => null, tope = 6, esCola = () => false, plegarResto = null } = {}) {
    const todos = items || [];
    const cola = todos.filter((x) => esCola(x));
    const reales = todos.filter((x) => !esCola(x));
    const lista = reales.slice(0, tope).concat(cola);
    const resto = plegarResto ? reales.slice(tope) : [];
    if (!lista.length) return "";
    const max = Math.max(...lista.concat(resto).map((x) => x.n || 0));
    if (!max) return "";
    const fila = (x) => {
      const pct = Math.max(2, ((x.n || 0) / max) * 100);
      const filtro = filtroDe(x);
      // una entidad o un departamento con UNA sola licitación: su cifra, exacta (24-sep-2026)
      const dinero = x.valor != null ? pesosCortos(x.valor, x.n) : null;
      const interior = `<div class="flex items-baseline justify-between gap-3">
            <span class="truncate text-[13px]" style="color: var(--text-primary)" title="${esc(x.nombre || "")}">${esc(x.nombre || "")}</span>
            <span class="shrink-0 text-[12px] tabular-nums" style="color: var(--text-secondary)">${miles(x.n)}${dinero ? ` · ${esc(dinero)}` : ""}</span>
          </div>
          <div class="mt-1 h-1.5 overflow-hidden rounded-full" style="background: var(--bg-inset)">
            <div class="h-full rounded-full" style="width:${pct.toFixed(1)}%; background: var(--accent)"></div>
          </div>`;
      return `<li>${filtro
        ? `<a href="?${esc(filtro)}#/licitaciones" data-filtro="${esc(filtro)}" class="block rounded-lg px-1 py-0.5 transition hover:opacity-80">${interior}</a>`
        : interior}</li>`;
    };
    const plegado = resto.length
      ? `<details class="mt-2"><summary class="cursor-pointer text-[12px]" style="color: var(--text-secondary)">${esc(plegarResto(resto.length))}</summary><ul class="mt-2 space-y-2">${resto.map(fila).join("")}</ul></details>`
      : "";
    return `<ul class="mt-2 space-y-2">${lista.map(fila).join("")}</ul>${plegado}`;
  }

  /* ── APILADA · parte-todo en UNA barra ──
     Leyenda SIEMPRE (identidad nunca solo por color) y etiqueta directa cuando
     el segmento da de sí — MEDIDA antes de escribirla, no recortada con
     `overflow:hidden`, que cortaría las primeras letras y es peor que no
     ponerla. Los segmentos se separan con 2 px del color de la SUPERFICIE: es el
     hueco quien separa, nunca un borde (un borde añade tinta que no es dato). */
  /* ⚠️ LA PALETA NO SE CICLA NUNCA. Con `(i % 4) + 1` un quinto segmento
     recibía el tono del primero y la leyenda enseñaba DOS cuadros idénticos:
     la identidad, que es justo lo único que una paleta categórica aporta, se
     destruye. Es la regla dura de la guía —«un noveno tono nunca se genera: se
     pliega en Otros»— y hoy no mordía solo porque los dos llamadores pasan
     exactamente cuatro. Se pliega la cola: los tres primeros conservan su tono
     y el resto se suma en «Otros», que va SIEMPRE en el cuarto slot para que su
     color signifique lo mismo pase lo que pase. `TONOS` es el techo, no una
     sugerencia. */
  /* ⚠️ Y LA COLA DECLARADA NO COMPITE TAMPOCO AQUÍ (6-sep-2026, M-DGF-06). La
     apilada ordenaba TODOS los segmentos por tamaño, así que un «Otros» residual
     mayor que el líder —lo corriente en «quién gana aquí», donde el top son 5
     de 30 ganadores— habría encabezado la barra con el PRIMER tono: el defecto
     de «OTROS encabezaba el ranking» otra vez. La misma doctrina que en
     `barrasRank`: quien construye los datos declara la cola (`esCola: true` en
     el segmento, o la opción `esCola`; la primitiva no adivina por el nombre),
     la cola va AL FINAL y SIEMPRE en el cuarto tono, absorbe lo que se pliega
     por falta de tonos, y dice cuántas categorías suma solo si el llamador lo
     declaró (`cuantos`): un conteo a medias sería una cifra falsa. */
  const TONOS = 4;
  function plegarCola(reales, colas = []) {
    const declarada = colas.length
      ? {
        etiqueta: colas[0].etiqueta || "Otros",
        n: colas.reduce((a, s) => a + s.n, 0),
        _cola: colas.every((s) => Number.isFinite(s.cuantos)) ? colas.reduce((a, s) => a + s.cuantos, 0) : null,
        _tono: TONOS,
      }
      : null;
    const sitio = TONOS - (declarada ? 1 : 0);
    if (reales.length <= sitio) return declarada ? reales.concat([declarada]) : reales;
    const cabeza = reales.slice(0, TONOS - 1);
    const cola = reales.slice(TONOS - 1);
    return cabeza.concat([{
      etiqueta: declarada ? declarada.etiqueta : "Otros",
      n: cola.reduce((a, s) => a + s.n, 0) + (declarada ? declarada.n : 0),
      _cola: declarada ? (declarada._cola == null ? null : declarada._cola + cola.length) : cola.length,
      _tono: TONOS,
    }]);
  }

  function apilada(segmentos, { alto = 26, esCola = (s) => s.esCola === true } = {}) {
    const conDato = (segmentos || []).filter((s) => (s.n || 0) > 0);
    const reales = conDato.filter((s) => !esCola(s)).sort((a, b) => b.n - a.n);
    const vivos = plegarCola(reales, conDato.filter((s) => esCola(s)));
    const tono = (s, i) => s._tono || i + 1;
    const total = vivos.reduce((a, s) => a + s.n, 0);
    if (!total) return "";
    let x = 0;
    const trozos = vivos.map((s, i) => {
      const w = (s.n / total) * 100;
      const izq = x; x += w;
      const pct = Math.round((s.n / total) * 100);
      /* ~7 px por carácter a 11 px: el rótulo solo entra si cabe con aire a los
         dos lados. Si no cabe, lo llevan la leyenda y el `title`.
         ⚠️ LA TINTA ES OSCURA EN LOS DOS TEMAS, y no es una decisión estética.
         Medido: el texto BLANCO falla el suelo WCAG de 4,5:1 sobre LOS OCHO
         rellenos —peor caso 2,17:1 sobre el amarillo del slot 4—, mientras que
         el NEGRO pasa en los ocho (4,76:1 a 9,70:1). Y tiene que ser negro puro:
         `#1d1d1f` —el token de texto de la app— se queda en 3,81:1 y tampoco vale. Las etiquetas directas son
         obligatorias aquí precisamente porque la paleta clara avisa de contraste
         bajo 3:1 contra la superficie: una etiqueta obligatoria e ilegible es la
         regla de alivio incumplida por el propio alivio. Los rellenos son de
         tono medio en AMBOS temas, así que la tinta NO se invierte con el tema:
         invertirla a blanco en oscuro reabriría el defecto. */
      const texto = `${pct} %`;
      const cabe = (w / 100) * 320 > texto.length * 7 + 14;
      return `<div class="absolute top-0 h-full" style="left:${izq.toFixed(2)}%; width:calc(${w.toFixed(2)}% - ${VIZ.gap}px); background: var(--viz-${tono(s, i)}); border-radius: ${i === 0 ? "6px 0 0 6px" : x >= 99.99 ? "0 6px 6px 0" : "0"}"
          title="${esc(s.etiqueta)}: ${miles(s.n)} (${pct} %)"></div>`
        + (cabe ? `<span class="absolute top-0 flex h-full items-center justify-center text-[11px] font-semibold" style="left:${izq.toFixed(2)}%; width:calc(${w.toFixed(2)}% - ${VIZ.gap}px); color:#000">${texto}</span>` : "");
    }).join("");
    const leyenda = vivos.map((s, i) => `<li class="flex items-center gap-1.5">
        <span class="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style="background: var(--viz-${tono(s, i)})"></span>
        <span class="text-[11px]" style="color: var(--text-secondary)">${esc(s.etiqueta)}${s._cola ? ` (${s._cola})` : ""} · ${miles(s.n)}</span></li>`).join("");
    return `<div class="relative mt-2 overflow-hidden rounded-md" style="height:${alto}px; background: var(--bg-inset)">${trozos}</div>
      <ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1">${leyenda}</ul>`;
  }

  /* ── ESCALA DE POSICIÓN · dónde cae UNA cifra entre las demás ──────────────
     (6-sep-2026, M-DGF-01 + M-IE-15.) La pregunta del panel donde se fija el
     precio es «¿dónde cae mi oferta?», y se respondía con cuatro cifras sueltas
     que el lector tenía que ordenar de cabeza. Esta forma las pone sobre UNA
     recta, todas en la misma unidad:
       · `marcas`   — las referencias que el panel ya escribe (lo que le cuesta,
                      el precio mínimo, el precio al que suele ganarse, el
                      presupuesto oficial). Se ordenan solas.
       · `marcador` — SU precio: el único destacado, con su punta y su rótulo.
       · `rango`    — la franja donde cayó la mitad de las adjudicaciones. El
                      llamador la convierte a la unidad de las marcas; aquí solo
                      se dibuja.
     Reglas que no se negocian:
       · NO INVENTA CEROS. Un valor que no es un número finito se descarta ANTES
         de convertir (`Number(null)` vale 0 y pintaría una marca en el origen,
         creíble y falsa). Con menos de dos marcas, o con todas en el mismo
         punto, devuelve "": una escala de un solo punto aparenta una medida que
         no hay. Un rango con desde ≥ hasta no se dibuja.
       · NO ESCRIBE NI UNA CIFRA. Los números viven en el panel, con su origen
         debajo; aquí se ve la POSICIÓN. El nombre accesible lo compone el
         llamador con sus propios formatos, que es donde ya se redondean una
         sola vez: una cifra redondeada para MOSTRAR no puede decidir, y aquí no
         decide nada.
       · Cada rótulo baja de fila hasta que cabe, con su guía hasta la marca:
         dos rótulos pisados son peor que ninguno, y el caso interesante es
         justo el de dos marcas juntas.
       · Con `leyenda`, bajo cada marca va su número y los rótulos, en lista, debajo (28-dic-2026): con cinco marcas en un
         teléfono la guía de una caía sobre el rótulo de otra, y «con una o dos ofertas» se leía bajo la raya de tres o más.
       · Color por TOKEN del tema (`--accent`, `--viz-grid`, `--text-*`), nunca
         hex literal: el SVG en línea hereda las custom properties y sirve igual
         en claro y en oscuro. El texto nunca lleva el color de la serie. */
  function escalaPosicion({ marcas = [], marcador = null, rango = null, aria = "", ancho = 620, leyenda = false } = {}) {
    const fin = (v) => {
      if (v === null || v === undefined || v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const rot = (o) => String((o && o.rotulo) || "").trim();
    const ms = [];
    for (const m of marcas || []) {
      const v = fin(m && m.valor);
      if (v != null && rot(m)) ms.push({ valor: v, rotulo: rot(m) });
    }
    if (ms.length < 2) return "";
    const vMk = fin(marcador && marcador.valor);
    const mk = vMk != null && rot(marcador) ? { valor: vMk, rotulo: rot(marcador) } : null;
    const rDesde = fin(rango && rango.desde), rHasta = fin(rango && rango.hasta);
    const rg = rDesde != null && rHasta != null && rHasta > rDesde
      ? { desde: rDesde, hasta: rHasta, rotulo: rot(rango) } : null;

    const valores = ms.map((m) => m.valor).concat(mk ? [mk.valor] : [], rg ? [rg.desde, rg.hasta] : []);
    let lo = Math.min(...valores), hi = Math.max(...valores);
    if (!(hi > lo)) return "";
    const aire = (hi - lo) * 0.06;   // que ninguna marca quede pegada al borde
    lo -= aire; hi += aire;

    /* EL LIENZO SE DIBUJA AL ANCHO REAL DEL SITIO DONDE VA (medido en Chromium):
       con un `viewBox` fijo y `width:100%`, el mismo SVG salía con la letra a 19 px
       en 1280 y a 9,9 px en 390 —el navegador escala el dibujo entero, tipografía
       incluida—. Pidiendo el ancho al llamador, el texto mide 11 px de verdad en
       las dos pantallas y lo que cambia es cuántos rótulos caben por fila. Los
       topes evitan un lienzo absurdo si el ancho llega raro (0, NaN, 4000). */
    const W = Math.min(1200, Math.max(320, Math.round(Number(ancho)) || 620));
    const mL = 12, mR = 12, util = W - mL - mR;
    const x = (v) => mL + util * ((v - lo) / (hi - lo));
    const Y_PISTA = 30, ALTO = 14, Y_BASE = Y_PISTA + ALTO;
    const Y_ETQ = 62, PASO = 14, CAR = 5.6;   // 5,6 px por carácter a 11 px

    const porValor = leyenda ? ms.slice().sort((a, b) => a.valor - b.valor) : null;
    const etiquetas = porValor ? porValor.map((m, i) => ({ x: x(m.valor), texto: String(i + 1), deRango: false }))
      : ms.map((m) => ({ x: x(m.valor), texto: m.rotulo, deRango: false }));
    /* el rótulo de la franja cuelga de la ESQUINA de la franja hacia la que crece
       (no de su centro): así su guía sale del borde de la franja y no de un punto
       en medio, que se leería como una quinta marca */
    if (rg && rg.rotulo) {
      const centro = (x(rg.desde) + x(rg.hasta)) / 2;
      etiquetas.push({ x: centro < W / 2 ? x(rg.desde) : x(rg.hasta), texto: rg.rotulo, deRango: true });
    }
    etiquetas.sort((a, b) => a.x - b.x);
    const finFila = [];
    for (const e of etiquetas) {
      e.ancho = e.texto.length * CAR;
      /* EL RÓTULO CUELGA DE SU MARCA, no se centra bajo ella: centrado, un rótulo
         largo se extiende a los dos lados y la guía de la marca de al lado le
         entra por la mitad del texto (medido en Chromium a 1280). Así la guía cae
         siempre en el BORDE del rótulo: el de la izquierda crece hacia la derecha
         y el de la derecha hacia la izquierda. */
      e.izq = Math.min(Math.max(e.x < W / 2 ? e.x : e.x - e.ancho, mL), Math.max(mL, W - mR - e.ancho));
      let f = 0;
      while (finFila[f] !== undefined && e.izq < finFila[f] + 8) f++;
      finFila[f] = e.izq + e.ancho;
      e.fila = f;
    }
    const Y_LEY = Y_ETQ + Math.max(0, finFila.length - 1) * PASO + 20;   // la primera línea de la lista
    const H = porValor ? Y_LEY + (porValor.length - 1) * 16 + 6 : Y_ETQ + Math.max(0, finFila.length - 1) * PASO + 6;

    const pista = `<rect x="${mL}" y="${Y_PISTA}" width="${util}" height="${ALTO}" rx="${VIZ.radio}" style="fill: var(--viz-grid)"></rect>`;
    const franja = rg
      ? `<rect data-escala="rango" x="${x(rg.desde).toFixed(1)}" y="${Y_PISTA}" width="${Math.max(1, x(rg.hasta) - x(rg.desde)).toFixed(1)}" height="${ALTO}" style="fill: var(--accent); opacity: .22"></rect>`
      : "";
    const marcasSvg = ms.map((m) => `<line data-escala="marca" x1="${x(m.valor).toFixed(1)}" y1="${Y_PISTA - 4}" x2="${x(m.valor).toFixed(1)}" y2="${Y_BASE + 4}" style="stroke: var(--text-secondary); stroke-width:1"></line>`).join("");
    /* la guía del rótulo de la franja va en el acento, como la franja: con la
       guía en el gris de las marcas, el rótulo del rango se leería como una
       quinta marca puntual, que es justo lo que no es */
    const guias = etiquetas.map((e) => `<line data-escala="${e.deRango ? "guia-rango" : "guia"}" x1="${e.x.toFixed(1)}" y1="${Y_BASE + 4}" x2="${e.x.toFixed(1)}" y2="${(Y_ETQ + e.fila * PASO - 8).toFixed(1)}" style="stroke: var(${e.deRango ? "--accent" : "--text-secondary"}); stroke-width:1; opacity:${e.deRango ? ".55" : ".35"}"></line>`).join("");
    const rotulos = etiquetas.map((e) => `<text x="${e.izq.toFixed(1)}" y="${(Y_ETQ + e.fila * PASO).toFixed(1)}" font-size="11" style="fill: var(--text-secondary)">${esc(e.texto)}</text>`).join("");
    const lista = porValor ? porValor.map((m, i) => `<text data-escala="leyenda" x="${mL}" y="${Y_LEY + i * 16}" font-size="12" style="fill: var(--text-secondary)">${i + 1} · ${esc(m.rotulo)}</text>`).join("") : "";
    let suyo = "";
    if (mk) {
      const xm = x(mk.valor), medio = (mk.rotulo.length * CAR) / 2;
      const xr = Math.min(Math.max(xm, mL + medio), Math.max(mL + medio, W - mR - medio));
      suyo = `<path data-escala="marcador" d="M${(xm - 5).toFixed(1)},${Y_PISTA - 14} L${(xm + 5).toFixed(1)},${Y_PISTA - 14} L${xm.toFixed(1)},${Y_PISTA - 5} Z" style="fill: var(--accent)"></path>`
        + `<line x1="${xm.toFixed(1)}" y1="${Y_PISTA - 5}" x2="${xm.toFixed(1)}" y2="${Y_BASE}" style="stroke: var(--accent); stroke-width:2"></line>`
        + `<text x="${xr.toFixed(1)}" y="${Y_PISTA - 19}" text-anchor="middle" font-size="11" font-weight="600" style="fill: var(--text-primary)">${esc(mk.rotulo)}</text>`;
    }
    const nombre = String(aria || "").trim() || ms.map((m) => m.rotulo).join(", ");
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(nombre)}"`
      + ` style="display:block;width:100%;max-width:${W}px;height:auto;font-family:inherit">`
      + `${pista}${franja}${marcasSvg}${suyo}${guias}${rotulos}${lista}</svg>`;
  }

  function svgBarras(cubetas, { ancho = 320, alto = 150, filtroDe = () => null } = {}) {
    const n = cubetas.length;
    if (!n) return "";
    const max = Math.max(...cubetas.map((c) => c.n || 0));
    if (!max) return "";
    const margen = { arriba: 22, abajo: 26, lados: 8 };
    const anchoUtil = ancho - margen.lados * 2;
    const paso = anchoUtil / n;
    const anchoBarra = Math.min(48, paso * 0.62);
    const altoUtil = alto - margen.arriba - margen.abajo;
    const barras = cubetas.map((c, i) => {
      const h = Math.max(c.n ? 3 : 0, Math.round(altoUtil * (c.n || 0) / max));
      const x = margen.lados + paso * i + (paso - anchoBarra) / 2;
      const y = margen.arriba + altoUtil - h;
      const cx = margen.lados + paso * i + paso / 2;
      const filtro = filtroDe(c);
      const abre = filtro ? `<a href="?${esc(filtro)}#/licitaciones" data-filtro="${esc(filtro)}" role="link" tabindex="0" title="${esc(c.titulo || c.etiqueta)}: ${num(c.n)} · ${esc(pesosCortos(c.valor, sumandosDe(c)) || "sin valor publicado")}. Ver la lista.">` : "<g>";
      const cierra = filtro ? "</a>" : "</g>";
      const rotulo = String(c.corto || c.etiqueta || "");
      return `${abre}
        <rect x="${x.toFixed(1)}" y="${margen.arriba}" width="${anchoBarra.toFixed(1)}" height="${altoUtil}" rx="6" style="fill: transparent;"></rect>
        <rect x="${x.toFixed(1)}" y="${y}" width="${anchoBarra.toFixed(1)}" height="${h}" rx="6" style="fill: var(--accent); opacity: ${c.n ? 0.9 : 0.25};"></rect>
        <text x="${cx.toFixed(1)}" y="${y - 6}" text-anchor="middle" font-size="12" font-weight="600" style="fill: var(--text-primary);">${num(c.n)}</text>
        <text x="${cx.toFixed(1)}" y="${alto - 12}" text-anchor="middle" font-size="11" style="fill: var(--text-secondary);">${esc(rotulo)}</text>
      ${cierra}`;
    }).join("");
    const linea = `<line x1="${margen.lados}" y1="${margen.arriba + altoUtil + 0.5}" x2="${ancho - margen.lados}" y2="${margen.arriba + altoUtil + 0.5}" style="stroke: var(--border); stroke-width: 1;"></line>`;
    return `<svg viewBox="0 0 ${ancho} ${alto}" role="img" aria-label="Distribución" style="display:block; width:100%; height:auto; max-height: ${alto + 40}px; font-family: inherit;">${linea}${barras}</svg>`;
  }
  /* ⚠️ LOS CUATRO GRÁFICOS DE ESTA SECCIÓN SE RETIRARON (encargo del ingeniero,
     31-ago-2026). «Cuándo hay que entregar la oferta», «Cuánto valen», «Qué
     tipo de trabajo es» y «Cómo lo adjudican» eran cuatro rejillas de columnas
     apiladas en la primera pantalla: «no se ve estético, mucho texto que no
     hace nada, solo ruido visual». Las tres primeras repetían en forma de barra
     cifras que el tablero de arriba ya da en números, y la pregunta que sí
     importaba —«¿cuándo se me vence esto?»— la contestaban con una cubeta («≤
     15 días») cuando lo que el ingeniero necesita es el DÍA: eso lo hace ahora
     el calendario (public/calendario.js), con el proceso concreto y su plazo
     para avisar que le interesa. Con ellos se fueron del servidor los repartos
     que solo alimentaban estas barras (`porCierre`, `porCuantia`, `porTipo`,
     `porModalidad` en lib/handlers/perfil/entrada.agregarPulso): un agregado
     que nadie pinta es peso muerto en la caché y en la respuesta.
     `columnas`, `apilada` y `barrasRank` SE QUEDAN: los tres gráficos del
     tablero (public/app.js) los llaman. */
  /* EL AVISO MÁS ACCIONABLE DEL SISTEMA, y no estaba en la pestaña: en la
     selección abreviada de menor cuantía no se puede ofertar sin avisar antes,
     y el plazo lo fija la entidad —a veces son horas—. Se pinta SOLO si hay
     alguno: un recuadro que dice «0» se deja de mirar. */
  function htmlManifestacion(p) {
    const m = p.manifestacion;
    if (!m) return "";
    /* CUÁNTOS NO CONSTAN VENCIDOS (9-nov-2026, «manifestaciones de interés disponibles» en Hoy, decisión del dueño).
       Es `sin_vencer` y NO `abiertas`: la tarjeta abre `manif=abierta`, cuyo predicado es `noConstaVencida` —el mismo
       que cuenta `sin_vencer` en lib/filtros_lista—, y cada cifra de Mi empresa abre EXACTAMENTE su lista (4-nov).
       `abiertas` deja fuera las que están por abrir o sin fecha, y la lista las trae: dos números para una tarjeta.
       Sin el conteo no se dice nada; un 0 medido tampoco pinta tarjeta. */
    const abiertas = Number.isFinite(m.sin_vencer) ? m.sin_vencer : null;
    const fraseAbiertas = abiertas > 0 ? `en ${num(abiertas)} el plazo para avisar que le interesa no consta vencido` : "";
    if (!m.urgentes) {
      if (!fraseAbiertas) return "";
      return `<a href="?${esc(conSolo("manif=abierta"))}#/licitaciones" data-filtro="${esc(conSolo("manif=abierta"))}" class="mi-tarea mi-tarea-neutra" role="link">
      <span class="mi-punto" aria-hidden="true">&#9679;</span>
      <span class="mi-tarea-texto"><b>${fraseAbiertas[0].toUpperCase()}${fraseAbiertas.slice(1)}</b><span class="mi-tarea-sub">Sin avisar que le interesa no puede presentar oferta.</span></span>
      <span class="mi-ir">${abiertas === 1 ? "Verlo" : `Ver los ${num(abiertas)}`}</span></a>`;
    }
    const n = m.urgentes;
    /* «en N, SECOP II no confirma» solo con ese conteo (lib/filtros_lista, `urgentes_por_confirmar`); sin él, no
       se dice: la frase de la maqueta («algunas no se sabe…») sin cifra detrás sería un supuesto */
    const pc = Number.isFinite(m.urgentes_por_confirmar) && m.urgentes_por_confirmar > 0 ? m.urgentes_por_confirmar : 0;
    /* «hay que avisar HOY», no «puede cerrar hoy»: `esUrgente` cuenta también los plazos confirmados que vencen
       MAÑANA (revisión adversaria). Lo que es verdad para los dos es la orden. */
    const titulo = n === 1 ? "En 1 proceso hay que avisar hoy que le interesa"
      : `En ${num(n)} procesos hay que avisar hoy que le interesa`;
    return `<a href="?${esc(conSolo("manif=urgente"))}#/licitaciones" data-filtro="${esc(conSolo("manif=urgente"))}" class="mi-tarea mi-tarea-rojo" role="link"
      title="Selección abreviada de menor cuantía: primero hay que avisar que le interesa y después se oferta. El plazo lo fija la entidad en el pliego y puede ser de solo unas horas.">
      <span class="mi-punto" aria-hidden="true">&#9679;</span>
      <span class="mi-tarea-texto"><b>${titulo}</b><span class="mi-tarea-sub">Sin avisar que le interesa no puede presentar oferta.${pc ? ` En ${num(pc)}, SECOP II no confirma si el plazo sigue abierto.` : ""}${fraseAbiertas ? ` En total, ${fraseAbiertas}.` : ""}</span></span>
      <span class="mi-ir">${n === 1 ? "Verlo" : `Ver los ${num(n)}`}</span></a>`;
  }

  /* LA PLATA EN JUEGO VUELVE A HOY, CON QUIÉN LA PONE (9-nov-2026, decisión del dueño sobre su maqueta). Salió de
     arriba el 3-nov porque UN departamento la mueve casi entera (en su captura del 27-oct, Bogotá ponía $17,6 de los
     $18,9 billones); vuelve con ese hecho dicho al lado, calculado de la MISMA suma (lib/portada: total y reparto
     salen del mismo recorrido de `cuantia_cop`). El porcentaje es para LEER, no decide nada; y un 100 % redondeado
     que no es todo se dice 99 %. La suma usa la regla de siempre (`pesosCortos` con cuántas suman). */
  function htmlTotal(p) {
    if (!p.total) return "";
    const enJuego = pesosCortos(p.valorTotal, p.total - (p.sinPresupuesto > 0 ? p.sinPresupuesto : 0));
    if (!enJuego) return "";
    const v = Number(p.valorTotal);
    const top = (Array.isArray(p.porDepartamento) ? p.porDepartamento : []).find((x) => x && Number(x.valor) > 0);
    let reparto = "";
    if (top && v > 0) {
      let pct = Math.round((Number(top.valor) / v) * 100);
      if (pct === 100 && Number(top.valor) < v) pct = 99;
      const suyo = pesosCortos(top.valor, top.n);
      if (suyo) reparto = `${top.nombre} pone ${suyo} (${pct} %)${pct >= 50 ? ": un solo departamento mueve esta cifra" : ""}.`;
    }
    return `<div class="mi-tarea mi-tarea-neutra mi-tarea-col">
      <span class="mi-tarea-texto"><span class="mi-tarea-sub">Total en juego</span><b class="mi-tarea-cifra">${esc(enJuego)}</b>
      <span class="mi-tarea-sub">Suma de los presupuestos oficiales de esas ${num(p.total)}.${p.sinPresupuesto > 0 ? ` ${esc(fraseSinPresupuesto(p.sinPresupuesto))}` : ""}</span>
      ${reparto ? `<span class="mi-aviso-reparto">${esc(reparto)}</span>` : ""}</span>
      <button type="button" class="mi-enlace" data-me-ir="mercado">Ver dónde están</button></div>`;
  }

  function htmlNota(p) {
    const cuando = p.generado ? new Date(p.generado).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" }) : "";
    return `Calculado para su perfil sobre el SECOP II${cuando ? ` a las ${cuando.replace(/\.$/, "")}` : ""}. Cada cifra lleva a su lista.`;
  }

  /* ── arranque ── */
  let perfilPintado = null;
  let peticion = 0;   // secuencia para descartar respuestas que llegan tarde
  /* EL BLOQUE `empresa` TAL COMO LLEGÓ, PARA QUIEN LO NECESITE DESPUÉS
     (7-sep-2026, M-COMP-07). La ficha de datos en Excel se arma con ESTA
     respuesta —la que ya pintó la pantalla—, no con una segunda consulta: dos
     peticiones al mismo endpoint pueden traer dos verdades (una con credencial
     y otra sin ella) y el archivo enseñaría cifras que la pantalla no enseña.
     Se guarda lo que el servidor mandó, sin tocarlo: la regla del token la
     aplicó él. */
  let empresaPintada = null;
  /* ═══ LO QUE NO LLEGÓ SE DICE (9-nov-2026) ═══
     «Vacía y honesta antes que bonita y falsa» sigue mandando sobre los NÚMEROS: sin respuesta no se
     pinta ni una cifra. Pero esconder el titular y las tres secciones de arriba SIN DECIRLO no era
     honesto, era mudo: medido en Chromium con el servidor caído y sin conexión, Mi empresa quedaba
     igual que una pantalla normal y el único «Reintentar» vivía dentro de un plegado cerrado. Aquí se
     guarda POR QUÉ no llegó, en la frase de siempre (Glosario.fraseDeFallo, la misma de las otras tres
     pestañas); quien pinta la pestaña lo enseña con su «Reintentar». Un 401 con cuerpo JSON es la sesión
     del dueño que terminó: lo atiende la pantalla de entrar, y aquí no se repite. */
  let falloUltimo = null;
  function raizGlosario() {
    if (typeof window !== "undefined" && window.Glosario) return window.Glosario;
    try { return require("./glosario.js"); } catch { return null; }
  }
  function motivoDeFallo(errorRed, r, p) {
    const G = raizGlosario();
    if (!G) return "No se pudo saber por qué.";
    if (errorRed || !r) return G.fraseDeFallo(errorRed || new TypeError("sin respuesta"));
    return G.errorDelServidor(p) || G.fraseDeFallo({ status: r.status });
  }
  /* Una frase para lo que no llegó a Mi empresa: las cifras de hoy (este módulo) y lo que piden sus procesos
     guardados (op=seguimiento, que pide app.js). Cada parte trae null (llegó) o la frase de su fallo; dos
     frases iguales se dicen una vez. Sin nada que decir devuelve "": la caja no se enseña. */
  function fraseFallo({ pulso = null, seguimiento = null } = {}) {
    const que = pulso && seguimiento ? "No se pudieron traer las cifras de hoy ni lo que piden sus procesos guardados."
      : pulso ? "No se pudieron traer las cifras de hoy."
        : seguimiento ? "No se pudo traer lo que piden sus procesos guardados." : "";
    if (!que) return "";
    const motivos = [...new Set([pulso, seguimiento].filter(Boolean).map((x) => String(x).trim()))];
    return `${que} ${motivos.join(" ")}`.trim();
  }
  /* ═══ LA EMPRESA EN CIFRAS (Mi empresa como pestaña principal, ago 2026) ═══
     El registro de proponente en números, bajo el pulso: tipos de trabajo,
     familias, experiencia acreditada, contratos, tope; patrimonio y capacidad
     solo cuando el servidor las mandó (token válido o perfil propio). «—» con
     motivo cuando falta el dato: jamás un 0 (R1). */
  const cifra = (v, rotulo, titulo = "") => `<div class="min-w-0"${titulo ? ` title="${esc(titulo)}"` : ""}><p class="text-[22px] font-semibold tracking-tight sm:text-[26px]" style="color: var(--text-primary); letter-spacing: -0.5px;">${esc(v)}</p><p class="text-[11px] uppercase tracking-wide" style="color: var(--text-secondary);">${esc(rotulo)}</p></div>`;
  /* UN HUECO CON SU MOTIVO NO ES UNA CIFRA (13-sep-2026). Cuando el servidor
     explica por qué una casilla viene vacía, ese texto no cabe en una casilla de
     la rejilla —a 390 px son dos columnas— ni se puede esconder en un `title`:
     en un teléfono no hay tooltip (la misma lección del rótulo de «Guardado»).
     Va a lo ancho, con el rótulo primero y el motivo debajo, en el cuerpo de
     texto normal: lo que se lee es una frase, no un número. El ancho se pide
     con `grid-column` EN LÍNEA y no con `col-span-*`: `public/tailwind.css` se
     genera fuera del árbol y no trae ni una clase `col-span` (comprobado sobre
     la hoja servida), así que habría quedado inerte y muda —el precedente del
     CDN de Tailwind bloqueado—. */
  const nota = (rotulo, texto) => `<div class="min-w-0" style="grid-column: 1 / -1;"><p class="text-[11px] uppercase tracking-wide" style="color: var(--text-secondary);">${esc(rotulo)}</p><p class="mt-1 text-sm" style="color: var(--text-secondary);">${esc(texto)}</p></div>`;
  function htmlEmpresa(e) {
    if (!e) return "";
    const partes = [];
    /* EL MOTIVO DEL HUECO LO ESCRIBE EL SERVIDOR (13-sep-2026). `op=pulso` dejó
       de publicar la capacidad de contratación como cifra: sin una licitación
       elegida no hay UNA capacidad —el factor de experiencia se mide contra el
       presupuesto de ESA licitación— y lo que salía era el techo. Viaja en null
       con `capacidad_contratacion_motivo`, y aquí se imprime TAL CUAL: la
       redacción es la misma constante que ya usan el simulador de consorcio y la
       puerta de entrada, y reescribirla aquí daría dos textos que divergen a la
       primera corrección. El motivo propio —«Falta la utilidad o el ingreso
       operacional»— se conserva SOLO para cuando el servidor no manda ninguno:
       ahí sí falta el dato de verdad. Con motivo del servidor era un DIAGNÓSTICO
       FALSO, que mandaba a completar algo que ya estaba completo; un motivo
       falso hace más daño que el hueco. Misma solución que `public/app.js` le
       dio hoy al caso gemelo del consorcio (`capacidadMotivo`). */
    const capMotivo = e.capacidad_contratacion == null && e.capacidad_contratacion_motivo
      ? String(e.capacidad_contratacion_motivo) : null;
    if (Number.isFinite(e.tipos_de_trabajo)) partes.push(cifra(num(e.tipos_de_trabajo), e.tipos_de_trabajo === 1 ? "tipo de trabajo inscrito" : "tipos de trabajo inscritos", Number.isFinite(e.familias) ? `${num(e.familias)} familias` : ""));
    partes.push(e.experiencia_smmlv != null ? cifra(num(e.experiencia_smmlv), "salarios mínimos de experiencia acreditada", "Mayor contrato acreditado en el registro") : cifra("—", "experiencia acreditada", "Sin dato en el registro"));
    partes.push(e.contratos_acreditados != null ? cifra(num(e.contratos_acreditados), e.contratos_acreditados === 1 ? "contrato acreditado" : "contratos acreditados") : cifra("—", "contratos acreditados", "Sin dato en el registro"));
    if (e.finanzas_visibles) {
      partes.push(e.patrimonio != null ? cifra(pesosCortos(e.patrimonio) || "—", "de patrimonio", "Patrimonio del registro") : cifra("—", "de patrimonio", "Sin dato"));
      if (!capMotivo) partes.push(e.capacidad_contratacion != null ? cifra(pesosCortos(e.capacidad_contratacion) || "—", "capacidad de contratación", "Estimada con su registro de proponente") : cifra("—", "capacidad de contratación", "Falta la utilidad o el ingreso operacional"));
    }
    if (e.tope_smmlv != null) partes.push(cifra(num(e.tope_smmlv), "salarios mínimos de tope", "Hasta dónde le interesa presentarse (apetito, no límite del registro)"));
    /* el motivo va DESPUÉS de las cifras, no en medio de la rejilla: lo que hay
       que ver de un vistazo son los números, y una fila a lo ancho intercalada
       los partiría en dos. */
    if (capMotivo) partes.push(nota("capacidad de contratación", capMotivo));
    return `<div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">${partes.join("")}</div>`;
  }

  async function arrancar(perfil, opciones = {}) {
    const d = opciones.doc || (typeof document !== "undefined" ? document : null);
    if (!d) return false;
    const raiz = d.getElementById("pulso");
    /* EL PULSO VIVE EN DOS SECCIONES DESDE EL 31-ago-2026: `#pulso` (el
       titular «Para Helder, hoy» y el aviso de manifestación) abre la pestaña,
       y `#pulso-repartos` (dónde están · quién las publica) va DESPUÉS del
       calendario. Se enseñan y se esconden JUNTAS: si una se quedara visible
       con la otra oculta, la pestaña enseñaría medio pulso sin decirlo. */
    const repartos = d.getElementById("pulso-repartos");
    /* y desde el 3-nov-2026 una tercera, «Con plazo» (`#pulso-plazo`), que se enseña con las otras dos y se
       esconde sola si sus dos tarjetas están vacías */
    const plazo = d.getElementById("pulso-plazo");
    const mostrar = (visible) => {
      for (const nodo of [raiz, repartos, plazo]) if (nodo) nodo.classList.toggle("hidden", !visible);
      /* los plegados que guardan partes del pulso no se pintan vacíos (revisión adversaria: perfil sin licitaciones
         o pulso caído dejaban «Dónde están…» y «Cuándo cierra…» a la vista sin nada dentro) */
      const vacio = (sel) => { const n = d.getElementById(sel); return !n || n.classList.contains("hidden") || !String(n.innerHTML || "").trim(); };
      const pd = d.getElementById("plg-donde"); if (pd) pd.hidden = !visible || (vacio("pu-departamentos") && vacio("pu-entidades") && vacio("pu-enjuego"));
      const pc = d.getElementById("plg-calendario"); if (pc) pc.hidden = !visible || vacio("calendario");
    };
    if (!raiz || !perfil) return false;
    if (perfilPintado === perfil && !opciones.forzar) return true;
    let p = null;
    /* con la sesión del dueño (la cookie, 17-oct-2026) viajan también las
       cifras del perfil (patrimonio, capacidad); sin ella, el pulso público.
       Una sesión que ya no vale responde 401 y el pulso queda oculto: la
       pantalla de entrar la abre la lista, que pide lo mismo a la vez */
    const url = `/api/perfil?op=pulso&perfil=${encodeURIComponent(perfil)}`;
    /* GUARDA DE CARRERA (ago 2026). No había ninguna, y el selector de perfil
       llama aquí en cada `change`: con dos cambios rápidos ganaba la respuesta
       que llegara la última, así que el bloque podía quedar diciendo «Para
       Génesis, hoy» —con SU patrimonio y SU capacidad— bajo un selector que
       decía «Juntos», y `perfilPintado` se quedaba anclado al perfil
       equivocado. Es la lección de la guarda de «auditoría EN VUELO»: la
       comprobación va ANTES de tocar un solo nodo. */
    const mio = ++peticion;
    /* el parseo va APARTE del fetch (regla dura): así se distingue «no hubo red» de «respondió otra cosa» */
    let r = null, errorRed = null;
    try { r = await fetch(url, { credentials: "same-origin" }); } catch (e) { errorRed = e; }
    if (r) { try { p = await r.json(); } catch { p = null; } }
    if (mio !== peticion) return false;                                        // llegó tarde: no pinta
    if (!p || !p.ok) {                                                         // vacía y honesta… y lo dice
      mostrar(false); perfilPintado = null; empresaPintada = null;
      falloUltimo = r && r.status === 401 && p ? null : motivoDeFallo(errorRed, r, p);
      return false;
    }
    falloUltimo = null;
    empresaPintada = p.empresa || null;
    const rc = d.getElementById("rup-cifras");
    if (rc) { rc.innerHTML = htmlEmpresa(p.empresa); rc.classList.toggle("hidden", !rc.innerHTML); }
    d.getElementById("pu-hero").innerHTML = htmlHero(p, opciones.nombre || "");
    d.getElementById("pu-departamentos").innerHTML = htmlDepartamentos(p);
    d.getElementById("pu-entidades").innerHTML = htmlEntidades(p);
    const manif = d.getElementById("pu-manifestacion");
    if (manif) { manif.innerHTML = htmlManifestacion(p); manif.classList.toggle("hidden", !manif.innerHTML); }
    const cierran = d.getElementById("pu-cierran");
    if (cierran) { cierran.innerHTML = htmlCierran(p); cierran.classList.toggle("hidden", !cierran.innerHTML); }
    const totalJ = d.getElementById("pu-total");
    if (totalJ) { totalJ.innerHTML = htmlTotal(p); totalJ.classList.toggle("hidden", !totalJ.innerHTML); }
    const enJuego = d.getElementById("pu-enjuego");
    if (enJuego) enJuego.innerHTML = htmlEnJuego(p);
    /* ═══ EL CALENDARIO DE CIERRES ═══ Vive en su propia sección y en su propio
       módulo, pero se pinta desde AQUÍ y con el agregado que ya vino en esta
       misma respuesta: pedirlo por su cuenta serían dos peticiones al mismo
       endpoint —y dos cálculos completos del corpus si la caché estuviera
       fría—, y dos respuestas distintas podrían enseñar dos listas distintas de
       la misma pestaña. Si el módulo no cargó, la sección se queda oculta: el
       pulso no se cae por un gráfico. */
    const Cal = raizCalendario();
    const cuerpoCal = d.getElementById("cal-cuerpo"), seccionCal = d.getElementById("calendario");
    if (Cal && cuerpoCal) Cal.montar(cuerpoCal, p.calendario, { seccion: seccionCal });
    else if (seccionCal) seccionCal.classList.add("hidden");
    d.getElementById("pu-nota").textContent = htmlNota(p);
    // sin departamentos ni entidades (perfil sin licitaciones) las cajas se esconden
    d.getElementById("pu-departamentos").classList.toggle("hidden", !(p.porDepartamento || []).length);
    d.getElementById("pu-entidades").classList.toggle("hidden", !(p.topEntidades || []).length);
    mostrar(true);
    /* «Cierran esta semana» vive desde el 9-nov-2026 en «Cómo está el mercado»: esta fila de Hoy son los avisos y la plata */
    if (plazo) plazo.classList.toggle("hidden", !((manif && manif.innerHTML) || (totalJ && totalJ.innerHTML)));
    perfilPintado = perfil;
    return true;
  }
  const olvidar = () => { perfilPintado = null; empresaPintada = null; };
  /* lo último que el servidor dijo de la empresa, o null si no hay nada pintado */
  const ultimaEmpresa = () => empresaPintada;
  /* por qué no llegó la última respuesta del pulso, o null si llegó (o si era la sesión que terminó) */
  const ultimoFallo = () => falloUltimo;

  return { arrancar, olvidar, ultimaEmpresa, ultimoFallo, fraseFallo, htmlTotal, pesosCortos, pesosExactos, htmlHero, htmlEnJuego, htmlCierran, htmlEmpresa, htmlDepartamentos, htmlEntidades, htmlManifestacion, svgBarras, columnas, barrasRank, apilada, escalaPosicion, ticksRedondos, htmlNota, fraseSinPresupuesto };
});
