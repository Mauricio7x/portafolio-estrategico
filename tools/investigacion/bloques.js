"use strict";
/* ============================================================================
   tools/investigacion/bloques.js · Cada bloque de la suite, SOLO: cuál falla, cuál tarda y cuál depende del día
   ----------------------------------------------------------------------------
     node tools/investigacion/bloques.js                  todos, cada uno en su proceso, 4 a la vez
     node tools/investigacion/bloques.js --dias 8         con el reloj ocho días adelante: ¿qué prueba caduca sola?
     … --solo "texto"     solo los rótulos que lo contengan      … --limite 300   segundos por bloque
   Corre sobre una copia del árbol, así que se puede seguir editando. Termina con código 1 si alguno falla y con 2 si
   ningún rótulo casa. NO sustituye el 4/4 de la suite: aquí cada bloque arranca de cero, y un fallo que llega más de
   segundo y medio después de que el bloque cerró no se ve; allá comparten proceso y se repiten.
   ============================================================================ */
const fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process");
const RAIZ = path.join(__dirname, "..", "..");

/* Los rótulos de la suite, con el texto de cada bloque. */
function bloquesDeLaSuite(suite = fs.readFileSync(path.join(RAIZ, "tests/e2e.js"), "utf8")) {
  const P = [...suite.matchAll(/if \(!corre\((["`])((?:\\.|(?!\1).)*)\1/g)].map((m) => [m.index, m[2]]);
  return P.map(([p, rotulo], i) => ({ rotulo, texto: suite.slice(p, i + 1 < P.length ? P[i + 1][0] : suite.length) }));
}
/* La copia va con un `.git` que apunta al del árbol: sin él, un bloque que mira la historia se saltaba esa parte y salía en verde. */
function copiar(destino) {
  fs.mkdirSync(destino, { recursive: true }); const git = path.join(RAIZ, ".git");
  for (const e of fs.readdirSync(RAIZ)) if (e !== ".git" && e !== "node_modules") fs.cpSync(path.join(RAIZ, e), path.join(destino, e), { recursive: true });
  if (fs.existsSync(git)) if (fs.statSync(git).isDirectory()) fs.writeFileSync(path.join(destino, ".git"), `gitdir: ${git}\n`); else fs.copyFileSync(git, path.join(destino, ".git"));
}
/* Trabaja en una carpeta temporal que se borra al terminar, también si a uno lo interrumpen: son cientos de megas. */
const hijos = new Set();
async function enCarpeta(prefijo, hacer) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefijo)), borrar = () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }), cortar = () => { for (const h of hijos) h.kill("SIGKILL"); borrar(); process.exit(130); };
  for (const s of ["SIGINT", "SIGTERM"]) process.once(s, cortar);
  try { return await hacer(base); } finally { for (const s of ["SIGINT", "SIGTERM"]) process.off(s, cortar); borrar(); }
}
/* Corre un bloque en la carpeta `dir` → { codigo, texto, ms }. `codigo` es "tiempo" si pasó del límite. */
const PRECARGA = path.join(__dirname, "precarga.js");
const correrBloque = (dir, rotulo, limiteMs, entorno = {}) => new Promise((ok) => {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", E2E_SOLO: rotulo, E2E_SILENCIO: "1", BLOQUE_SUELTO: "1", NODE_OPTIONS: `--require ${JSON.stringify(PRECARGA)}`, ...entorno };
  const t0 = Date.now(), h = spawn(process.execPath, ["tests/e2e.js", "1"], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] }); hijos.add(h);
  let t = ""; const junta = (d) => { t = (t + d).slice(-20000); }; h.stdout.on("data", junta); h.stderr.on("data", junta);
  const reloj = setTimeout(() => h.kill("SIGKILL"), limiteMs);
  h.on("close", (codigo, senal) => { clearTimeout(reloj); hijos.delete(h); ok({ codigo: senal ? "tiempo" : codigo, texto: t, ms: Date.now() - t0 }); });
});
/* Los pasos que la suite corre en bash preguntan la fecha con `date`: se les pone delante uno corrido. A un «-d» propio que
   sea relativo («-5 hours») se le suman los días; uno que trae su fecha escrita se deja igual. */
function relojDeBash(base, dias) {
  const d = path.join(base, ".reloj"); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, "date"), ["#!/usr/bin/env bash", `s="${Math.round(dias * 86400)} seconds"; a=(); suya=""`,
    'while [ $# -gt 0 ]; do case "$1" in -d|--date) suya=1; case "$2" in *[0-9]-[0-9]*|@*) a+=(-d "$2");; *) a+=(-d "$2 $s");; esac; shift 2;; *) a+=("$1"); shift;; esac; done',
    '[ -n "$suya" ] || a=(-d "$s" "${a[@]}")', 'command -p date "${a[@]}"', ""].join("\n"), { mode: 0o755 });
  return d;
}
const hilos = () => Math.max(1, Math.min(4, os.cpus().length));

async function correrTodos({ dias = 0, solo = "", limiteS = 300, avisar = () => {} } = {}) {
  const cola = bloquesDeLaSuite().map((b) => b.rotulo).filter((r) => r.includes(solo)), total = cola.length, sale = []; if (!total) throw new Error(`ningún bloque de la suite dice «${solo}»: node tests/e2e.js --indice los lista`);
  return enCarpeta("bloques-", async (base) => {
    copiar(base); const entorno = dias ? { RELOJ_DIAS: String(dias), PATH: `${relojDeBash(base, dias)}:${process.env.PATH}` } : {};
    await Promise.all(Array.from({ length: hilos() }, async () => { while (cola.length) { const r = cola.shift(); sale.push({ rotulo: r, ...(await correrBloque(base, r, limiteS * 1000, entorno)) }); if (sale.length % 40 === 0) avisar(sale.length, total); } }));
    return sale;
  });
}
module.exports = { bloquesDeLaSuite, copiar, correrBloque, correrTodos, enCarpeta, hilos };

if (require.main === module) (async () => {
  const a = process.argv.slice(2), valor = (k, d) => { const i = a.indexOf(k); return i < 0 ? d : a[i + 1]; }, dias = Number(valor("--dias", 0)), limiteS = Number(valor("--limite", 300)); if (!Number.isFinite(dias) || !(limiteS > 0)) throw new Error("--dias y --limite son números");
  const t0 = Date.now(), R = await correrTodos({ dias, limiteS, solo: valor("--solo", ""), avisar: (n, t) => process.stderr.write(`   ${n} de ${t}\n`) }), mal = R.filter((r) => r.codigo !== 0);
  console.log(`${R.length} bloques sueltos en ${Math.round((Date.now() - t0) / 1000)} s${dias ? ` · con el reloj ${dias} días adelante` : ""} · ${mal.length ? `${mal.length} no pasan` : "todos pasan"}`);
  for (const r of mal) console.log(`  ✘ ${r.rotulo}: ${r.codigo === "tiempo" ? `no terminó en ${limiteS} s` : (r.texto.match(/FALLO: ([\s\S]*)/) || ["", `código ${r.codigo}`])[1].trim().slice(0, 600)}`);
  console.log(`los que más tardan: ${[...R].sort((x, y) => y.ms - x.ms).slice(0, 8).map((r) => `${r.rotulo.replace(/^unidad /, "")} ${(r.ms / 1000).toFixed(0)} s`).join(" · ")}`);
  if (mal.length) process.exitCode = 1;
})().catch((e) => { console.error(e.message); process.exit(2); });
