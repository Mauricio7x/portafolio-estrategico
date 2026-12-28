"use strict";
/* tools/investigacion/precarga.js · Lo que se le cambia a Node para correr un bloque SUELTO de la suite (lo usan bloques.js y mutar.js)
     NODE_OPTIONS="--require <ruta>/precarga.js" con:
   LEIDOS=<carpeta> escribe ahí, al salir, qué archivos leyó el bloque COMO TEXTO. Un censo, o una prueba que saca una
                    función de una pantalla y la corre aparte, vigila líneas por las que nunca pasa como módulo.
   RELOJ_DIAS=8     corre la fecha (`Date`) ocho días, también dentro de los contextos de `vm`. Los cronómetros no se
                    tocan y los procesos hijos la heredan. A los pasos de bash les corre la fecha bloques.js.
   BLOQUE_SUELTO=1  termina 1,5 s después de que la suite dice que acabó. Sin esto, un bloque de un segundo se queda
                    hasta 40 esperando los temporizadores que la aplicación deja puestos por si una consulta no vuelve
                    (medido el 26-dic-2026). El segundo y medio es para que un fallo tardío todavía se vea. */
const mover = `(ms) => {
  const R = globalThis.Date, ahora = R.now.bind(R);
  R.now = () => ahora() + ms;
  globalThis.Date = new Proxy(R, { construct: (T, a, n) => Reflect.construct(T, a.length ? a : [ahora() + ms], n === globalThis.Date ? T : n), apply: () => new R(ahora() + ms).toString() });
}`;
const ms = Number(process.env.RELOJ_DIAS) * 864e5;
if (Number.isFinite(ms) && ms !== 0) {
  (0, eval)(mover)(ms);
  const vm = require("vm"), crear = vm.createContext;
  vm.createContext = (...a) => { const c = crear(...a); vm.runInContext(mover, c)(ms); return c; };
}
if (process.env.LEIDOS) {
  const fs = require("fs"), path = require("path"), Modulo = require("module"), leidos = new Set();
  let cargando = null;   // lo que Node lee para ejecutarlo como módulo no es una lectura de la prueba
  const cargar = Modulo._extensions[".js"], leer = fs.readFileSync;
  Modulo._extensions[".js"] = function (m, archivo) { cargando = archivo; return cargar.call(this, m, archivo); };
  fs.readFileSync = function (ruta, ...a) { if (typeof ruta === "string") { if (ruta === cargando) cargando = null; else leidos.add(path.resolve(ruta)); } return leer.call(this, ruta, ...a); };
  process.on("exit", () => { try { fs.mkdirSync(process.env.LEIDOS, { recursive: true }); fs.writeFileSync(path.join(process.env.LEIDOS, `${process.pid}.txt`), [...leidos].join("\n")); } catch { /* sin la lista, el bloque cuenta solo por donde pasó */ } });
}
const FIN = "NO es la verificación";   // la última línea de una corrida parcial (tests/e2e.js): solo sale si todo pasó
if (process.env.BLOQUE_SUELTO === "1") {
  const decir = console.log.bind(console);
  console.log = (...a) => { decir(...a); if (String(a[0]).includes(FIN)) setTimeout(() => process.exit(process.exitCode || 0), 1500); };
}
