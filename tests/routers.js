"use strict";
/* tests/routers.js · Qué operaciones atiende cada router de api/ (una sola copia)
   Lo usan tests/estado.js (que lo publica) y tools/investigacion/tablero.js (que exige que cada operación tenga dueño
   en el tablero de lo que Detekta ofrece). Dos lecturas distintas del mismo router divergen a la primera corrección.
   Son la UNIÓN de lo que el router exporta (`OPS`, o `ACCIONES` del handler) y de lo que se lee en su texto: el texto solo
   no ve una operación escrita en dos líneas o con comillas simples, y lo exportado no trae las que el handler acepta por
   su cuenta («secop1» en inteligencia). */
const fs = require("fs");
const path = require("path");
const RAIZ = path.join(__dirname, "..");

function archivosJs(dir, recursivo) {
  const abs = path.join(RAIZ, dir);
  if (!fs.existsSync(abs)) return [];
  const salida = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.isDirectory() && recursivo) {
      salida.push(...archivosJs(path.join(dir, e.name), true));
    } else if (e.isFile() && e.name.endsWith(".js")) {
      salida.push(path.join(dir, e.name));
    }
  }
  return salida;
}

/* — Operaciones de un router, con la vía de derivación declarada — */
function operacionesDeRouter(archivo) {
  const leidas = leidasDelTexto(archivo), claves = (o) => (Array.isArray(o) ? [...o] : o && typeof o === "object" ? Object.keys(o) : []);
  let exporta = claves(require(path.join(RAIZ, archivo)).OPS);
  if (!exporta.length) exporta = leidas.handlers.map((h) => claves(require(path.join(RAIZ, h)).ACCIONES)).find((a) => a.length) || [];
  const faltan = exporta.filter((o) => !(leidas.operaciones || []).includes(o));
  return { ...leidas, operaciones: leidas.operaciones || faltan.length ? [...(leidas.operaciones || []), ...faltan] : null, via: faltan.length ? `${leidas.via} + lo que exporta` : leidas.via };
}
function leidasDelTexto(archivo) {
  const fuente = fs.readFileSync(path.join(RAIZ, archivo), "utf8");
  const dominio = path.basename(archivo, ".js");
  const handlers = archivosJs(path.join("lib", "handlers", dominio), false);

  // Parámetro de despacho: qué claves de la query mira el router.
  const parametros = [];
  for (const p of ["op", "accion", "vista"]) {
    if (new RegExp(`q\\.${p}\\b|query\\.${p}\\b`).test(fuente)) parametros.push(p);
  }

  // Vía 1: mapa `clave: () => …require(...)` en el router. El valor puede ser
  // el require directo o un envoltorio (`() => (req, res) => require(...)`,
  // como "consorcio-simular" en api/perfil.js): basta que la línea de la
  // clave lleve `() =>` y un `require(`.
  const mapa = [...fuente.matchAll(/^\s*"?([a-z0-9_-]+)"?\s*:\s*\(\)\s*=>.*require\(/gm)].map((m) => m[1]);
  if (mapa.length) return { parametros, operaciones: mapa, via: "mapa del router", handlers };

  // Vía 2: `const ACCIONES = [...]` en router o handlers.
  const fuentes = [fuente, ...handlers.map((h) => fs.readFileSync(path.join(RAIZ, h), "utf8"))];
  for (const f of fuentes) {
    const m = f.match(/const\s+ACCIONES\s*=\s*\[([^\]]+)\]/);
    if (m) {
      const acciones = [...m[1].matchAll(/"([a-z0-9_-]+)"/g)].map((x) => x[1]);
      if (acciones.length) return { parametros, operaciones: acciones, via: "ACCIONES del handler", handlers };
    }
  }

  // Vía 3: literales comparados + claves de VISTA_POR_OP como alias.
  const literales = new Set();
  for (const f of fuentes) {
    for (const m of f.matchAll(/(?:op|accion|vista)\s*===\s*"([a-z0-9_-]+)"/g)) literales.add(m[1]);
    const vpo = f.match(/const\s+VISTA_POR_OP\s*=\s*\{([^}]+)\}/);
    if (vpo) for (const m of vpo[1].matchAll(/"?([a-z0-9_-]+)"?\s*:/g)) literales.add(m[1]);
  }
  if (literales.size) return { parametros, operaciones: [...literales].sort(), via: "literales comparados (router + handlers)", handlers };

  return { parametros, operaciones: null, via: "no derivable: leer el router", handlers };
}

module.exports = { archivosJs, operacionesDeRouter };
