#!/usr/bin/env node
"use strict";
/* tools/investigacion/pantallas.js · Abre la aplicación de este árbol con datos inventados y toca todos sus botones
     node tools/investigacion/pantallas.js                     toca cada mando, a 390 px, y dice cuáles no responden
     node tools/investigacion/pantallas.js --fotos <carpeta>   guarda una foto de cada pantalla
     node tools/investigacion/pantallas.js --abrir 5000        la deja abierta en http://localhost:5000 para seguir a mano
     … --raiz <otro árbol>   para comparar con otra versión    … --dias 8   como si hoy fuera dentro de ocho días
     … --solo exige          solo las pantallas cuyo nombre contenga eso
   Nada sale de este equipo: la base vive en la memoria y toda consulta de afuera se corta. Usa el Playwright que ya traiga
   el equipo (las sesiones en la nube lo traen): no se instala, y ni la aplicación ni la suite lo necesitan.
   QUÉ MIRA: tocar un mando tiene que verse. «No hace nada» es que no cambió la página, no se consultó nada, no bajó un
   archivo ni se abrió una ventana. «No se ve» es que algo pasó, pero no en la parte de la pantalla que se tenía delante.
   «No se volvió a encontrar» es un mando que solo sale con algo puesto antes (una lista de ítems): se toca a mano.
   QUÉ NO MIRA: si lo que responde es correcto, ni los estados que estos datos inventados no producen. */
const http = require("http"), path = require("path"), fs = require("fs"), { fork } = require("child_process");
const RAIZ = path.join(__dirname, "..", ".."), LLAVE = "llave-de-prueba", CLAVE = "una-clave-larga-1", CORREO = "prueba@example.org", P1 = "CO1.REQ.900001";

/* ── La aplicación en este equipo ─────────────────────────────────────────── */
/* lo justo de Redis por REST; una orden que falte sale en la consola como «BASE …» y se agrega aquí */
function baseEnMemoria() {
  const kv = new Map(), hs = new Map(), mapa = (k) => hs.get(k) || hs.set(k, {}).get(k), leer = (k) => (kv.has(k) ? kv.get(k) : null);
  const suma = (k, n) => { const v = Number(kv.get(k) || 0) + Number(n); kv.set(k, String(v)); return v; };
  const O = {
    GET: leer, MGET: (...k) => k.map(leer), EXISTS: (...k) => k.filter((x) => kv.has(x) || hs.has(x)).length, STRLEN: (k) => String(kv.get(k) || "").length,
    SET: (k, v, ...o) => { if (o.some((x) => /^nx$/i.test(x)) && kv.has(k)) return null; kv.set(k, v); return "OK"; },
    DEL: (...k) => k.reduce((n, x) => n + (kv.delete(x) || hs.delete(x) ? 1 : 0), 0), INCR: (k) => suma(k, 1), INCRBY: suma,
    HSET: (k, ...r) => { for (let i = 0; i < r.length; i += 2) mapa(k)[r[i]] = r[i + 1]; return r.length / 2; }, HGET: (k, c) => mapa(k)[c] ?? null, HMGET: (k, ...c) => c.map((x) => mapa(k)[x] ?? null),
    HGETALL: (k) => Object.entries(mapa(k)).flat(), HLEN: (k) => Object.keys(mapa(k)).length, HDEL: (k, ...c) => c.filter((x) => x in mapa(k) && delete mapa(k)[x]).length,
    HINCRBY: (k, c, n) => { mapa(k)[c] = String(Number(mapa(k)[c] || 0) + Number(n)); return Number(mapa(k)[c]); }, EXPIRE: () => 1, PEXPIRE: () => 1, TTL: () => -1, DBSIZE: () => kv.size + hs.size,
    SCAN: (_, ...o) => { const i = o.findIndex((x) => /^match$/i.test(x)), p = i < 0 ? /./ : new RegExp(`^${String(o[i + 1]).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`); return ["0", [...kv.keys(), ...hs.keys()].filter((k) => p.test(k))]; },
  };
  const una = ([orden, ...a]) => { const f = O[String(orden).toUpperCase()]; if (!f) console.log("BASE sin", orden); return f ? { result: f(...a) } : { error: `ERR ${orden}` }; };
  return http.createServer((q, r) => { let t = ""; q.on("data", (d) => (t += d)); q.on("end", () => { const j = JSON.parse(t || "[]"); r.writeHead(200, { "Content-Type": "application/json" }); r.end(JSON.stringify(/pipeline|multi/.test(q.url) ? j.map(una) : una(j))); }); });
}
/* Dos obras inventadas. La primera, grande y con su pliego leído, deja la experiencia en rojo: así sale el enlace del socio */
async function sembrar(raiz) {
  const L = (m) => require(path.join(raiz, "lib", m)), redis = L("redis.js").crearRedis(), A = L("almacen.js"), D = L("documentos_proceso.js"), ahora = new Date().toISOString();
  const dia = (n) => `${new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)}T10:00:00.000`;
  const obra = (n, valor, nombre, x) => ({ _k: `CO1.REQ.90000${n}`, ":updated_at": ahora, id_del_proceso: `CO1.REQ.90000${n}`, id_del_portafolio: `CO1.BDOS.90000${n}`, referencia_del_proceso: `LP-00${n}`, nombre_del_procedimiento: nombre, descripci_n_del_procedimiento: `${nombre}. Obra civil en concreto`,
    codigo_principal_de_categoria: "V1.72141000", tipo_de_contrato: "Obra", modalidad_de_contratacion: "Licitación pública Obra Publica", fase: "Presentación de oferta", estado_del_procedimiento: "Publicado", precio_base: String(valor), cuantia_cop: valor, duracion: "8", unidad_de_duracion: "Meses",
    entidad: `ALCALDÍA DE PRUEBA ${n}`, departamento_entidad: "Tolima", ciudad_entidad: "Ibagué", fecha_de_publicacion_del: dia(-3), fecha_de_publicacion_fase_3: dia(-3), fecha_de_recepcion_de: dia(20), urlproceso: { url: `https://community.secop.gov.co/Public/Tendering/OpportunityDetail/Index?noticeUID=CO1.NTC.90000${n}` }, ...x });
  const filas = [obra(1, 40e9, "Construcción de pavimento en el barrio El Centro", { anticipo_pct: 50, duracion: "24" }), obra(2, 900e6, "Construcción de placa huella en la vereda La Palma")];
  await A.escribirChunks(redis, (i) => A.CLAVES.chunk(ahora.slice(0, 7), i), 0, filas); await A.escribirJSON(redis, A.CLAVES.meta, { last_sync: ahora, last_full: ahora });
  const pliego = "\f1\nPLIEGO DE CONDICIONES\n\f37\nNúmero de contratos con los Valor mínimo a certificar\ncuales el Proponente cumple (como % del Presupuesto Oficial de obra\nla experiencia acreditada expresado en SMMLV)\nDe 1 hasta 2 75%\nDe 3 hasta 4 120%\nHasta 5 150%\n";
  for (const f of filas) await A.escribirJSONComprimido(redis, D.claveDocs(f.id_del_proceso), { indice: { version: D.VERSION, consultado_el: ahora, fuente: "dmgg-8hin", id_del_portafolio: f.id_del_portafolio, plan: [], resumen: { publicados: 1 },
    archivos: [{ id_documento: "1", nombre: "Pliego definitivo.pdf", tipo: "pliego", tipo_legible: "Pliego de condiciones", extension: "pdf", url: "https://community.secop.gov.co/x?DocumentId=1" }] }, ilegibles: {}, leidos: { 1: { nombre: "Pliego definitivo.pdf", tipo: "pliego", tipo_legible: "Pliego de condiciones", leido_el: ahora, hechos: D.hechosDeTexto(pliego, { tipo: "pliego" }) } } });
}
/* el proceso hijo: una base y un servidor suyos, para que dos recorridos a la vez no se pisen */
function servir(raiz, puerto) {
  const afuera = globalThis.fetch; globalThis.fetch = (u, o) => (/^http:\/\/127\.0\.0\.1:/.test(String(u)) ? afuera(u, o) : Promise.reject(new Error("sin red: es una prueba")));
  const base = baseEnMemoria().listen(0, "127.0.0.1", async () => {
    Object.assign(process.env, { UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${base.address().port}`, UPSTASH_REDIS_REST_TOKEN: "prueba", HISTORICO_TOKEN: LLAVE });
    await sembrar(raiz);
    const s = require(path.join(raiz, "tests", "servidor_local.js")).crearServidor({ raiz }).listen(puerto, "127.0.0.1", () => { const url = `http://localhost:${s.address().port}`; if (process.send) process.send({ url }); console.log(`Abierta en ${url} · llave para crear la cuenta: ${LLAVE}`); });
  });
}
/* lo que la aplicación anota en la consola se calla (son decenas de renglones por pantalla) y se cuenta si no arranca */
const levantar = ({ raiz = RAIZ, dias = 0, silencio = true } = {}) => new Promise((si, no) => {
  const hijo = fork(__filename, ["--servir", raiz], { execArgv: ["-r", path.join(__dirname, "precarga.js")], env: { ...process.env, RELOJ_DIAS: String(dias) }, stdio: ["ignore", silencio ? "ignore" : "inherit", silencio ? "pipe" : "inherit", "ipc"] }); let dijo = ""; if (hijo.stderr) hijo.stderr.on("data", (d) => (dijo = `${dijo}${d}`.slice(-1500)));
  hijo.once("message", ({ url }) => si({ url, cerrar: () => hijo.kill() })); hijo.once("exit", (c) => no(new Error(`la aplicación no arrancó (código ${c})\n${dijo}`)));
});

/* ── El recorrido ─────────────────────────────────────────────────────────── */
const MANDOS = "button,a[href],summary,[role=button],[role=tab],input[type=checkbox],input[type=radio],select";
const MENUS = ["data-me-ir", "data-exp-seccion", "data-apu-ir"];   // cada opción de estos menús ya es una pantalla del recorrido
const NO_TOCAR = /^(salir|cerrar sesión)$|quitar|eliminar|borrar/i;   // cierran la sesión o borran con qué seguir: se cuentan aparte
/* lo que se decide de un toque; aparte del navegador para que la suite lo pruebe */
const veredicto = ({ propio, afuera, cambios, seVio }) => (propio || afuera || seVio ? "responde" : cambios ? "no se ve" : "no hace nada");
/* corre dentro de la página: cuenta los cambios de verdad (volver a poner la clase que ya tenía no es un cambio) */
const vigilar = () => { window.__n = 0; new MutationObserver((l) => { window.__n += l.filter((x) => x.type !== "attributes" || x.target.getAttribute(x.attributeName) !== x.oldValue).length; }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true });
  /* lo que se puede tocar AHORA: ni lo de un plegable cerrado ni lo de un cajón guardado fuera de la pantalla; al abrirlos, sale */
  window.__mandos = (sel, M) => [...new Set([...document.querySelectorAll(sel), ...document.querySelectorAll("[role=dialog]")].flatMap((c) => [...c.querySelectorAll(M)]))]
    .filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().right > 0 && !e.disabled && e.getAttribute("aria-disabled") !== "true"); };
const mandosDe = ([sel, M]) => window.__mandos(sel, M).map((e) => {
  const texto = (e.tagName === "SELECT" ? e.getAttribute("aria-label") || (e.labels && e.labels[0] && e.labels[0].textContent) || e.id : e.getAttribute("aria-label") || e.textContent || (e.labels && e.labels[0] && e.labels[0].textContent) || e.id || "").replace(/\s+/g, " ").trim();
  return { firma: `${e.tagName}#${e.id}|${[...e.attributes].filter((a) => a.name.startsWith("data-")).map((a) => a.name).join()}|${texto.replace(/\d+/g, "0").slice(0, 60)}`, texto: texto.slice(0, 70) || e.tagName.toLowerCase(), etiqueta: e.tagName };
});
const EN_QUE = () => [...document.querySelectorAll("#tab-admin,#tab-licitaciones,#tab-seguimiento,#tab-apu")].filter((e) => e.getClientRects().length).map((e) => `${e.id}·${e.dataset.me || e.dataset.apu || ""}`).join() + (document.querySelector("[data-exp-seccion][aria-current]") || { dataset: {} }).dataset.expSeccion;

async function visitante(chromium, opciones) {
  const app = await levantar(opciones), nav = await chromium.launch(), ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: opciones.fotos ? 2 : 1, locale: "es-CO", timezoneId: "America/Bogota", acceptDownloads: true, reducedMotion: "reduce" });
  if (opciones.dias) await ctx.addInitScript((ms) => { const R = Date, ahora = R.now.bind(R); R.now = () => ahora() + ms; window.Date = new Proxy(R, { construct: (T, a) => new T(...(a.length ? a : [ahora() + ms])), apply: () => new R(ahora() + ms).toString() }); }, opciones.dias * 864e5);
  await ctx.route((u) => !u.href.startsWith(app.url), (r) => r.abort()); await ctx.addInitScript(vigilar);
  const p = await ctx.newPage(), v = { p, ctx, afuera: 0, volando: 0, fallos: new Set() };
  const mio = (r) => r.url().startsWith(app.url);
  p.on("request", (r) => { v.afuera++; if (mio(r)) v.volando++; }); for (const e of ["requestfinished", "requestfailed"]) p.on(e, (r) => { if (mio(r)) v.volando--; });
  for (const e of ["download", "filechooser"]) p.on(e, () => v.afuera++); p.on("popup", (w) => { v.afuera++; w.close().catch(() => {}); }); p.setDefaultTimeout(8000);
  p.on("dialog", (d) => { v.afuera++; (d.type() === "beforeunload" ? d.accept() : d.dismiss()).catch(() => {}); });   // «hay cambios sin guardar»: sin aceptar, volver a cargar se queda esperando
  /* «Transition was skipped»: el navegador corta una animación porque el recorrido cambia de pestaña más rápido que una persona */
  p.on("pageerror", (e) => { if (!/Transition was skipped/.test(e.message)) v.fallos.add(`${v.donde || "al entrar"}: ${e.message.slice(0, 160)}`); });
  v.quieta = async (tope = 4000) => { for (const hasta = Date.now() + tope; Date.now() < hasta;) { const n = await p.evaluate(() => window.__n).catch(() => -1); await p.waitForTimeout(120); if (v.volando <= 0 && n >= 0 && (await p.evaluate(() => window.__n).catch(() => -2)) === n) return true; } return false; };
  v.pulsar = async (sel) => { const hay = await p.evaluate((s) => { const e = document.querySelector(s); if (e) e.click(); return !!e; }, sel); await v.quieta(1500); return hay; };
  v.cargar = async () => { v.volando = 0; await p.goto(app.url, { waitUntil: "load" }); await v.quieta(); };
  v.ir = async (lugar) => { await p.keyboard.press("Escape"); for (const s of lugar.pasos) if (!(await v.pulsar(s.si || s)) && !s.si) return false; return true; };
  v.cerrar = async () => { await nav.close(); app.cerrar(); };
  await v.cargar();
  const api = (ruta, cuerpo) => p.evaluate(async ([r, c]) => { const x = await fetch(r, c ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) } : {}); return x.json().catch(() => ({ codigo: x.status })); }, [ruta, cuerpo]);
  const alta = await api("/api/admin?op=crear-cuenta", { llave: LLAVE, correo: CORREO, contrasena: CLAVE }); if (!alta || alta.ok === false) throw new Error(`no se pudo crear la cuenta de prueba: ${JSON.stringify(alta).slice(0, 200)}`);
  await api("/api/perfil?op=seguimiento", { perfil: "helder", id: P1, estado: "interesa" }); await v.cargar();
  return v;
}
/* las pantallas salen de los menús de la propia aplicación: una sección nueva entra sola */
async function lugares(v) {
  const L = [], de = (atr) => v.p.evaluate((a) => [...new Set([...document.querySelectorAll(`[${a}]`)].map((e) => e.getAttribute(a)))], atr);
  const una = (nombre, raiz, ...pasos) => L.push({ nombre, raiz, pasos });
  for (const a of await de("data-me-ir")) una(`Mi empresa › ${a}`, "#tab-admin", "#pest-admin", `[data-me-ir="${a}"]`);
  una("Licitaciones", "#tab-licitaciones", "#pest-licitaciones");
  const abrir = ["#pest-seguimiento", `[data-seg-abrir="${P1}"]`]; for (const s of abrir) await v.pulsar(s); await v.quieta();
  const secciones = await de("data-exp-seccion"); await v.pulsar("[data-exp-volver]"); una("Mis procesos", "#seg-maestra", "#pest-seguimiento", { si: "[data-exp-volver]" });   // el paso «si» se da cuando hay un proceso abierto
  for (const a of secciones) una(`Mis procesos › ${a}`, "#seg-expediente", ...abrir, `[data-exp-seccion="${a}"]`);
  for (const a of await de("data-apu-ir")) una(`Precios › ${a}`, "#tab-apu", "#pest-apu", `[data-apu-ir="${a}"]`);
  return L;
}
/* escoge en una lista desplegable otra opción que la puesta; false si no hay otra */
async function otraOpcion(e) { const o = await e.evaluate((n) => { const x = [...n.options].find((y) => !y.selected && !y.disabled); return x ? x.value : null; }); if (o !== null) await e.selectOption(o, { timeout: 1500 }); return o !== null; }
/* llega a la pantalla, repite los toques que abrieron el mando y lo toca: [qué pasó, qué mandos nuevos aparecieron] */
async function tocar(v, lugar, camino) {
  const { p } = v, mandos = () => p.evaluate(mandosDe, [lugar.raiz, MANDOS]), ultimo = camino.at(-1);
  const buscar = async (firma) => { const i = (await mandos()).findIndex((m) => m.firma === firma); return i < 0 ? null : (await p.evaluateHandle(([s, M, n]) => window.__mandos(s, M)[n], [lugar.raiz, MANDOS, i])).asElement(); };
  let e = null;
  for (let intento = 0; intento < 2 && !e; intento++) {
    if (intento) await v.cargar();   // si el toque anterior dejó la pantalla en otro estado, se vuelve a empezar
    if (!(await v.ir(lugar))) continue;
    e = await buscar(ultimo.firma);
    for (let k = 0; !e && k < camino.length - 1; k++) { const x = (await buscar(camino[k + 1].firma)) ? null : await buscar(camino[k].firma); if (x) { await (camino[k].etiqueta === "SELECT" ? otraOpcion(x) : x.evaluate((n) => n.click())); await v.quieta(1500); } }
    e = e || (await buscar(ultimo.firma));
  }
  if (!e) return { que: "no se volvió a encontrar" };
  await e.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {}); await e.hover({ timeout: 1000 }).catch(() => {});
  const tranquila = await v.quieta(), foto = () => p.screenshot({ animations: "disabled", caret: "hide" }), antes = await foto(), donde = await p.evaluate(EN_QUE), habia = new Set((await mandos()).map((m) => m.firma));
  const estado = () => e.evaluate((n) => `${n.value}|${n.checked}`).catch(() => "ya no está"), valor = await estado(), n0 = await p.evaluate(() => window.__n), a0 = v.afuera; v.donde = `${lugar.nombre}: «${ultimo.texto}»`;
  let tapado = false;
  if (ultimo.etiqueta === "SELECT") { if (!(await otraOpcion(e).catch(() => { tapado = true; return true; }))) return { que: "una sola opción" }; }
  else await e.click({ timeout: 1500 }).catch(() => { tapado = true; });
  if (tapado) return { que: "no se deja tocar" };
  const ES_CAMPO = /^(SELECT|INPUT)$/.test(ultimo.etiqueta); let seVio = false;
  for (let i = 0; i < 12 && !seVio; i++) { await p.waitForTimeout(i ? 150 : 60); seVio = !antes.equals(await foto().catch(() => antes)) || v.afuera > a0; }
  const cambios = await p.evaluate(() => window.__n).catch(() => -1) !== n0, que = veredicto({ propio: ES_CAMPO && (await estado()) !== valor, afuera: v.afuera > a0, cambios, seVio });
  await v.quieta(1500);
  const nuevos = (await p.evaluate(EN_QUE).catch(() => "")) === donde ? (await mandos()).filter((m) => !habia.has(m.firma)) : [];
  return { que: tranquila || que === "responde" ? que : `${que} (la página no se quedaba quieta: mírelo a mano)`, nuevos };
}
/* Una sola cola para todos: una pantalla con cien mandos (Licitaciones con sus filtros) se reparte, no la hace uno solo */
async function recorrer({ solo = "", trabajadores = 4, hondo = 3, fotos = null, ...opciones }) {
  const { chromium } = require("playwright"), otro = async () => ({ v: await visitante(chromium, { ...opciones, fotos }) }), primero = await otro(), L = (await lugares(primero.v)).filter((l) => l.nombre.toLowerCase().includes(solo.toLowerCase()));
  const puestos = [primero, ...(await Promise.all(Array.from({ length: trabajadores - 1 }, otro)))], cola = L.map((l) => [l, []]), vistos = new Set(), R = { pantallas: L.length, tocados: 0, sinTocar: new Set(), hallazgos: [], fallos: [] };
  const soltar = async ({ v }) => { R.fallos.push(...v.fallos); await v.cerrar(); }, BIEN = /^(responde|una sola opción)$/;
  const mirar = async (v, l) => {
    if (!(await v.ir(l))) { await v.cargar(); if (!(await v.ir(l))) return R.hallazgos.push({ que: "no se pudo llegar", donde: l.nombre }); }
    await v.quieta();
    const ancho = await v.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (ancho > 0) R.hallazgos.push({ que: `se sale ${ancho} px de la pantalla`, donde: l.nombre });
    if (fotos) await v.p.screenshot({ path: path.join(fotos, `${l.nombre.replace(/[^a-záéíóúñ]+/gi, "_")}.png`), fullPage: true });
    else cola.push(...(await v.p.evaluate(mandosDe, [l.raiz, MANDOS])).map((m) => [l, [m]]));
  };
  const probar = async (puesto, l, camino) => {
    const m = camino.at(-1), llave = `${l.nombre}|${m.firma}`; if (vistos.has(llave)) return; vistos.add(llave);
    if (NO_TOCAR.test(m.texto)) { R.sinTocar.add(m.texto); return; }
    let r = await tocar(puesto.v, l, camino); R.tocados++;
    /* cada toque cambia algo (otro perfil, un proceso que se mueve): lo dudoso se toca otra vez con la aplicación recién puesta */
    if (!BIEN.test(r.que)) { await soltar(puesto); Object.assign(puesto, await otro()); r = await tocar(puesto.v, l, camino); }
    if (!BIEN.test(r.que)) R.hallazgos.push({ que: r.que, donde: l.nombre, mando: camino.map((x) => `«${x.texto}»`).join(" → ") });
    if (r.nuevos && camino.length < hondo) cola.push(...r.nuevos.filter((x) => !MENUS.some((a) => x.firma.includes(a))).map((x) => [l, [...camino, x]]));
  };
  let ocupados = 0;
  await Promise.all(puestos.map(async (puesto) => {
    for (;;) {
      const t = cola.shift(); if (!t && !ocupados) break;
      if (!t) { await new Promise((s) => setTimeout(s, 100)); continue; }   // otro sigue en lo suyo y puede dejar más
      ocupados++; try { await (t[1].length ? probar(puesto, ...t) : mirar(puesto.v, t[0])); } finally { ocupados--; }
    }
    await soltar(puesto);
  }));
  return R;
}
function enTexto(R) {
  const L = [`${R.pantallas} pantallas · ${R.tocados} mandos tocados`], grave = R.hallazgos.filter((h) => h.que === "no hace nada");
  for (const h of [...grave, ...R.hallazgos.filter((x) => !grave.includes(x))]) L.push(`  ${grave.includes(h) ? "✘" : "?"} ${h.donde}${h.mando ? `: ${h.mando}` : ""} · ${h.que}`);
  for (const f of R.fallos) L.push(`  ✘ error de la página en ${f}`);
  if (R.sinTocar.size) L.push(`  Sin tocar, porque borran o cierran la sesión: ${[...R.sinTocar].join(" · ")}`);
  L.push(grave.length || R.fallos.length ? `${grave.length} sin respuesta y ${R.fallos.length} errores.` : "Ninguno se quedó sin respuesta. Lo marcado con «?» se mira a mano.");
  return L.join("\n");
}

module.exports = { levantar, recorrer, veredicto, enTexto, LLAVE, CORREO, CLAVE, P1 };
if (require.main === module) {
  const A = process.argv.slice(2), de = (n) => { const i = A.indexOf(`--${n}`); return i < 0 ? null : A[i + 1] || ""; };
  if (de("servir") !== null) servir(path.resolve(de("servir")), Number(process.env.PUERTO) || 0);
  else (async () => {
    const raiz = path.resolve(de("raiz") || RAIZ), dias = Number(de("dias")) || 0;
    if (de("abrir") !== null) { process.env.PUERTO = String(Number(de("abrir")) || 0); await levantar({ raiz, dias, silencio: false }); return; }
    try { require.resolve("playwright"); } catch { console.error("Aquí no hay navegador de pruebas (Playwright). Corra esto en una sesión en la nube, que ya lo trae; no se instala en el repositorio."); process.exit(2); }
    const fotos = de("fotos"); if (fotos !== null) { if (!fotos) { console.error("Diga en qué carpeta: --fotos <carpeta>"); process.exit(2); } fs.mkdirSync(fotos, { recursive: true }); }
    const R = await recorrer({ raiz, dias, fotos, solo: de("solo") || "" }); console.log(fotos ? `${R.pantallas} fotos en ${path.resolve(fotos)}` : enTexto(R));
    process.exit(R.hallazgos.some((h) => h.que === "no hace nada") || R.fallos.length ? 1 : 0);
  })().catch((e) => { console.error(`No se pudo: ${e.message}`); process.exit(2); });
}
