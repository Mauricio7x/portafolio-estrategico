"use strict";
/* ============================================================================
   tests/app_en_vm.js · La pantalla real, ejecutada sin navegador
   ----------------------------------------------------------------------------
   app.js REAL en un vm con todos los <script> de index.html, exponiendo las funciones pedidas al final del IIFE
   (PLAN_X20, 11-nov-2026: lo usan varias unidades de la suite). Vivía en tests/e2e.js; salió de ahí el 28-dic-2026 porque
   el laboratorio (tools/investigacion/pruebas.js) mide lo que DICE la tarjeta, y copiar su frase habría sido medir otra.

     const { lineaCompiten } = require("./app_en_vm.js").appEnVm(["lineaCompiten"]);
   ============================================================================ */
const fs = require("fs"), path = require("path"), assert = require("assert");

function appEnVm(exponer, { fetch: fetchDado = null, conVentana = false, conIds = false } = {}) {
  const vm = require("vm");
  const pub = (f) => path.join(__dirname, "..", "public", f);
  const orden = [...fs.readFileSync(pub("index.html"), "utf8").replace(/<!--[\s\S]*?-->/g, "").matchAll(/<script src="\/([a-z_]+\.js)"><\/script>/g)].map((x) => x[1]);
  const nodo = () => new Proxy({ value: "", textContent: "", innerHTML: "", hidden: false, checked: false, disabled: false, dataset: {}, style: {}, options: [], children: [],
    selectedOptions: [{ text: "", value: "" }], classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
  { get: (t, k) => (k in t ? t[k] : k === Symbol.toPrimitive ? () => "" : typeof k === "symbol" || k === "then" ? undefined : () => nodo()), set: (t, k, val) => { t[k] = val; return true; } });
  const almacen = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, val) => m.set(k, String(val)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; };
  const ctx = { console, URL, URLSearchParams, Intl, TextEncoder, TextDecoder, AbortController, structuredClone, queueMicrotask,
    setTimeout: () => 1, setInterval: () => 1, clearTimeout() {}, clearInterval() {}, requestAnimationFrame: () => 1,
    fetch: fetchDado || (() => new Promise(() => {})), history: { replaceState() {}, pushState() {} }, navigator: { language: "es-CO", userAgent: "node", clipboard: {} },
    location: { search: "", hash: "", href: "http://localhost/", pathname: "/", origin: "http://localhost", replace() {}, assign() {} },
    sessionStorage: almacen(), localStorage: almacen(), matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }), addEventListener() {}, removeEventListener() {}, scrollTo() {},
    IntersectionObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} },
    Event: class {}, CustomEvent: class {}, Blob: class {}, FormData: class {}, CSS: { supports: () => false, escape: (x) => x } };
  /* `conIds` (27-dic-2026): cada id es SIEMPRE el mismo nodo y guarda sus oyentes, para pulsar y leer lo pintado */
  const porId = new Map(), oyentes = new Map();
  const deId = (id) => {
    if (!conIds) return nodo();
    if (!porId.has(id)) {
      const n = nodo();
      n.addEventListener = (ev, fn) => { const k = `${id} ${ev}`; if (!oyentes.has(k)) oyentes.set(k, []); oyentes.get(k).push(fn); };
      porId.set(id, n);
    }
    return porId.get(id);
  };
  const disparar = (id, ev, e) => (oyentes.get(`${id} ${ev}`) || []).map((fn) => fn(e));
  ctx.document = { getElementById: deId, querySelector: () => nodo(), querySelectorAll: () => [], createElement: () => nodo(), addEventListener() {},
    body: nodo(), documentElement: nodo(), readyState: "complete", visibilityState: "visible" };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of orden) {
    let src = fs.readFileSync(pub(f), "utf8");
    if (f === "app.js") { const i = src.lastIndexOf("})();"); src = `${src.slice(0, i)}window.__expuesto = { ${exponer.join(", ")} };\n${src.slice(i)}`; }
    vm.runInContext(src, ctx, { filename: `public/${f}` });
  }
  assert.ok(ctx.__expuesto, "el arranque de app.js no llegó al final del IIFE");
  if (conIds) return { expuesto: ctx.__expuesto, porId: deId, disparar };
  return conVentana ? { expuesto: ctx.__expuesto, ventana: ctx } : ctx.__expuesto;
}

module.exports = { appEnVm };
